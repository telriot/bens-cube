import { useEffect, useRef } from 'react';
import { useLang } from '../lib/lang';

export interface Notice {
  ok: boolean;
  ja: string;
  en: string;
}

/** How long it stays: an error a little longer, as it needs reading. */
const OK_FOR = 2000;
const ERROR_FOR = 5000;

/** The result of an action, at the bottom of the screen: goes by itself, or with its × button. */
export default function Toast({ notice, onClose }: { notice: Notice | null; onClose: () => void }) {
  const lang = useLang();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => close.current(), notice.ok ? OK_FOR : ERROR_FOR);
    return () => clearTimeout(timer);
  }, [notice]);

  if (!notice) return null;
  return (
    <div className={notice.ok ? 'toast ok' : 'toast'} role="status">
      <span>{notice[lang]}</span>
      <button type="button" aria-label={lang === 'ja' ? '閉じる' : 'Dismiss'} onClick={onClose}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
  );
}
