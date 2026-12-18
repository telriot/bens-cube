import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { beforeEach, describe, expect, it } from 'vitest';

// The Apps Script web app (apps-script/Code.js): its pure functions, run outside Apps Script.
const source = readFileSync(new URL('../../apps-script/Code.js', import.meta.url), 'utf8');
const { applyOutcome, expiredEmails, handle, listMeetups, mailText, weekendDays } = runInContext(
  `${source}\n;({ applyOutcome, expiredEmails, handle, listMeetups, mailText, weekendDays })`,
  createContext({}),
);

type Row = Record<string, string | number>;
const TODAY = '2027-03-02'; // a Tuesday
const NOW = Date.UTC(2027, 2, 2, 3);
let ids = 0;
let keys = 0;
const ctx = {
  today: TODAY,
  now: NOW,
  newId: () => `id${++ids}`,
  newKey: () => `key${++keys}`,
  hash: (key: string) => `#${key}`,
  isAdmin: (key: string) => key === 'boss',
};

/** Applies POSTs in turn, as doPost does with the sheet. */
function run(rows: Row[], ...bodies: object[]) {
  const results = [];
  for (const body of bodies) {
    const outcome = handle(rows, body, ctx);
    rows.splice(0, rows.length, ...applyOutcome(rows, outcome));
    results.push(outcome);
  }
  return results;
}

describe('weekendDays', () => {
  it('matches the site', () => {
    expect(weekendDays('2027-03-06').slice(0, 3)).toEqual(['2027-03-06', '2027-03-07', '2027-03-13']);
    expect(weekendDays('2027-03-06')).toHaveLength(12);
  });
});

describe('handle and listMeetups', () => {
  beforeEach(() => {
    ids = 0;
    keys = 0;
  });

  it('lists a request with its joiners', () => {
    const rows: Row[] = [];
    const [request, join] = run(rows,
      { action: 'request', date: '2027-03-06', from: 18, name: '  Ken  ', place: ' Ken’s   flat ' },
      { action: 'join', id: 'id1', name: 'Mio' });
    expect(request.result).toEqual({ ok: true, id: 'id1', key: 'key1' });
    expect(join.result).toEqual({ ok: true, id: 'id2', key: 'key2' });
    expect(rows[0]).toMatchObject({ name: 'Ken', status: 'pending', keyHash: '#key1' });
    expect(listMeetups(rows, TODAY, NOW)).toEqual([
      { id: 'id1', date: '2027-03-06', from: 18, place: 'Ken’s flat', status: 'pending', names: ['Ken', 'Mio'], ids: ['id1', 'id2'] },
    ]);
  });

  it('rejects bad requests and double joins', () => {
    const rows: Row[] = [];
    const errors = run(rows,
      { action: 'request', date: '2027-03-08', from: 14, name: 'Monday' },
      { action: 'request', date: '2027-03-06', from: 19, name: 'Late' },
      { action: 'request', date: '2027-03-06', from: 14, name: '' },
      { action: 'request', date: '2027-03-06', from: 14, name: 'Ken' },
      { action: 'join', id: 'id1', name: 'Ken' },
      { action: 'join', id: 'nope', name: 'Mio' },
      { action: 'dance' },
    ).map((outcome) => outcome.result.error);
    expect(errors).toEqual(['date', 'from', 'name', undefined, 'joined', 'gone', 'action']);
  });

  it('lets only the sender cancel, and drops cancelled entries from the list', () => {
    const rows: Row[] = [];
    run(rows,
      { action: 'request', date: '2027-03-06', from: 14, name: 'Ken' },
      { action: 'join', id: 'id1', name: 'Mio' });
    const [wrong, leave] = run(rows, { action: 'cancel', id: 'id2', key: 'key1' }, { action: 'cancel', id: 'id2', key: 'key2' });
    expect(wrong.result.error).toBe('key');
    expect(leave.result).toEqual({ ok: true });
    expect(listMeetups(rows, TODAY, NOW)[0].names).toEqual(['Ken']);
    run(rows, { action: 'cancel', id: 'id1', key: 'key1' });
    expect(listMeetups(rows, TODAY, NOW)).toEqual([]);
    expect(run(rows, { action: 'join', id: 'id1', name: 'Yuki' })[0].result.error).toBe('gone');
  });

  it('lets only Ben approve, decline or remove; declined ones show for a day', () => {
    const rows: Row[] = [];
    run(rows,
      { action: 'request', date: '2027-03-06', from: 14, name: 'Ken' },
      { action: 'request', date: '2027-03-07', from: 15, name: 'Yuki' });
    expect(run(rows, { action: 'approve', id: 'id1', admin: 'guess' })[0].result.error).toBe('admin');
    run(rows,
      { action: 'approve', id: 'id1', admin: 'boss' },
      { action: 'decline', id: 'id2', admin: 'boss' });
    expect(listMeetups(rows, TODAY, NOW).map((meetup: { status: string }) => meetup.status)).toEqual(['ok', 'declined']);
    expect(listMeetups(rows, TODAY, NOW + 25 * 3600 * 1000)).toHaveLength(1);
    expect(run(rows, { action: 'join', id: 'id2', name: 'Mio' })[0].result.error).toBe('gone');
    run(rows, { action: 'remove', id: 'id1', admin: 'boss' });
    expect(listMeetups(rows, TODAY, NOW)).toHaveLength(1);
  });

  it('leaves the place empty for the usual one, also on rows from before the column', () => {
    const rows: Row[] = [];
    run(rows, { action: 'request', date: '2027-03-06', from: 14, name: 'Ken' });
    expect(rows[0].place).toBe('');
    delete rows[0].place;
    expect(listMeetups(rows, TODAY, NOW)[0].place).toBe('');
  });

  it('hides requests whose day has passed', () => {
    const rows: Row[] = [];
    run(rows, { action: 'request', date: '2027-03-06', from: 14, name: 'Ken' });
    expect(listMeetups(rows, '2027-03-07', NOW)).toEqual([]);
  });
});

describe('emails', () => {
  const who = (outcome: { mails?: { to: string; event: string }[] }) => (outcome.mails ?? []).map((mail) => `${mail.event} ${mail.to}`);

  beforeEach(() => {
    ids = 0;
    keys = 0;
  });

  it('keeps addresses out of the list and refuses bad ones', () => {
    const rows: Row[] = [];
    const [bad, good] = run(rows,
      { action: 'request', date: '2027-03-06', from: 14, name: 'Ken', email: 'ken@' },
      { action: 'request', date: '2027-03-06', from: 14, name: 'Ken', email: ' ken@example.com ' });
    expect(bad.result.error).toBe('email');
    expect(good.result.ok).toBe(true);
    expect(rows[0].email).toBe('ken@example.com');
    expect(JSON.stringify(listMeetups(rows, TODAY, NOW))).not.toContain('example.com');
  });

  it('mails everyone with an address when Ben decides, once', () => {
    const rows: Row[] = [];
    run(rows,
      { action: 'request', date: '2027-03-06', from: 15, name: 'Ken', email: 'ken@example.com' },
      { action: 'join', id: 'id1', name: 'Mio' },
      { action: 'join', id: 'id1', name: 'Yuki', email: 'yuki@example.com' });
    const [approve, again, decline, remove] = run(rows,
      { action: 'approve', id: 'id1', admin: 'boss' },
      { action: 'approve', id: 'id1', admin: 'boss' },
      { action: 'decline', id: 'id1', admin: 'boss' },
      { action: 'remove', id: 'id1', admin: 'boss' });
    expect(who(approve)).toEqual(['ok ken@example.com', 'ok yuki@example.com']);
    expect(approve.mails[0]).toMatchObject({ name: 'Ken', date: '2027-03-06', from: 15, place: '', names: ['Ken', 'Mio', 'Yuki'] });
    expect(who(again)).toEqual([]);
    expect(who(decline)).toEqual(['declined ken@example.com', 'declined yuki@example.com']);
    expect(who(remove)).toEqual([]); // already declined: nothing new to say
  });

  it('tells joiners when the sender cancels, and a late joiner that it is on', () => {
    const rows: Row[] = [];
    run(rows,
      { action: 'request', date: '2027-03-06', from: 14, name: 'Ken', email: 'ken@example.com' },
      { action: 'join', id: 'id1', name: 'Mio', email: 'mio@example.com' });
    const [early, , late, leave, cancel] = run(rows,
      { action: 'join', id: 'id1', name: 'Aki', email: 'aki@example.com' },
      { action: 'approve', id: 'id1', admin: 'boss' },
      { action: 'join', id: 'id1', name: 'Yuki', email: 'yuki@example.com' },
      { action: 'cancel', id: 'id2', key: 'key2' },
      { action: 'cancel', id: 'id1', key: 'key1' });
    expect(who(early)).toEqual([]);
    expect(who(late)).toEqual(['ok yuki@example.com']);
    expect(late.mails[0].names).toEqual(['Ken', 'Mio', 'Aki', 'Yuki']);
    expect(who(leave)).toEqual([]);
    expect(who(cancel)).toEqual(['cancelled aki@example.com', 'cancelled yuki@example.com']);
  });

  it('writes the mail in Japanese and English', () => {
    const { subject, body } = mailText({ to: 'ken@example.com', name: 'Ken', event: 'ok', date: '2027-03-06', from: 15, place: '', names: ['Ken', 'Mio'] });
    expect(subject).toBe('キューブ会 確定 / Cube meetup confirmed: 3/6(土) 15:00');
    expect(body).toContain('3月6日(土) 15:00〜、Big Red Miyazakiでのキューブ会が確定しました。');
    expect(body).toContain('参加者：Ken、Mio');
    expect(body).toContain('The cube meetup on Sat 6 Mar, from 15:00 at Big Red Miyazaki is confirmed.');
    const declined = mailText({ to: 'x@example.com', name: 'Mio', event: 'declined', date: '2027-03-07', from: 14, place: 'Ken’s flat', names: [] });
    expect(declined.body).toContain('見送り');
    expect(declined.body).not.toContain('Players');
  });

  it('blanks addresses once the day has passed', () => {
    const rows: Row[] = [];
    run(rows,
      { action: 'request', date: '2027-03-06', from: 14, name: 'Ken', email: 'ken@example.com' },
      { action: 'request', date: '2027-03-07', from: 14, name: 'Mio', email: 'mio@example.com' },
      { action: 'request', date: '2027-03-06', from: 16, name: 'Aki' });
    expect(expiredEmails(rows, '2027-03-06')).toEqual([]);
    expect(expiredEmails(rows, '2027-03-07')).toEqual([{ ...rows[0], email: '' }]);
  });
});
