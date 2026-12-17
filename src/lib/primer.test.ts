import { describe, expect, it } from 'vitest';
import { cardName, cards } from './cards';
import { esc, parseCombos, renderMarkdown, splitPrimer } from './primer';

const [a, b] = cards;

describe('renderMarkdown', () => {
  it('turns card references into buttons named in the page language', () => {
    const html = renderMarkdown(`- **Plan**: [[${a.nameEn}]]`, 'ja', 't.md');
    expect(html).toContain(`data-card="${a.index}"`);
    expect(html).toContain(esc(cardName(a, 'ja')));
  });
  it('turns mana symbols into icons', () => {
    expect(renderMarkdown('### {W}{U} 白青', 'ja', 't.md')).toContain('card-symbols/W.svg');
  });
  it('turns the gold-cards line into thumbnails', () => {
    const html = renderMarkdown(`*Gold cards: [[${a.nameEn}]], [[${b.nameEn}]]*`, 'en', 't.md');
    expect(html.match(/class="card-thumb"/g)).toHaveLength(2);
  });
  it('fails on cards not in the cube', () => {
    expect(() => renderMarkdown('[[Black Lotus]]', 'en', 't.md')).toThrow('Black Lotus');
  });
});

describe('splitPrimer and parseCombos', () => {
  const md = [
    '## Colour pairs', '', 'text', '', '## Combos and synergies', '',
    '| Cards | What happens |', '| --- | --- |',
    `| [[${a.nameEn}]] + [[${b.nameEn}]] + [[${a.nameEn}]] | Wins for {1}. |`, '', 'Graveyard note.', '',
  ].join('\n');
  it('splits at the combos heading and parses each row', () => {
    const { main, combos } = splitPrimer(md);
    expect(main).not.toContain('Combos');
    const { rows, notesHtml } = parseCombos(combos, 'en', 't.md');
    expect(rows).toHaveLength(1);
    expect(rows[0].cards.map((c) => c.index)).toEqual([a.index, b.index]);
    expect(rows[0].textHtml).toContain('card-symbols/1.svg');
    expect(notesHtml).toContain('Graveyard note.');
  });
});
