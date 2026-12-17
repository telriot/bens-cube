import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardName, findCard } from './cards';
import { esc, parseCombos, renderMarkdown, splitPairs, splitPrimer } from './primer';

const a = findCard('Brainstorm')!;
const b = findCard('Minsc & Boo, Timeless Heroes')!;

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
    const { main, combos } = splitPrimer(md, 't.md');
    expect(main).not.toContain('Combos');
    const { rows, notesHtml } = parseCombos(combos, 'en', 't.md');
    expect(rows).toHaveLength(1);
    expect(rows[0].cards.map((c) => c.index)).toEqual([a.index, b.index]);
    expect(rows[0].textHtml).toContain('card-symbols/1.svg');
    expect(notesHtml).toContain('Graveyard note.');
  });
});

describe('malformed primers fail loudly', () => {
  it('escapes & in names', () => {
    expect(renderMarkdown(`[[${b.nameEn}]]`, 'en', 't.md')).toContain('Minsc &amp; Boo');
  });
  it('keeps a bullet after a gold line a list item, in both languages', () => {
    const en = renderMarkdown(`*Gold cards: [[${a.nameEn}]], [[${b.nameEn}]]*\n- item`, 'en', 't.md');
    expect(en).toContain('<li>item</li>');
    const ja = renderMarkdown(`*多色カード：[[${a.nameEn}]]、[[${b.nameEn}]]* \r\n- 項目`, 'ja', 't.md');
    expect(ja.match(/class="card-thumb"/g)).toHaveLength(2);
    expect(ja).toContain('<li>項目</li>');
  });
  it('throws when the combos heading is missing', () => {
    expect(() => splitPrimer('## Colour pairs\n', 'x.md')).toThrow('x.md');
  });
  it('splits at the Japanese combos heading', () => {
    expect(splitPrimer('## 色\n\n## コンボとシナジー\n\nrest', 'x.md').combos).toContain('rest');
  });
  it('throws on a combos row without a card or without a second cell', () => {
    const table = (row: string) => `| Cards | Text |\n| --- | --- |\n${row}\n`;
    expect(() => parseCombos(table('| no cards here | text |'), 'en', 'x.md')).toThrow('x.md');
    expect(() => parseCombos(table(`| [[${a.nameEn}]] | |`), 'en', 'x.md')).toThrow('x.md');
  });
  it('throws on a reference split over a line or in a code span', () => {
    expect(() => renderMarkdown(`[[${a.nameEn}\n]]`, 'en', 't.md')).toThrow();
    expect(() => renderMarkdown('`[[Brainstorm]]`', 'en', 't.md')).toThrow();
    const md = `| C | T |\n| --- | --- |\n| [[${a.nameEn}]] | \`[[${b.nameEn}]]\` |\n`;
    expect(() => parseCombos(md, 'en', 'x.md')).toThrow();
  });
});

describe('the real primers', () => {
  const load = (lang: 'en' | 'ja') => {
    const file = `primer-${lang}.md`;
    const md = fs.readFileSync(`src/primer/${file}`, 'utf8');
    const { main, combos } = splitPrimer(md, file);
    const html = renderMarkdown(main, lang, file);
    return { main, html, combos: parseCombos(combos, lang, file) };
  };
  const en = load('en');
  const ja = load('ja');
  it('render, with the same combo rows in both languages', () => {
    expect(en.combos.rows.length).toBeGreaterThan(0);
    expect(en.combos.rows.length).toBe(ja.combos.rows.length);
  });
  it('show one thumbnail per gold-card reference', () => {
    for (const { main, html } of [en, ja]) {
      const gold = main.split('\n').filter((l) => /^\*(Gold cards|多色カード)/.test(l.trim()));
      const wanted = gold.reduce((n, l) => n + new Set([...l.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1])).size, 0);
      expect(gold.length).toBeGreaterThan(0);
      expect(html.match(/class="card-thumb"/g)?.length ?? 0).toBe(wanted);
    }
  });
});

describe('splitPairs', () => {
  it('cuts the colour pairs into sections keyed by their symbols', () => {
    const md = ['## Colour pairs', '', 'Intro.', '', '### {W}{U} White-blue', '', '- WU plan', '', '### {U}{B} Blue-black', '- UB plan', '', '## Other', 'Tail.'].join('\n');
    const { intro, pairs, outro } = splitPairs(md);
    expect(intro).toContain('Intro.');
    expect(pairs.map((pair) => [pair.key, pair.title])).toEqual([['WU', 'White-blue'], ['UB', 'Blue-black']]);
    expect(pairs[0].body).toContain('- WU plan');
    expect(pairs[0].body).not.toContain('UB plan');
    expect(pairs[1].body).not.toContain('Tail.');
    expect(outro).toContain('## Other');
    expect(outro).toContain('Tail.');
  });
  it('finds all ten pairs in both primers', () => {
    for (const file of ['primer-en.md', 'primer-ja.md']) {
      const md = fs.readFileSync(`src/primer/${file}`, 'utf8');
      expect(splitPairs(splitPrimer(md, file).main).pairs).toHaveLength(10);
    }
  });
});
