import config from '../data/meetups.json';
import type { Lang } from './cards';

/**
 * Cube meetups: players ask for a weekend day with a start hour, or join someone else's request.
 * Everything goes through Ben's Apps Script web app (apps-script/Code.js), which keeps the rows
 * in his Sheet; he approves on this page in owner mode. The script can't send email, so each
 * request, join and cancel is also posted to his old Google Form, whose response emails tell him.
 */
export const CONFIG = config;
export const FIRST_HOUR = 14;
export const LAST_HOUR = 18;
/** How far ahead requests can go. */
export const WEEKS = 6;

export type Status = 'pending' | 'ok' | 'declined';

export interface Meetup {
  id: string;
  date: string;
  from: number;
  status: Status;
  names: string[];
  /** The request's id, then each join's. */
  ids: string[];
}

export type Action =
  | { action: 'request'; date: string; from: number; name: string }
  | { action: 'join'; id: string; name: string }
  | { action: 'cancel'; id: string; key: string }
  | { action: 'approve' | 'decline' | 'remove'; id: string; admin: string };

export interface Reply {
  ok: boolean;
  id?: string;
  key?: string;
  error?: string;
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

/** What Ben's alert says: who did what, for which meetup, and whose request it is (`with`). */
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
