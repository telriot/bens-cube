import { describe, expect, it } from 'vitest';
import {
  agoLabel, comingTurns, cubeIdOf, draftCards, draftMatches, hashFor, largeImages, mostRounds, moved, openSlot, parsePlayers, picksBySeat,
  picksInARow, picksUntil, rawCards, readHash, shuffled, smallImage, suggestedRounds, takenBy, type Draft,
} from './draft';

const ID = '386ea9eb-abc1-4862-aa2d-8fb808d79490';
const draft: Draft = {
  id: 'd1', name: 'Test', cube: 'abc', players: ['Ann', 'Bo', 'Cy'], rounds: 3, doubleAfter: 1,
  picks: [[0, 5], [1, -1], [2, 7]], next: [2, 2, 1, 1, 0, 0], owed: [1], owedSlots: [1], total: 9, since: 0, done: false,
};

describe('cube lists', () => {
  it('finds the cube in any CubeCobra link', () => {
    expect(cubeIdOf('https://cubecobra.com/cube/overview/regular')).toBe('regular');
    expect(cubeIdOf(' https://cubecobra.com/cube/list/abc-123?view=table ')).toBe('abc-123');
    expect(cubeIdOf('regular')).toBe('regular');
    expect(cubeIdOf('not a link')).toBe('');
  });
  it('stores lands by the colours they make and others by their own', () => {
    const raw = rawCards([
      { cardID: ID, details: { name: 'Hallowed Fountain', type: 'Land — Plains Island', cmc: 0, colors: [], color_identity: ['W', 'U'] } },
      { cardID: 'custom-card', details: { name: 'Deathrite Shaman', type: 'Creature — Elf Shaman', cmc: 1, colors: ['B', 'G'], color_identity: ['B', 'G'] } },
      { cardID: ID, colors: ['U'], details: { name: 'Tamiyo', type: 'Legendary Creature // Legendary Planeswalker', cmc: 1, colors: ['G', 'U'], image_flip: 'x' } },
    ]);
    expect(raw[0]).toEqual(['Hallowed Fountain', ID, 'WU', 'Land — Plains Island', 0, 0]);
    expect(raw[1][1]).toBe('');
    expect(raw[2]).toEqual(['Tamiyo', ID, 'U', 'Legendary Creature // Legendary Planeswalker', 1, 1]);
  });
  it('groups cards by colour and type', () => {
    const cards = draftCards([
      ['A', ID, 'W', 'Artifact Creature — Cat', 1, 0], ['B', ID, 'WU', 'Instant', 2, 0], ['C', ID, '', 'Artifact', 3, 0],
      ['D', ID, 'WU', 'Land — Plains Island', 0, 0], ['E', ID, 'G', 'Sorcery // Land', 4, 1], ['F', '', 'R', 'Artifact Land', 0, 0],
    ]);
    expect(cards.map((card) => card.group)).toEqual(['White', 'Multicolored', 'Colorless', 'Lands', 'Green', 'Lands']);
    expect(cards.map((card) => card.type)).toEqual(['Creature', 'Instant', 'Artifact', 'Land', 'Sorcery', 'Land']);
    expect(largeImages(cards[4], 'en')).toHaveLength(2);
    expect(smallImage(cards[5], 'en')).toBe('');
    expect(smallImage(cards[0], 'en')).toBe(`https://cards.scryfall.io/small/front/3/8/${ID}.jpg`);
  });
  it("uses the Japanese name and image of a card that is also in Ben's Cube", () => {
    const [grief] = draftCards([['Grief', ID, 'B', 'Creature — Elemental Incarnation', 4, 0]]);
    expect(draftMatches(grief, '悲嘆')).toBe(true);
    expect(draftMatches(grief, 'grie')).toBe(true);
    expect(smallImage(grief, 'ja')).not.toBe(smallImage(grief, 'en'));
    const [other] = draftCards([['Brave-Kin Duo', ID, 'W', 'Creature', 1, 0]]);
    expect(other.known).toBeUndefined();
    expect(draftMatches(other, 'brave duo')).toBe(true);
    expect(draftMatches(other, 'grief')).toBe(false);
  });
});

describe('whose turn', () => {
  it('opens the current slot, or an owed one first', () => {
    expect(openSlot(draft, 2)).toBe(3);
    expect(openSlot(draft, 1)).toBe(1);
    expect(openSlot(draft, 0)).toBeNull();
    expect(openSlot(draft, -1)).toBeNull();
  });
  it('folds picks in a row into one turn', () => {
    expect(picksInARow(draft, 2)).toBe(2);
    expect(picksInARow(draft, 0)).toBe(0);
    expect(comingTurns(draft, 2)).toEqual([{ seat: 2, count: 2 }, { seat: 1, count: 2 }]);
  });
  it('counts the picks until someone is up', () => {
    expect(picksUntil(draft, 2)).toBe(0);
    expect(picksUntil(draft, 0)).toBe(4);
    expect(picksUntil(draft, -1)).toBeNull();
    expect(picksUntil({ ...draft, next: [] }, 0)).toBeNull();
  });
  it('moves a queued card up or down, within the list', () => {
    expect(moved([1, 2, 3], 3, -1)).toEqual([1, 3, 2]);
    expect(moved([1, 2, 3], 1, -1)).toEqual([1, 2, 3]);
    expect(moved([1, 2, 3], 3, 1)).toEqual([1, 2, 3]);
    expect(moved([1, 2, 3], 9, 1)).toEqual([1, 2, 3]);
  });
  it('lists picks by seat and who took a card', () => {
    expect(picksBySeat(draft)).toEqual([[5], [-1], [7]]);
    expect([...takenBy(draft)]).toEqual([[5, 0], [7, 2]]);
  });
});

describe('settings and links', () => {
  it('reads names from lines or commas', () => {
    expect(parsePlayers(' Ann \nBo、Cy,\n\n Dee  Lee')).toEqual(['Ann', 'Bo', 'Cy', 'Dee Lee']);
  });
  it('caps the picks by the cards there are', () => {
    expect(mostRounds(180, 4)).toBe(45);
    expect(mostRounds(180, 6)).toBe(30);
    expect(mostRounds(540, 8)).toBe(45);
  });
  it('suggests leaving some cards over, but enough for a deck', () => {
    expect([2, 4, 6, 8].map((players) => suggestedRounds(180, players))).toEqual([45, 35, 30, 22]);
    expect(suggestedRounds(540, 8)).toBe(45);
  });
  it('shuffles without losing anyone', () => {
    expect(shuffled([1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4]);
  });
  it('round-trips a private link', () => {
    expect(readHash(hashFor('d1', { seat: 2, key: 'k&1' }))).toEqual({ id: 'd1', seat: 2, key: 'k&1' });
    expect(readHash(hashFor('d1'))).toEqual({ id: 'd1', seat: -1, key: '' });
    expect(readHash('')).toEqual({ id: '', seat: -1, key: '' });
  });
  it('tells how long ago', () => {
    expect(agoLabel(0, 5 * 60000, 'en')).toBe('5 min');
    expect(agoLabel(0, 5 * 3600000, 'ja')).toBe('5時間');
    expect(agoLabel(0, 72 * 3600000, 'en')).toBe('3 days');
  });
});
