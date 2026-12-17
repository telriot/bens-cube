import { useEffect, useRef, useState } from 'react';
import { byIndex, symbolUrl, type Card } from '../lib/cards';
import { useLang } from '../lib/lang';

export default function CardDetail() {
  const lang = useLang();
  const [card, setCard] = useState<Card | null>(null);

  const pushed = useRef(false);
  const returnFocus = useRef<Element | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const isOpen = card !== null;

  // Close by ×, backdrop or Escape: drop the history entry; popstate then closes the dialog.
  const close = () => {
    if (pushed.current) {
      pushed.current = false;
      history.back();
    }
    setCard(null);
  };

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = (event.target as Element | null)?.closest?.('[data-card]');
      const found = target ? byIndex.get(Number(target.getAttribute('data-card'))) : undefined;
      if (found) {
        event.preventDefault();
        if (pushed.current) {
          history.replaceState({ card: found.index }, '');
        } else {
          returnFocus.current = document.activeElement;
          history.pushState({ card: found.index }, '');
          pushed.current = true;
        }
        setCard(found);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && pushed.current) close();
    };
    const onPop = () => {
      pushed.current = false;
      setCard(null);
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('popstate', onPop);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('popstate', onPop);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    closeButton.current?.focus();
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
      (returnFocus.current as HTMLElement | null)?.focus?.();
      returnFocus.current = null;
    };
  }, [isOpen]);

  if (!card) return null;
  const faces = Math.max(card.imagesJa.length, card.imagesEn.length);
  const images: { src: string; caption: string }[] = [];
  for (let face = 0; face < faces; face++) {
    if (card.imagesJa[face]) images.push({ src: card.imagesJa[face], caption: '日本語' });
    if (card.imagesEn[face]) images.push({ src: card.imagesEn[face], caption: 'English' });
  }
  const ja = lang === 'ja';

  return (
    <div className="overlay" onClick={close}>
      <div className="detail" role="dialog" aria-modal="true" aria-labelledby="card-detail-title" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="close" ref={closeButton} aria-label={ja ? '閉じる' : 'Close'} onClick={close}>
          ×
        </button>
        <div className="detail-images">
          {images.map((image) => (
            <figure key={image.src}>
              <img src={image.src} alt={image.caption === '日本語' ? card.nameJa ?? card.nameEn : card.nameEn} />
              <figcaption>{image.caption}</figcaption>
            </figure>
          ))}
        </div>
        <h2 id="card-detail-title">{ja ? card.nameJa ?? card.nameEn : card.nameEn}</h2>
        {ja && card.nameJa && <p className="en-name">{card.nameEn}</p>}
        {!ja && card.nameJa && <p className="en-name">{card.nameJa}</p>}
        {card.imagesJa.length === 0 && <span className="badge">{ja ? '英語のみ' : 'English only'}</span>}
        <p className="type">{ja ? card.typeJa ?? card.typeEn : card.typeEn}</p>
        <p className="text">{ja ? card.textJa ?? card.textEn : card.textEn}</p>
        {card.pairs.length > 0 && (
          <p className="pairs">
            {card.pairs.map((pair) => (
              <span key={pair} className="pair">
                {[...pair].map((symbol) => (
                  <img key={symbol} className="ms" src={symbolUrl(symbol)} alt={`{${symbol}}`} />
                ))}
              </span>
            ))}
          </p>
        )}
      </div>
    </div>
  );
}
