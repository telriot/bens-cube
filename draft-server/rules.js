/**
 * The rules of a rotisserie draft: turn order, picks, queues, skips, undo and going back. No storage
 * and no network here (see index.js), so src/lib/draft-api.test.ts runs it as it is.
 *
 * apps-script/Code.js holds the same rules as a fallback: a test fails when the two differ.
 */
const NAME_MAX = 20;
const PLACE_MAX = 40;
const cleanText = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
const fail = (error) => ({ result: { ok: false, error } });

const SEATS_MAX = 12;
const ROUNDS_MAX = 90;
const CARDS_MAX = 1500;
const QUEUE_MAX = 60;
const SKIPPED = -1;

/** The seat of each pick: a snake, one card a turn, then two a turn after `doubleAfter` cards each. */
export function pickOrder(players, rounds, doubleAfter) {
  const order = [];
  let taken = 0;
  for (let turn = 0; taken < rounds; turn++) {
    const size = taken >= doubleAfter && rounds - taken >= 2 ? 2 : 1;
    for (let i = 0; i < players; i++) {
      const seat = turn % 2 ? players - 1 - i : i;
      for (let n = 0; n < size; n++) order.push(seat);
    }
    taken += size;
  }
  return order;
}

const orderOf = (state) => pickOrder(state.players.length, state.rounds, state.doubleAfter);

/** Slots passed over by a skip and still to fill, first to last. */
const owedSlots = (state) => state.picks.flatMap((card, slot) => (card === SKIPPED ? [slot] : []));

/**
 * What anyone with the address can see. `picks` is [seat, card] per slot (card -1: skipped), `next`
 * the seats of the coming picks (two turns around the table), `owed` the seat of each skipped pick.
 */
export function draftView(state) {
  const order = orderOf(state);
  const owed = owedSlots(state);
  return {
    id: state.id,
    name: state.name,
    cube: state.cube,
    players: state.players.map((player) => player.name),
    rounds: state.rounds,
    doubleAfter: state.doubleAfter,
    picks: state.picks.map((card, slot) => [order[slot], card]),
    next: order.slice(state.picks.length, state.picks.length + state.players.length * 4),
    owed: owed.map((slot) => order[slot]),
    owedSlots: owed,
    total: order.length,
    since: state.updated,
    done: state.picks.length === order.length && owed.length === 0,
  };
}

const linksOf = (state) => state.players.map(({ name, key }) => ({ name, key }));

/** [name, Scryfall id or '', colour letters, type line, mana value, 1 when it has a back face]. */
const cleanCard = (card) => [
  cleanText(card[0], 150),
  /^[0-9a-f-]{36}$/.test(card[1]) ? card[1] : '',
  String(card[2] || '').replace(/[^WUBRG]/g, ''),
  cleanText(card[3], 90),
  Number(card[4]) || 0,
  card[5] ? 1 : 0,
];

function createDraft(body, ctx) {
  const players = (Array.isArray(body.players) ? body.players : []).map((name) => cleanText(name, NAME_MAX)).filter(Boolean);
  const rounds = Number(body.rounds);
  const doubleAfter = Number(body.doubleAfter);
  const cards = (Array.isArray(body.cards) ? body.cards : []).map(cleanCard);
  if (players.length < 2 || players.length > SEATS_MAX || new Set(players).size !== players.length) return fail('players');
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > ROUNDS_MAX) return fail('rounds');
  if (!Number.isInteger(doubleAfter) || doubleAfter < 0) return fail('rounds');
  if (!cards.length || cards.length > CARDS_MAX || cards.some((card) => !card[0])) return fail('cards');
  if (players.length * rounds > cards.length) return fail('short');
  const state = {
    id: ctx.newId(),
    name: cleanText(body.name, PLACE_MAX) || 'Draft',
    cube: cleanText(body.cube, 100),
    players: players.map((name) => ({ name, key: ctx.newKey() })),
    rounds,
    doubleAfter: Math.min(doubleAfter, rounds),
    size: cards.length,
    picks: [],
    // Slots in the order they changed, for undo; a skipped slot filled later is kept as -(slot + 1).
    log: [],
    created: ctx.now,
    updated: ctx.now,
  };
  return { result: { ok: true, id: state.id, links: linksOf(state) }, state, cards };
}

function pickCard(state, body, ctx) {
  const seat = body.key ? state.players.findIndex((player) => player.key === String(body.key)) : -1;
  if (seat < 0) return fail('key');
  const card = body.card;
  const slot = body.slot;
  if (!Number.isInteger(card) || card < 0 || card >= state.size) return fail('card');
  const order = orderOf(state);
  if (!Number.isInteger(slot) || order[slot] !== seat) return fail('turn');
  // Sent twice (the first reply got lost): it already counts.
  if (state.picks[slot] === card) return { result: { ok: true, ...queueInfo(state, seat) } };
  if (state.picks.includes(card)) return fail('taken');
  if (slot !== state.picks.length && state.picks[slot] !== SKIPPED) return fail('turn');
  const next = { ...pickQueued(fillSlot(state, slot, card)), updated: ctx.now };
  return { result: { ok: true, ...queueInfo(next, seat) }, state: next };
}

function fillSlot(state, slot, card) {
  const picks = [...state.picks];
  picks[slot] = card;
  return { ...state, picks, log: [...state.log, slot === state.picks.length ? slot : -(slot + 1)] };
}

/** The cards a player still waits for, best first. */
const queueOf = (state, seat) => (state.players[seat].queue || []).filter((card) => !state.picks.includes(card));

/** What a player gets to know about their own queue. */
const queueInfo = (state, seat) => ({ queue: queueOf(state, seat), lost: lostOf(state, seat) });

/** Cards someone else took while they were in this player's queue, until the player has seen it. */
function lostOf(state, seat) {
  const order = orderOf(state);
  const { queue = [], lost = [] } = state.players[seat];
  return [...new Set([...lost, ...queue])].filter((card) => {
    const slot = state.picks.indexOf(card);
    return slot >= 0 && order[slot] !== seat;
  });
}

/** Picks from the queues for as long as whoever may pick has a card waiting. */
function pickQueued(state) {
  const order = orderOf(state);
  let next = state;
  for (;;) {
    const slot = [...owedSlots(next), next.picks.length].find((open) => open < order.length && queueOf(next, order[open]).length);
    if (slot === undefined) break;
    next = fillSlot(next, slot, queueOf(next, order[slot])[0]);
  }
  return { ...next, players: next.players.map((player, seat) => ({ ...player, ...queueInfo(next, seat) })) };
}

/** The players once `freed` cards are back in the pool: at the front of any queue they were taken out of. */
const requeue = (state, freed) => state.players.map((player) => {
  const back = (player.lost || []).filter((card) => freed.includes(card));
  if (!back.length) return player;
  return { ...player, queue: [...back, ...(player.queue || [])], lost: player.lost.filter((card) => !freed.includes(card)) };
});

function setQueue(state, body, ctx) {
  const seat = body.key ? state.players.findIndex((player) => player.key === String(body.key)) : -1;
  if (seat < 0) return fail('key');
  if (body.seen) {
    const players = state.players.map((player, i) => (i === seat ? { ...player, queue: queueOf(state, seat), lost: [] } : player));
    return { result: { ok: true, queue: queueOf(state, seat), lost: [] }, state: { ...state, players } };
  }
  if (!Array.isArray(body.queue)) return { result: { ok: true, ...queueInfo(state, seat) } };
  const queue = [...new Set(body.queue)].filter((card) => Number.isInteger(card) && card >= 0 && card < state.size).slice(0, QUEUE_MAX);
  const changed = pickQueued({ ...state, players: state.players.map((player, i) => (i === seat ? { ...player, queue } : player)) });
  // `updated` tells the page when the last pick was: a queue alone doesn't move it.
  const next = { ...changed, updated: changed.log.length > state.log.length ? ctx.now : state.updated };
  return { result: { ok: true, ...queueInfo(next, seat) }, state: next };
}

/** One draft POST → { result, state?, cards?, remove? }; `state` is the draft it names, or null. */
export function handleDraft(state, body, ctx) {
  const action = String(body.action || '');
  if (!['draft-pick', 'draft-queue'].includes(action) && !ctx.isAdmin(String(body.admin || ''))) return fail('admin');
  if (action === 'draft-create') return createDraft(body, ctx);
  if (!state) return fail('gone');
  if (action === 'draft-pick') return pickCard(state, body, ctx);
  if (action === 'draft-queue') return setQueue(state, body, ctx);
  if (action === 'draft-links') return { result: { ok: true, links: linksOf(state) } };
  if (action === 'draft-remove') return { result: { ok: true }, remove: true };
  if (['draft-skip', 'draft-undo', 'draft-rewind'].includes(action) && body.since !== state.updated) return fail('changed');
  if (action === 'draft-skip') {
    if (state.picks.length >= orderOf(state).length) return fail('empty');
    const change = { picks: [...state.picks, SKIPPED], log: [...state.log, state.picks.length] };
    return { result: { ok: true }, state: { ...pickQueued({ ...state, ...change }), updated: ctx.now } };
  }
  if (action === 'draft-rewind') {
    const { keep } = body;
    if (!Number.isInteger(keep) || keep < 0 || keep >= state.picks.length) return fail('empty');
    const change = {
      picks: state.picks.slice(0, keep),
      log: state.log.filter((entry) => (entry < 0 ? -entry - 1 : entry) < keep),
      players: requeue(state, state.picks.slice(keep)),
      rewound: { picks: state.picks, log: state.log, at: ctx.now },
    };
    return { result: { ok: true }, state: { ...state, ...change, updated: ctx.now } };
  }
  if (action === 'draft-undo' && state.rewound && state.rewound.at === state.updated) {
    const { picks, log } = state.rewound;
    return { result: { ok: true }, state: { ...state, picks, log, rewound: null, updated: ctx.now } };
  }
  if (action === 'draft-undo') {
    if (!state.log.length) return fail('empty');
    const last = state.log[state.log.length - 1];
    // No pickQueued here: it would pick for the player whose pick was just taken back.
    const picks = last < 0 ? state.picks.map((card, slot) => (slot === -last - 1 ? SKIPPED : card)) : state.picks.slice(0, last);
    const players = requeue(state, [state.picks[last < 0 ? -last - 1 : last]]);
    return { result: { ok: true }, state: { ...state, players, picks, log: state.log.slice(0, -1), updated: ctx.now } };
  }
  return fail('action');
}
