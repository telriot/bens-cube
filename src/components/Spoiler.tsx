import { useEffect, useState } from 'react';
import CardList from './CardList';
import { cardName, cardSmall, cards, COLOR_GROUPS, matches, TYPES } from '../lib/cards';
import { useLang } from '../lib/lang';

const MANA_VALUES = [0, 1, 2, 3, 4, 5, 6]; // 6 = 6 or more

function toggled<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

type View = 'images' | 'list';

function savedView(): View {
  try {
    return localStorage.getItem('cardView') === 'list' ? 'list' : 'images';
  } catch {
    return 'images';
  }
}

export default function Spoiler() {
  const lang = useLang();
  const ja = lang === 'ja';
  const [query, setQuery] = useState('');
  const [colors, setColors] = useState(new Set<string>());
  const [manaValues, setManaValues] = useState(new Set<number>());
  const [types, setTypes] = useState(new Set<string>());
  const [view, setView] = useState<View>('images');
  useEffect(() => setView(savedView()), []);
  const chooseView = (next: View) => {
    setView(next);
    try {
      localStorage.setItem('cardView', next);
    } catch {
      // storage unavailable: the choice just isn't remembered
    }
  };

  const searchLabel = ja ? 'カード名で検索（英語・日本語）' : 'Search by name (English or Japanese)';
  const visible = cards.filter(
    (card) =>
      matches(card, query) &&
      (colors.size === 0 || colors.has(card.colorGroup)) &&
      (manaValues.size === 0 || manaValues.has(Math.min(card.mv, 6))) &&
      (types.size === 0 || types.has(card.type)),
  );
  const groups = COLOR_GROUPS.map((group) => ({
    ...group,
    cards: visible
      .filter((card) => card.colorGroup === group.key)
      .sort((a, b) => a.mv - b.mv || a.nameEn.localeCompare(b.nameEn)),
  })).filter((group) => group.cards.length > 0);
  const presentTypes = TYPES.filter((type) => cards.some((card) => card.type === type.key));

  return (
    <div>
      <div className="filters">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={searchLabel}
          aria-label={searchLabel}
        />
        <div className="chips">
          {COLOR_GROUPS.map((group) => (
            <button key={group.key} type="button" className="chip" aria-pressed={colors.has(group.key)} onClick={() => setColors(toggled(colors, group.key))}>
              {ja ? group.ja : group.en}
            </button>
          ))}
        </div>
        <div className="chips">
          {MANA_VALUES.map((value) => (
            <button key={value} type="button" className="chip" aria-pressed={manaValues.has(value)} onClick={() => setManaValues(toggled(manaValues, value))}>
              {value === 6 ? '6+' : value}
            </button>
          ))}
        </div>
        <div className="chips">
          {presentTypes.map((type) => (
            <button key={type.key} type="button" className="chip" aria-pressed={types.has(type.key)} onClick={() => setTypes(toggled(types, type.key))}>
              {ja ? type.ja : type.en}
            </button>
          ))}
        </div>
        <div className="chips" role="group" aria-label={ja ? '表示' : 'View'}>
          <button type="button" className="chip" aria-pressed={view === 'images'} onClick={() => chooseView('images')}>
            {ja ? '画像' : 'Images'}
          </button>
          <button type="button" className="chip" aria-pressed={view === 'list'} onClick={() => chooseView('list')}>
            {ja ? 'リスト' : 'List'}
          </button>
        </div>
        <p className="count">{ja ? `${visible.length}枚` : `${visible.length} cards`}</p>
      </div>
      {view === 'list' && <CardList cards={visible} lang={lang} />}
      {view === 'images' && groups.map((group) => (
        <section key={group.key}>
          <h2>{ja ? group.ja : group.en}</h2>
          <div className="grid">
            {group.cards.map((card) => (
              <button key={card.index} type="button" data-card={card.index}>
                <img loading="lazy" src={cardSmall(card, lang)} alt={cardName(card, lang)} />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
