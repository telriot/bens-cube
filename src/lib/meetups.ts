import config from '../data/meetups.json';
import type { Lang } from './cards';

/**
 * Cube meetups: players ask for a weekend day with a start hour, or join someone else's request.
 * Everything goes through Ben's Apps Script web app (apps-script/Code.js), which keeps the rows
 * in his Sheet; he approves on this page in owner mode. The script can't send email, so each
 * request, join and cancel is also posted to his old Google Form, whose response emails tell him.
 */
/** PUBLIC_API points the pages at the local stand-in (apps-script/dev-server.mjs). */
export const CONFIG = { ...config, api: import.meta.env.PUBLIC_API ?? config.api };
export const FIRST_HOUR = 14;
export const LAST_HOUR = 18;
/** How far ahead requests can go. */
export const WEEKS = 6;
/** Where meetups are unless a request names another place (`place` empty). */
export const USUAL_PLACE = 'Big Red Miyazaki';
export const PLACE_MAX = 40;

export type Status = 'pending' | 'ok' | 'declined';

export interface Meetup {
  id: string;
  date: string;
  from: number;
  /** '' for the usual place. */
  place: string;
  status: Status;
  names: string[];
  /** The request's id, then each join's. */
  ids: string[];
  /** Shown before Google confirms it (see predict). */
  sending?: boolean;
}

export type Action =
  | { action: 'request'; date: string; from: number; name: string; place: string }
  | { action: 'join'; id: string; name: string }
  | { action: 'cancel'; id: string; key: string }
  | { action: 'approve' | 'decline' | 'remove'; id: string; admin: string };

export interface Reply {
  ok: boolean;
  id?: string;
  key?: string;
  error?: string;
  /** The list after the change (also after a refused one). */
  meetups?: Meetup[];
}

export async function fetchMeetups(): Promise<Meetup[]> {
  const response = await fetch(CONFIG.api, { cache: 'no-store' });
  if (!response.ok) throw new Error(String(response.status));
  return ((await response.json()) as { meetups: Meetup[] }).meetups;
}

/** Sent as text/plain so the browser makes no CORS preflight (Apps Script can't answer one). */
export async function post(body: Action): Promise<Reply> {
  const response = await fetch(CONFIG.api, { method: 'POST', body: JSON.stringify(body) });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as Reply;
}

/** What Ben's alert says: who did what, for which meetup, and whose request it is (`with`; for a request, the place asked for). */
export interface Note {
  what: 'request' | 'join' | 'cancel' | 'leave';
  date: string;
  from: number;
  name: string;
  with?: string;
}

/** Posts a Note to Ben's Google Form (no-cors: the reply can't be read, and a failure only loses the email). */
export function alertBen(note: Note): Promise<unknown> {
  const fields = CONFIG.fields;
  const body = new URLSearchParams({
    [fields.what]: note.what,
    [fields.date]: note.date,
    [fields.from]: String(note.from),
    [fields.name]: note.name,
    [fields.with]: note.with ?? '',
  });
  return fetch(CONFIG.form, { method: 'POST', mode: 'no-cors', body }).catch(() => undefined);
}

/** Id of an entry the page shows before Google has given it one. */
export const SENDING = 'sending';

/**
 * The list as it will look once `action` goes through, shown at once while Google takes its
 * second or two; the reply's own list then replaces it. Changed meetups are marked `sending`.
 */
export function predict(list: Meetup[], action: Action): Meetup[] {
  const touch = (id: string, change: (meetup: Meetup) => Meetup | null) =>
    list.flatMap((meetup) => {
      if (meetup.id !== id) return [meetup];
      const changed = change(meetup);
      return changed ? [{ ...changed, sending: true }] : [];
    });
  switch (action.action) {
    case 'request': {
      const added: Meetup = {
        id: SENDING, date: action.date, from: action.from, place: action.place, status: 'pending', names: [action.name], ids: [SENDING], sending: true,
      };
      return [...list, added].sort((a, b) => a.date.localeCompare(b.date) || a.from - b.from);
    }
    case 'join':
      return touch(action.id, (meetup) => ({ ...meetup, names: [...meetup.names, action.name], ids: [...meetup.ids, SENDING] }));
    case 'cancel': {
      const meetup = list.find((item) => item.ids.includes(action.id));
      if (!meetup) return list;
      if (meetup.id === action.id) return touch(action.id, () => null);
      const at = meetup.ids.indexOf(action.id);
      return touch(meetup.id, (item) => ({
        ...item,
        names: item.names.filter((_, i) => i !== at),
        ids: item.ids.filter((_, i) => i !== at),
      }));
    }
    case 'approve':
      return touch(action.id, (meetup) => ({ ...meetup, status: 'ok' }));
    case 'decline':
      return touch(action.id, (meetup) => ({ ...meetup, status: 'declined' }));
    case 'remove':
      return touch(action.id, () => null);
  }
}

const CACHE_KEY = 'meetupList';
/** Another page fetches the list at most this often for the meetups page. */
const PREFETCH_EVERY = 60 * 1000;

/** The last list seen on this phone, from today on, so the meetups page can show it at once. */
export function cachedMeetups(today: string): { at: number; meetups: Meetup[] } | null {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    if (!cached?.meetups) return null;
    return { at: cached.at, meetups: (cached.meetups as Meetup[]).filter((meetup) => meetup.date >= today && !meetup.sending) };
  } catch {
    return null;
  }
}

export function cacheMeetups(meetups: Meetup[]) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), meetups }));
  } catch {
    // storage unavailable: the page just loads it
  }
}

/** Run on the other pages: Google takes ~2 s to send the list, so fetch it before the player opens the meetups page. */
export async function prefetchMeetups() {
  if (!isConfigured() || location.pathname.includes('/meetups/')) return;
  const cached = cachedMeetups(todayInJapan());
  if (cached && Date.now() - cached.at < PREFETCH_EVERY) return;
  try {
    cacheMeetups(await fetchMeetups());
  } catch {
    // offline: the meetups page tries again
  }
}

export function isConfigured(): boolean {
  return Boolean(CONFIG.api);
}

/** Today's date in Japan as YYYY-MM-DD. */
export function todayInJapan(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(now);
}

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const isWeekend = (iso: string) => [0, 6].includes(toDate(iso).getUTCDay());

/** Saturdays and Sundays from today for the next WEEKS weeks. */
export function weekendDays(today: string): string[] {
  const days: string[] = [];
  for (let i = 0; i < WEEKS * 7; i++) {
    const day = toDate(today);
    day.setUTCDate(day.getUTCDate() + i);
    const iso = day.toISOString().slice(0, 10);
    if (isWeekend(iso)) days.push(iso);
  }
  return days;
}

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "3/7(土)" or "Sat 7 Mar". */
export function dateLabel(iso: string, lang: Lang): string {
  const day = toDate(iso);
  const [month, date, weekday] = [day.getUTCMonth(), day.getUTCDate(), day.getUTCDay()];
  return lang === 'ja' ? `${month + 1}/${date}(${WEEKDAYS_JA[weekday]})` : `${WEEKDAYS_EN[weekday]} ${date} ${MONTHS_EN[month]}`;
}

/** "14:00〜" or "from 14:00". */
export const timeLabel = (from: number, lang: Lang) => (lang === 'ja' ? `${from}:00〜` : `from ${from}:00`);
