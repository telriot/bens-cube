/** @OnlyCurrentDoc */
/**
 * Ben's Cube meetups API: a Google Apps Script web app bound to the Sheet
 * "Ben's Cube meetups (Responses)" (Extensions → Apps Script), tab "Meetups". Players request a
 * weekend day with a start hour or join someone's request; Ben approves on the site in owner mode.
 * @OnlyCurrentDoc keeps its only permission to this Sheet: Google blocks unverified scripts that
 * ask for email or all Sheets. Ben's email alerts come from the site posting each change to the
 * old Google Form, whose own response notifications are on.
 *
 * GET  → { meetups: [{ id, date, from, place, status, names, ids }] }, requests from today on;
 *        place '' means the usual one (Big Red Miyazaki, named by the site).
 * POST (JSON as text/plain, so browsers skip the CORS preflight) with an `action`; every reply also
 * carries `meetups`, the list after the change, so the page needs no second call:
 *   request { date, from, name, place? } → { ok, id, key }
 *   join    { id, name }         → { ok, id, key }
 *   cancel  { id, key }          → { ok }   a request or join, by the key returned when it was sent
 *   approve | decline | remove { id, admin } → { ok }   Ben only (ADMIN_KEY in Script Properties)
 * Errors come back as { ok: false, error }; 'busy' when another change holds the lock over 10 s.
 *
 * Rotisserie drafts (site page /draft/, tab "Drafts", made on the first one; one row per draft):
 * GET ?drafts=1        → { drafts: [{ id, name, players, made, total, done }] }, newest first
 * GET ?draft=ID        → { draft } (see draftView; null when gone); &cards=1 adds its card list
 * POST, each reply with `draft`, the draft after the change:
 *   draft-create { admin, name, cube, players, rounds, doubleAfter, cards } → { ok, id, links }
 *   draft-pick   { id, key, card, slot }   a player, by the key in their private link
 *   draft-queue  { id, key, queue? }       sets the cards that player wants next, best first (without
 *                                          `queue`: just reads it); only they get to see it
 *                both → { ok, queue, lost }: `lost` are cards others took out of the queue, kept until
 *                draft-queue comes with `seen: true`. Whenever a turn comes to someone with a queue, the first card
 *                still there is picked for them at once.
 *   draft-undo | draft-skip | draft-rewind { id, admin, since }   Ben only; rewind keeps the first
 *                          `keep` picks, and undo right after it brings the rest back; `since` as he saw it, so a pick made
 *                          meanwhile isn't undone or the wrong player skipped ('changed')
 *   draft-links | draft-remove { id, admin }       Ben only
 *
 * Edit here, then paste into the Apps Script editor and deploy a new version of the web app
 * (Deploy → Manage deployments → edit → New version), which keeps its URL. The pure functions
 * (weekendDays, listMeetups, handle, applyOutcome) are tested in site/src/lib/meetups-api.test.ts, the
 * draft ones in draft-api.test.ts; the constants and dates match site/src/lib/meetups.ts.
 * `npm run draft-api` runs this file on this computer with a pretend Sheet.
 */
const TAB = 'Meetups';
const COLUMNS = ['id', 'kind', 'joins', 'date', 'from', 'name', 'status', 'keyHash', 'created', 'updated', 'place'];
const SITE = 'https://telriot.github.io/bens-cube/meetups/';
const FIRST_HOUR = 14;
const LAST_HOUR = 18;
const WEEKS = 6;
const NAME_MAX = 20;
const PLACE_MAX = 40;
/** Open future requests at most, so spam can't flood the sheet. */
const MAX_OPEN = 30;
/** Declined requests stay listed this long, so the requester sees the answer. */
const DECLINED_FOR = 24 * 60 * 60 * 1000;

// Pure logic (no Apps Script services) ---------------------------------------------------------

const isoDay = (date) => date.toISOString().slice(0, 10);

/** Saturdays and Sundays from today (YYYY-MM-DD, Japan) for the next WEEKS weeks. */
function weekendDays(today) {
  const days = [];
  for (let i = 0; i < WEEKS * 7; i++) {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + i);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) days.push(isoDay(day));
  }
  return days;
}

const cleanText = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
const isLive = (row, today) => row.kind === 'request' && ['pending', 'ok'].includes(row.status) && row.date >= today;
const joinersOf = (rows, id) => rows.filter((row) => row.kind === 'join' && row.joins === id && row.status === 'joined');

/** The public list: live requests plus ones declined in the last day, with everyone in, by date. */
function listMeetups(rows, today, now) {
  return rows
    .filter((row) => row.kind === 'request' && row.date >= today
      && (['pending', 'ok'].includes(row.status) || (row.status === 'declined' && now - Number(row.updated) < DECLINED_FOR)))
    .map((row) => {
      const joins = joinersOf(rows, row.id);
      return {
        id: row.id,
        date: row.date,
        from: Number(row.from),
        place: row.place || '',
        status: row.status,
        names: [row.name, ...joins.map((join) => join.name)],
        ids: [row.id, ...joins.map((join) => join.id)],
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.from - b.from);
}

const fail = (error) => ({ result: { ok: false, error } });

/**
 * One POST → { result, append?, update? }. ctx: { today, now, newId(), newKey(), hash(key),
 * isAdmin(key) }.
 */
function handle(rows, body, ctx) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const action = String(body.action || '');
  const name = cleanText(body.name, NAME_MAX);
  const stamp = { created: ctx.now, updated: ctx.now };

  if (action === 'request') {
    const date = String(body.date || '');
    const from = Number(body.from);
    if (!name) return fail('name');
    if (!weekendDays(ctx.today).includes(date)) return fail('date');
    if (!Number.isInteger(from) || from < FIRST_HOUR || from > LAST_HOUR) return fail('from');
    if (rows.filter((row) => isLive(row, ctx.today)).length >= MAX_OPEN) return fail('full');
    const key = ctx.newKey();
    const place = cleanText(body.place, PLACE_MAX);
    const row = { id: ctx.newId(), kind: 'request', joins: '', date, from, name, status: 'pending', keyHash: ctx.hash(key), ...stamp, place };
    return { result: { ok: true, id: row.id, key }, append: row };
  }

  if (action === 'join') {
    const target = byId.get(String(body.id || ''));
    if (!name) return fail('name');
    if (!target || !isLive(target, ctx.today)) return fail('gone');
    if ([target, ...joinersOf(rows, target.id)].some((row) => row.name === name)) return fail('joined');
    const key = ctx.newKey();
    const row = { id: ctx.newId(), kind: 'join', joins: target.id, date: target.date, from: target.from, name, status: 'joined', keyHash: ctx.hash(key), ...stamp };
    return { result: { ok: true, id: row.id, key }, append: row };
  }

  if (action === 'cancel') {
    const row = byId.get(String(body.id || ''));
    if (!row || !body.key || row.keyHash !== ctx.hash(String(body.key))) return fail('key');
    if (!['pending', 'ok', 'joined'].includes(row.status)) return fail('gone');
    return { result: { ok: true }, update: { ...row, status: 'cancelled', updated: ctx.now } };
  }

  const STATUS = { approve: 'ok', decline: 'declined', remove: 'removed' };
  if (STATUS[action]) {
    if (!ctx.isAdmin(String(body.admin || ''))) return fail('admin');
    const row = byId.get(String(body.id || ''));
    if (!row || row.kind !== 'request') return fail('gone');
    return { result: { ok: true }, update: { ...row, status: STATUS[action], updated: ctx.now } };
  }

  return fail('action');
}

/** The rows after a handle() outcome. */
function applyOutcome(rows, outcome) {
  const next = outcome.update ? rows.map((row) => (row.id === outcome.update.id ? outcome.update : row)) : rows;
  return outcome.append ? [...next, outcome.append] : next;
}

// Rotisserie drafts, pure logic ------------------------------------------------------------------

const DRAFT_TAB = 'Drafts';
/** Then the card list as JSON, split over CARD_CELLS cells. */
const DRAFT_COLUMNS = ['id', 'created', 'updated', 'state'];
const CARD_CELLS = 6;
/** Sheets refuses more than 50,000 characters in a cell. */
const CELL_MAX = 45000;
const SEATS_MAX = 12;
const ROUNDS_MAX = 90;
const CARDS_MAX = 1500;
const QUEUE_MAX = 60;
const SKIPPED = -1;

/** The seat of each pick: a snake, one card a turn, then two a turn after `doubleAfter` cards each. */
function pickOrder(players, rounds, doubleAfter) {
  const order = [];
  let taken = 0;
  for (let turn = 0; taken < rounds; turn++) {
    const size = taken >= doubleAfter && rounds - taken >= 2 ? 2 : 1;
    for (let i = 0; i < players; i++) {
      const seat = turn % 2 ? players - 1 - i : i;
      for (let n = 0; n < size; n++) order.push(seat);
    }
    taken += size;
  }
  return order;
}

const orderOf = (state) => pickOrder(state.players.length, state.rounds, state.doubleAfter);

/** Slots passed over by a skip and still to fill, first to last. */
const owedSlots = (state) => state.picks.flatMap((card, slot) => (card === SKIPPED ? [slot] : []));

/**
 * What anyone with the address can see. `picks` is [seat, card] per slot (card -1: skipped), `next`
 * the seats of the coming picks (two turns around the table), `owed` the seat of each skipped pick.
 */
function draftView(state) {
  const order = orderOf(state);
  const owed = owedSlots(state);
  return {
    id: state.id,
    name: state.name,
    cube: state.cube,
    players: state.players.map((player) => player.name),
    rounds: state.rounds,
    doubleAfter: state.doubleAfter,
    picks: state.picks.map((card, slot) => [order[slot], card]),
    next: order.slice(state.picks.length, state.picks.length + state.players.length * 4),
    owed: owed.map((slot) => order[slot]),
    owedSlots: owed,
    total: order.length,
    since: state.updated,
    done: state.picks.length === order.length && owed.length === 0,
  };
}

const linksOf = (state) => state.players.map(({ name, key }) => ({ name, key }));

/** [name, Scryfall id or '', colour letters, type line, mana value, 1 when it has a back face]. */
const cleanCard = (card) => [
  cleanText(card[0], 150),
  /^[0-9a-f-]{36}$/.test(card[1]) ? card[1] : '',
  String(card[2] || '').replace(/[^WUBRG]/g, ''),
  cleanText(card[3], 90),
  Number(card[4]) || 0,
  card[5] ? 1 : 0,
];

function createDraft(body, ctx) {
  const players = (Array.isArray(body.players) ? body.players : []).map((name) => cleanText(name, NAME_MAX)).filter(Boolean);
  const rounds = Number(body.rounds);
  const doubleAfter = Number(body.doubleAfter);
  const cards = (Array.isArray(body.cards) ? body.cards : []).map(cleanCard);
  if (players.length < 2 || players.length > SEATS_MAX || new Set(players).size !== players.length) return fail('players');
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > ROUNDS_MAX) return fail('rounds');
  if (!Number.isInteger(doubleAfter) || doubleAfter < 0) return fail('rounds');
  if (!cards.length || cards.length > CARDS_MAX || cards.some((card) => !card[0])) return fail('cards');
  if (players.length * rounds > cards.length) return fail('short');
  const state = {
    id: ctx.newId(),
    name: cleanText(body.name, PLACE_MAX) || 'Draft',
    cube: cleanText(body.cube, 100),
    players: players.map((name) => ({ name, key: ctx.newKey() })),
    rounds,
    doubleAfter: Math.min(doubleAfter, rounds),
    size: cards.length,
    picks: [],
    // Slots in the order they changed, for undo; a skipped slot filled later is kept as -(slot + 1).
    log: [],
    created: ctx.now,
    updated: ctx.now,
  };
  return { result: { ok: true, id: state.id, links: linksOf(state) }, state, cards };
}

function pickCard(state, body, ctx) {
  const seat = body.key ? state.players.findIndex((player) => player.key === String(body.key)) : -1;
  if (seat < 0) return fail('key');
  const card = body.card;
  const slot = body.slot;
  if (!Number.isInteger(card) || card < 0 || card >= state.size) return fail('card');
  const order = orderOf(state);
  if (!Number.isInteger(slot) || order[slot] !== seat) return fail('turn');
  // Sent twice (the first reply got lost): it already counts.
  if (state.picks[slot] === card) return { result: { ok: true, ...queueInfo(state, seat) } };
  if (state.picks.includes(card)) return fail('taken');
  if (slot !== state.picks.length && state.picks[slot] !== SKIPPED) return fail('turn');
  const next = { ...pickQueued(fillSlot(state, slot, card)), updated: ctx.now };
  return { result: { ok: true, ...queueInfo(next, seat) }, state: next };
}

function fillSlot(state, slot, card) {
  const picks = [...state.picks];
  picks[slot] = card;
  return { ...state, picks, log: [...state.log, slot === state.picks.length ? slot : -(slot + 1)] };
}

/** The cards a player still waits for, best first. */
const queueOf = (state, seat) => (state.players[seat].queue || []).filter((card) => !state.picks.includes(card));

/** What a player gets to know about their own queue. */
const queueInfo = (state, seat) => ({ queue: queueOf(state, seat), lost: lostOf(state, seat) });

/** Cards someone else took while they were in this player's queue, until the player has seen it. */
function lostOf(state, seat) {
  const order = orderOf(state);
  const { queue = [], lost = [] } = state.players[seat];
  return [...new Set([...lost, ...queue])].filter((card) => {
    const slot = state.picks.indexOf(card);
    return slot >= 0 && order[slot] !== seat;
  });
}

/** Picks from the queues for as long as whoever may pick has a card waiting. */
function pickQueued(state) {
  const order = orderOf(state);
  let next = state;
  for (;;) {
    const slot = [...owedSlots(next), next.picks.length].find((open) => open < order.length && queueOf(next, order[open]).length);
    if (slot === undefined) break;
    next = fillSlot(next, slot, queueOf(next, order[slot])[0]);
  }
  return { ...next, players: next.players.map((player, seat) => ({ ...player, ...queueInfo(next, seat) })) };
}

/** The players once `freed` cards are back in the pool: at the front of any queue they were taken out of. */
const requeue = (state, freed) => state.players.map((player) => {
  const back = (player.lost || []).filter((card) => freed.includes(card));
  if (!back.length) return player;
  return { ...player, queue: [...back, ...(player.queue || [])], lost: player.lost.filter((card) => !freed.includes(card)) };
});

function setQueue(state, body, ctx) {
  const seat = body.key ? state.players.findIndex((player) => player.key === String(body.key)) : -1;
  if (seat < 0) return fail('key');
  if (body.seen) {
    const players = state.players.map((player, i) => (i === seat ? { ...player, queue: queueOf(state, seat), lost: [] } : player));
    return { result: { ok: true, queue: queueOf(state, seat), lost: [] }, state: { ...state, players } };
  }
  if (!Array.isArray(body.queue)) return { result: { ok: true, ...queueInfo(state, seat) } };
  const queue = [...new Set(body.queue)].filter((card) => Number.isInteger(card) && card >= 0 && card < state.size).slice(0, QUEUE_MAX);
  const changed = pickQueued({ ...state, players: state.players.map((player, i) => (i === seat ? { ...player, queue } : player)) });
  // `updated` tells the page when the last pick was: a queue alone doesn't move it.
  const next = { ...changed, updated: changed.log.length > state.log.length ? ctx.now : state.updated };
  return { result: { ok: true, ...queueInfo(next, seat) }, state: next };
}

/** One draft POST → { result, state?, cards?, remove? }; `state` is the draft it names, or null. */
function handleDraft(state, body, ctx) {
  const action = String(body.action || '');
  if (!['draft-pick', 'draft-queue'].includes(action) && !ctx.isAdmin(String(body.admin || ''))) return fail('admin');
  if (action === 'draft-create') return createDraft(body, ctx);
  if (!state) return fail('gone');
  if (action === 'draft-pick') return pickCard(state, body, ctx);
  if (action === 'draft-queue') return setQueue(state, body, ctx);
  if (action === 'draft-links') return { result: { ok: true, links: linksOf(state) } };
  if (action === 'draft-remove') return { result: { ok: true }, remove: true };
  if (['draft-skip', 'draft-undo', 'draft-rewind'].includes(action) && body.since !== state.updated) return fail('changed');
  if (action === 'draft-skip') {
    if (state.picks.length >= orderOf(state).length) return fail('empty');
    const change = { picks: [...state.picks, SKIPPED], log: [...state.log, state.picks.length] };
    return { result: { ok: true }, state: { ...pickQueued({ ...state, ...change }), updated: ctx.now } };
  }
  if (action === 'draft-rewind') {
    const { keep } = body;
    if (!Number.isInteger(keep) || keep < 0 || keep >= state.picks.length) return fail('empty');
    const change = {
      picks: state.picks.slice(0, keep),
      log: state.log.filter((entry) => (entry < 0 ? -entry - 1 : entry) < keep),
      players: requeue(state, state.picks.slice(keep)),
      rewound: { picks: state.picks, log: state.log, at: ctx.now },
    };
    return { result: { ok: true }, state: { ...state, ...change, updated: ctx.now } };
  }
  if (action === 'draft-undo' && state.rewound && state.rewound.at === state.updated) {
    const { picks, log } = state.rewound;
    return { result: { ok: true }, state: { ...state, picks, log, rewound: null, updated: ctx.now } };
  }
  if (action === 'draft-undo') {
    if (!state.log.length) return fail('empty');
    const last = state.log[state.log.length - 1];
    // No pickQueued here: it would pick for the player whose pick was just taken back.
    const picks = last < 0 ? state.picks.map((card, slot) => (slot === -last - 1 ? SKIPPED : card)) : state.picks.slice(0, last);
    const players = requeue(state, [state.picks[last < 0 ? -last - 1 : last]]);
    return { result: { ok: true }, state: { ...state, players, picks, log: state.log.slice(0, -1), updated: ctx.now } };
  }
  return fail('action');
}

/** Text over several cells; the leading | keeps Sheets from reading one as a formula. */
function splitCells(text) {
  const cells = [];
  for (let at = 0; at < text.length; at += CELL_MAX) cells.push(`|${text.slice(at, at + CELL_MAX)}`);
  return cells;
}
const joinCells = (cells) => cells.map((cell) => String(cell).slice(1)).join('');

// Apps Script services ---------------------------------------------------------------------------

function sheet() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB);
}

/** Cells as strings; a cell Sheets turned into a date comes back as YYYY-MM-DD, a column added later as ''. */
const cellText = (value) => (value instanceof Date ? Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd') : String(value ?? ''));

function readRows() {
  const [, ...values] = sheet().getDataRange().getValues();
  return values.map((value) => Object.fromEntries(COLUMNS.map((column, i) => [column, cellText(value[i])])));
}

const toValues = (row) => COLUMNS.map((column) => String(row[column] ?? ''));

/** Writes a row as plain text (appendRow alone lets Sheets turn dates and numbers into values). */
function writeRow(index, row) {
  sheet().getRange(index, 1, 1, COLUMNS.length).setNumberFormat('@').setValues([toValues(row)]);
}

const json = (data) => ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
const todayInJapan = () => Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
const adminKey = () => PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');

function sha256(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text)
    .map((byte) => ((byte + 256) % 256).toString(16).padStart(2, '0'))
    .join('');
}

/** The Drafts tab, or null before the first draft. */
const draftSheet = () => SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DRAFT_TAB);

/** Each draft's state with its row in the tab, without the card lists. */
function readDrafts() {
  const tab = draftSheet();
  const count = tab ? tab.getLastRow() - 1 : 0;
  if (count < 1) return [];
  return tab.getRange(2, 1, count, DRAFT_COLUMNS.length).getValues()
    .map((values, i) => ({ row: i + 2, state: values[3] ? JSON.parse(values[3]) : null }))
    .filter((draft) => draft.state);
}

function draftCards(row) {
  const cells = draftSheet().getRange(row, DRAFT_COLUMNS.length + 1, 1, CARD_CELLS).getValues()[0];
  return JSON.parse(joinCells(cells.filter(Boolean)));
}

function writeDraft(row, state) {
  const values = [state.id, state.created, state.updated, JSON.stringify(state)].map(String);
  draftSheet().getRange(row, 1, 1, values.length).setNumberFormat('@').setValues([values]);
}

function addDraft(state, cards) {
  let tab = draftSheet();
  if (!tab) {
    tab = SpreadsheetApp.getActiveSpreadsheet().insertSheet(DRAFT_TAB);
    tab.getRange(1, 1, 1, DRAFT_COLUMNS.length + 1).setValues([[...DRAFT_COLUMNS, 'cards']]);
    tab.setFrozenRows(1);
  }
  const row = tab.getLastRow() + 1;
  const cells = splitCells(JSON.stringify(cards));
  tab.getRange(row, DRAFT_COLUMNS.length + 1, 1, cells.length).setNumberFormat('@').setValues([cells]);
  writeDraft(row, state);
}

/** A draft POST, run while holding the lock. */
function postDraft(body, ctx) {
  const found = readDrafts().find((draft) => draft.state.id === String(body.id || ''));
  const before = found ? found.state : null;
  const outcome = handleDraft(before, body, { ...ctx, newId: () => ctx.newId().slice(0, 8), newKey: () => ctx.newId().replace(/-/g, '').slice(0, 20) });
  if (outcome.cards) addDraft(outcome.state, outcome.cards);
  else if (outcome.remove) draftSheet().deleteRow(found.row);
  else if (outcome.state) writeDraft(found.row, outcome.state);
  const after = outcome.remove ? null : outcome.state || before;
  return { ...outcome.result, draft: after && draftView(after) };
}

function getDraft(id, withCards) {
  const found = readDrafts().find((draft) => draft.state.id === id);
  if (!found) return { draft: null };
  return { draft: draftView(found.state), ...(withCards ? { cards: draftCards(found.row) } : {}) };
}

function listDrafts() {
  return readDrafts().reverse().map(({ state }) => {
    const { id, name, players, picks, owed, total, done } = draftView(state);
    return { id, name, players, made: picks.length - owed.length, total, done };
  });
}

function doGet(e) {
  const query = (e && e.parameter) || {};
  if (query.draft) return json(getDraft(String(query.draft), Boolean(query.cards)));
  if (query.drafts) return json({ drafts: listDrafts() });
  return json({ meetups: listMeetups(readRows(), todayInJapan(), Date.now()) });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (error) {
    return json({ ok: false, error: 'body' });
  }
  // One change at a time. Google has stalled a run for minutes while holding the lock: answer
  // 'busy' rather than let waitLock end in an HTML error page the site can't read.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return json({ ok: false, error: 'busy' });
  try {
    const ctx = {
      today: todayInJapan(),
      now: Date.now(),
      newId: () => Utilities.getUuid(),
      newKey: () => Utilities.getUuid() + Utilities.getUuid(),
      hash: sha256,
      isAdmin: (key) => Boolean(key) && key === adminKey(),
    };
    if (String(body.action || '').startsWith('draft-')) return json(postDraft(body, ctx));
    const rows = readRows();
    const outcome = handle(rows, body, ctx);
    if (outcome.append) {
      sheet().appendRow(toValues(outcome.append));
      writeRow(sheet().getLastRow(), outcome.append);
    }
    if (outcome.update) writeRow(rows.findIndex((row) => row.id === outcome.update.id) + 2, outcome.update);
    return json({ ...outcome.result, meetups: listMeetups(applyOutcome(rows, outcome), ctx.today, ctx.now) });
  } finally {
    lock.releaseLock();
  }
}

// One-off setup, run from the editor -------------------------------------------------------------

/** Site link that logs this browser in as Ben (owner mode: approve, decline, remove). */
const ownerLink = () => `${SITE}#admin=${encodeURIComponent(adminKey())}`;

/** Creates the Meetups tab (plain text, so dates stay strings) and the owner key, then logs the owner link. */
function setup() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const tab = book.getSheetByName(TAB) || book.insertSheet(TAB);
  tab.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
  tab.getRange(1, 1, tab.getMaxRows(), COLUMNS.length).setNumberFormat('@');
  tab.setFrozenRows(1);
  const properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty('ADMIN_KEY')) properties.setProperty('ADMIN_KEY', Utilities.getUuid() + Utilities.getUuid());
  console.log(`Owner link (keep it private; open it once on your phone): ${ownerLink()}`);
}
