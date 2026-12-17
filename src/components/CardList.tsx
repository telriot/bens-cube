import ManaCost from './ManaCost';
import { cardName, COLOR_GROUPS, type Card, type Lang } from '../lib/cards';

/** Name list view: colour group → mana value (6 = 6 or more) → cards by name. */
export default function CardList({ cards, lang }: { cards: Card[]; lang: Lang }) {
  const ja = lang === 'ja';
  const groups = COLOR_GROUPS.map((group) => {
    const inGroup = cards.filter((card) => card.colorGroup === group.key);
    const values = [...new Set(inGroup.map((card) => Math.min(card.mv, 6)))].sort((a, b) => a - b);
    return {
      ...group,
      count: inGroup.length,
      byValue: values.map((value) => ({
        value,
        cards: inGroup
          .filter((card) => Math.min(card.mv, 6) === value)
          .sort((a, b) => a.nameEn.localeCompare(b.nameEn)),
      })),
    };
  }).filter((group) => group.count > 0);

  return (
    <div className="list-view">
      {groups.map((group) => (
        <section key={group.key} className={`group group-${group.key.toLowerCase()}`}>
          <h2 className="group-heading">
            {ja ? group.ja : group.en} <span className="count">{group.count}</span>
          </h2>
          {group.byValue.map(({ value, cards: valueCards }) => (
            <div key={value}>
              <h3>{ja ? `マナ総量 ${value === 6 ? '6+' : value}` : `MV ${value === 6 ? '6+' : value}`}</h3>
              <ul>
                {valueCards.map((card) => (
                  <li key={card.index}>
                    <button type="button" data-card={card.index}>
                      <span className="names">
                        <span>{cardName(card, lang)}</span>
                        {ja && card.nameJa && <small>{card.nameEn}</small>}
                      </span>
                      <ManaCost symbols={card.manaCost} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
