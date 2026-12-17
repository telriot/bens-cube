import { marked, type Tokens } from 'marked';
import { cardName, cardSmall, findCard, symbolUrl, type Card, type Lang } from './cards';

const REF = /\[\[([^\]]+)\]\]/g;
const SYMBOL = /\{([WUBRGCX0-9]+)\}/g;
const GOLD_LINE = /^\*(?:Gold cards|多色カード)[:：]\s*(.*)\*$/;
const COMBOS_HEADING = /^## (?:Combos and synergies|コンボとシナジー)\s*$/m;

export type ComboRow = { cards: Card[]; cardsHtml: string; textHtml: string };

export function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function lookup(name: string, file: string): Card {
  const card = findCard(name);
  if (!card) throw new Error(`No cube card for [[${name}]] in ${file}`);
  return card;
}

/** Cards referenced in a piece of text, in order, each once. */
export function refs(text: string, file: string): Card[] {
  const found = [...text.matchAll(REF)].map((match) => lookup(match[1], file));
  return [...new Map(found.map((card) => [card.index, card])).values()];
}

export function thumbButton(card: Card, lang: Lang): string {
  const name = esc(cardName(card, lang));
  return `<button type="button" class="card-thumb" data-card="${card.index}"><img loading="lazy" src="${esc(cardSmall(card, lang))}" alt="${name}"></button>`;
}

function inline(text: string, lang: Lang, file: string): string {
  return text
    .replace(REF, (_, name: string) => {
      const card = lookup(name, file);
      return `<button type="button" class="card-ref" data-card="${card.index}">${esc(cardName(card, lang))}</button>`;
    })
    .replace(SYMBOL, (_, symbol: string) => `<img class="ms" src="${symbolUrl(symbol)}" alt="{${symbol}}">`);
}

/** Primer Markdown → HTML: card names as buttons, mana symbols as icons, gold-cards lines as thumbnails. */
export function renderMarkdown(md: string, lang: Lang, file: string): string {
  const lines = md.split('\n').map((line) => {
    const gold = line.trim().match(GOLD_LINE);
    if (gold) return `<div class="thumbs">${refs(gold[1], file).map((card) => thumbButton(card, lang)).join('')}</div>\n`;
    return inline(line, lang, file);
  });
  return noLeftoverRefs(marked.parse(lines.join('\n'), { async: false }) as string, file);
}

/** A `[[` left after rendering means a reference that was split over lines or sits in a code span. */
function noLeftoverRefs(html: string, file: string): string {
  const at = html.indexOf('[[');
  if (at < 0 && html.includes('&lt;button')) throw new Error(`Card reference inside a code span in ${file}`);
  if (at >= 0) throw new Error(`Unresolved [[ reference in ${file}: ...${html.slice(Math.max(0, at - 20), at + 40)}...`);
  return html;
}

/** The primer before the combos heading, and what follows it (heading itself dropped). */
export function splitPrimer(md: string, file: string): { main: string; combos: string } {
  const match = md.match(COMBOS_HEADING);
  if (!match || match.index === undefined) throw new Error(`No combos heading in ${file}`);
  return { main: md.slice(0, match.index), combos: md.slice(match.index + match[0].length) };
}

/** The combos table as rows (header skipped); every other block as notes. */
export function parseCombos(md: string, lang: Lang, file: string): { rows: ComboRow[]; notesHtml: string } {
  const rows: ComboRow[] = [];
  const notes: string[] = [];
  for (const token of marked.lexer(md)) {
    if (token.type !== 'table') {
      notes.push(token.raw);
      continue;
    }
    for (const row of (token as Tokens.Table).rows) {
      const [cardsCell, textCell] = row.map((cell) => cell.text.trim());
      if (!cardsCell || !cardsCell.includes('[[') || !textCell) {
        throw new Error(`Malformed combos row in ${file}: ${row.map((cell) => cell.text).join(' | ')}`);
      }
      rows.push({
        cards: refs(cardsCell, file),
        cardsHtml: noLeftoverRefs(marked.parseInline(inline(cardsCell, lang, file), { async: false }) as string, file),
        textHtml: noLeftoverRefs(marked.parseInline(inline(textCell, lang, file), { async: false }) as string, file),
      });
    }
  }
  return { rows, notesHtml: renderMarkdown(notes.join(''), lang, file) };
}
