import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as rules from '../../draft-server/rules.js';

// The draft rules: the server's (draft-server/rules.js), and the Meetups script's copy, the fallback.
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const script = read('apps-script/Code.js');
const { joinCells, splitCells } = runInContext(`${script}\n;({ joinCells, splitCells })`, createContext({}));
/** Plain JavaScript shared with the server: its replies are checked here by value. */
const { draftView, handleDraft, pickOrder } = rules as Record<string, (...args: any[]) => any>;
/** Without what JSON leaves out, as the page gets it. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

const BOSS = 'boss';
let ids = 0;
let keys = 0;
const ctx = { now: 1000, newId: () => `d${++ids}`, newKey: () => `key${++keys}`, isAdmin: (key: string) => key === BOSS };
const cards = Array.from({ length: 12 }, (_, i) => [`Card ${i}`, '386ea9eb-abc1-4862-aa2d-8fb808d79490', 'W', 'Creature', i, 0]);
const create = { action: 'draft-create', admin: BOSS, name: 'Test', cube: 'abc', players: ['Ann', 'Bo', 'Cy'], rounds: 3, doubleAfter: 1, cards };

/** One draft, changed by each action in turn; `last` is the last reply. */
let state: any;
const act = (body: object, extra: object = {}) => {
  const outcome = handleDraft(state, body, { ...ctx, ...extra });
  if (outcome.state) state = outcome.state;
  return outcome.result;
};
const pick = (key: string, card: number, slot = state.picks.length) => act({ action: 'draft-pick', key, card, slot });

beforeEach(() => {
  ids = 0;
  keys = 0;
  state = null;
});

it('are the same in the fallback, function by function', () => {
  const source = read('draft-server/rules.js').replace(/^export /gm, '').split('*/\n').slice(1).join('*/\n').trim();
  const parts = source.split(/\n(?=\/\*\*|function |const )/).map((part) => part.trim());
  expect(parts.length).toBeGreaterThan(20);
  for (const part of parts) expect(script).toContain(part);
});

describe('pickOrder', () => {
  it('snakes back and forth', () => {
    expect(plain(pickOrder(3, 3, 3))).toEqual([0, 1, 2, 2, 1, 0, 0, 1, 2]);
  });
  it('takes two cards a turn after the single picks, with one left over when the count is odd', () => {
    expect(plain(pickOrder(2, 3, 1))).toEqual([0, 1, 1, 1, 0, 0]);
    expect(plain(pickOrder(2, 4, 1))).toEqual([0, 1, 1, 1, 0, 0, 0, 1]);
  });
  it('gives everyone the same number of picks', () => {
    for (const [players, rounds, single] of [[4, 45, 25], [8, 45, 0], [5, 31, 20]]) {
      const order = plain(pickOrder(players, rounds, single)) as number[];
      for (let seat = 0; seat < players; seat++) expect(order.filter((s) => s === seat)).toHaveLength(rounds);
    }
  });
});

describe('draft-create', () => {
  it('needs the owner key', () => {
    expect(act({ ...create, admin: 'nope' })).toMatchObject({ ok: false, error: 'admin' });
    expect(state).toBeNull();
  });
  it('returns a private key per player, in seat order', () => {
    const reply = act(create);
    expect(reply).toMatchObject({ ok: true, id: 'd1' });
    expect(plain(reply.links)).toEqual([{ name: 'Ann', key: 'key1' }, { name: 'Bo', key: 'key2' }, { name: 'Cy', key: 'key3' }]);
  });
  it.each([
    ['players', { players: ['Ann'] }],
    ['players', { players: ['Ann', 'Ann'] }],
    ['players', { players: Array.from({ length: 13 }, (_, i) => `P${i}`) }],
    ['rounds', { rounds: 0 }],
    ['cards', { cards: [] }],
    ['short', { rounds: 5 }],
  ])('refuses bad settings: %s', (error, change) => {
    expect(act({ ...create, ...change })).toMatchObject({ ok: false, error });
  });
});

describe('draft-pick', () => {
  beforeEach(() => act(create));

  it('takes turns in order', () => {
    expect(pick('key2', 0)).toMatchObject({ ok: false, error: 'turn' });
    expect(pick('key1', 0)).toMatchObject({ ok: true });
    expect(pick('key2', 1)).toMatchObject({ ok: true });
    expect(plain(draftView(state).next).slice(0, 4)).toEqual([2, 2, 2, 1]);
  });
  it('refuses a taken card, an unknown card and an unknown key', () => {
    pick('key1', 0);
    expect(pick('key2', 0)).toMatchObject({ ok: false, error: 'taken' });
    expect(pick('key2', 99)).toMatchObject({ ok: false, error: 'card' });
    expect(pick('key2', 1.5)).toMatchObject({ ok: false, error: 'card' });
    expect(pick('', 3)).toMatchObject({ ok: false, error: 'key' });
    expect(pick('nope', 3)).toMatchObject({ ok: false, error: 'key' });
  });
  it('counts a pick sent twice once', () => {
    pick('key1', 0, 0);
    pick('key2', 1, 1);
    pick('key3', 2, 2);
    expect(pick('key3', 2, 2)).toMatchObject({ ok: true });
    expect(plain(state.picks)).toEqual([0, 1, 2]);
  });
  it('refuses a pick made for an earlier slot', () => {
    for (const [key, card] of [['key1', 0], ['key2', 1], ['key3', 2]] as const) pick(key, card);
    expect(pick('key3', 5, 2)).toMatchObject({ ok: false, error: 'turn' });
  });
  it('ends when everyone has their cards', () => {
    const order = plain(pickOrder(3, 3, 1)) as number[];
    order.forEach((seat, i) => expect(pick(`key${seat + 1}`, i)).toMatchObject({ ok: true }));
    expect(draftView(state)).toMatchObject({ done: true });
    expect(pick('key1', 11)).toMatchObject({ ok: false, error: 'turn' });
  });
});

describe('skip and undo', () => {
  beforeEach(() => act(create));
  const skip = (admin = BOSS) => act({ action: 'draft-skip', admin, since: state.updated });
  const undo = (admin = BOSS) => act({ action: 'draft-undo', admin, since: state.updated });

  it('are for the owner only', () => {
    pick('key1', 0);
    expect(skip('key1')).toMatchObject({ ok: false, error: 'admin' });
    expect(undo('key1')).toMatchObject({ ok: false, error: 'admin' });
  });
  it('refuse when someone picked after the owner last looked', () => {
    const seen = state.updated;
    act({ action: 'draft-pick', key: 'key1', card: 0, slot: 0 }, { now: 2000 });
    for (const action of ['draft-skip', 'draft-undo']) {
      expect(act({ action, admin: BOSS, since: seen })).toMatchObject({ ok: false, error: 'changed' });
    }
    expect(plain(state.picks)).toEqual([0]);
  });
  it('lets a skipped player catch up at any time', () => {
    skip();
    expect(plain(draftView(state).next)[0]).toBe(1);
    pick('key2', 1);
    expect(plain(draftView(state).owed)).toEqual([0]);
    expect(pick('key1', 5, 0)).toMatchObject({ ok: true });
    expect(plain(state.picks)).toEqual([5, 1]);
    expect(plain(draftView(state).owed)).toEqual([]);
  });
  it('is not done while a skipped pick is owed', () => {
    skip();
    const order = plain(pickOrder(3, 3, 1)) as number[];
    order.slice(1).forEach((seat, i) => act({ action: 'draft-pick', key: `key${seat + 1}`, card: i, slot: i + 1 }));
    expect(draftView(state)).toMatchObject({ done: false });
    act({ action: 'draft-pick', key: 'key1', card: 11, slot: 0 });
    expect(draftView(state)).toMatchObject({ done: true });
  });
  it('undoes the latest change, whatever it was', () => {
    skip();
    pick('key2', 1);
    pick('key1', 5, 0);
    undo();
    expect(plain(state.picks)).toEqual([-1, 1]);
    undo();
    undo();
    expect(plain(state.picks)).toEqual([]);
    expect(undo()).toMatchObject({ ok: false, error: 'empty' });
  });
});

describe('draft-rewind', () => {
  beforeEach(() => act(create));
  let clock = 1000;
  /** Each change at its own time, as `since` and undo-after-reset tell changes apart by it. */
  const at = (body: object) => act(body, { now: ++clock });
  const pickAt = (key: string, card: number, slot = state.picks.length) => at({ action: 'draft-pick', key, card, slot });
  const rewind = (keep: unknown, admin = BOSS, since = state.updated) => at({ action: 'draft-rewind', admin, keep, since });
  const undo = () => at({ action: 'draft-undo', admin: BOSS, since: state.updated });
  const start = () => [['key1', 0], ['key2', 1], ['key3', 2], ['key3', 3], ['key3', 4]].forEach(([key, card]) => pickAt(key as string, card as number));

  it('keeps the first picks and goes on from there', () => {
    start();
    expect(rewind(2)).toMatchObject({ ok: true });
    expect(plain(state.picks)).toEqual([0, 1]);
    expect(plain(draftView(state).next)[0]).toBe(2);
    expect(pickAt('key3', 4)).toMatchObject({ ok: true });
  });
  it('can start the draft over', () => {
    start();
    rewind(0);
    expect(plain(state.picks)).toEqual([]);
    expect(undo()).toMatchObject({ ok: true });
    expect(plain(state.picks)).toEqual([0, 1, 2, 3, 4]);
  });
  it('is brought back by undo, but only until the next pick', () => {
    start();
    rewind(3);
    undo();
    expect(plain(state.picks)).toEqual([0, 1, 2, 3, 4]);
    rewind(3);
    pickAt('key3', 9);
    undo();
    expect(plain(state.picks)).toEqual([0, 1, 2]);
    undo();
    expect(plain(state.picks)).toEqual([0, 1]);
  });
  it('keeps skipped picks owed, and undo still works on what is left', () => {
    pickAt('key1', 0);
    at({ action: 'draft-skip', admin: BOSS, since: state.updated });
    pickAt('key3', 2);
    pickAt('key2', 7, 1);
    rewind(2);
    expect(plain(state.picks)).toEqual([0, 7]);
    pickAt('key3', 5);
    undo();
    undo();
    expect(plain(state.picks)).toEqual([0, -1]);
    expect(plain(draftView(state).owed)).toEqual([1]);
  });
  it('puts cards back in the queues they were taken out of, without picking from them', () => {
    at({ action: 'draft-queue', key: 'key2', queue: [0, 9] });
    pickAt('key1', 0);
    expect(plain(state.picks)).toEqual([0, 9]);
    rewind(0);
    expect(plain(state.picks)).toEqual([]);
    expect(plain(at({ action: 'draft-queue', key: 'key2' }))).toMatchObject({ queue: [0], lost: [] });
  });
  it('is for the owner, on the draft as they saw it, to a pick that exists', () => {
    start();
    expect(rewind(2, 'key1')).toMatchObject({ ok: false, error: 'admin' });
    expect(rewind(2, BOSS, 1)).toMatchObject({ ok: false, error: 'changed' });
    for (const keep of [5, 6, -1, 1.5, '2', null]) expect(rewind(keep)).toMatchObject({ ok: false, error: 'empty' });
    expect(state.picks).toHaveLength(5);
  });
  it('shows nobody the removed picks', () => {
    start();
    rewind(1);
    expect(JSON.stringify(draftView(state))).not.toContain('rewound');
  });
});

describe('draft-queue', () => {
  beforeEach(() => act(create));
  const queue = (key: string, cards?: unknown) => act({ action: 'draft-queue', key, ...(cards === undefined ? {} : { queue: cards }) });

  it('picks the first card still there when the turn comes', () => {
    queue('key2', [0, 4, 5]);
    pick('key1', 0);
    expect(plain(state.picks)).toEqual([0, 4]);
    expect(plain(queue('key2').queue)).toEqual([5]);
  });
  it('runs on through everyone who has a queue, two cards at a time included', () => {
    queue('key2', [4, 5, 6]);
    queue('key3', [7, 8, 9]);
    pick('key1', 0);
    expect(plain(state.picks)).toEqual([0, 4, 7, 8, 9, 5, 6]);
    expect(plain(draftView(state).next)[0]).toBe(0);
  });
  it('picks at once when it is already their turn', () => {
    expect(plain(queue('key1', [3]).queue)).toEqual([]);
    expect(plain(state.picks)).toEqual([3]);
  });
  it('fills a skipped pick', () => {
    act({ action: 'draft-skip', admin: BOSS, since: state.updated });
    queue('key1', [9]);
    expect(plain(state.picks)).toEqual([9]);
  });
  it('goes on after a skip, and waits after an undo', () => {
    queue('key2', [4, 5]);
    act({ action: 'draft-skip', admin: BOSS, since: state.updated });
    expect(plain(state.picks)).toEqual([-1, 4]);
    act({ action: 'draft-undo', admin: BOSS, since: state.updated });
    expect(plain(state.picks)).toEqual([-1]);
    expect(plain(queue('key2').queue)).toEqual([5]);
  });
  it('drops repeats, unknown cards and cards already taken', () => {
    pick('key1', 0);
    pick('key2', 1);
    expect(plain(queue('key1', [0, 5, 5, 99, 'x', 6]).queue)).toEqual([5, 6]);
  });
  it('tells a player which queued cards others took, until they have seen it', () => {
    queue('key2', [0, 4, 5]);
    queue('key3', [5]);
    pick('key1', 0);
    // Bo's queue then picked 4 (not lost: it's his) and Cy's picked 5.
    expect(plain(queue('key2'))).toMatchObject({ queue: [], lost: [0, 5] });
    expect(plain(queue('key3'))).toMatchObject({ queue: [], lost: [] });
    expect(plain(act({ action: 'draft-queue', key: 'key2', seen: true }))).toMatchObject({ ok: true, lost: [] });
    expect(plain(queue('key2'))).toMatchObject({ lost: [] });
    expect(JSON.stringify(draftView(state))).not.toContain('lost');
  });
  it('puts a card back in the queue it was taken out of when that pick is undone', () => {
    queue('key3', [0, 7]);
    pick('key1', 0);
    expect(plain(queue('key3'))).toMatchObject({ queue: [7], lost: [0] });
    act({ action: 'draft-undo', admin: BOSS, since: state.updated });
    expect(plain(queue('key3'))).toMatchObject({ queue: [0, 7], lost: [] });
    expect(plain(state.picks)).toEqual([]);
  });
  it('stops at the end of the draft', () => {
    for (const key of ['key1', 'key2', 'key3']) queue(key, Array.from({ length: 12 }, (_, i) => i));
    expect(draftView(state)).toMatchObject({ done: true });
    expect(state.picks).toHaveLength(9);
  });
  it('is for its own player only', () => {
    expect(queue('nope', [1])).toMatchObject({ ok: false, error: 'key' });
    queue('key2', [7, 8]);
    expect(JSON.stringify(draftView(state))).not.toContain('queue');
    expect(JSON.stringify(act({ action: 'draft-links', admin: BOSS }).links)).not.toContain('queue');
    expect(plain(queue('key3').queue)).toEqual([]);
  });
  it("doesn't count as a pick for the time shown", () => {
    act({ action: 'draft-queue', key: 'key2', queue: [7] }, { now: 5000 });
    expect(draftView(state)).toMatchObject({ since: 1000 });
  });
});

describe('what everyone can see', () => {
  it('never includes a player key', () => {
    act(create);
    pick('key1', 0);
    expect(JSON.stringify(draftView(state))).not.toContain('key1');
    expect(plain(draftView(state))).toMatchObject({ name: 'Test', players: ['Ann', 'Bo', 'Cy'], picks: [[0, 0]], total: 9, since: 1000 });
  });
  it('gives the links again to the owner only', () => {
    act(create);
    expect(act({ action: 'draft-links', admin: 'nope' })).toMatchObject({ ok: false, error: 'admin' });
    expect(plain(act({ action: 'draft-links', admin: BOSS }).links)[2]).toEqual({ name: 'Cy', key: 'key3' });
  });
  it('answers for a draft that is gone', () => {
    expect(act({ action: 'draft-pick', key: 'key1', card: 0, slot: 0 })).toMatchObject({ ok: false, error: 'gone' });
  });
});

describe('card list in cells', () => {
  it('survives splitting over cells, none of which Sheets could read as a formula', () => {
    const text = `=${'x'.repeat(100000)}`;
    const cells = plain(splitCells(text)) as string[];
    expect(cells.every((cell) => cell.length <= 50000 && cell.startsWith('|'))).toBe(true);
    expect(joinCells(cells)).toBe(text);
  });
});
