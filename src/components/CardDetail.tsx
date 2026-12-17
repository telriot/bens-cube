import { useEffect, useRef, useState } from 'react';
import ManaCost from './ManaCost';
import { byIndex, PAIRS, symbolUrl, type Card } from '../lib/cards';
import { useLang } from '../lib/lang';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Cards on the page in reading order, each once, skipping hidden ones (the other language). */
function pageSequence(): number[] {
  const seen = new Set<number>();
  for (const element of document.querySelectorAll<HTMLElement>('main [data-card]')) {
    if (element.offsetParent === null) continue;
    seen.add(Number(element.dataset.card));
  }
  return [...seen];
}

function preload(card: Card | undefined) {
  for (const src of [...(card?.imagesJa ?? []), ...(card?.imagesEn ?? [])]) new Image().src = src;
}

export default function CardDetail() {
  const lang = useLang();
  const [card, setCard] = useState<Card | null>(null);
  const [imageLang, setImageLang] = useState<'ja' | 'en'>('ja');

  const pushed = useRef(false);
  const returnFocus = useRef<Element | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const sequence = useRef<number[]>([]);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const isOpen = card !== null;

  const show = (found: Card) => {
    if (pushed.current) {
      history.replaceState({ card: found.index }, '');
    } else {
      returnFocus.current = document.activeElement;
      history.pushState({ card: found.index }, '');
      pushed.current = true;
    }
    setCard(found);
  };

  // Close by ×, backdrop or Escape: drop the history entry; popstate then closes the dialog.
  const close = () => {
    if (pushed.current) {
      pushed.current = false;
      history.back();
    }
    setCard(null);
  };

  const step = (by: number) => {
    setCard((current) => {
      if (!current) return current;
      const list = sequence.current;
      const at = list.indexOf(current.index);
      const next = at < 0 ? undefined : byIndex.get(list[(at + by + list.length) % list.length]);
      if (!next) return current;
      history.replaceState({ card: next.index }, '');
      return next;
    });
  };

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = (event.target as Element | null)?.closest?.('[data-card]');
      const found = target ? byIndex.get(Number(target.getAttribute('data-card'))) : undefined;
      if (found) {
        event.preventDefault();
        if (!pushed.current) sequence.current = pageSequence();
        show(found);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (!pushed.current) return;
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowRight') step(1);
      if (event.key === 'ArrowLeft') step(-1);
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

  // Each card opens on the page language's images; neighbours load in the background.
  useEffect(() => {
    if (!card) return;
    setImageLang(lang === 'ja' && card.imagesJa.length > 0 ? 'ja' : 'en');
    const list = sequence.current;
    const at = list.indexOf(card.index);
    if (at >= 0 && list.length > 1) {
      preload(byIndex.get(list[(at + 1) % list.length]));
      preload(byIndex.get(list[(at - 1 + list.length) % list.length]));
    }
    document.querySelector('.sheet-body')?.scrollTo(0, 0);
  }, [card, lang]);

  if (!card) return null;
  const ja = lang === 'ja';
  const hasJa = card.imagesJa.length > 0;
  const images = imageLang === 'ja' && hasJa ? card.imagesJa : card.imagesEn;
  const name = ja ? card.nameJa ?? card.nameEn : card.nameEn;
  const otherName = ja ? (card.nameJa ? card.nameEn : null) : card.nameJa;
  const list = sequence.current;
  const position = list.indexOf(card.index);
  const canStep = position >= 0 && list.length > 1;

  const onTouchStart = (event: React.TouchEvent) => {
    const touch = event.touches[0];
    touchStart.current = { x: touch.clientX, y: touch.clientY };
  };
  const onTouchEnd = (event: React.TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || !canStep) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
  };

  return (
    <div className="overlay" onClick={close}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="card-detail-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-bar">
          {canStep ? (
            <div className="stepper">
              <button type="button" onClick={() => step(-1)} aria-label={ja ? '前のカード' : 'Previous card'}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
              </button>
              <span className="position">{position + 1} / {list.length}</span>
              <button type="button" onClick={() => step(1)} aria-label={ja ? '次のカード' : 'Next card'}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
              </button>
            </div>
          ) : (
            <span />
          )}
          <button type="button" className="close" ref={closeButton} aria-label={ja ? '閉じる' : 'Close'} onClick={close}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="sheet-body">
          <div className="sheet-images" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
            {hasJa && (
              <div className="segmented small" role="group" aria-label={ja ? '画像の言語' : 'Image language'}>
                <button type="button" aria-pressed={imageLang === 'ja'} onClick={() => setImageLang('ja')}>日本語</button>
                <button type="button" aria-pressed={imageLang === 'en'} onClick={() => setImageLang('en')}>English</button>
              </div>
            )}
            <div className={images.length > 1 ? 'faces two' : 'faces'}>
              {images.map((src) => (
                <img key={src} src={src} alt={imageLang === 'ja' ? card.nameJa ?? card.nameEn : card.nameEn} />
              ))}
            </div>
            {!hasJa && <p className="badge">{ja ? '日本語版なし（英語のみ）' : 'No Japanese printing (English only)'}</p>}
          </div>
          <div className="sheet-info">
            <h2 id="card-detail-title">{name}</h2>
            {otherName && <p className="other-name">{otherName}</p>}
            <ManaCost symbols={card.manaCost} />
            <p className="type">{ja ? card.typeJa ?? card.typeEn : card.typeEn}</p>
            <p className="text">{ja ? card.textJa ?? card.textEn : card.textEn}</p>
            {card.pairs.length > 0 && (
              <div className="pairs">
                <p className="pairs-label">{ja ? 'このカードが活躍する組み合わせ' : 'Colour pairs that use this card'}</p>
                <div className="pair-links">
                  {card.pairs.map((key) => {
                    const pair = PAIRS.find((p) => p.key === key);
                    return (
                      <a
                        key={key}
                        className="pair-link"
                        href={`${base}/primer/#pair-${key.toLowerCase()}`}
                        onClick={() => {
                          // Let the link navigate (also within the primer page) with the dialog closed.
                          pushed.current = false;
                          setCard(null);
                        }}
                      >
                        {[...key].map((symbol) => (
                          <img key={symbol} className="ms" src={symbolUrl(symbol)} alt="" />
                        ))}
                        {pair ? (ja ? pair.ja : pair.en) : key}
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
