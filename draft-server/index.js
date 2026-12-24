/**
 * Ben's Cube drafts: a Cloudflare Worker with one Durable Object that keeps every rotisserie draft in
 * its own small database and tells open pages about each change at once. The rules are in rules.js.
 *
 * GET  /?drafts=1           → { drafts: [{ id, name, players, made, total, done }] }, newest first
 * GET  /?draft=ID           → { draft } (draftView in rules.js; null when gone); &cards=1 adds its cards
 * GET  /live?draft=ID       a WebSocket: { draft } now and after every change; answers "ping" with "pong"
 * POST / (JSON as text/plain, so browsers skip the CORS preflight) → { ok, error?, …, draft }:
 *   draft-create { admin, name, cube, players, rounds, doubleAfter, cards } → { id, links }
 *   draft-pick   { id, key, card, slot }            a player, by the key in their private link
 *   draft-queue  { id, key, queue?, seen? }         their queue: read, set, or mark `lost` as seen
 *   draft-undo | draft-skip | draft-rewind { id, admin, since, keep? }      Ben only
 *   draft-links | draft-remove { id, admin }                               Ben only
 *
 * Try it here: README.md. Publish: `npm run deploy` in this folder.
 */
import { DurableObject } from 'cloudflare:workers';
import { draftView, handleDraft } from './rules.js';

const HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST',
  'access-control-allow-headers': 'content-type',
  'cache-control': 'no-store',
};
const json = (data, status = 200) => Response.json(data, { status, headers: HEADERS });
/** A cube of 1500 cards is about 150 kB. */
const BODY_MAX = 500_000;
/** How long an owner key counts before the Meetups script is asked again (it may have been changed). */
const TRUST_FOR = 24 * 60 * 60 * 1000;

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: HEADERS });
    // One object for all drafts, so changes never cross; first made near Japan.
    return env.DRAFTS.get(env.DRAFTS.idFromName('all'), { locationHint: 'apac' }).fetch(request);
  },
};

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class Drafts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, created INTEGER NOT NULL, state TEXT NOT NULL, cards TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS owner (hash TEXT PRIMARY KEY, checked INTEGER NOT NULL)');
    // Answered without waking the object, so open pages cost nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  read(id) {
    const [row] = this.sql.exec('SELECT state FROM drafts WHERE id = ?', id).toArray();
    return row ? JSON.parse(row.state) : null;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const id = url.searchParams.get('draft');
    if (url.pathname === '/live') return this.live(request, id ?? '');
    if (request.method === 'POST') return this.post(request);
    if (id !== null) return json(this.get(id, url.searchParams.has('cards')));
    if (url.searchParams.has('drafts')) return json({ drafts: this.list() });
    return json({ ok: true });
  }

  get(id, withCards) {
    const state = this.read(id);
    if (!state) return { draft: null };
    if (!withCards) return { draft: draftView(state) };
    const { cards } = this.sql.exec('SELECT cards FROM drafts WHERE id = ?', id).one();
    return { draft: draftView(state), cards: JSON.parse(cards) };
  }

  list() {
    return this.sql.exec('SELECT state FROM drafts ORDER BY created DESC').toArray().map((row) => {
      const { id, name, players, picks, owed, total, done } = draftView(JSON.parse(row.state));
      return { id, name, players, made: picks.length - owed.length, total, done };
    });
  }

  live(request, id) {
    if (request.headers.get('upgrade') !== 'websocket') return json({ ok: false, error: 'upgrade' }, 426);
    const state = this.read(id);
    const { 0: client, 1: server } = new WebSocketPair();
    // Hibernation: the object can sleep while pages stay connected.
    this.ctx.acceptWebSocket(server, [id.slice(0, 64)]);
    server.send(JSON.stringify({ draft: state && draftView(state) }));
    return new Response(null, { status: 101, webSocket: client });
  }

  tell(id, draft) {
    const text = JSON.stringify({ draft });
    for (const socket of this.ctx.getWebSockets(id)) {
      try {
        socket.send(text);
      } catch {
        // closing: that page reconnects or asks by itself
      }
    }
  }

  async post(request) {
    const text = await request.text();
    if (text.length > BODY_MAX) return json({ ok: false, error: 'body' });
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ ok: false, error: 'body' });
    }
    // The only wait, before anything is read: from here to the write nothing else can come between.
    let owner = false;
    if (body.admin) {
      try {
        owner = await this.isOwner(String(body.admin));
      } catch {
        return json({ ok: false, error: 'busy' });
      }
    }
    const id = String(body.id ?? '');
    const before = this.read(id);
    const outcome = handleDraft(before, body, {
      // Always later than the last change: pages tell old news from new by it.
      now: Math.max(Date.now(), (before?.updated ?? 0) + 1),
      newId: () => crypto.randomUUID().slice(0, 8),
      newKey: () => crypto.randomUUID().replaceAll('-', '').slice(0, 20),
      isAdmin: () => owner,
    });
    const { state } = outcome;
    if (outcome.cards) {
      this.sql.exec('INSERT INTO drafts (id, created, state, cards) VALUES (?, ?, ?, ?)', state.id, state.created, JSON.stringify(state), JSON.stringify(outcome.cards));
    } else if (outcome.remove) {
      this.sql.exec('DELETE FROM drafts WHERE id = ?', id);
    } else if (state) {
      this.sql.exec('UPDATE drafts SET state = ? WHERE id = ?', JSON.stringify(state), id);
    }
    const after = outcome.remove ? null : state ?? before;
    const draft = after && draftView(after);
    // A queue alone changes nothing others can see.
    if (outcome.remove || (state && before && state.updated !== before.updated)) this.tell(id, draft);
    return json({ ...outcome.result, draft });
  }

  /**
   * Whether this is Ben's owner key. Only the Meetups script knows it: an unknown key is tried there on
   * a request that doesn't exist ("gone": right key, "admin": wrong one), and only its hash is kept here.
   */
  async isOwner(key) {
    const hash = await sha256(key);
    const [known] = this.sql.exec('SELECT checked FROM owner WHERE hash = ?', hash).toArray();
    if (known && Date.now() - known.checked < TRUST_FOR) return true;
    let error;
    try {
      const response = await fetch(this.env.OWNER_CHECK, { method: 'POST', body: JSON.stringify({ action: 'approve', id: '', admin: key }) });
      ({ error } = await response.json());
    } catch (problem) {
      if (known) return true; // Google is having a moment
      throw problem;
    }
    if (error === 'gone') {
      this.sql.exec('INSERT INTO owner (hash, checked) VALUES (?, ?) ON CONFLICT (hash) DO UPDATE SET checked = excluded.checked', hash, Date.now());
      return true;
    }
    if (error !== 'admin') throw new Error(`Owner check said ${error}`);
    if (known) this.sql.exec('DELETE FROM owner WHERE hash = ?', hash);
    return false;
  }
}
