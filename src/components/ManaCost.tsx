import { symbolUrl } from '../lib/cards';

/** Mana symbols as Scryfall icons; '//' (between faces) as text. */
export default function ManaCost({ symbols }: { symbols: string[] }) {
  if (symbols.length === 0) return null;
  return (
    <span className="mana">
      {symbols.map((symbol, at) =>
        symbol === '//' ? (
          <span key={at} className="mana-split">//</span>
        ) : (
          <img key={at} className="ms" src={symbolUrl(symbol)} alt={`{${symbol}}`} />
        ),
      )}
    </span>
  );
}
