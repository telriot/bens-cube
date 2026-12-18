import config from '../data/meetups.json';
import type { Lang } from './cards';

/**
 * Cube meetups: players ask for a weekend afternoon or join someone else's request.
 * Requests go to a Google Form (one row each in its Sheet); the page reads the Sheet back as
 * published CSV. Form questions, all short answer: id, date, from (start hour), name, joins (the id
 * of the request joined; empty for a new request); the form's old "to" question is left unused. The owner confirms a request by typing OK in a
 * "status" column added after them in the Sheet.
 */
export const CONFIG = config;
export const FIRST_HOUR = 14;
export const LAST_HOUR = 18;
/** How far ahead requests can go. */
export const WEEKS = 6;

export interface Entry {
  id: string;
  date: string;
  from: number;
  name: string;
  joins: string;
}

export interface Meetup {
  id: string;
  date: string;
  from: number;
  names: string[];
  confirmed: boolean;
}

export function isConfigured(): boolean {
  return Boolean(CONFIG.form && CONFIG.sheet && Object.values(CONFIG.fields).every(Boolean));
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

/** Start hours run from FIRST_HOUR to LAST_HOUR, both included. */
export function validStart(from: number): boolean {
  return Number.isInteger(from) && FIRST_HOUR <= from && from <= LAST_HOUR;
}

/** RFC 4180 CSV, as Google Sheets publishes it. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Sheet rows (header first, columns found by name) → entries plus the ids the owner confirmed. */
export function readSheet(csv: string): { entries: Entry[]; confirmed: Set<string> } {
  const [header = [], ...rows] = parseCsv(csv);
  const column = (name: string) => header.findIndex((title) => title.trim().toLowerCase() === name);
  const at = Object.fromEntries(['id', 'date', 'from', 'name', 'joins', 'status'].map((name) => [name, column(name)]));
  const cell = (row: string[], name: string) => (at[name] < 0 ? '' : (row[at[name]] ?? '').trim());
  const entries: Entry[] = [];
  const confirmed = new Set<string>();
  for (const row of rows) {
    const entry = {
      id: cell(row, 'id'),
      date: cell(row, 'date'),
      from: Number(cell(row, 'from')),
      name: cell(row, 'name'),
      joins: cell(row, 'joins'),
    };
    if (!entry.id || !entry.name) continue;
    entries.push(entry);
    if (cell(row, 'status').toUpperCase() === 'OK') confirmed.add(entry.id);
  }
  return { entries, confirmed };
}

/** Requests from today on, with the names of everyone who joined, earliest first. */
export function meetups(entries: Entry[], confirmed: Set<string>, today: string): Meetup[] {
  const byId = new Map<string, Meetup>();
  for (const entry of entries) {
    if (entry.joins || byId.has(entry.id)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || entry.date < today || !isWeekend(entry.date)) continue;
    if (!validStart(entry.from)) continue;
    const { id, date, from, name } = entry;
    byId.set(id, { id, date, from, names: [name], confirmed: confirmed.has(id) });
  }
  for (const entry of entries) {
    const meetup = byId.get(entry.joins);
    if (meetup && !meetup.names.includes(entry.name)) meetup.names.push(entry.name);
  }
  return [...byId.values()].sort((a, b) => a.date.localeCompare(b.date) || a.from - b.from);
}

/** The Google Form's POST body for an entry. */
export function formBody(entry: Entry): URLSearchParams {
  const body = new URLSearchParams();
  for (const [key, field] of Object.entries(CONFIG.fields)) {
    body.set(field, String(entry[key as keyof Entry]));
  }
  return body;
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
