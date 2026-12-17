import { useEffect, useState } from 'react';
import CardList from './CardList';
import { cardName, cardSmall, cards, COLOR_GROUPS, matches, symbolUrl, TYPES } from '../lib/cards';
import { useLang } from '../lib/lang';

const MANA_VALUES = [0, 1, 2, 3, 4, 5, 6]; // 6 = 6 or more
const COLOR_SYMBOLS: Record<string, string> = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' };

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
  useEffect(() => {
    setView(savedView());
    // The home page search sends ?q=
    const q = new URLSearchParams(location.search).get('q');
    if (q) setQuery(q);
  }, []);
  const chooseView = (next: View) => {
    setView(next);
    try {
      localStorage.setItem('cardView', next);
    } catch {
      // storage unavailable: the choice just isn't remembered
    }
  };
  const filtered = query.trim() !== '' || colors.size + manaValues.size + types.size > 0;
  const clear = () => {
    setQuery('');
    setColors(new Set());
    setManaValues(new Set());
    setTypes(new Set());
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
        <div className="search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchLabel}
            aria-label={searchLabel}
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </div>
        <div className="chips scroll" role="group" aria-label={ja ? '色' : 'Colour'}>
          {COLOR_GROUPS.map((group) => {
            const symbol = COLOR_SYMBOLS[group.key];
            return (
              <button
                key={group.key}
                type="button"
                className={symbol ? 'chip icon' : 'chip'}
                aria-pressed={colors.has(group.key)}
                aria-label={ja ? group.ja : group.en}
                title={ja ? group.ja : group.en}
                onClick={() => setColors(toggled(colors, group.key))}
              >
                {symbol ? <img className="ms" src={symbolUrl(symbol)} alt="" /> : ja ? group.ja : group.en}
              </button>
            );
          })}
        </div>
        <div className="chips scroll" role="group" aria-label={ja ? 'マナ総量' : 'Mana value'}>
          <span className="chips-label" aria-hidden="true">{ja ? 'マナ' : 'MV'}</span>
          {MANA_VALUES.map((value) => (
            <button key={value} type="button" className="chip num" aria-pressed={manaValues.has(value)} onClick={() => setManaValues(toggled(manaValues, value))}>
              {value === 6 ? '6+' : value}
            </button>
          ))}
        </div>
        <div className="chips scroll" role="group" aria-label={ja ? 'タイプ' : 'Type'}>
          {presentTypes.map((type) => (
            <button key={type.key} type="button" className="chip" aria-pressed={types.has(type.key)} onClick={() => setTypes(toggled(types, type.key))}>
              {ja ? type.ja : type.en}
            </button>
          ))}
        </div>
        <div className="result-bar">
          <p className="count" aria-live="polite">{ja ? `${visible.length}枚` : `${visible.length} cards`}</p>
          {filtered && (
            <button type="button" className="clear" onClick={clear}>
              {ja ? 'クリア' : 'Clear'}
            </button>
          )}
          <div className="segmented" role="group" aria-label={ja ? '表示' : 'View'}>
            <button type="button" aria-pressed={view === 'images'} onClick={() => chooseView('images')}>
              {ja ? '画像' : 'Images'}
            </button>
            <button type="button" aria-pressed={view === 'list'} onClick={() => chooseView('list')}>
              {ja ? 'リスト' : 'List'}
            </button>
          </div>
        </div>
      </div>
      {visible.length === 0 && (
        <p className="empty">{ja ? '該当するカードはありません。' : 'No cards match.'}</p>
      )}
      {view === 'list' && <CardList cards={visible} lang={lang} />}
      {view === 'images' && groups.map((group) => (
        <section key={group.key} className={`group group-${group.key.toLowerCase()}`}>
          <h2 className="group-heading">
            {ja ? group.ja : group.en} <span className="count">{group.cards.length}</span>
          </h2>
          <div className="grid">
            {group.cards.map((card) => (
              <button key={card.index} type="button" data-card={card.index} aria-label={cardName(card, lang)}>
                <img loading="lazy" decoding="async" src={cardSmall(card, lang)} alt="" />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
