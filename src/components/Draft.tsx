import { useEffect, useRef, useState, type FormEvent } from 'react';
import DraftHowTo from './DraftHowTo';
import DraftRoom from './DraftRoom';
import {
  BENS_CUBE, cubeIdOf, fetchDrafts, hashFor, loadCube, mostRounds, NAME_MAX, parsePlayers, postDraft, readHash, SEATS_MAX, shuffled, suggestedRounds,
  type DraftSummary, type PlayerLink,
} from '../lib/draft';
import { useLang } from '../lib/lang';
import { isConfigured } from '../lib/meetups';
import { load, save } from '../lib/storage';

/** Ben's owner key, set by his owner link here or on the meetups page (#admin=…). */
const ADMIN_KEY = 'meetupAdmin';
/** Private links opened on this phone: draft id → seat and key. */
const SEATS_KEY = 'draftSeats';

export interface Mine {
  seat: number;
  key: string;
}

export default function Draft() {
  const lang = useLang();
  const ja = lang === 'ja';
  const [id, setId] = useState<string | null>(null);
  const [seats, setSeats] = useState<Record<string, Mine>>({});
  const [admin, setAdmin] = useState<string | null>(null);
  /** Links of a draft just made, so its page needn't ask for them. */
  const [made, setMade] = useState<{ id: string; links: PlayerLink[] } | null>(null);

  useEffect(() => {
    const read = () => {
      const key = new URLSearchParams(location.hash.slice(1)).get('admin');
      if (key) {
        save(ADMIN_KEY, key);
        history.replaceState(history.state, '', location.pathname + location.search);
      }
      setAdmin(load<string | null>(ADMIN_KEY, null));
      const link = readHash(location.hash);
      const known = load<Record<string, Mine>>(SEATS_KEY, {});
      if (link.id && link.key) {
        known[link.id] = { seat: link.seat, key: link.key };
        save(SEATS_KEY, known);
        // Out of the address bar, so sharing the page doesn't share the key.
        history.replaceState(history.state, '', hashFor(link.id));
      }
      setSeats(known);
      setId(link.id);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  const forgetAdmin = () => {
    save(ADMIN_KEY, null);
    setAdmin(null);
  };

  if (!isConfigured()) return <p className="empty">{ja ? '準備中です。' : 'Coming soon.'}</p>;
  if (id === null) return null;
  if (id) {
    return <DraftRoom key={id} id={id} mine={seats[id]} admin={admin} links={made?.id === id ? made.links : null} onBadAdmin={forgetAdmin} />;
  }
  return (
    <DraftHome
      admin={admin}
      onMade={(newId, links) => {
        setMade({ id: newId, links });
        location.hash = hashFor(newId);
      }}
    />
  );
}

function DraftHome({ admin, onMade }: { admin: string | null; onMade: (id: string, links: PlayerLink[]) => void }) {
  const ja = useLang() === 'ja';
  const [drafts, setDrafts] = useState<DraftSummary[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetchDrafts().then(setDrafts, () => setFailed(true));
  }, []);

  return (
    <div className="meetups draft-home">
      <p className="guide-lead">
        {ja
          ? '全員が同じカードリストから、順番に1枚ずつピックするドラフトです。自分の番に、好きなときにスマホからピックできます。参加する人には、Benが自分専用のリンクを送ります。'
          : 'Everyone picks in turn from the same list of cards, from their phone, whenever they have a moment. Ben sends each player their own private link.'}
      </p>
      <details className="howto">
        <summary>{ja ? '使い方' : 'How to'}</summary>
        <DraftHowTo owner={Boolean(admin)} />
      </details>
      <h2>{ja ? 'ドラフト一覧' : 'Drafts'}</h2>
      {failed && <p className="notice">{ja ? '読み込めませんでした。通信を確認して、もう一度開いてください。' : "Couldn't load the drafts. Check your connection and open the page again."}</p>}
      {!failed && !drafts && <div className="meetup skeleton" aria-label={ja ? '読み込み中' : 'Loading'} />}
      {drafts?.length === 0 && <p className="deck-note">{ja ? 'いま進行中のドラフトはありません。' : 'No drafts right now.'}</p>}
      <ul className="meetup-list">
        {drafts?.map((draft) => (
          <li key={draft.id}>
            <a className="meetup draft-link" href={hashFor(draft.id)}>
              <span className="meetup-head">
                <strong>{draft.name}</strong>
                <span className={draft.done ? 'meta-chip' : 'meta-chip hot'}>{draft.done ? (ja ? '終了' : 'Done') : `${draft.made} / ${draft.total}`}</span>
              </span>
              <span className="tile-about">{draft.players.join(' · ')}</span>
            </a>
          </li>
        ))}
      </ul>
      {admin && <NewDraft admin={admin} onMade={onMade} />}
    </div>
  );
}

const PROBLEMS: Record<string, { ja: string; en: string }> = {
  link: { ja: 'CubeCobraのリンクを確認してください。', en: 'Check the CubeCobra link.' },
  cube: { ja: 'CubeCobraからキューブを読み込めませんでした。リンクを確認してください。', en: "Couldn't load that cube from CubeCobra. Check the link." },
  players: { ja: `2〜${SEATS_MAX}人の、重複しない名前を入れてください。`, en: `Enter 2 to ${SEATS_MAX} different names.` },
  rounds: { ja: 'ピック数を確認してください。', en: 'Check the number of picks.' },
  cards: { ja: 'このキューブは使えません（1〜1500枚まで）。', en: "That cube can't be used (1 to 1500 cards)." },
  short: { ja: 'カードが足りません。ピック数を減らしてください。', en: 'Not enough cards. Lower the number of picks.' },
  admin: { ja: 'オーナーリンクが無効です。もう一度オーナーリンクを開いてください。', en: "The owner key isn't valid. Open your owner link again." },
  busy: { ja: '混み合っています。少し待ってからもう一度お試しください。', en: 'Busy right now. Wait a moment and try again.' },
  offline: { ja: '送信できませんでした。通信を確認して、もう一度お試しください。', en: "Couldn't send. Check your connection and try again." },
};

function NewDraft({ admin, onMade }: { admin: string; onMade: (id: string, links: PlayerLink[]) => void }) {
  const ja = useLang() === 'ja';
  const [link, setLink] = useState(BENS_CUBE);
  const [cube, setCube] = useState<Awaited<ReturnType<typeof loadCube>> | null>(null);
  const [name, setName] = useState('');
  const [names, setNames] = useState('');
  const [rounds, setRounds] = useState('');
  const [doubleAfter, setDoubleAfter] = useState('25');
  const [random, setRandom] = useState(true);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const loading = useRef('');

  // The cube loads as soon as its link reads as one, to show its size and the most picks.
  useEffect(() => {
    const cubeId = cubeIdOf(link);
    loading.current = cubeId;
    setCube(null);
    if (!cubeId) return;
    const timer = setTimeout(() => {
      loadCube(link).then(
        (loaded) => {
          if (loading.current !== cubeId) return;
          setCube(loaded);
          setProblem(null);
        },
        () => loading.current === cubeId && setProblem('cube'),
      );
    }, 500);
    return () => clearTimeout(timer);
  }, [link]);

  const players = parsePlayers(names);
  const seats = players.length || 2;
  const most = mostRounds(cube?.cards.length ?? 0, seats);
  const suggested = suggestedRounds(cube?.cards.length ?? 0, seats);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    if (!cube) return setProblem(cubeIdOf(link) ? 'cube' : 'link');
    if (players.length < 2 || players.length > SEATS_MAX || new Set(players).size !== players.length) return setProblem('players');
    setSending(true);
    setProblem(null);
    try {
      const reply = await postDraft({
        action: 'draft-create',
        admin,
        name: name.trim() || cube.name,
        cube: cubeIdOf(link),
        players: random ? shuffled(players) : players,
        rounds: Number(rounds || suggested),
        doubleAfter: Number(doubleAfter || rounds || suggested),
        cards: cube.cards,
      });
      if (reply.ok && reply.id) return onMade(reply.id, reply.links ?? []);
      setProblem(PROBLEMS[reply.error ?? ''] ? (reply.error as string) : 'offline');
    } catch {
      setProblem('offline');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <h2>{ja ? '新しいドラフト（オーナー）' : 'New draft (owner)'}</h2>
      <form className="meetup request-form draft-form" onSubmit={submit}>
        <label>
          <span className="chips-label">{ja ? 'CubeCobraのリンク' : 'CubeCobra link'}</span>
          <input className="text-input" type="url" inputMode="url" value={link} onChange={(event) => setLink(event.target.value)} />
          <small className="tile-about" aria-live="polite">
            {cube ? `${cube.name} · ${ja ? `${cube.cards.length}枚` : `${cube.cards.length} cards`}` : cubeIdOf(link) && problem !== 'cube' ? (ja ? '読み込み中…' : 'Loading…') : ''}
          </small>
        </label>
        <label>
          <span className="chips-label">{ja ? 'ドラフトの名前（任意）' : 'Name of the draft (optional)'}</span>
          <input className="text-input" value={name} maxLength={40} placeholder={cube?.name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          <span className="chips-label">{ja ? 'プレイヤー（1行に1人、ニックネームで）' : 'Players (one per line; nicknames)'}</span>
          <textarea className="text-input" rows={5} value={names} onChange={(event) => setNames(event.target.value)} />
          <small className="tile-about">{ja ? `${players.length}人 · 名前は${NAME_MAX}文字まで` : `${players.length} players · names up to ${NAME_MAX} characters`}</small>
        </label>
        <div className="draft-numbers">
          <label>
            <span className="chips-label">{ja ? '1人のピック数' : 'Picks each'}</span>
            <input className="text-input" type="number" inputMode="numeric" min={1} max={90} value={rounds} placeholder={String(suggested)} onChange={(event) => setRounds(event.target.value)} />
          </label>
          <label>
            <span className="chips-label">{ja ? 'この枚数のあとは2枚ずつ' : 'Two at a time after'}</span>
            <input className="text-input" type="number" inputMode="numeric" min={0} max={90} value={doubleAfter} onChange={(event) => setDoubleAfter(event.target.value)} />
          </label>
        </div>
        {cube && players.length > 1 && (
          <small className="tile-about">
            {ja
              ? `おすすめは1人${suggested}枚（最大${most}枚）。カードが少し残るほうが、最後まで選べます。`
              : `Suggested: ${suggested} each (${most} at most). With some cards left over, the last picks are still real choices.`}
          </small>
        )}
        <label className="check">
          <input type="checkbox" checked={random} onChange={(event) => setRandom(event.target.checked)} />
          {ja ? '順番をランダムにする' : 'Random seating'}
        </label>
        {problem && <p className="notice" role="alert">{PROBLEMS[problem][ja ? 'ja' : 'en']}</p>}
        <button className="primary-button" type="submit" disabled={sending}>
          {sending ? (ja ? '作成中…' : 'Making it…') : ja ? 'ドラフトを作る' : 'Make the draft'}
        </button>
      </form>
    </>
  );
}
