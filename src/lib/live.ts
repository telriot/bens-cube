/**
 * A page's open line to a draft: the server says at once when something changes. Phones drop such
 * lines when they lock, often without a word, so this one is checked with a ping, opened again when it
 * is gone, and checked first thing when the page is back on screen. While it is down the page asks
 * for news by itself (see DraftRoom).
 */
export interface LiveOptions<T> {
  url: string;
  onMessage: (data: T) => void;
  onUp: (up: boolean) => void;
  /** Is the page on screen? Nothing is retried or checked while it isn't. */
  visible?: () => boolean;
  open?: (url: string) => WebSocket;
}

export const PING_EVERY = 25_000;
/** No answer to a ping within this long: the line is dead. */
export const PONG_WITHIN = 5_000;
/** An attempt to open that hangs this long is given up. */
export const OPEN_WITHIN = 8_000;
export const RETRY_FIRST = 1_000;
export const RETRY_MOST = 30_000;

export function connectLive<T>({
  url, onMessage, onUp, visible = () => document.visibilityState === 'visible', open = (to) => new WebSocket(to),
}: LiveOptions<T>) {
  let socket: WebSocket | null = null;
  let up = false;
  let closed = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;

  const setUp = (now: boolean) => {
    if (up === now) return;
    up = now;
    onUp(now);
  };

  /** Lets go of the line without waiting for its close event, which a dead one may never send. */
  const drop = () => {
    clearTimeout(deadline);
    deadline = undefined;
    const old = socket;
    socket = null;
    setUp(false);
    try {
      old?.close();
    } catch {
      // already gone
    }
  };

  const again = () => {
    drop();
    if (closed) return;
    clearTimeout(retry);
    const wait = Math.min(RETRY_MOST, RETRY_FIRST * 2 ** failures++);
    retry = setTimeout(() => visible() && start(), wait);
  };

  const start = () => {
    if (closed || socket) return;
    clearTimeout(retry);
    let mine: WebSocket;
    try {
      mine = open(url);
    } catch {
      again();
      return;
    }
    socket = mine;
    deadline = setTimeout(() => socket === mine && again(), OPEN_WITHIN);
    mine.onmessage = (event) => {
      if (socket !== mine) return;
      // Anything heard shows the line works.
      clearTimeout(deadline);
      deadline = undefined;
      failures = 0;
      setUp(true);
      if (event.data !== 'pong') onMessage(JSON.parse(String(event.data)) as T);
    };
    mine.onclose = () => socket === mine && again();
    mine.onerror = () => socket === mine && again();
  };

  const ping = () => {
    if (!socket || deadline || !up) return;
    const mine = socket;
    try {
      mine.send('ping');
    } catch {
      again();
      return;
    }
    deadline = setTimeout(() => socket === mine && again(), PONG_WITHIN);
  };

  const pings = setInterval(() => visible() && ping(), PING_EVERY);
  start();

  return {
    /** The page is back on screen: check the line, or open it now rather than at the next retry. */
    wake() {
      if (socket) return ping();
      failures = 0;
      start();
    },
    close() {
      closed = true;
      clearInterval(pings);
      clearTimeout(retry);
      drop();
    },
  };
}
