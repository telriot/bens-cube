import { useEffect, useRef, useState } from 'react';
import { cardName, PAIRS, symbolUrl, type Card, type Lang } from '../lib/cards';
import { BASICS, deckAt, decks, ROLES, type Deck } from '../lib/decks';
import { useLang } from '../lib/lang';

function CardBar({ card, lang }: { card: Card; lang: Lang }) {
  return (
    <li className={`deck-card group-${card.colorGroup.toLowerCase()}`}>
      <button type="button" data-card={card.index}>{cardName(card, lang)}</button>
    </li>
  );
}

function Count({ n, ja }: { n: number; ja: boolean }) {
  return <span className="count">{ja ? `${n}枚` : n === 1 ? '1 card' : `${n} cards`}</span>;
}

export default function Decks() {
  const lang = useLang();
  const ja = lang === 'ja';
  const [deck, setDeck] = useState<Deck>(decks[0]);
  useEffect(() => {
    const read = () => setDeck((current) => deckAt(location.hash) ?? current);
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  // On phones the pairs scroll sideways: keep the chosen one in view.
  const pairRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = pairRow.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && chip) row.scrollLeft = chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  }, [deck, lang]);
  const choose = (next: Deck) => {
    setDeck(next);
    history.replaceState(history.state, '', `#${next.slug}`);
  };
  const pair = PAIRS.find((p) => p.key === deck.pair)!;

  return (
    <div className="decks">
      <div className="chips scroll" ref={pairRow} role="group" aria-label={ja ? '2色の組み合わせ' : 'Colour pair'}>
        {PAIRS.map((p) => (
          <button key={p.key} type="button" className="chip pair-chip" aria-pressed={p.key === deck.pair} onClick={() => choose(deckAt(p.key)!)}>
            <span className="pair-icons">
              {[...p.key].map((symbol) => <img key={symbol} className="ms" src={symbolUrl(symbol)} alt="" />)}
            </span>
            {ja ? p.ja : p.en}
          </button>
        ))}
      </div>
      <div className="segmented deck-plans" role="group" aria-label={ja ? 'デッキのプラン' : 'Deck plan'}>
        {decks.filter((d) => d.pair === deck.pair).map((d) => (
          <button key={d.slug} type="button" aria-pressed={d === deck} onClick={() => choose(d)}>{ja ? d.plan.ja : d.plan.en}</button>
        ))}
      </div>

      <h2>{ja ? `${pair.ja}：${deck.plan.ja}` : `${pair.en}: ${deck.plan.en}`}</h2>
      <p className="meta">
        <span className="meta-chip">{ja ? `土地 ${deck.landCount}` : `Lands ${deck.landCount}`}</span>
        {ROLES.filter((role) => deck.spells.has(role.key)).map((role) => (
          <span key={role.key} className="meta-chip">{ja ? role.ja : role.en} {deck.spells.get(role.key)!.length}</span>
        ))}
      </p>

      <div className="deck-columns">
        {deck.curve.map(({ value, cards }) => (
          <section key={value}>
            <h3>{ja ? `${value === 6 ? '6+' : value}マナ` : `${value === 6 ? '6+' : value} mana`} <Count n={cards.length} ja={ja} /></h3>
            <ul>{cards.map((card) => <CardBar key={card.index} card={card} lang={lang} />)}</ul>
          </section>
        ))}
        <section>
          <h3>{ja ? '土地' : 'Lands'} <Count n={deck.landCount} ja={ja} /></h3>
          <ul>
            {deck.lands.map((card) => <CardBar key={card.index} card={card} lang={lang} />)}
            {deck.basics.map(([name, count]) => (
              <li key={name} className="deck-card group-lands"><span>{ja ? BASICS[name] : name} ×{count}</span></li>
            ))}
          </ul>
        </section>
      </div>

      <h2>{ja ? '代わりの候補' : 'Backups'}</h2>
      <p className="deck-note">{ja ? '上のカードが取れなかったときは、同じ役割のこちらを。' : "If you don't get a card above, look for one of these with the same job."}</p>
      <dl className="backups">
        {ROLES.filter((role) => deck.backups.has(role.key)).map((role) => (
          <div key={role.key}>
            <dt>{ja ? role.ja : role.en}</dt>
            <dd>
              {deck.backups.get(role.key)!.map((card) => (
                <button key={card.index} type="button" className="chip" data-card={card.index}>{cardName(card, lang)}</button>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <p><a href={`${import.meta.env.BASE_URL.replace(/\/$/, '')}/primer/#pair-${deck.pair.toLowerCase()}`}>{ja ? `入門で${pair.ja}を見る` : `${pair.en} in the primer`}</a></p>
    </div>
  );
}
