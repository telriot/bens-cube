import { useEffect, useState } from 'react';
import type { Lang } from './cards';

export function currentLang(): Lang {
  return document.documentElement.dataset.lang === 'en' ? 'en' : 'ja';
}

/** The page language; follows the header switch (which fires `langchange` on document). */
export function useLang(): Lang {
  const [lang, setLang] = useState<Lang>('ja');
  useEffect(() => {
    const update = () => setLang(currentLang());
    update();
    document.addEventListener('langchange', update);
    return () => document.removeEventListener('langchange', update);
  }, []);
  return lang;
}
