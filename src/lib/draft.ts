import { COLOR_GROUPS, findCard, fold, matches, TYPES, type Card, type Lang } from './cards';
import config from '../data/draft.json';

/**
 * Rotisserie drafts: everyone picks in turn from a whole cube laid face up. The drafts live on a small
 * Cloudflare server (draft-server/, which owns the rules: turn order, taken cards, skips). Players have
 * no accounts: a private link carries the key that picks for them. Ben makes and runs drafts in owner
 * mode.
 *
 * Fallback: the Meetups script answers the same requests (its address is `api` in data/meetups.json);
 * with that as `api` in data/draft.json the page works as before, asking for news instead of hearing it.
 */
/** PUBLIC_DRAFT_API points the page at a server on this computer (draft-server/README.md). */
export const DRAFT_API: string = import.meta.env.PUBLIC_DRAFT_API ?? config.api;
export const liveUrl = (id: string) => `${DRAFT_API.replace(/^http/, 'ws')}/live?draft=${encodeURIComponent(id)}`;

export const SEATS_MAX = 12;
export const NAME_MAX = 20;
export const SKIPPED = -1;
export const BENS_CUBE = 'https://cubecobra.com/cube/list/c16231b7-0d8a-4ba2-9095-d5df69197f77';

/** As stored: [name, Scryfall id or '', colour letters, type line, mana value, 1 with a back face]. */
export type RawCard = [string, string, string, string, number, number];

export interface DraftCard {
  index: number;
  name: string;
  id: string;
  mv: number;
  typeLine: string;
  type: string;
  /** Key of COLOR_GROUPS. */
  group: string;
  back: boolean;
  /** The same card in Ben's Cube, for its Japanese name, text and image. */
  known?: Card;
}

export interface Draft {
  id: string;
  name: string;
  cube: string;
  players: string[];
  rounds: number;
  doubleAfter: number;
  /** [seat, card] per pick in draft order; card SKIPPED for one passed over. */
  picks: [number, number][];
  /** Seats of the coming picks. */
  next: number[];
  /** Seat, and slot, of each skipped pick still to make. */
  owed: number[];
  owedSlots: number[];
  total: number;
  /** When it last changed, in ms. */
  since: number;
  done: boolean;
}

export interface DraftSummary {
  id: string;
  name: string;
  players: string[];
  made: number;
  total: number;
  done: boolean;
}

export interface PlayerLink {
  name: string;
  key: string;
}

export type DraftAction =
  | { action: 'draft-create'; admin: string; name: string; cube: string; players: string[]; rounds: number; doubleAfter: number; cards: RawCard[] }
  | { action: 'draft-pick'; id: string; key: string; card: number; slot: number }
  | { action: 'draft-queue'; id: string; key: string; queue?: number[]; seen?: true }
  | { action: 'draft-undo' | 'draft-skip'; id: string; admin: string; since: number }
  | { action: 'draft-rewind'; id: string; admin: string; since: number; keep: number }
  | { action: 'draft-links' | 'draft-remove'; id: string; admin: string };

export interface DraftReply {
  ok: boolean;
  error?: string;
  id?: string;
  links?: PlayerLink[];
  /** The sender's own queue after the change. */
  queue?: number[];
  /** Cards others took out of that queue, until marked as seen. */
  lost?: number[];
  /** The draft after the change, also after a refused one. */
  draft?: Draft | null;
}

/** No answer within this long counts as a failure, so the page never waits for good. */
const within = (ms: number) => AbortSignal.timeout?.(ms);
const ASK_WITHIN = 10_000;
const SEND_WITHIN = 15_000;

async function getJson<T>(query: string): Promise<T> {
  const response = await fetch(`${DRAFT_API}?${query}`, { cache: 'no-store', signal: within(ASK_WITHIN) });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as T;
}

export const fetchDrafts = async () => (await getJson<{ drafts: DraftSummary[] }>('drafts=1')).drafts;
export const fetchDraft = async (id: string) => (await getJson<{ draft: Draft | null }>(`draft=${encodeURIComponent(id)}`)).draft;
export const fetchDraftWithCards = (id: string) =>
  getJson<{ draft: Draft | null; cards?: RawCard[] }>(`draft=${encodeURIComponent(id)}&cards=1`);

/** Sent as text/plain so the browser makes no CORS preflight. */
export async function postDraft(body: DraftAction): Promise<DraftReply> {
  // keepalive: a queue saved while leaving the page still arrives. Browsers allow it up to 64 kB.
  const text = JSON.stringify(body);
  const response = await fetch(DRAFT_API, { method: 'POST', body: text, keepalive: text.length < 10000, signal: within(SEND_WITHIN) });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as DraftReply;
}

// Cube lists -------------------------------------------------------------------------------------

/** The cube's id from any of its CubeCobra links, or a bare id; '' when it's neither. */
export function cubeIdOf(link: string): string {
  const text = link.trim();
  const found = /\/cube\/[a-z]+\/([^/?#\s]+)/i.exec(text);
  return found ? found[1] : /^[\w-]+$/.test(text) ? text : '';
}

interface CubeCobraCard {
  cardID?: string;
  colors?: string[];
  type_line?: string;
  cmc?: number | string;
  details: { name: string; type: string; cmc?: number; colors?: string[]; color_identity?: string[]; image_flip?: string };
}

const frontOf = (typeLine: string) => typeLine.split('//')[0];

/** CubeCobra's cards in the stored form. Lands carry the colours they make, other cards their own. */
export function rawCards(cards: CubeCobraCard[]): RawCard[] {
  return cards.map((card) => {
    const type = card.type_line || card.details.type;
    const colors = /\bLand\b/.test(frontOf(type)) ? card.details.color_identity : card.colors ?? card.details.colors;
    const id = /^[0-9a-f-]{36}$/.test(card.cardID ?? '') ? (card.cardID as string) : '';
    return [card.details.name, id, (colors ?? []).join(''), type, Number(card.cmc ?? card.details.cmc) || 0, card.details.image_flip ? 1 : 0];
  });
}

/** Loads a cube straight from CubeCobra (which lets any site read it). */
export async function loadCube(link: string): Promise<{ name: string; cards: RawCard[] }> {
  const response = await fetch(`https://cubecobra.com/cube/api/cubeJSON/${encodeURIComponent(cubeIdOf(link))}`);
  if (!response.ok) throw new Error(String(response.status));
  const cube = await response.json();
  return { name: cube.name, cards: rawCards(cube.cards.mainboard) };
}

export function draftCards(raw: RawCard[]): DraftCard[] {
  return raw.map(([name, id, colors, typeLine, mv, back], index) => {
    const front = frontOf(typeLine);
    const type = /\bLand\b/.test(front) ? 'Land' : TYPES.find((item) => new RegExp(`\\b${item.key}\\b`).test(front))?.key ?? 'Other';
    const single = COLOR_GROUPS.find((_, i) => 'WUBRG'[i] === colors)?.key;
    const group = type === 'Land' ? 'Lands' : single ?? (colors ? 'Multicolored' : 'Colorless');
    return { index, name, id, mv, typeLine, type, group, back: Boolean(back), known: findCard(name) };
  });
}

export const draftCardName = (card: DraftCard, lang: Lang) => (lang === 'ja' ? card.known?.nameJa ?? card.name : card.name);

const scryfall = (id: string, size: 'small' | 'normal', face = 'front') => `https://cards.scryfall.io/${size}/${face}/${id[0]}/${id[1]}/${id}.jpg`;

/** '' when the cube has a custom card without a Scryfall image. */
export function smallImage(card: DraftCard, lang: Lang): string {
  if (lang === 'ja' && card.known?.smallJa) return card.known.smallJa;
  return card.id && scryfall(card.id, 'small');
}

export function largeImages(card: DraftCard, lang: Lang): string[] {
  if (lang === 'ja' && card.known?.imagesJa.length) return card.known.imagesJa;
  if (!card.id) return [];
  return [scryfall(card.id, 'normal'), ...(card.back ? [scryfall(card.id, 'normal', 'back')] : [])];
}

/** Every word of the query appears in the English name or, for a card of Ben's Cube, the Japanese one. */
export function draftMatches(card: DraftCard, query: string): boolean {
  if (card.known) return matches(card.known, query) || fold(card.name).includes(fold(query.trim()));
  return matches({ nameEn: card.name, nameJa: null, aliases: [] } as unknown as Card, query);
}

export const byColor = (cards: DraftCard[]) =>
  COLOR_GROUPS.map((group) => ({
    ...group,
    cards: cards.filter((card) => card.group === group.key).sort((a, b) => a.mv - b.mv || a.name.localeCompare(b.name)),
  })).filter((group) => group.cards.length > 0);

// The draft as a player sees it ------------------------------------------------------------------

/** The slot `seat` may fill now: a pick of theirs that was skipped, or the current one. */
export function openSlot(draft: Draft, seat: number): number | null {
  if (seat < 0) return null;
  const owed = draft.owed.indexOf(seat);
  if (owed >= 0) return draft.owedSlots[owed];
  return draft.next[0] === seat ? draft.picks.length : null;
}

/** How many cards `seat` takes in a row from now. */
export function picksInARow(draft: Draft, seat: number): number {
  const end = draft.next.findIndex((next) => next !== seat);
  return end < 0 ? draft.next.length : end;
}

/** Picks by others before `seat` is up: 0 when it's their turn, null when not in sight. */
export function picksUntil(draft: Draft, seat: number): number | null {
  const at = seat < 0 ? -1 : draft.next.indexOf(seat);
  return at < 0 ? null : at;
}

/** The queue with `card` moved one place up (-1) or down (1). */
export function moved(queue: number[], card: number, by: -1 | 1): number[] {
  const from = queue.indexOf(card);
  const to = from + by;
  if (from < 0 || to < 0 || to >= queue.length) return queue;
  const next = [...queue];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Coming turns with repeats folded: [{ seat, count }]. */
export function comingTurns(draft: Draft, most: number): { seat: number; count: number }[] {
  const turns: { seat: number; count: number }[] = [];
  for (const seat of draft.next) {
    const last = turns[turns.length - 1];
    if (last?.seat === seat) last.count++;
    else turns.push({ seat, count: 1 });
  }
  return turns.slice(0, most);
}

/** Each seat's cards in the order picked; SKIPPED for a pick still owed. */
export function picksBySeat(draft: Draft): number[][] {
  const seats: number[][] = draft.players.map(() => []);
  for (const [seat, card] of draft.picks) seats[seat].push(card);
  return seats;
}

export const takenBy = (draft: Draft) => new Map(draft.picks.filter(([, card]) => card !== SKIPPED).map(([seat, card]) => [card, seat]));

/** The most cards each player can take, at most 45. */
export const mostRounds = (cards: number, players: number) => (players > 0 ? Math.min(45, Math.floor(cards / players)) : 45);

/**
 * Picks to suggest: about a fifth of the cube is left over, since once most cards are gone what
 * remains is rarely playable; but at least 30 when there are that many, enough for a deck.
 */
export function suggestedRounds(cards: number, players: number): number {
  const most = mostRounds(cards, players);
  return Math.min(most, Math.max(Math.floor((cards * 0.78) / Math.max(1, players)), 30));
}

/** One name per line or separated by commas, tidied. */
export const parsePlayers = (text: string) =>
  text.split(/[\n,、，]+/).map((name) => name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)).filter(Boolean);

export function shuffled<T>(items: T[], random = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** "3 min", "5 h", "2 days" since `then`. */
export function agoLabel(then: number, now: number, lang: Lang): string {
  const minutes = Math.max(0, Math.floor((now - then) / 60000));
  const ja = lang === 'ja';
  if (minutes < 60) return ja ? `${minutes}分` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return ja ? `${hours}時間` : `${hours} h`;
  return ja ? `${Math.floor(hours / 24)}日` : `${Math.floor(hours / 24)} days`;
}

/** #d=ID (anyone), or #d=ID&p=SEAT&k=KEY (a player's private link; seats from 1 in the address). */
export function readHash(hash: string): { id: string; seat: number; key: string } {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  return { id: params.get('d') ?? '', seat: Number(params.get('p') ?? 0) - 1, key: params.get('k') ?? '' };
}
export const hashFor = (id: string, mine?: { seat: number; key: string }) =>
  `#${new URLSearchParams({ d: id, ...(mine ? { p: String(mine.seat + 1), k: mine.key } : {}) })}`;
