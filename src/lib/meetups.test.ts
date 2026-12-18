import { describe, expect, it } from 'vitest';
import { dateLabel, meetups, parseCsv, readSheet, todayInJapan, validTimes, weekendDays, type Entry } from './meetups';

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
  it('accepts whole hours from 14 to 18, from before to', () => {
    expect(validTimes(14, 18)).toBe(true);
    expect(validTimes(17, 18)).toBe(true);
    expect(validTimes(13, 16)).toBe(false);
    expect(validTimes(15, 19)).toBe(false);
    expect(validTimes(16, 16)).toBe(false);
    expect(validTimes(NaN, 16)).toBe(false);
  });
});

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, commas and CRLF', () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3')).toEqual([['a', 'b, c', 'say "hi"'], ['1', '2', '3']]);
  });
});

describe('readSheet and meetups', () => {
  const csv = [
    'Timestamp,id,date,from,to,name,joins,Status',
    '3/1/2027 10:00:00,a,2027-03-07,14,18,Ken,,ok',
    '3/1/2027 11:00:00,b,2027-03-06,15,17,Yuki,,',
    '3/1/2027 12:00:00,c,2027-03-07,14,18,Mio,a,',
    '3/1/2027 12:30:00,d,2027-03-07,14,18,Mio,a,',
    '3/1/2027 13:00:00,e,2027-02-27,14,18,Old,,',
    '3/1/2027 14:00:00,f,2027-03-08,14,18,Monday,,',
    '3/1/2027 15:00:00,g,2027-03-13,14,20,Late,,',
    '3/1/2027 16:00:00,h,2027-03-13,14,18,,,',
    '3/1/2027 17:00:00,i,2027-03-13,14,18,Lost,zzz,',
  ].join('\n');
  const { entries, confirmed } = readSheet(csv);

  it('reads columns by name and the owner\'s OK', () => {
    expect(entries[0]).toEqual({ id: 'a', date: '2027-03-07', from: 14, to: 18, name: 'Ken', joins: '' } satisfies Entry);
    expect([...confirmed]).toEqual(['a']);
  });
  it('keeps valid weekend requests from today, adds joiners once, sorts by date', () => {
    expect(meetups(entries, confirmed, '2027-03-02')).toEqual([
      { id: 'b', date: '2027-03-06', from: 15, to: 17, names: ['Yuki'], confirmed: false },
      { id: 'a', date: '2027-03-07', from: 14, to: 18, names: ['Ken', 'Mio'], confirmed: true },
    ]);
  });
  it('drops requests once their day has passed', () => {
    expect(meetups(entries, confirmed, '2027-03-07').map((meetup) => meetup.id)).toEqual(['a']);
  });
});
