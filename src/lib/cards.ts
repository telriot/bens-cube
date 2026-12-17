import data from '../data/cards.json';

export type Lang = 'ja' | 'en';

export type Card = {
  index: number;
  nameEn: string;
  aliases: string[];
  nameJa: string | null;
  colorGroup: string;
  mv: number;
  type: string;
  typeEn: string;
  typeJa: string | null;
  textEn: string;
  textJa: string | null;
  imagesJa: string[];
  smallJa: string | null;
  imagesEn: string[];
  smallEn: string;
  pairs: string[];
};

export const cards = data as Card[];
export const byIndex = new Map(cards.map((card) => [card.index, card]));

export const COLOR_GROUPS: { key: string; ja: string; en: string }[] = [
  { key: 'White', ja: '白', en: 'White' },
  { key: 'Blue', ja: '青', en: 'Blue' },
  { key: 'Black', ja: '黒', en: 'Black' },
  { key: 'Red', ja: '赤', en: 'Red' },
  { key: 'Green', ja: '緑', en: 'Green' },
  { key: 'Multicolored', ja: '多色', en: 'Multicolour' },
  { key: 'Colorless', ja: '無色', en: 'Colourless' },
  { key: 'Lands', ja: '土地', en: 'Lands' },
];

export const TYPES: { key: string; ja: string; en: string }[] = [
  { key: 'Creature', ja: 'クリーチャー', en: 'Creature' },
  { key: 'Planeswalker', ja: 'プレインズウォーカー', en: 'Planeswalker' },
  { key: 'Instant', ja: 'インスタント', en: 'Instant' },
  { key: 'Sorcery', ja: 'ソーサリー', en: 'Sorcery' },
  { key: 'Artifact', ja: 'アーティファクト', en: 'Artifact' },
  { key: 'Enchantment', ja: 'エンチャント', en: 'Enchantment' },
  { key: 'Battle', ja: 'バトル', en: 'Battle' },
  { key: 'Land', ja: '土地', en: 'Land' },
  { key: 'Other', ja: 'その他', en: 'Other' },
];

/** Search form of a string: NFKC (full-width → half-width), lower case, hiragana → katakana. */
export function fold(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

const byName = new Map<string, Card>();
for (const card of cards) for (const name of [card.nameEn, ...card.aliases]) byName.set(fold(name), card);

export function findCard(name: string): Card | undefined {
  return byName.get(fold(name.trim()));
}

/** `fold`, then without whitespace and punctuation ("Tishana's" → "tishanas"). */
function bare(text: string): string {
  return fold(text).replace(/[\s\p{P}\p{S}]/gu, '');
}

export function matches(card: Card, query: string): boolean {
  const wanted = fold(query.trim());
  if (!wanted) return true;
  // Every word of the query (punctuation dropped) must appear in the name, so "jace mind sculptor"
  // finds "Jace, the Mind Sculptor" and "tishanas" finds "Tishana's Tidebinder".
  const words = fold(query).split(/[\s\p{P}\p{S}]+/u).filter(Boolean);
  return [card.nameEn, card.nameJa ?? '', ...card.aliases].some((name) => {
    if (fold(name).includes(wanted)) return true;
    const key = bare(name);
    return words.length > 0 && words.every((word) => key.includes(word));
  });
}

export function cardName(card: Card, lang: Lang): string {
  return lang === 'ja' ? card.nameJa ?? card.nameEn : card.nameEn;
}

export function cardSmall(card: Card, lang: Lang): string {
  return lang === 'ja' ? card.smallJa ?? card.smallEn : card.smallEn;
}

export function symbolUrl(symbol: string): string {
  return `https://svgs.scryfall.io/card-symbols/${symbol}.svg`;
}
