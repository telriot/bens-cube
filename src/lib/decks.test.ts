import { describe, expect, it } from 'vitest';
import raw from '../data/example-decks.json';
import { PAIRS } from './cards';
import { deckAt, decks, parseDeck } from './decks';

type Raw = Parameters<typeof parseDeck>[0];
const sample = () => structuredClone(raw[0]) as unknown as Raw;

// Loading `decks` already fails when a card left the cube; these say what the page relies on.
describe('example decks', () => {
  it('has two decks for every colour pair, each with its own address', () => {
    for (const pair of PAIRS) expect(decks.filter((deck) => deck.pair === pair.key), pair.key).toHaveLength(2);
    expect(new Set(decks.map((deck) => deck.slug)).size).toBe(decks.length);
  });
  it('shows all 40 cards of each deck', () => {
    for (const deck of decks) {
      expect(deck.landCount + deck.curve.reduce((sum, column) => sum + column.cards.length, 0), deck.slug).toBe(40);
    }
  });
  it('finds a deck by its address or by its pair', () => {
    expect(deckAt('#ur-control')?.slug).toBe('ur-control');
    expect(deckAt('#gu')?.pair).toBe('GU');
    expect(deckAt('')).toBeUndefined();
  });
});

describe('parseDeck names the problem', () => {
  it('a card that left the cube', () => {
    const deck = sample();
    deck.spells.creature![0] = 'Gideon Jura';
    expect(() => parseDeck(deck)).toThrow(/wu-tempo: not in the cube: Gideon Jura/);
  });
  it('a card listed twice, also as a backup', () => {
    const deck = sample();
    deck.backups.creature = [deck.spells.creature![0]];
    expect(() => parseDeck(deck)).toThrow(/listed twice/);
  });
  it('a deck that is not 40 cards', () => {
    const deck = sample();
    deck.basics.Plains += 1;
    expect(() => parseDeck(deck)).toThrow(/41 cards, not 40/);
  });
});
