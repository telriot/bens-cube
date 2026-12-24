import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectLive, OPEN_WITHIN, PING_EVERY, PONG_WITHIN, RETRY_FIRST, RETRY_MOST } from './live';

/** A line the test plays the other end of. */
class Line {
  static all: Line[] = [];
  sent: string[] = [];
  closed = false;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  constructor() { Line.all.push(this); }
  send(text: string) { this.sent.push(text); }
  close() { this.closed = true; }
  says(data: unknown) { this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) }); }
}
const last = () => Line.all[Line.all.length - 1];
let onScreen: boolean;
let heard: unknown[];
let ups: boolean[];
const connect = () => connectLive({ url: 'ws://x', onMessage: (data) => heard.push(data), onUp: (up) => ups.push(up), visible: () => onScreen, open: () => new Line() as unknown as WebSocket });

beforeEach(() => {
  vi.useFakeTimers();
  Line.all = [];
  onScreen = true;
  heard = [];
  ups = [];
});
afterEach(() => vi.useRealTimers());

describe('connectLive', () => {
  it('is up once it hears something, and passes it on', () => {
    connect();
    expect(ups).toEqual([]);
    last().says({ draft: 1 });
    expect(ups).toEqual([true]);
    expect(heard).toEqual([{ draft: 1 }]);
  });
  it('checks a quiet line, and keeps it when it answers', () => {
    connect();
    last().says({ draft: 1 });
    vi.advanceTimersByTime(PING_EVERY);
    expect(last().sent).toEqual(['ping']);
    last().says('pong');
    vi.advanceTimersByTime(PONG_WITHIN + 1000);
    expect(Line.all).toHaveLength(1);
    expect(heard).toHaveLength(1);
  });
  it('replaces a line that died without a word', () => {
    connect();
    last().says({ draft: 1 });
    vi.advanceTimersByTime(PING_EVERY + PONG_WITHIN);
    expect(ups).toEqual([true, false]);
    expect(Line.all[0].closed).toBe(true);
    vi.advanceTimersByTime(RETRY_FIRST);
    expect(Line.all).toHaveLength(2);
    Line.all[0].says({ draft: 'late' });
    expect(heard).toEqual([{ draft: 1 }]);
    last().says({ draft: 2 });
    expect(ups).toEqual([true, false, true]);
  });
  it('checks at once when the phone wakes up', () => {
    const live = connect();
    last().says({ draft: 1 });
    live.wake();
    expect(last().sent).toEqual(['ping']);
    vi.advanceTimersByTime(PONG_WITHIN + RETRY_FIRST);
    expect(Line.all).toHaveLength(2);
  });
  it('waits while the page is off screen, and opens on waking', () => {
    const live = connect();
    last().says({ draft: 1 });
    onScreen = false;
    last().onclose?.();
    vi.advanceTimersByTime(10 * RETRY_MOST);
    expect(Line.all).toHaveLength(1);
    onScreen = true;
    live.wake();
    expect(Line.all).toHaveLength(2);
  });
  it('tries less and less often while the server is away, then promptly again', () => {
    connect();
    for (let i = 0; i < 8; i++) {
      last().onerror?.();
      vi.advanceTimersByTime(RETRY_MOST);
    }
    const tried = Line.all.length;
    last().onclose?.();
    vi.advanceTimersByTime(RETRY_MOST - 1);
    expect(Line.all).toHaveLength(tried);
    vi.advanceTimersByTime(1);
    last().says({ draft: 1 });
    last().onclose?.();
    vi.advanceTimersByTime(RETRY_FIRST);
    expect(Line.all).toHaveLength(tried + 2);
  });
  it('gives up on an attempt that hangs', () => {
    connect();
    vi.advanceTimersByTime(OPEN_WITHIN + RETRY_FIRST);
    expect(Line.all).toHaveLength(2);
    expect(ups).toEqual([]);
  });
  it('counts an error followed by a close once', () => {
    connect();
    const line = last();
    line.onerror?.();
    line.onclose?.();
    vi.advanceTimersByTime(RETRY_FIRST);
    expect(Line.all).toHaveLength(2);
  });
  it('stays closed once closed', () => {
    const live = connect();
    last().says({ draft: 1 });
    live.close();
    live.wake();
    vi.advanceTimersByTime(10 * RETRY_MOST);
    expect(Line.all).toHaveLength(1);
    expect(last().closed).toBe(true);
  });
});
