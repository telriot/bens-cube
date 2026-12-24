import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { Mine } from './Draft';
import DraftHowTo from './DraftHowTo';
import ManaCost from './ManaCost';
import Toast, { type Notice } from './Toast';
import {
  agoLabel, byColor, comingTurns, draftCardName, draftCards, draftMatches, fetchDraft, fetchDraftWithCards, hashFor, largeImages, liveUrl, moved, openSlot,
  picksBySeat, picksInARow, picksUntil, postDraft, SKIPPED, smallImage, takenBy,
  type Draft, type DraftAction, type DraftCard, type DraftReply, type PlayerLink, type RawCard,
} from '../lib/draft';
import { COLOR_GROUPS, symbolUrl, TYPES, type Lang } from '../lib/cards';
import { useLang } from '../lib/lang';
import { connectLive } from '../lib/live';
import { load, save } from '../lib/storage';

interface Text {
  ja: string;
  en: string;
}

const ERRORS: Record<string, Text> = {
  turn: { ja: 'いまはあなたの番ではありません。', en: "It isn't your turn." },
  taken: { ja: 'そのカードはもう取られています。', en: 'That card is already taken.' },
  card: { ja: 'そのカードは選べません。', en: "That card can't be picked." },
  key: { ja: 'リンクが無効です。Benに新しいリンクをもらってください。', en: "Your link isn't valid. Ask Ben for a new one." },
  gone: { ja: 'このドラフトはもうありません。', en: 'This draft is no longer there.' },
  changed: { ja: 'ドラフトが進みました。内容を確認して、もう一度お試しください。', en: 'The draft has moved on. Check it and try again.' },
  empty: { ja: '変更できるピックがありません。', en: 'There is nothing to change.' },
  admin: { ja: 'オーナーリンクが無効です。', en: "The owner key isn't valid." },
  busy: { ja: '混み合っています。少し待ってからもう一度お試しください。', en: 'Busy right now. Wait a moment and try again.' },
  offline: { ja: '送信できませんでした。通信を確認して、もう一度お試しください。', en: "Couldn't send. Check your connection and try again." },
};

const COLOR_SYMBOLS: Record<string, string> = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' };
/** Changes arrive by themselves (lib/live.ts); this is only a check that nothing was missed. */
const REFRESH_LIVE = 60 * 1000;
/** Without that line: how often to ask while the page is on screen and the draft or this player busy… */
const REFRESH_BUSY = 5 * 1000;
/** …and this often once nothing has happened for a while. */
const REFRESH_IDLE = 20 * 1000;
/** A finished draft hardly changes, but Ben may undo or go back. */
const REFRESH_DONE = 60 * 1000;
const BUSY_FOR = 3 * 60 * 1000;
/** A queue is saved this long after its last change, so adding five cards is one save. */
const SAVE_QUEUE_AFTER = 700;
const cardsKey = (id: string) => `draftCards:${id}`;

const toggled = (set: Set<string>, value: string) => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};

/** The phone's share sheet (LINE, Discord…) where there is one, else the clipboard. True when copied. */
async function sendText(text: string): Promise<boolean> {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    await navigator.share({ text }).catch(() => undefined);
    return false;
  }
  await navigator.clipboard.writeText(text);
  return true;
}

type Tab = 'cards' | 'board' | 'mine' | 'queue';

export default function DraftRoom({ id, mine, admin, links: madeLinks, onBadAdmin }: {
  id: string;
  mine?: Mine;
  admin: string | null;
  links: PlayerLink[] | null;
  onBadAdmin: () => void;
}) {
  const lang = useLang();
  const ja = lang === 'ja';
  const [draft, setDraft] = useState<Draft | null>(null);
  const [raw, setRaw] = useState<RawCard[] | null>(null);
  const [gone, setGone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('cards');
  const [howTo, setHowTo] = useState(false);
  const [size, setSizeNow] = useState<Size>(() => load<Size>('draftCardSize', 'm'));
  const setSize = (next: Size) => {
    setSizeNow(next);
    save('draftCardSize', next);
  };
  const [open, setOpen] = useState<DraftCard | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [now, setNow] = useState(Date.now());
  const busy = useRef(false);
  /** Google answers in seconds and out of order: only the latest request may set the draft. */
  const latest = useRef(0);
  const done = useRef(false);
  /** The card list never changes, so this phone keeps it once loaded. */
  const hasCards = useRef(false);
  /** Last touch here or change in the draft, and last time it was asked for: how often to ask again. */
  const lively = useRef(Date.now());
  const asked = useRef(0);
  const fetching = useRef(false);
  const sinceSeen = useRef(0);
  const { queue, lost, seeLost, changeQueue, takeQueue, readQueue, needQueue, queueState } = useQueue(id, mine, (reply) => {
    ++latest.current;
    show(reply.draft);
  });
  /** The card open on its own history entry, so the phone's back button closes it. */
  const opened = useRef<DraftCard | null>(null);

  const show = (next: Draft | null | undefined) => {
    if (next === undefined) return;
    setFailed(false);
    setNow(Date.now());
    // Two ways in, so an older answer can come second.
    if (next && next.since < sinceSeen.current) return;
    if (!next) {
      save(cardsKey(id), null);
      return setGone(true);
    }
    done.current = next.done;
    if (next.since !== sinceSeen.current) {
      sinceSeen.current = next.since;
      lively.current = Date.now();
    }
    setDraft(next);
  };

  const refresh = async () => {
    // Google has stalled for minutes before: stop waiting for an answer after a while.
    if (busy.current || (fetching.current && Date.now() - asked.current < 30000)) return;
    fetching.current = true;
    asked.current = Date.now();
    const call = ++latest.current;
    try {
      if (hasCards.current) {
        const next = await fetchDraft(id);
        if (call === latest.current) show(next);
        needQueue();
        return;
      }
      const reply = await fetchDraftWithCards(id);
      if (reply.cards) {
        hasCards.current = true;
        setRaw(reply.cards);
        save(cardsKey(id), reply.cards);
      }
      if (call === latest.current) show(reply.draft);
    } catch {
      if (call === latest.current) setFailed(true);
    } finally {
      fetching.current = false;
    }
  };

  const openCard = (card: DraftCard) => {
    opened.current = card;
    history.pushState({ draftCard: card.index }, '');
    setOpen(card);
  };
  /** Goes back once per opened card, however often it's asked: once more would leave the draft. */
  const closeCard = () => {
    if (!opened.current) return;
    opened.current = null;
    setOpen(null);
    history.back();
  };

  useEffect(() => {
    const kept = load<RawCard[] | null>(cardsKey(id), null);
    if (kept) {
      hasCards.current = true;
      setRaw(kept);
    }
    refresh();
    const onPop = () => {
      opened.current = null;
      setOpen(null);
    };
    window.addEventListener('popstate', onPop);
    const visible = () => document.visibilityState === 'visible';
    let heard = false;
    const live = connectLive<{ draft: Draft | null }>({
      url: liveUrl(id),
      onMessage: ({ draft: next }) => {
        ++latest.current; // an answer still on its way is older
        show(next);
      },
      onUp: (up) => {
        heard = up;
        if (!up && visible()) refresh();
      },
    });
    const timer = setInterval(() => {
      // The line brings the draft but not its cards: keep asking until those are here.
      const every = !hasCards.current ? REFRESH_BUSY : heard ? REFRESH_LIVE : done.current ? REFRESH_DONE : Date.now() - lively.current < BUSY_FOR ? REFRESH_BUSY : REFRESH_IDLE;
      if (visible() && Date.now() - asked.current >= every) refresh();
    }, 1000);
    const onTouch = () => {
      lively.current = Date.now();
    };
    const onVisible = () => {
      if (!visible()) return;
      onTouch();
      live.wake();
      refresh();
      readQueue();
    };
    for (const event of ['pointerdown', 'keydown', 'scroll']) window.addEventListener(event, onTouch, { passive: true });
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live.close();
      clearInterval(timer);
      window.removeEventListener('popstate', onPop);
      for (const event of ['pointerdown', 'keydown', 'scroll']) window.removeEventListener(event, onTouch);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [id]);

  const cards = useMemo(() => (raw ? draftCards(raw) : []), [raw]);
  const taken = useMemo(() => (draft ? takenBy(draft) : new Map<number, number>()), [draft]);

  // A queued card is gone (to this player, from the queue, or to someone else), or one that was gone
  // is back after an undo: ask for the queue as it now is.
  useEffect(() => {
    if (draft && (queue?.some((card) => taken.has(card)) || lost.some((card) => !taken.has(card)))) readQueue();
  }, [taken]);

  /** "Taro took Lightning Bolt…" for each card others took out of the queue. */
  const lostNotes = lost.filter((card) => draft && cards[card] && taken.has(card)).map((card) => {
    const player = (draft as Draft).players[taken.get(card) as number];
    return {
      card,
      ja: `${player}さんが「${draftCardName(cards[card], 'ja')}」をピックしたので、予約から外れました。`,
      en: `${player} took ${cards[card].name}, so it left your queue.`,
    };
  });
  const told = useRef(new Set<number>());
  useEffect(() => {
    const fresh = lostNotes.filter((note) => !told.current.has(note.card));
    if (!fresh.length) return;
    fresh.forEach((note) => told.current.add(note.card));
    const more = fresh.length - 1;
    setNotice({ ok: false, ja: fresh[0].ja + (more ? `（ほか${more}枚）` : ''), en: fresh[0].en + (more ? ` (and ${more} more)` : '') });
  }, [lostNotes.map((note) => note.card).join()]);

  // Once it's over there's nothing left to pick or queue: on to the cards everyone got.
  useEffect(() => {
    if (draft?.done) setTab((now) => (now === 'cards' || now === 'queue' ? (mine ? 'mine' : 'board') : now));
  }, [draft?.done]);

  /** Sends one change; the reply brings the draft as it now is. */
  const send = async (body: DraftAction, okText?: Text): Promise<DraftReply | null> => {
    if (busy.current) return null;
    busy.current = true;
    setSending(true);
    setNotice(null);
    ++latest.current; // a draft fetched before this change must not overwrite it
    try {
      const reply = await postDraft(body);
      show(reply.draft);
      takeQueue(reply);
      if (reply.ok) {
        if (okText) setNotice({ ok: true, ...okText });
      } else {
        setNotice({ ok: false, ...(ERRORS[reply.error ?? ''] ?? ERRORS.offline) });
        if (reply.error === 'admin') onBadAdmin();
      }
      return reply;
    } catch {
      setNotice({ ok: false, ...ERRORS.offline });
      setTimeout(refresh); // it may have gone through with only the reply lost
      return null;
    } finally {
      busy.current = false;
      setSending(false);
    }
  };


  const back = <p className="deck-link"><a href="#" onClick={(event) => { event.preventDefault(); location.hash = ''; }}>{ja ? '← ドラフト一覧' : '← All drafts'}</a></p>;
  if (gone) return <>{back}<p className="notice">{ERRORS.gone[lang]}</p></>;
  if (!draft || !raw) {
    return failed
      ? <>{back}<p className="notice">{ja ? '読み込めませんでした。' : "Couldn't load the draft."} <button type="button" className="clear" onClick={() => location.reload()}>{ja ? 'もう一度' : 'Try again'}</button></p></>
      : <div className="meetup skeleton" aria-label={ja ? '読み込み中' : 'Loading'} />;
  }

  const seat = mine && mine.seat < draft.players.length ? mine.seat : -1;
  const slot = openSlot(draft, seat);
  const seats = picksBySeat(draft);
  /** What's left of it: a card someone took in the meantime is out. */
  const waiting = (queue ?? []).filter((card) => !taken.has(card));
  const canQueue = seat >= 0 && queue !== null && !draft.done;

  const pick = async (card: DraftCard) => {
    if (slot === null || !mine) return;
    const reply = await send(
      { action: 'draft-pick', id, key: mine.key, card: card.index, slot },
      { ja: `「${draftCardName(card, 'ja')}」をピックしました。`, en: `You picked ${card.name}.` },
    );
    if (reply?.ok && opened.current === card) closeCard();
  };

  const pageLink = `${location.origin}${location.pathname}${hashFor(id)}`;
  const tellNext = async () => {
    const name = draft.players[draft.next[0]];
    const text = ja ? `${name}さん、ピックの番です！（${draft.name}）\n${pageLink}` : `${name}, it's your pick! (${draft.name})\n${pageLink}`;
    if (await sendText(text)) setNotice({ ok: true, ja: 'メッセージをコピーしました。', en: 'Message copied.' });
  };

  return (
    <div className="draft">
      {/* Takes the place of the page's own heading (see .draft in global.css). */}
      <header className="draft-head">
        <button type="button" aria-label={ja ? 'ドラフト一覧へ' : 'All drafts'} onClick={() => { location.hash = ''; }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <h1>{seat >= 0 ? draft.players[seat] : draft.name}</h1>
        {seat >= 0 && <p>{draft.name}</p>}
        <button type="button" className="chip howto-toggle" aria-expanded={howTo} aria-controls="draft-howto" onClick={() => setHowTo(!howTo)}>{ja ? '使い方' : 'How to'}</button>
      </header>
      {howTo && (
        <div id="draft-howto" className="howto">
          <DraftHowTo draft={draft} owner={Boolean(admin)} />
          <button type="button" className="chip" onClick={() => { setHowTo(false); window.scrollTo({ top: 0 }); }}>{ja ? '使い方を閉じる' : 'Close'}</button>
        </div>
      )}
      <TurnCard draft={draft} seat={seat} slot={slot} now={now} failed={failed} visitor={seat < 0 && !admin} onTell={seat >= 0 || admin ? tellNext : undefined} />
      {admin && <OwnerPanel key={id} draft={draft} cards={cards} admin={admin} links={madeLinks} sending={sending} send={send} onNotice={(text) => setNotice({ ok: true, ...text })} />}
      <div className="segmented draft-tabs" role="group" aria-label={ja ? '表示' : 'View'}>
        <button type="button" aria-pressed={tab === 'cards'} onClick={() => setTab('cards')}>{ja ? 'カード' : 'Cards'}</button>
        <button type="button" aria-pressed={tab === 'board'} onClick={() => setTab('board')}>{ja ? '全員のピック' : 'All picks'}</button>
        {seat >= 0 && (
          <button type="button" aria-pressed={tab === 'mine'} onClick={() => setTab('mine')}>{ja ? '自分' : 'Mine'} ({seats[seat].filter((card) => card !== SKIPPED).length})</button>
        )}
        {canQueue && (
          <button type="button" aria-pressed={tab === 'queue'} onClick={() => setTab('queue')}>{ja ? '予約' : 'Queue'} ({waiting.length}){lostNotes.length > 0 && <span className="tab-dot" role="img" aria-label={ja ? 'お知らせあり' : 'News'} />}</button>
        )}
      </div>
      {tab === 'cards' && <CardPool cards={cards} taken={taken} players={draft.players} queue={waiting} size={size} onSize={setSize} onOpen={openCard} />}
      {tab === 'board' && <Board draft={draft} seats={seats} cards={cards} mine={seat} size={size} onSize={setSize} onOpen={openCard} />}
      {tab === 'mine' && seat >= 0 && (
        <MyPicks cards={seats[seat].filter((card) => card !== SKIPPED).map((card) => cards[card])} size={size} onSize={setSize} onOpen={openCard}
          onCopied={() => setNotice({ ok: true, ja: 'リストをコピーしました。', en: 'List copied.' })} />
      )}
      {tab === 'queue' && canQueue && (
        <Queue cards={waiting.map((card) => cards[card])} notes={lostNotes.map((note) => note[lang])} onSeen={seeLost} yourTurn={slot !== null} state={queueState} onOpen={openCard}
          onMove={(card, by) => changeQueue(moved(waiting, card, by))} onRemove={(card) => changeQueue(waiting.filter((item) => item !== card))} />
      )}
      {open && (
        <CardSheet card={open} owner={taken.has(open.index) ? draft.players[taken.get(open.index) as number] : null}
          canPick={slot !== null} isPlayer={seat >= 0} done={draft.done} turnName={draft.players[draft.next[0]]}
          sending={sending} onPick={() => pick(open)} onClose={closeCard}
          queued={waiting.indexOf(open.index)}
          onQueue={canQueue ? () => {
            const at = waiting.indexOf(open.index);
            changeQueue(at < 0 ? [...waiting, open.index] : waiting.filter((item) => item !== open.index));
            setNotice({ ok: true, ...(at < 0 ? { ja: `予約に追加しました（${waiting.length + 1}番目）。`, en: `Added to your queue (no. ${waiting.length + 1}).` } : { ja: '予約から外しました。', en: 'Removed from your queue.' }) });
            closeCard();
          } : undefined} />
      )}
      <Toast notice={notice} onClose={() => setNotice(null)} />
    </div>
  );
}

/**
 * This player's queue, kept in the script so it picks while their phone is off. Changes show at once
 * and are saved together a moment later; `onSaved` gets the reply, since saving may make picks.
 */
function useQueue(id: string, mine: Mine | undefined, onSaved: (reply: DraftReply) => void) {
  const [queue, setQueue] = useState<number[] | null>(null);
  /** Cards others took out of the queue, until dismissed. */
  const [lost, setLost] = useState<number[]>([]);
  const [queueState, setQueueState] = useState<'saved' | 'saving' | 'failed'>('saved');
  /** The change not saved yet, if any. */
  const unsaved = useRef<number[] | null>(null);
  const saving = useRef(false);
  const known = useRef(false);
  const timer = useRef(0);
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const key = mine?.key;

  const save = async () => {
    window.clearTimeout(timer.current);
    if (!key || !unsaved.current || saving.current) return;
    const sent = unsaved.current;
    saving.current = true;
    try {
      const reply = await postDraft({ action: 'draft-queue', id, key, queue: sent });
      if (!reply.ok && reply.error === 'busy') throw new Error(reply.error);
      saved.current(reply);
      if (reply.lost) setLost(reply.lost);
      if (unsaved.current === sent) {
        unsaved.current = null;
        setQueue(reply.queue ?? sent);
        setQueueState('saved');
      }
    } catch {
      setQueueState('failed');
    } finally {
      saving.current = false;
      // Changed again meanwhile, or lost: once more, sooner in the first case.
      if (unsaved.current) timer.current = window.setTimeout(save, unsaved.current === sent ? 5000 : 0);
    }
  };

  const changeQueue = (next: number[]) => {
    setQueue(next);
    unsaved.current = next;
    setQueueState('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(save, SAVE_QUEUE_AFTER);
  };

  /** The queue in a reply to something else, unless a change here is still to be saved. */
  const takeQueue = (reply: DraftReply) => {
    if (reply.lost) setLost(reply.lost);
    if (!reply.queue || unsaved.current) return;
    known.current = true;
    setQueue(reply.queue);
  };

  const readQueue = async () => {
    if (!key || unsaved.current) return;
    try {
      takeQueue(await postDraft({ action: 'draft-queue', id, key }));
    } catch {
      // read again when the page next comes back on screen
    }
  };
  // The page's listeners live as long as the page; what they call must be today's.
  const read = useRef(readQueue);
  read.current = readQueue;
  const flush = useRef(save);
  flush.current = save;

  useEffect(() => {
    read.current();
    const onHide = () => document.visibilityState === 'hidden' && flush.current();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      flush.current();
    };
  }, [id, key]);

  const seeLost = () => {
    setLost([]);
    if (key) postDraft({ action: 'draft-queue', id, key, seen: true }).catch(() => undefined); // else it shows again next time
  };

  return { queue, lost, seeLost, changeQueue, takeQueue, readQueue: () => read.current(), needQueue: () => known.current || read.current(), queueState };
}

/** The browser tab's title while the page has something to say (null: the page's own title). */
function useTabTitle(title: string | null) {
  useEffect(() => {
    const own = () => {
      const { lang, titleJa, titleEn } = document.documentElement.dataset;
      return (lang === 'en' ? titleEn : titleJa) ?? '';
    };
    const set = () => {
      document.title = title ?? own();
    };
    // Chrome keeps a title per history step and shows the old one again after going back, as closing a
    // card does, while the page still has the new one. Only a change gets through: an invisible one.
    let timer = 0;
    const onBack = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        document.title = `${title ?? own()}\u200b`;
        timer = window.setTimeout(set, 60);
      }, 60);
    };
    set();
    window.addEventListener('popstate', onBack);
    document.addEventListener('langchange', set);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('popstate', onBack);
      document.removeEventListener('langchange', set);
      document.title = own();
    };
  }, [title]);
}

/** Whose turn it is, in a few words. */
function turnTitle(draft: Draft, seat: number, slot: number | null, lang: Lang): string {
  const ja = lang === 'ja';
  const row = picksInARow(draft, seat);
  const current = draft.players[draft.next[0]];
  if (draft.done) return ja ? 'ドラフト終了！' : 'The draft is done!';
  if (slot !== null && slot < draft.picks.length) return ja ? 'とばしたピックが残っています' : 'You have a skipped pick to make';
  if (slot !== null) return ja ? `あなたの番です${row > 1 ? `（${row}枚）` : ''}` : `Your turn${row > 1 ? `: ${row} picks in a row` : ''}`;
  if (current) return ja ? `${current}さんの番です` : `${current}'s turn`;
  return ja ? 'とばしたピックを待っています' : 'Waiting for skipped picks';
}

/** "3 picks until you", for a player who isn't up. */
function untilLabel(draft: Draft, seat: number, slot: number | null, lang: Lang): string {
  const until = picksUntil(draft, seat);
  if (slot !== null || !until) return '';
  if (lang === 'ja') return `あなたまであと${until}枚`;
  return `${until} ${until === 1 ? 'pick' : 'picks'} until you`;
}

/** The turn in one line at the bottom of the screen, while the turn card is scrolled out of sight. */
function TurnBar({ draft, seat, slot, target }: { draft: Draft; seat: number; slot: number | null; target: RefObject<HTMLElement | null> }) {
  const lang = useLang();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!target.current) return;
    const observer = new IntersectionObserver(([entry]) => setShown(!entry.isIntersecting));
    observer.observe(target.current);
    return () => observer.disconnect();
  }, []);
  if (!shown || draft.done) return null;
  return (
    <button type="button" className={slot !== null ? 'turn-bar yours' : 'turn-bar'} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
      <strong>{slot !== null && <span className="ping" aria-hidden="true" />}{turnTitle(draft, seat, slot, lang)}</strong>
      <span>{untilLabel(draft, seat, slot, lang)}</span>
    </button>
  );
}

function Queue({ cards, notes, onSeen, yourTurn, state, onOpen, onMove, onRemove }: {
  cards: DraftCard[];
  /** Queued cards that went to someone else. */
  notes: string[];
  onSeen: () => void;
  yourTurn: boolean;
  state: 'saved' | 'saving' | 'failed';
  onOpen: (card: DraftCard) => void;
  onMove: (card: number, by: -1 | 1) => void;
  onRemove: (card: number) => void;
}) {
  const lang = useLang();
  const ja = lang === 'ja';
  const STATES = {
    saved: { ja: '保存済み', en: 'Saved' },
    saving: { ja: '保存中…', en: 'Saving…' },
    failed: { ja: '保存できませんでした。もう一度試しています…', en: "Couldn't save. Trying again…" },
  };
  return (
    <div className="queue">
      {notes.length > 0 && (
        <div className="queue-news">
          <ul>{notes.map((note) => <li key={note}>{note}</li>)}</ul>
          <button type="button" aria-label={ja ? 'お知らせを消す' : 'Dismiss'} onClick={onSeen}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </div>
      )}
      <p className="guide-lead">
        {ja
          ? 'カードを開いて「予約する」を押すと、ここに並びます。あなたの番が来るたびに、上から順に、まだ残っているカードが1枚ずつ自動でピックされます。予約はほかのプレイヤーには見えません。'
          : "Open a card and tap Add to queue to line it up here. Each time you're up, the first card still there is picked for you, one per pick. Other players can't see your queue."}
      </p>
      {yourTurn && cards.length > 0 && <p className="hint">{ja ? 'いまはあなたの番です。予約を変更すると、先頭のカードがすぐにピックされます。' : "It's your turn: changing the queue picks its first card right away."}</p>}
      {cards.length === 0 && <p className="empty">{ja ? '予約はありません。' : 'Your queue is empty.'}</p>}
      <ol>
        {cards.map((card, i) => {
          const name = draftCardName(card, lang);
          return (
            <li key={card.index} className={`group-${card.group.toLowerCase()}`}>
              <button type="button" className="queue-name" onClick={() => onOpen(card)}><span className="count">{i + 1}</span>{name}</button>
              <button type="button" className="queue-step" disabled={i === 0} aria-label={ja ? `${name}を上へ` : `Move ${name} up`} onClick={() => onMove(card.index, -1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14l6-6 6 6" /></svg></button>
              <button type="button" className="queue-step" disabled={i === cards.length - 1} aria-label={ja ? `${name}を下へ` : `Move ${name} down`} onClick={() => onMove(card.index, 1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10l6 6 6-6" /></svg></button>
              <button type="button" className="queue-step" aria-label={ja ? `${name}を外す` : `Remove ${name}`} onClick={() => onRemove(card.index)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17" /></svg></button>
            </li>
          );
        })}
      </ol>
      <p className="tile-about" role="status">{(cards.length > 0 || state !== 'saved') && STATES[state][lang]}</p>
    </div>
  );
}

function TurnCard({ draft, seat, slot, now, failed, visitor, onTell }: { draft: Draft; seat: number; slot: number | null; now: number; failed: boolean; visitor: boolean; onTell?: () => void }) {
  const lang = useLang();
  const ja = lang === 'ja';
  const made = draft.picks.length - draft.owed.length;
  const card = useRef<HTMLElement>(null);
  // Also in the browser tab, for someone waiting on another one.
  useTabTitle(slot === null ? null : ja ? '● あなたの番です' : '● Your turn');
  const current = draft.players[draft.next[0]];
  const until = untilLabel(draft, seat, slot, lang);
  const ago = agoLabel(draft.since, now, lang);
  const [, ...coming] = comingTurns(draft, 6);
  const owed = [...new Set(draft.owed)].map((owes) => draft.players[owes]);

  return (
    <>
    <section ref={card} className={slot !== null ? 'turn yours' : 'turn'}>
      <div className="turn-title">
        <h2 aria-live="polite">{slot !== null && <span className="ping" aria-hidden="true" />}{turnTitle(draft, seat, slot, lang)}</h2>
        {onTell && slot === null && current && (
          <button type="button" className="chip" aria-label={ja ? `${current}さんに知らせる` : `Tell ${current}`} onClick={onTell}>{ja ? '知らせる' : 'Tell them'}</button>
        )}
      </div>
      <p className="tile-about">
        {made} / {draft.total}{ja ? '枚' : draft.done ? ' picks' : ''}
        {!draft.done && made > 0 && (ja ? ` · ${ago}前` : ` · ${ago} ago`)}
        {until && ` · ${until}`}
      </p>
      {coming.length > 0 && (
        <p className="turn-next">
          <span className="chips-label">{ja ? 'このあと' : 'Then'}</span>
          {coming.map((turn, i) => (
            <span key={i} className={turn.seat === seat ? 'meta-chip hot' : 'meta-chip'}>{draft.players[turn.seat]}{turn.count > 1 && ` ×${turn.count}`}</span>
          ))}
        </p>
      )}
      {owed.length > 0 && <p className="tile-about">{ja ? `あとでピックする人：${owed.join('、')}` : `Still to make a skipped pick: ${owed.join(', ')}`}</p>}
      {failed && <p className="tile-about">{ja ? '更新できませんでした。通信を確認してください。' : "Couldn't refresh. Check your connection."}</p>}
      {visitor && !draft.done && (
        <p className="hint">{ja ? '参加している人は、Benから届いた自分専用のリンクをこのブラウザで一度開くと、ここでピックできます。' : 'Playing? Open the private link Ben sent you once in this browser, and you can pick here.'}</p>
      )}
    </section>
    <TurnBar draft={draft} seat={seat} slot={slot} target={card} />
    </>
  );
}

function CardPool({ cards, taken, players, queue, size, onSize, onOpen }: { cards: DraftCard[]; taken: Map<number, number>; players: string[]; queue: number[]; size: Size; onSize: (size: Size) => void; onOpen: (card: DraftCard) => void }) {
  const lang = useLang();
  const ja = lang === 'ja';
  const [query, setQuery] = useState('');
  const [colors, setColors] = useState(new Set<string>());
  const [types, setTypes] = useState(new Set<string>());
  const [withTaken, setWithTaken] = useState(false);
  /** The filter panel, on phones. */
  const [filtersOpen, setFiltersOpen] = useState(false);
  const label = ja ? 'カード名で検索' : 'Search by name';
  const filtered = query.trim() !== '' || colors.size + types.size > 0;
  const clear = () => {
    setQuery('');
    setColors(new Set());
    setTypes(new Set());
  };
  const visible = cards.filter((card) =>
    (withTaken || !taken.has(card.index))
    && (colors.size === 0 || colors.has(card.group))
    && (types.size === 0 || types.has(card.type))
    && draftMatches(card, query));

  return (
    <>
      {filtersOpen && <div className="pool-shade" onClick={() => setFiltersOpen(false)} />}
      <div className="pool-bar">
        <div className="pool-row">
          <div className="search">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={ja ? `検索（${visible.length}枚）` : `Search (${visible.length})`} aria-label={label}
              enterKeyHint="search" autoComplete="off" autoCorrect="off" spellCheck={false} />
          </div>
          <button type="button" className="chip pool-toggle" aria-expanded={filtersOpen} aria-controls="pool-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4" /></svg>
            {ja ? '絞り込み' : 'Filter'}
            {colors.size + types.size > 0 && <span className="pool-active">{colors.size + types.size}</span>}
          </button>
        </div>
        {/* On phones a panel under the button, over the cards; always open from 760px. */}
        <div id="pool-filters" className={filtersOpen ? 'filters open' : 'filters'}>
          <div className="chips" role="group" aria-label={ja ? '色' : 'Colour'}>
            {COLOR_GROUPS.map((group) => {
              const symbol = COLOR_SYMBOLS[group.key];
              return (
                <button key={group.key} type="button" className={symbol ? 'chip icon' : 'chip'} aria-pressed={colors.has(group.key)}
                  aria-label={group[lang]} title={group[lang]} onClick={() => setColors(toggled(colors, group.key))}>
                  {symbol ? <img className="ms" src={symbolUrl(symbol)} alt="" /> : group[lang]}
                </button>
              );
            })}
          </div>
          <div className="chips" role="group" aria-label={ja ? 'タイプ' : 'Type'}>
            {TYPES.filter((type) => cards.some((card) => card.type === type.key)).map((type) => (
              <button key={type.key} type="button" className="chip" aria-pressed={types.has(type.key)} onClick={() => setTypes(toggled(types, type.key))}>{type[lang]}</button>
            ))}
          </div>
          <div className="pool-options">
            <label className="check">
              <input type="checkbox" checked={withTaken} onChange={(event) => setWithTaken(event.target.checked)} />
              {ja ? '取られたカードも表示' : 'Show taken cards'}
            </label>
            <SizeSwitch size={size} onChange={onSize} />
          </div>
          <button type="button" className="primary-button pool-done" onClick={() => setFiltersOpen(false)}>{ja ? `${visible.length}枚を表示` : `Show ${visible.length} cards`}</button>
        </div>
      </div>
      {filtered && (
        <div className="result-bar">
          <p className="count" aria-live="polite">{ja ? `${visible.length}枚` : `${visible.length} cards`}</p>
          <button type="button" className="clear" onClick={clear}>{ja ? 'クリア' : 'Clear'}</button>
        </div>
      )}
      {visible.length === 0 && <p className="empty">{ja ? '該当するカードはありません。' : 'No cards match.'}</p>}
      {byColor(visible).map((group) => (
        <section key={group.key} className={`group group-${group.key.toLowerCase()}`}>
          <h2 className="group-heading">{group[lang]} <span className="count">{group.cards.length}</span></h2>
          <CardGrid cards={group.cards} size={size} onOpen={onOpen} badge={(card) => (taken.has(card.index) ? players[taken.get(card.index) as number] : null)}
            queued={(card) => queue.indexOf(card.index)} />
        </section>
      ))}
    </>
  );
}

function CardGrid({ cards, size, onOpen, badge, queued }: {
  cards: DraftCard[];
  size: Size;
  onOpen: (card: DraftCard) => void;
  badge?: (card: DraftCard) => string | null;
  queued?: (card: DraftCard) => number;
}) {
  const lang = useLang();
  return (
    <div className={`grid size-${size}`}>
      {cards.map((card) => {
        const image = imageFor(card, lang, size);
        const label = badge?.(card);
        const place = (queued?.(card) ?? -1) + 1;
        return (
          <button key={card.index} type="button" className={label ? 'pool-card taken' : 'pool-card'} aria-label={label ? `${draftCardName(card, lang)} (${label})` : draftCardName(card, lang)} onClick={() => onOpen(card)}>
            {image ? <img loading="lazy" decoding="async" src={image} alt="" /> : <span className="no-image">{card.name}</span>}
            {label && <span className="taken-by">{label}</span>}
            {place > 0 && <span className="queued-at">{lang === 'ja' ? `予約${place}` : `Queue ${place}`}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Card image size in every image view, remembered on this phone. */
type Size = 's' | 'm' | 'l';
const SIZES: { key: Size; ja: string; en: string }[] = [
  { key: 's', ja: '小', en: 'S' },
  { key: 'm', ja: '中', en: 'M' },
  { key: 'l', ja: '大', en: 'L' },
];
const SIZE_NAMES: Record<Size, Text> = { s: { ja: '小さい画像', en: 'Small images' }, m: { ja: '中くらいの画像', en: 'Medium images' }, l: { ja: '大きい画像', en: 'Large images' } };

function SizeSwitch({ size, onChange }: { size: Size; onChange: (size: Size) => void }) {
  const lang = useLang();
  return (
    <div className="segmented sizes" role="group" aria-label={lang === 'ja' ? '画像の大きさ' : 'Image size'}>
      {SIZES.map((item) => (
        <button key={item.key} type="button" aria-pressed={size === item.key} aria-label={SIZE_NAMES[item.key][lang]} onClick={() => onChange(item.key)}>{item[lang]}</button>
      ))}
    </div>
  );
}

/** Scryfall's small image is 146 px wide: blurry once large. */
const imageFor = (card: DraftCard, lang: Lang, size: Size) => (size === 'l' ? largeImages(card, lang)[0] ?? '' : smallImage(card, lang));

type View = 'images' | 'list';

/** Images or list, remembered on this phone for each tab. */
function useView(key: string, first: View): [View, (view: View) => void] {
  const [view, setView] = useState<View>(() => load<View>(key, first));
  return [view, (next) => {
    setView(next);
    save(key, next);
  }];
}

function ViewSwitch({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const ja = useLang() === 'ja';
  return (
    <div className="segmented" role="group" aria-label={ja ? '表示' : 'View'}>
      <button type="button" aria-pressed={view === 'images'} onClick={() => onChange('images')}>{ja ? '画像' : 'Images'}</button>
      <button type="button" aria-pressed={view === 'list'} onClick={() => onChange('list')}>{ja ? 'リスト' : 'List'}</button>
    </div>
  );
}

/** Everyone's picks, a column per player and a row per pick, as names or card images. */
function Board({ draft, seats, cards, mine, size, onSize, onOpen }: { draft: Draft; seats: number[][]; cards: DraftCard[]; mine: number; size: Size; onSize: (size: Size) => void; onOpen: (card: DraftCard) => void }) {
  const lang = useLang();
  const ja = lang === 'ja';
  const [view, setView] = useView('draftBoardView', 'list');
  const rows = Math.max(1, ...seats.map((picks) => picks.length));
  const cell = (card: DraftCard) => {
    const name = draftCardName(card, lang);
    const image = view === 'images' ? imageFor(card, lang, size) : '';
    if (image) return <button type="button" className="board-image" aria-label={name} onClick={() => onOpen(card)}><img loading="lazy" decoding="async" src={image} alt="" /></button>;
    return <button type="button" className={`board-card group-${card.group.toLowerCase()}`} onClick={() => onOpen(card)}>{name}</button>;
  };
  return (
    <>
      <div className="view-bar">
        {view === 'images' && <SizeSwitch size={size} onChange={onSize} />}
        <ViewSwitch view={view} onChange={setView} />
      </div>
      <div className="board-scroll" tabIndex={0} role="region" aria-label={ja ? '全員のピック' : 'All picks'}>
        <table className={view === 'images' ? `board images size-${size}` : 'board'} style={{ '--players': draft.players.length } as CSSProperties}>
          <thead>
            <tr>
              <th scope="col" aria-label={ja ? '巡目' : 'Round'} />
              {draft.players.map((name, seat) => <th key={name} scope="col" className={seat === mine ? 'mine' : undefined}><span>{name}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, round) => (
              <tr key={round}>
                <th scope="row">{round + 1}</th>
                {seats.map((picks, seat) => (
                  <td key={seat}>
                    {picks[round] >= 0 && cell(cards[picks[round]])}
                    {picks[round] === SKIPPED && <span className="tile-about">{ja ? 'あとで' : 'later'}</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** This player's cards by colour, as images or as a list by mana value. */
function MyPicks({ cards, size, onSize, onOpen, onCopied }: { cards: DraftCard[]; size: Size; onSize: (size: Size) => void; onOpen: (card: DraftCard) => void; onCopied: () => void }) {
  const lang = useLang();
  const ja = lang === 'ja';
  const [view, setView] = useView('draftMineView', 'images');
  if (cards.length === 0) return <p className="empty">{ja ? 'まだピックしていません。' : 'No picks yet.'}</p>;
  const copy = () => navigator.clipboard.writeText(cards.map((card) => `1 ${card.name}`).join('\n')).then(onCopied);
  return (
    <>
      <div className="view-bar">
        <button type="button" className="chip" onClick={copy}>{ja ? 'リストをコピー（英語名）' : 'Copy the list'}</button>
        {view === 'images' && <SizeSwitch size={size} onChange={onSize} />}
        <ViewSwitch view={view} onChange={setView} />
      </div>
      <div className={view === 'list' ? 'list-view' : undefined}>
        {byColor(cards).map((group) => (
          <section key={group.key} className={`group group-${group.key.toLowerCase()}`}>
            <h2 className="group-heading">{group[lang]} <span className="count">{group.cards.length}</span></h2>
            {view === 'images' ? <CardGrid cards={group.cards} size={size} onOpen={onOpen} /> : (
              <ul>
                {group.cards.map((card) => (
                  <li key={card.index}>
                    <button type="button" onClick={() => onOpen(card)}>
                      <span className="names">
                        <span>{draftCardName(card, lang)}</span>
                        {draftCardName(card, lang) !== card.name && <small>{card.name}</small>}
                      </span>
                      {card.known ? <ManaCost symbols={card.known.manaCost} /> : card.type !== 'Land' && <span className="count">{card.mv}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </>
  );
}

/** A card with its Pick button. */
function CardSheet({ card, owner, canPick, isPlayer, done, turnName, sending, queued, onQueue, onPick, onClose }: {
  card: DraftCard;
  owner: string | null;
  canPick: boolean;
  isPlayer: boolean;
  done: boolean;
  turnName?: string;
  sending: boolean;
  /** Its place in the player's queue, or -1. */
  queued: number;
  onQueue?: () => void;
  onPick: () => void;
  onClose: () => void;
}) {
  const lang = useLang();
  const ja = lang === 'ja';
  const closeButton = useRef<HTMLButtonElement>(null);
  const images = largeImages(card, lang);
  const text = card.known && (ja ? card.known.textJa ?? card.known.textEn : card.known.textEn);

  useEffect(() => {
    const returnTo = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      returnTo?.focus?.();
    };
  }, []);

  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="draft-card-title" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-bar">
          <span />
          <button type="button" className="close" ref={closeButton} aria-label={ja ? '閉じる' : 'Close'} onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="sheet-body">
          <div className="sheet-images">
            <div className={images.length > 1 ? 'faces two' : 'faces'}>
              {images.map((src) => <img key={src} src={src} alt={draftCardName(card, lang)} />)}
            </div>
          </div>
          <div className="sheet-info">
            <h2 id="draft-card-title">{draftCardName(card, lang)}</h2>
            {draftCardName(card, lang) !== card.name && <p className="other-name">{card.name}</p>}
            <p className="type">{ja ? card.known?.typeJa ?? card.typeLine : card.typeLine}</p>
            {text && <p className="text">{text}</p>}
          </div>
        </div>
        <div className="pick-bar">
          {owner ? (
            <p>{ja ? `${owner}さんがピックしました` : `Taken by ${owner}`}</p>
          ) : canPick ? (
            <button type="button" className="primary-button" disabled={sending} onClick={onPick}>
              {sending ? (ja ? '送信中…' : 'Sending…') : ja ? 'このカードをピック' : 'Pick this card'}
            </button>
          ) : onQueue ? (
            <>
              <button type="button" className={queued < 0 ? 'primary-button' : 'primary-button quiet'} onClick={onQueue}>
                {queued < 0 ? (ja ? '予約する' : 'Add to queue') : ja ? `予約から外す（${queued + 1}番目）` : `Remove from queue (no. ${queued + 1})`}
              </button>
              <small className="tile-about">{queued < 0 && (ja ? 'あなたの番が来たら自動でピックします' : 'Picked for you when your turn comes')}</small>
            </>
          ) : (
            <p>{done || !turnName ? (ja ? 'まだ残っています' : 'Not taken') : ja ? `${isPlayer ? '' : 'まだ残っています · '}${turnName}さんの番です` : `${isPlayer ? '' : 'Not taken · '}${turnName}'s turn`}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function OwnerPanel({ draft, cards, admin, links: madeLinks, sending, send, onNotice }: {
  draft: Draft;
  cards: DraftCard[];
  admin: string;
  links: PlayerLink[] | null;
  sending: boolean;
  send: (body: DraftAction, okText?: Text) => Promise<DraftReply | null>;
  onNotice: (text: Text) => void;
}) {
  const ja = useLang() === 'ja';
  const [links, setLinks] = useState(madeLinks);
  const [confirming, setConfirming] = useState<string | null>(null);
  /** How many picks to keep when going back, as chosen in the list; '' for none chosen. */
  const [keep, setKeep] = useState('');
  const { id, since } = draft;
  // The question was about the draft as it was.
  useEffect(() => setConfirming(null), [since]);

  const made = draft.picks.length;
  const going = keep !== '' && Number(keep) < made ? Number(keep) : null;
  /** "Taro: Lightning Bolt" for the pick in a slot. */
  const pickLabel = (slot: number) => {
    const [seat, card] = draft.picks[slot];
    return `${draft.players[seat]}: ${card === SKIPPED ? (ja ? '（とばした）' : '(skipped)') : draftCardName(cards[card], ja ? 'ja' : 'en')}`;
  };
  const goBack = async () => {
    if (going === null) return;
    if (confirming !== 'draft-rewind') return setConfirming('draft-rewind');
    setConfirming(null);
    const reply = await send({ action: 'draft-rewind', id, admin, since, keep: going }, {
      ja: `${going ? `${going}番目` : '最初'}まで戻しました。「1つ戻す」で取り消せます。`,
      en: `Back to ${going ? `pick ${going}` : 'the start'}. Undo last reverses it.`,
    });
    if (reply?.ok) setKeep('');
  };

  const showLinks = async () => {
    const reply = await send({ action: 'draft-links', id, admin });
    if (reply?.links) setLinks(reply.links);
  };
  const sendLink = async (link: PlayerLink, seat: number) => {
    const url = `${location.origin}${location.pathname}${hashFor(id, { seat, key: link.key })}`;
    if (await sendText(url)) onNotice({ ja: `${link.name}さんのリンクをコピーしました。`, en: `${link.name}'s link copied.` });
  };
  /** Two taps: the first asks. */
  const twice = (action: 'draft-undo' | 'draft-skip' | 'draft-remove', label: Text, sure: Text, okText: Text) => (
    <button type="button" disabled={sending} className={confirming === action ? 'chip danger' : 'chip'} onClick={async () => {
      if (confirming !== action) return setConfirming(action);
      setConfirming(null);
      const reply = await send(action === 'draft-remove' ? { action, id, admin } : { action, id, admin, since }, okText);
      if (reply?.ok && action === 'draft-remove') location.hash = '';
    }}>{(confirming === action ? sure : label)[ja ? 'ja' : 'en']}</button>
  );

  return (
    <details className="owner-panel" open={Boolean(madeLinks)}>
      <summary>{ja ? 'オーナー用' : 'Owner tools'}</summary>
      <p className="chips-label">{ja ? 'プレイヤー専用リンク（1人ずつ送ってください）' : 'Private links (send each player their own)'}</p>
      <div className="chips">
        {links
          ? links.map((link, seat) => <button key={link.name} type="button" className="chip" onClick={() => sendLink(link, seat)}>{seat + 1}. {link.name}</button>)
          : <button type="button" className="chip" disabled={sending} onClick={showLinks}>{ja ? 'リンクを表示' : 'Show the links'}</button>}
      </div>
      <p className="chips-label">{ja ? 'ドラフトの操作' : 'Fix the draft'}</p>
      <div className="chips">
        {twice('draft-undo', { ja: '1つ戻す', en: 'Undo last' }, { ja: '本当に戻す？', en: 'Undo it?' }, { ja: '1つ戻しました。', en: 'Undone.' })}
        {draft.next.length > 0 && twice(
          'draft-skip',
          { ja: `${draft.players[draft.next[0]]}さんをとばす`, en: `Skip ${draft.players[draft.next[0]]}` },
          { ja: '本当にとばす？', en: 'Skip this pick?' },
          { ja: 'とばしました。あとでピックできます。', en: 'Skipped. They can still pick later.' },
        )}
        {twice('draft-remove', { ja: 'ドラフトを削除', en: 'Delete the draft' }, { ja: '本当に削除？元に戻せません', en: "Delete? It can't be undone" }, { ja: '削除しました。', en: 'Deleted.' })}
      </div>
      {made > 0 && (
        <>
          <label className="chips-label" htmlFor="draft-rewind">{ja ? '途中のピックまで戻す' : 'Go back to an earlier pick'}</label>
          <div className="rewind">
            <select id="draft-rewind" className="text-input" value={going === null ? '' : keep} onChange={(event) => { setKeep(event.target.value); setConfirming(null); }}>
              <option value="">{ja ? '残す最後のピックを選ぶ' : 'Choose the last pick to keep'}</option>
              {Array.from({ length: made - 1 }, (_, i) => made - 1 - i).map((count) => (
                <option key={count} value={count}>{count}. {pickLabel(count - 1)}</option>
              ))}
              <option value="0">{ja ? '最初からやり直す' : 'Start the draft over'}</option>
            </select>
            {going !== null && (
              <button type="button" disabled={sending} className={confirming === 'draft-rewind' ? 'chip danger' : 'chip'} onClick={goBack}>
                {confirming === 'draft-rewind'
                  ? (ja ? `本当に${made - going}枚取り消す？` : `Remove ${made - going} ${made - going === 1 ? 'pick' : 'picks'}?`)
                  : ja ? 'ここまで戻す' : 'Go back to here'}
              </button>
            )}
          </div>
          {going !== null && (
            <p className="tile-about rewind-note">
              {ja
                ? `${going + 1}番目からの${made - going}枚を取り消し、${draft.players[draft.picks[going][0]]}さんの番に戻ります。`
                : `Removes the ${made - going === 1 ? 'pick' : `${made - going} picks`} from no. ${going + 1} on. It will be ${draft.players[draft.picks[going][0]]}'s turn.`}
            </p>
          )}
        </>
      )}
    </details>
  );
}
