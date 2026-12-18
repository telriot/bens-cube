import { describe, expect, it } from 'vitest';
import { dateLabel, predict, SENDING, timeLabel, todayInJapan, weekendDays, type Meetup } from './meetups';

describe('dates', () => {
  it('uses the date in Japan', () => {
    expect(todayInJapan(new Date('2027-03-05T16:00:00Z'))).toBe('2027-03-06');
  });
  it('lists the weekend days of the next six weeks from today', () => {
    const days = weekendDays('2027-03-06'); // a Saturday
    expect(days.slice(0, 3)).toEqual(['2027-03-06', '2027-03-07', '2027-03-13']);
    expect(days).toHaveLength(12);
    expect(days.at(-1)).toBe('2027-04-11');
  });
  it('labels dates in both languages', () => {
    expect(dateLabel('2027-03-07', 'ja')).toBe('3/7(日)');
    expect(dateLabel('2027-03-07', 'en')).toBe('Sun 7 Mar');
  });
  it('labels start times in both languages', () => {
    expect(timeLabel(15, 'ja')).toBe('15:00〜');
    expect(timeLabel(15, 'en')).toBe('from 15:00');
  });
});

describe('predict', () => {
  const ken: Meetup = { id: 'r1', date: '2027-03-06', from: 15, place: '', status: 'pending', names: ['Ken', 'Mio'], ids: ['r1', 'j1'] };
  const yuki: Meetup = { id: 'r2', date: '2027-03-07', from: 14, place: 'Yuki’s', status: 'ok', names: ['Yuki'], ids: ['r2'] };
  const list = [ken, yuki];

  it('adds a request in date order, marked as sending', () => {
    const next = predict(list, { action: 'request', date: '2027-03-06', from: 14, name: 'Aya', place: '' });
    expect(next.map((meetup) => meetup.names[0])).toEqual(['Aya', 'Ken', 'Yuki']);
    expect(next[0]).toMatchObject({ id: SENDING, status: 'pending', sending: true });
  });
  it('adds and removes joiners', () => {
    expect(predict(list, { action: 'join', id: 'r2', name: 'Aya' })[1]).toMatchObject({ names: ['Yuki', 'Aya'], sending: true });
    expect(predict(list, { action: 'cancel', id: 'j1', key: 'k' })[0]).toMatchObject({ names: ['Ken'], ids: ['r1'] });
  });
  it('drops cancelled and removed requests and sets the owner\'s status', () => {
    expect(predict(list, { action: 'cancel', id: 'r1', key: 'k' })).toEqual([yuki]);
    expect(predict(list, { action: 'remove', id: 'r2', admin: 'a' })).toEqual([ken]);
    expect(predict(list, { action: 'decline', id: 'r1', admin: 'a' })[0].status).toBe('declined');
  });
});
