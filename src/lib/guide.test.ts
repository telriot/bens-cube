import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseGuide } from './guide';

describe('parseGuide', () => {
  const md = [
    'Lead text.', '', '## Two players {#two}', '', 'Group text.', '',
    '### Grid draft', '', '*★ Recommended · 162 cards*', '', '1. Lay out 9 cards.',
    '### Sealed', '', '2. Deal.', '## Matches {#matches}', '', '### One on one', '- Best of three.',
  ].join('\n');
  const guide = parseGuide(md, 'en', 't.md');

  it('splits the lead, groups and modes', () => {
    expect(guide.intro).toContain('Lead text.');
    expect(guide.groups.map((group) => group.id)).toEqual(['two', 'matches']);
    expect(guide.groups[0].title).toBe('Two players');
    expect(guide.groups[0].intro).toContain('Group text.');
    expect(guide.groups[0].modes.map((mode) => mode.title)).toEqual(['Grid draft', 'Sealed']);
  });
  it('turns the first italic line into meta chips and drops it from the text', () => {
    const [grid, sealed] = guide.groups[0].modes;
    expect(grid.meta).toEqual(['★ Recommended', '162 cards']);
    expect(grid.html).not.toContain('162 cards');
    expect(grid.html).toContain('<li>Lay out 9 cards.</li>');
    expect(sealed.meta).toEqual([]);
  });
  it('throws on a group heading without an id or a mode before any group', () => {
    expect(() => parseGuide('## Basics\n', 'en', 'x.md')).toThrow('x.md');
    expect(() => parseGuide('### Grid\n', 'en', 'x.md')).toThrow('x.md');
  });
});

describe('the real guides', () => {
  const load = (lang: 'en' | 'ja') => parseGuide(fs.readFileSync(`src/guide/play-${lang}.md`, 'utf8'), lang, `play-${lang}.md`);
  const en = load('en');
  const ja = load('ja');

  it('have the same groups and the same number of modes in each', () => {
    expect(ja.groups.map((group) => group.id)).toEqual(en.groups.map((group) => group.id));
    expect(ja.groups.map((group) => group.modes.length)).toEqual(en.groups.map((group) => group.modes.length));
  });
  it('give every draft mode its meta chips', () => {
    for (const guide of [en, ja]) {
      for (const group of guide.groups.filter((g) => g.id === 'two' || g.id === 'four')) {
        for (const mode of group.modes) expect(mode.meta.length, mode.title).toBeGreaterThan(1);
      }
    }
  });
});
