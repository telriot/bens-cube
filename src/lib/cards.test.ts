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
  it('finds flavour-named cards by their oracle name', () => {
    for (const card of cards.filter((c) => c.aliases.length > 0)) expect(findCard(card.aliases[0])).toBe(card);
  });
});

describe('matches', () => {
  const card = { ...cards[0], nameEn: 'Lightning Bolt', nameJa: '稲妻', aliases: [] };
  it('matches English or Japanese, and everything on an empty query', () => {
    expect(matches(card, 'bolt')).toBe(true);
    expect(matches(card, '稲')).toBe(true);
    expect(matches(card, '  ')).toBe(true);
    expect(matches(card, 'counter')).toBe(false);
  });
});
