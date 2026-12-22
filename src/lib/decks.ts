import data from '../data/example-decks.json';
import { findCard, PAIRS, type Card } from './cards';

/** A card's one job in a deck; also the groups of `spells` and `backups` in example-decks.json. */
export const ROLES = [
  { key: 'creature', ja: 'クリーチャー', en: 'Creatures' },
  { key: 'counter', ja: '打ち消し', en: 'Counterspells' },
  { key: 'removal', ja: '除去', en: 'Removal' },
  { key: 'draw', ja: 'ドロー', en: 'Card draw' },
  { key: 'other', ja: 'その他', en: 'Other' },
] as const;
export type Role = (typeof ROLES)[number]['key'];

export const BASICS: Record<string, string> = { Plains: '平地', Island: '島', Swamp: '沼', Mountain: '山', Forest: '森' };

type RawDeck = {
  pair: string;
  id: string;
  plan: { ja: string; en: string };
  lands: string[];
  basics: Record<string, number>;
  spells: Partial<Record<Role, string[]>>;
  backups: Partial<Record<Role, string[]>>;
};

export type Deck = {
  /** Address on the page: #wu-tempo */
  slug: string;
  pair: string;
  plan: { ja: string; en: string };
  lands: Card[];
  basics: [name: string, count: number][];
  landCount: number;
  spells: Map<Role, Card[]>;
  /** Spells by mana value (6 = 6 or more), creatures first. */
  curve: { value: number; cards: Card[] }[];
  backups: Map<Role, Card[]>;
};

/** Resolves the names, failing on a deck that isn't 40 different cards of the current cube. */
export function parseDeck(raw: RawDeck): Deck {
  const slug = `${raw.pair.toLowerCase()}-${raw.id}`;
  const fail = (problem: string): never => {
    throw new Error(`Example deck ${slug}: ${problem} (src/data/example-decks.json)`);
  };
  if (!PAIRS.some((pair) => pair.key === raw.pair)) fail(`unknown colour pair ${raw.pair}`);
  const resolve = (name: string): Card => findCard(name) ?? fail(`not in the cube: ${name}`);
  const byRole = (groups: RawDeck['spells']) =>
    new Map(ROLES.flatMap(({ key }) => (groups[key]?.length ? [[key, groups[key]!.map(resolve)] as [Role, Card[]]] : [])));

  const lands = raw.lands.map(resolve);
  const basics = Object.entries(raw.basics);
  for (const [name] of basics) if (!BASICS[name]) fail(`unknown basic land ${name}`);
  const spells = byRole(raw.spells);
  const backups = byRole(raw.backups);
  const main = [...spells.values()].flat();
  const landCount = lands.length + basics.reduce((sum, [, count]) => sum + count, 0);
  const seen = new Set<number>();
  for (const card of [...lands, ...main, ...[...backups.values()].flat()]) {
    if (seen.has(card.index)) fail(`listed twice: ${card.nameEn}`);
    seen.add(card.index);
  }
  if (landCount + main.length !== 40) fail(`${landCount + main.length} cards, not 40`);
  const values = [...new Set(main.map((card) => Math.min(card.mv, 6)))].sort((a, b) => a - b);
  const curve = values.map((value) => ({ value, cards: main.filter((card) => Math.min(card.mv, 6) === value) }));
  return { slug, pair: raw.pair, plan: raw.plan, lands, basics, landCount, spells, curve, backups };
}

export const decks: Deck[] = (data as unknown as RawDeck[]).map(parseDeck);

/** The deck for an address: "#wu-tempo", or "#wu" for the pair's first deck. */
export function deckAt(hash: string): Deck | undefined {
  const wanted = hash.replace(/^#/, '').toLowerCase();
  return decks.find((deck) => deck.slug === wanted) ?? decks.find((deck) => deck.pair.toLowerCase() === wanted);
}
