import { useEffect, useState, type FormEvent } from 'react';
import { useLang } from '../lib/lang';
import {
  CONFIG, dateLabel, FIRST_HOUR, formBody, isConfigured, LAST_HOUR, meetups, readSheet, timeLabel,
  todayInJapan, weekendDays, type Entry,
} from '../lib/meetups';

const NAME_KEY = 'meetupName';
const PENDING_KEY = 'meetupPending';
/** Sent entries show from local storage until the published sheet has them (it lags ~5 minutes). */
const PENDING_FOR = 30 * 60 * 1000;
const STARTS = Array.from({ length: LAST_HOUR - FIRST_HOUR }, (_, i) => FIRST_HOUR + i);
const ENDS = STARTS.map((hour) => hour + 1);

interface Pending {
  entry: Entry;
  sent: number;
}

function load<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : (JSON.parse(value) as T);
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable: the page just forgets
  }
}

async function send(entry: Entry) {
  // Google Forms sends no CORS headers: the reply can't be read, only a network failure seen.
  await fetch(CONFIG.form, { method: 'POST', mode: 'no-cors', body: formBody(entry) });
}

export default function Meetups() {
  const lang = useLang();
  const ja = lang === 'ja';
  const today = todayInJapan();
  const days = weekendDays(today);

  const [sheet, setSheet] = useState<ReturnType<typeof readSheet> | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [name, setName] = useState('');
  const [date, setDate] = useState(days[0]);
  const [from, setFrom] = useState(FIRST_HOUR);
  const [to, setTo] = useState(LAST_HOUR);
  const [joining, setJoining] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; ja: string; en: string } | null>(null);

  const refresh = async () => {
    try {
      const response = await fetch(CONFIG.sheet, { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      setSheet(readSheet(await response.text()));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };

  useEffect(() => {
    setName(load(NAME_KEY, ''));
    setPending(load<Pending[]>(PENDING_KEY, []).filter((item) => Date.now() - item.sent < PENDING_FOR));
    if (!isConfigured()) return;
    refresh();
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  if (!isConfigured()) {
    return <p className="empty">{ja ? '準備中です。' : 'Coming soon.'}</p>;
  }

  const seen = new Set(sheet?.entries.map((entry) => entry.id));
  const waiting = pending.filter((item) => !seen.has(item.entry.id));
  const list = meetups([...(sheet?.entries ?? []), ...waiting.map((item) => item.entry)], sheet?.confirmed ?? new Set(), today);
  const sameDay = list.filter((meetup) => meetup.date === date);

  const submit = async (entry: Entry, sent: { ja: string; en: string }) => {
    setSending(true);
    setNotice(null);
    try {
      await send(entry);
      const next = [...waiting, { entry, sent: Date.now() }];
      setPending(next);
      save(PENDING_KEY, next);
      save(NAME_KEY, entry.name);
      setJoining(null);
      setNotice({ ok: true, ...sent });
    } catch {
      setNotice({ ok: false, ja: '送信できませんでした。電波を確認して、もう一度お試しください。', en: "Couldn't send. Check your connection and try again." });
    } finally {
      setSending(false);
    }
  };

  const join = (event: FormEvent, id: string) => {
    event.preventDefault();
    const meetup = list.find((item) => item.id === id);
    const nickname = name.trim();
    if (!meetup || !nickname) return;
    if (meetup.names.includes(nickname)) {
      setNotice({ ok: false, ja: `${nickname}さんはすでに参加しています。`, en: `${nickname} is already in.` });
      return;
    }
    const { date: day, from: start, to: end } = meetup;
    submit(
      { id: crypto.randomUUID(), date: day, from: start, to: end, name: nickname, joins: id },
      { ja: '参加しました。ほかの人には数分後に表示されます。', en: "You're in. Others will see it within a few minutes." },
    );
  };

  const request = (event: FormEvent) => {
    event.preventDefault();
    const nickname = name.trim();
    if (!nickname) return;
    submit(
      { id: crypto.randomUUID(), date, from, to, name: nickname, joins: '' },
      { ja: '募集しました。ほかの人には数分後に表示されます。', en: 'Request sent. Others will see it within a few minutes.' },
    );
  };

  const chooseFrom = (hour: number) => {
    setFrom(hour);
    if (to <= hour) setTo(hour + 1);
  };

  const nameInput = (id: string) => (
    <input
      id={id}
      className="text-input"
      value={name}
      onChange={(event) => setName(event.target.value)}
      maxLength={20}
      required
      autoComplete="nickname"
      enterKeyHint="send"
      placeholder={ja ? 'ニックネーム' : 'Nickname'}
      aria-label={ja ? 'ニックネーム' : 'Nickname'}
    />
  );

  return (
    <div className="meetups">
      {notice && (
        <p className={notice.ok ? 'notice ok' : 'notice'} role="status">
          {ja ? notice.ja : notice.en}
        </p>
      )}

      <h2>{ja ? '募集中' : 'Open requests'}</h2>
      {!sheet && !failed && <p className="count">{ja ? '読み込み中…' : 'Loading…'}</p>}
      {failed && (
        <p className="count">
          {ja ? '読み込めませんでした。' : "Couldn't load the list."}{' '}
          <button type="button" className="clear" onClick={refresh}>{ja ? '再読み込み' : 'Retry'}</button>
        </p>
      )}
      {sheet && list.length === 0 && (
        <p className="count">{ja ? 'まだ募集はありません。下から最初の募集をどうぞ。' : 'No requests yet. Be the first, below.'}</p>
      )}
      <ul className="meetup-list">
        {list.map((meetup) => (
          <li key={meetup.id} className="meetup">
            <div className="meetup-head">
              <strong>{dateLabel(meetup.date, lang)}</strong>
              <span className="meetup-time">{timeLabel(meetup.from, meetup.to)}</span>
              <span className={meetup.confirmed ? 'meta-chip hot' : 'meta-chip'}>
                {meetup.confirmed ? (ja ? '確定' : 'Confirmed') : (ja ? '募集中' : 'Open')}
              </span>
            </div>
            <p className="meetup-names">
              <span className="count">{ja ? `${meetup.names.length}人` : `${meetup.names.length} in`}</span>
              {meetup.names.join(' · ')}
            </p>
            {joining === meetup.id ? (
              <form className="inline-form" onSubmit={(event) => join(event, meetup.id)}>
                {nameInput(`join-${meetup.id}`)}
                <button type="submit" className="primary-button" disabled={sending}>{ja ? '参加' : 'Join'}</button>
              </form>
            ) : (
              <button type="button" className="chip" onClick={() => { setJoining(meetup.id); setNotice(null); }}>
                {ja ? '参加する' : 'Join'}
              </button>
            )}
          </li>
        ))}
      </ul>

      <h2>{ja ? '新しく募集' : 'New request'}</h2>
      <form className="mode request-form" onSubmit={request}>
        <p className="chips-label">{ja ? '日にち（土日）' : 'Day (weekends)'}</p>
        <div className="chips scroll">
          {days.map((day) => (
            <button key={day} type="button" className="chip" aria-pressed={day === date} onClick={() => setDate(day)}>
              {dateLabel(day, lang)}
            </button>
          ))}
        </div>
        {sameDay.length > 0 && (
          <p className="hint">
            {ja ? 'この日はすでに募集があります。上から参加できます：' : 'This day already has a request you can join above: '}
            {sameDay.map((meetup) => `${timeLabel(meetup.from, meetup.to)} ${meetup.names.join('・')}`).join(', ')}
          </p>
        )}
        <p className="chips-label">{ja ? '開始' : 'From'}</p>
        <div className="chips">
          {STARTS.map((hour) => (
            <button key={hour} type="button" className="chip num" aria-pressed={hour === from} onClick={() => chooseFrom(hour)}>
              {hour}:00
            </button>
          ))}
        </div>
        <p className="chips-label">{ja ? '終了' : 'Until'}</p>
        <div className="chips">
          {ENDS.map((hour) => (
            <button key={hour} type="button" className="chip num" aria-pressed={hour === to} disabled={hour <= from} onClick={() => setTo(hour)}>
              {hour}:00
            </button>
          ))}
        </div>
        <label className="chips-label" htmlFor="request-name">{ja ? 'ニックネーム（サイトに表示されます）' : 'Nickname (shown on this page)'}</label>
        <div className="inline-form">
          {nameInput('request-name')}
          <button type="submit" className="primary-button" disabled={sending}>{ja ? '募集する' : 'Send'}</button>
        </div>
      </form>
    </div>
  );
}
