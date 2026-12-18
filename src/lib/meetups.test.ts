import { describe, expect, it } from 'vitest';
import { dateLabel, timeLabel, todayInJapan, weekendDays } from './meetups';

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
