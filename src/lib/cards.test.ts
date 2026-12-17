import { describe, expect, it } from 'vitest';
import { cards, findCard, fold, matches } from './cards';

describe('fold', () => {
  it('folds width, case and hiragana', () => {
    expect(fold('ＡＢＣ')).toBe('abc');
    expect(fold('いなずま')).toBe('イナズマ');
  });
});

describe('findCard', () => {
  it('finds every card by its English name in any case', () => {
    for (const card of cards) expect(findCard(card.nameEn.toUpperCase())).toBe(card);
  });
  it('has flavour-named cards to test', () => {
    expect(cards.some((c) => c.aliases.length > 0)).toBe(true);
  });
  it('finds flavour-named cards by their oracle name', () => {
    for (const card of cards.filter((c) => c.aliases.length > 0)) expect(findCard(card.aliases[0])).toBe(card);
  });
});

describe('matches', () => {
  const card = { ...findCard('Brainstorm')!, nameEn: 'Lightning Bolt', nameJa: 'イナズマ', aliases: [] };
  it('matches English or Japanese, and everything on an empty query', () => {
    expect(matches(card, 'bolt')).toBe(true);
    expect(matches(card, 'イナ')).toBe(true);
    expect(matches(card, '  ')).toBe(true);
    expect(matches(card, 'counter')).toBe(false);
  });
  it('matches hiragana against a katakana name', () => {
    expect(matches(card, 'いなずま')).toBe(true);
  });
  it('ignores spaces and punctuation', () => {
    expect(matches(findCard('Jace, the Mind Sculptor')!, 'jace mind sculptor')).toBe(true);
    expect(matches(findCard("Tishana's Tidebinder")!, 'tishanas')).toBe(true);
    expect(matches(findCard('Brainstorm')!, '!!')).toBe(false);
  });
});
