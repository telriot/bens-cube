/** @OnlyCurrentDoc */
/**
 * Ben's Cube meetups API: a Google Apps Script web app bound to the Sheet
 * "Ben's Cube meetups (Responses)" (Extensions → Apps Script), tab "Meetups". Players request a
 * weekend day with a start hour or join someone's request; Ben approves on the site in owner mode.
 * @OnlyCurrentDoc keeps its only permission to this Sheet: Google blocks unverified scripts that
 * ask for email or all Sheets. Ben's email alerts come from the site posting each change to the
 * old Google Form, whose own response notifications are on.
 *
 * GET  → { meetups: [{ id, date, from, place, status, names, ids }] }, requests from today on;
 *        place '' means the usual one (Big Red Miyazaki, named by the site).
 * POST (JSON as text/plain, so browsers skip the CORS preflight) with an `action`; every reply also
 * carries `meetups`, the list after the change, so the page needs no second call:
 *   request { date, from, name, place? } → { ok, id, key }
 *   join    { id, name }         → { ok, id, key }
 *   cancel  { id, key }          → { ok }   a request or join, by the key returned when it was sent
 *   approve | decline | remove { id, admin } → { ok }   Ben only (ADMIN_KEY in Script Properties)
 * Errors come back as { ok: false, error }; 'busy' when another change holds the lock over 10 s.
 *
 * Edit here, then paste into the Apps Script editor and deploy a new version of the web app
 * (Deploy → Manage deployments → edit → New version), which keeps its URL. The pure functions
 * (weekendDays, listMeetups, handle, applyOutcome) are tested in site/src/lib/meetups-api.test.ts; the
 * constants and dates match site/src/lib/meetups.ts.
 */
const TAB = 'Meetups';
const COLUMNS = ['id', 'kind', 'joins', 'date', 'from', 'name', 'status', 'keyHash', 'created', 'updated', 'place'];
const SITE = 'https://telriot.github.io/bens-cube/meetups/';
const FIRST_HOUR = 14;
const LAST_HOUR = 18;
const WEEKS = 6;
const NAME_MAX = 20;
const PLACE_MAX = 40;
/** Open future requests at most, so spam can't flood the sheet. */
const MAX_OPEN = 30;
/** Declined requests stay listed this long, so the requester sees the answer. */
const DECLINED_FOR = 24 * 60 * 60 * 1000;

// Pure logic (no Apps Script services) ---------------------------------------------------------

const isoDay = (date) => date.toISOString().slice(0, 10);

/** Saturdays and Sundays from today (YYYY-MM-DD, Japan) for the next WEEKS weeks. */
function weekendDays(today) {
  const days = [];
  for (let i = 0; i < WEEKS * 7; i++) {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + i);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) days.push(isoDay(day));
  }
  return days;
}

const cleanText = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
const isLive = (row, today) => row.kind === 'request' && ['pending', 'ok'].includes(row.status) && row.date >= today;
const joinersOf = (rows, id) => rows.filter((row) => row.kind === 'join' && row.joins === id && row.status === 'joined');

/** The public list: live requests plus ones declined in the last day, with everyone in, by date. */
function listMeetups(rows, today, now) {
  return rows
    .filter((row) => row.kind === 'request' && row.date >= today
      && (['pending', 'ok'].includes(row.status) || (row.status === 'declined' && now - Number(row.updated) < DECLINED_FOR)))
    .map((row) => {
      const joins = joinersOf(rows, row.id);
      return {
        id: row.id,
        date: row.date,
        from: Number(row.from),
        place: row.place || '',
        status: row.status,
        names: [row.name, ...joins.map((join) => join.name)],
        ids: [row.id, ...joins.map((join) => join.id)],
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.from - b.from);
}

const fail = (error) => ({ result: { ok: false, error } });

/**
 * One POST → { result, append?, update? }. ctx: { today, now, newId(), newKey(), hash(key),
 * isAdmin(key) }.
 */
function handle(rows, body, ctx) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const action = String(body.action || '');
  const name = cleanText(body.name, NAME_MAX);
  const stamp = { created: ctx.now, updated: ctx.now };

  if (action === 'request') {
    const date = String(body.date || '');
    const from = Number(body.from);
    if (!name) return fail('name');
    if (!weekendDays(ctx.today).includes(date)) return fail('date');
    if (!Number.isInteger(from) || from < FIRST_HOUR || from > LAST_HOUR) return fail('from');
    if (rows.filter((row) => isLive(row, ctx.today)).length >= MAX_OPEN) return fail('full');
    const key = ctx.newKey();
    const place = cleanText(body.place, PLACE_MAX);
    const row = { id: ctx.newId(), kind: 'request', joins: '', date, from, name, status: 'pending', keyHash: ctx.hash(key), ...stamp, place };
    return { result: { ok: true, id: row.id, key }, append: row };
  }

  if (action === 'join') {
    const target = byId.get(String(body.id || ''));
    if (!name) return fail('name');
    if (!target || !isLive(target, ctx.today)) return fail('gone');
    if ([target, ...joinersOf(rows, target.id)].some((row) => row.name === name)) return fail('joined');
    const key = ctx.newKey();
    const row = { id: ctx.newId(), kind: 'join', joins: target.id, date: target.date, from: target.from, name, status: 'joined', keyHash: ctx.hash(key), ...stamp };
    return { result: { ok: true, id: row.id, key }, append: row };
  }

  if (action === 'cancel') {
    const row = byId.get(String(body.id || ''));
    if (!row || !body.key || row.keyHash !== ctx.hash(String(body.key))) return fail('key');
    if (!['pending', 'ok', 'joined'].includes(row.status)) return fail('gone');
    return { result: { ok: true }, update: { ...row, status: 'cancelled', updated: ctx.now } };
  }

  const STATUS = { approve: 'ok', decline: 'declined', remove: 'removed' };
  if (STATUS[action]) {
    if (!ctx.isAdmin(String(body.admin || ''))) return fail('admin');
    const row = byId.get(String(body.id || ''));
    if (!row || row.kind !== 'request') return fail('gone');
    return { result: { ok: true }, update: { ...row, status: STATUS[action], updated: ctx.now } };
  }

  return fail('action');
}

/** The rows after a handle() outcome. */
function applyOutcome(rows, outcome) {
  const next = outcome.update ? rows.map((row) => (row.id === outcome.update.id ? outcome.update : row)) : rows;
  return outcome.append ? [...next, outcome.append] : next;
}

// Apps Script services ---------------------------------------------------------------------------

function sheet() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB);
}

/** Cells as strings; a cell Sheets turned into a date comes back as YYYY-MM-DD, a column added later as ''. */
const cellText = (value) => (value instanceof Date ? Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd') : String(value ?? ''));

function readRows() {
  const [, ...values] = sheet().getDataRange().getValues();
  return values.map((value) => Object.fromEntries(COLUMNS.map((column, i) => [column, cellText(value[i])])));
}

const toValues = (row) => COLUMNS.map((column) => String(row[column] ?? ''));

/** Writes a row as plain text (appendRow alone lets Sheets turn dates and numbers into values). */
function writeRow(index, row) {
  sheet().getRange(index, 1, 1, COLUMNS.length).setNumberFormat('@').setValues([toValues(row)]);
}

const json = (data) => ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
const todayInJapan = () => Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
const adminKey = () => PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');

function sha256(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text)
    .map((byte) => ((byte + 256) % 256).toString(16).padStart(2, '0'))
    .join('');
}

function doGet() {
  return json({ meetups: listMeetups(readRows(), todayInJapan(), Date.now()) });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (error) {
    return json({ ok: false, error: 'body' });
  }
  // One change at a time. Google has stalled a run for minutes while holding the lock: answer
  // 'busy' rather than let waitLock end in an HTML error page the site can't read.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return json({ ok: false, error: 'busy' });
  try {
    const ctx = {
      today: todayInJapan(),
      now: Date.now(),
      newId: () => Utilities.getUuid(),
      newKey: () => Utilities.getUuid() + Utilities.getUuid(),
      hash: sha256,
      isAdmin: (key) => Boolean(key) && key === adminKey(),
    };
    const rows = readRows();
    const outcome = handle(rows, body, ctx);
    if (outcome.append) {
      sheet().appendRow(toValues(outcome.append));
      writeRow(sheet().getLastRow(), outcome.append);
    }
    if (outcome.update) writeRow(rows.findIndex((row) => row.id === outcome.update.id) + 2, outcome.update);
    return json({ ...outcome.result, meetups: listMeetups(applyOutcome(rows, outcome), ctx.today, ctx.now) });
  } finally {
    lock.releaseLock();
  }
}

// One-off setup, run from the editor -------------------------------------------------------------

/** Site link that logs this browser in as Ben (owner mode: approve, decline, remove). */
const ownerLink = () => `${SITE}#admin=${encodeURIComponent(adminKey())}`;

/** Creates the Meetups tab (plain text, so dates stay strings) and the owner key, then logs the owner link. */
function setup() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const tab = book.getSheetByName(TAB) || book.insertSheet(TAB);
  tab.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
  tab.getRange(1, 1, tab.getMaxRows(), COLUMNS.length).setNumberFormat('@');
  tab.setFrozenRows(1);
  const properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty('ADMIN_KEY')) properties.setProperty('ADMIN_KEY', Utilities.getUuid() + Utilities.getUuid());
  console.log(`Owner link (keep it private; open it once on your phone): ${ownerLink()}`);
}
