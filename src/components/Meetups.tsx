import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLang } from '../lib/lang';
import {
  alertBen, cachedMeetups, cacheMeetups, dateLabel, fetchMeetups, FIRST_HOUR, isConfigured, LAST_HOUR, PLACE_MAX, post, predict,
  timeLabel, todayInJapan, USUAL_PLACE, weekendDays,
  type Action, type Meetup, type Note, type Reply, type Status,
} from '../lib/meetups';

const NAME_KEY = 'meetupName';
/** Requests and joins sent from this browser, by entry id, with the key that cancels them. */
const MINE_KEY = 'meetupMine';
/** Ben's owner key, set by his owner link (#admin=…). */
const ADMIN_KEY = 'meetupAdmin';
/** A list fetched while a send was still on its way may lack it: forget entries only once older. */
const KEEP_NEW_FOR = 2 * 60 * 1000;
const STARTS = Array.from({ length: LAST_HOUR - FIRST_HOUR + 1 }, (_, i) => FIRST_HOUR + i);

interface Mine {
  key: string;
  sent: number;
}

interface Text {
  ja: string;
  en: string;
}

const STATUS: Record<Status, Text & { className: string }> = {
  pending: { ja: '承認待ち', en: 'Waiting for Ben', className: 'meta-chip' },
  ok: { ja: '確定', en: 'Confirmed', className: 'meta-chip hot' },
  declined: { ja: '見送り', en: 'Declined', className: 'meta-chip declined' },
};

const ERRORS: Record<string, Text> = {
  name: { ja: 'ニックネームを入れてください。', en: 'Enter a nickname.' },
  joined: { ja: 'その名前はすでに参加しています。', en: 'That name is already in.' },
  gone: { ja: 'この募集はもうありません。', en: 'That request is no longer open.' },
  date: { ja: 'その日は選べません。', en: "That day can't be picked." },
  full: { ja: 'いまは募集が多すぎます。しばらくしてからお試しください。', en: 'Too many open requests right now. Try again later.' },
  admin: { ja: 'オーナーリンクが無効です。', en: "The owner link isn't valid." },
  key: { ja: 'この端末からは取り消せません。', en: "This phone can't cancel that." },
  busy: { ja: '混み合っています。少し待ってからもう一度お試しください。', en: 'Busy right now. Wait a moment and try again.' },
};
const OFFLINE: Text = { ja: '送信できませんでした。電波を確認して、もう一度お試しください。', en: "Couldn't send. Check your connection and try again." };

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
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable: the page just forgets
  }
}

export default function Meetups() {
  const lang = useLang();
  const ja = lang === 'ja';
  const today = todayInJapan();
  const days = weekendDays(today);

  const [list, setList] = useState<Meetup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [mine, setMine] = useState<Record<string, Mine>>({});
  const [admin, setAdmin] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [date, setDate] = useState(days[0]);
  const [from, setFrom] = useState(FIRST_HOUR);
  const [place, setPlace] = useState('');
  const [joining, setJoining] = useState<string | null>(null);
  /** "action:id" of a cancel or remove waiting for its second tap. */
  const [confirming, setConfirming] = useState<string | null>(null);
  /** One change at a time: a tap while one is on its way is ignored. */
  const busy = useRef(false);
  const [notice, setNotice] = useState<(Text & { ok: boolean }) | null>(null);
  /** Apps Script answers in seconds: only the latest list request may set the list. */
  const latest = useRef(0);

  /** Shows a list from Google, keeps it for the next visit and forgets keys of entries gone from it. */
  const show = (meetups: Meetup[]) => {
    setList(meetups);
    setFailed(false);
    cacheMeetups(meetups);
    const live = new Set(meetups.flatMap((meetup) => meetup.ids));
    setMine((current) => {
      const kept = Object.fromEntries(
        Object.entries(current).filter(([id, entry]) => live.has(id) || Date.now() - entry.sent < KEEP_NEW_FOR),
      );
      save(MINE_KEY, kept);
      return kept;
    });
  };

  const refresh = async () => {
    const call = ++latest.current;
    try {
      const meetups = await fetchMeetups();
      if (call === latest.current) show(meetups);
    } catch {
      if (call === latest.current) setFailed(true);
    }
  };

  /**
   * Sends one action. The list changes at once (predict); Google's reply brings the real list, and
   * on success Ben's alert (`note`) and the `done` notice.
   */
  const send = async (body: Action, done: Text, note?: Note, onOk?: (reply: Reply) => void) => {
    if (busy.current) return;
    busy.current = true;
    const before = list;
    const call = ++latest.current; // a list fetched before this change must not overwrite it
    setNotice(null);
    setJoining(null);
    setConfirming(null);
    if (list) setList(predict(list, body));
    try {
      const reply = await post(body);
      if (reply.ok) {
        onOk?.(reply);
        if (note) alertBen(note);
        setNotice({ ok: true, ...done });
      } else {
        setNotice({ ok: false, ...(ERRORS[reply.error ?? ''] ?? OFFLINE) });
        if (reply.error === 'admin') {
          setAdmin(null);
          save(ADMIN_KEY, null);
        }
      }
      if (reply.meetups && call === latest.current) show(reply.meetups);
      else if (!reply.meetups) await refresh();
    } catch {
      if (call === latest.current) setList(before);
      setNotice({ ok: false, ...OFFLINE });
    } finally {
      busy.current = false;
    }
  };

  const remember = (reply: Reply, nickname: string) => {
    save(NAME_KEY, nickname);
    if (!reply.id || !reply.key) return;
    const entry = { key: reply.key, sent: Date.now() };
    setMine((current) => {
      const next = { ...current, [reply.id as string]: entry };
      save(MINE_KEY, next);
      return next;
    });
  };

  const ownerAction = (action: 'approve' | 'decline' | 'remove', id: string, key: string) => {
    const done: Record<typeof action, Text> = {
      approve: { ja: '承認しました。', en: 'Approved.' },
      decline: { ja: '見送りにしました。', en: 'Declined.' },
      remove: { ja: '削除しました。', en: 'Removed.' },
    };
    return send({ action, id, admin: key }, done[action]);
  };

  // A success toast goes after a few seconds; an error stays until tapped or the next action.
  useEffect(() => {
    if (!notice?.ok) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    setName(load(NAME_KEY, ''));
    setMine(load<Record<string, Mine>>(MINE_KEY, {}));
    let key = load<string | null>(ADMIN_KEY, null);
    // Ben's owner link: #admin=KEY.
    const link = new URLSearchParams(location.hash.slice(1));
    if (link.get('admin')) {
      key = link.get('admin');
      save(ADMIN_KEY, key);
      history.replaceState(null, '', location.pathname + location.search);
    }
    setAdmin(key);
    if (!isConfigured()) return;
    const cached = cachedMeetups(todayInJapan());
    if (cached) setList(cached.meetups);
    refresh();
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  if (!isConfigured()) {
    return <p className="empty">{ja ? '準備中です。' : 'Coming soon.'}</p>;
  }

  // Owner mode: how many requests still need Ben.
  const waiting = list?.filter((meetup) => meetup.status === 'pending').length;
  const sameDay = (list ?? []).filter((meetup) => meetup.date === date && meetup.status !== 'declined');

  const join = (event: FormEvent, meetup: Meetup) => {
    event.preventDefault();
    const nickname = name.trim();
    if (!nickname) return;
    send(
      { action: 'join', id: meetup.id, name: nickname },
      { ja: '参加しました。', en: "You're in." },
      { what: 'join', date: meetup.date, from: meetup.from, name: nickname, with: meetup.names[0] },
      (reply) => remember(reply, nickname),
    );
  };

  const request = (event: FormEvent) => {
    event.preventDefault();
    const nickname = name.trim();
    if (!nickname) return;
    const where = place.trim();
    send(
      { action: 'request', date, from, name: nickname, place: where },
      { ja: '募集しました。Benが確認すると「確定」になります。', en: 'Request sent. It shows as Confirmed once Ben approves it.' },
      { what: 'request', date, from, name: nickname, with: where },
      (reply) => {
        remember(reply, nickname);
        setPlace('');
      },
    );
  };

  /** A button that needs a second tap, for cancelling and removing. */
  const twoTap = (id: string, label: Text, run: () => void) => (
    <button
      type="button"
      className={confirming === id ? 'chip danger' : 'chip'}
      onClick={() => (confirming === id ? run() : setConfirming(id))}
    >
      {confirming === id ? (ja ? 'もう一度タップで確定' : 'Tap again to confirm') : (ja ? label.ja : label.en)}
    </button>
  );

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
      {admin && (
        <p className="notice owner">
          {waiting !== undefined && (
            <>
              <strong>
                {ja ? (waiting ? `承認待ち ${waiting}件` : '承認待ちはありません') : waiting ? `${waiting} waiting for you` : 'Nothing waiting'}
              </strong>
              <br />
            </>
          )}
          {ja ? 'オーナーモード：募集を承認・見送り・削除できます。' : 'Owner mode: you can approve, decline and remove requests.'}{' '}
          <button type="button" className="clear" onClick={() => { setAdmin(null); save(ADMIN_KEY, null); }}>
            {ja ? '解除' : 'Turn off'}
          </button>
        </p>
      )}
      {notice && (
        <p className={notice.ok ? 'toast ok' : 'toast'} role="status" onClick={() => setNotice(null)}>
          {ja ? notice.ja : notice.en}
        </p>
      )}

      <h2>{ja ? '募集中' : 'Requests'}</h2>
      {!list && !failed && (
        <ul className="meetup-list" aria-label={ja ? '読み込み中' : 'Loading'}>
          <li className="meetup skeleton" />
          <li className="meetup skeleton" />
        </ul>
      )}
      {failed && (
        <p className="count">
          {ja ? '読み込めませんでした。' : "Couldn't load the list."}{' '}
          <button type="button" className="clear" onClick={refresh}>{ja ? '再読み込み' : 'Retry'}</button>
        </p>
      )}
      {list && list.length === 0 && (
        <p className="count">{ja ? 'まだ募集はありません。下から最初の募集をどうぞ。' : 'No requests yet. Be the first, below.'}</p>
      )}
      <ul className="meetup-list">
        {(list ?? []).map((meetup) => {
          const status = STATUS[meetup.status];
          const myRequest = Boolean(mine[meetup.id]);
          const myJoin = meetup.ids.slice(1).find((id) => mine[id]);
          const open = meetup.status !== 'declined';
          return (
            <li key={meetup.id} className={['meetup', open ? '' : 'declined', meetup.sending ? 'sending' : ''].join(' ').trim()}>
              <div className="meetup-head">
                <strong>{dateLabel(meetup.date, lang)}</strong>
                <span className="meetup-time">{timeLabel(meetup.from, lang)}</span>
                <span className={status.className}>{ja ? status.ja : status.en}</span>
              </div>
              <p className="meetup-place">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6-5.4-6-10.5a6 6 0 0 1 12 0C18 15.6 12 21 12 21z" /><circle cx="12" cy="10.5" r="2.2" /></svg>
                {meetup.place || USUAL_PLACE}
              </p>
              <p className="meetup-names">
                <span className="count">{ja ? `${meetup.names.length}人` : `${meetup.names.length} in`}</span>
                {meetup.names.map((person, i) => (
                  <span key={meetup.ids[i]} className="person">
                    {person}
                    {mine[meetup.ids[i]] && <span className="you">{ja ? 'あなた' : 'You'}</span>}
                  </span>
                ))}
              </p>
              {meetup.sending ? (
                <p className="sending-label">{ja ? '送信中…' : 'Sending…'}</p>
              ) : joining === meetup.id ? (
                <form className="inline-form" onSubmit={(event) => join(event, meetup)}>
                  {nameInput(`join-${meetup.id}`)}
                  <button type="submit" className="primary-button">{ja ? '参加' : 'Join'}</button>
                </form>
              ) : (
                <div className="meetup-actions">
                  {open && !myRequest && !myJoin && (
                    <button type="button" className="chip" onClick={() => { setJoining(meetup.id); setNotice(null); }}>
                      {ja ? '参加する' : 'Join'}
                    </button>
                  )}
                  {myRequest && open && twoTap(`cancel:${meetup.id}`, { ja: '募集を取り消す', en: 'Cancel request' }, () =>
                    send(
                      { action: 'cancel', id: meetup.id, key: mine[meetup.id].key },
                      { ja: '募集を取り消しました。', en: 'Request cancelled.' },
                      { what: 'cancel', date: meetup.date, from: meetup.from, name: meetup.names[0] },
                    ))}
                  {myJoin && open && twoTap(`leave:${myJoin}`, { ja: '参加をやめる', en: 'Leave' }, () =>
                    send(
                      { action: 'cancel', id: myJoin, key: mine[myJoin].key },
                      { ja: '参加をやめました。', en: "You've left." },
                      { what: 'leave', date: meetup.date, from: meetup.from, name: meetup.names[meetup.ids.indexOf(myJoin)], with: meetup.names[0] },
                    ))}
                  {admin && meetup.status !== 'ok' && (
                    <button type="button" className="chip owner" onClick={() => ownerAction('approve', meetup.id, admin)}>
                      {ja ? '承認' : 'Approve'}
                    </button>
                  )}
                  {admin && meetup.status !== 'declined' && (
                    <button type="button" className="chip owner" onClick={() => ownerAction('decline', meetup.id, admin)}>
                      {ja ? '見送り' : 'Decline'}
                    </button>
                  )}
                  {admin && twoTap(`remove:${meetup.id}`, { ja: '削除', en: 'Remove' }, () => ownerAction('remove', meetup.id, admin))}
                </div>
              )}
            </li>
          );
        })}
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
            {sameDay.map((meetup) => `${timeLabel(meetup.from, lang)} ${meetup.names.join('・')}`).join(', ')}
          </p>
        )}
        <p className="chips-label">{ja ? '開始時間' : 'Start time'}</p>
        <div className="chips">
          {STARTS.map((hour) => (
            <button key={hour} type="button" className="chip num" aria-pressed={hour === from} onClick={() => setFrom(hour)}>
              {hour}:00
            </button>
          ))}
        </div>
        <label className="chips-label" htmlFor="request-place">{ja ? '場所（空欄ならいつもの場所）' : 'Place (leave empty for the usual one)'}</label>
        <input
          id="request-place"
          className="text-input"
          value={place}
          onChange={(event) => setPlace(event.target.value)}
          maxLength={PLACE_MAX}
          placeholder={USUAL_PLACE}
        />
        <label className="chips-label" htmlFor="request-name">{ja ? 'ニックネーム（サイトに表示されます）' : 'Nickname (shown on this page)'}</label>
        <div className="inline-form">
          {nameInput('request-name')}
          <button type="submit" className="primary-button">{ja ? '募集する' : 'Send'}</button>
        </div>
      </form>
    </div>
  );
}
