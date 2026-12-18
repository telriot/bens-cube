/** @OnlyCurrentDoc */
/**
 * Ben's Cube meetups API: a Google Apps Script web app bound to the Sheet
 * "Ben's Cube meetups (Responses)" (Extensions → Apps Script), tab "Meetups". Players request a
 * weekend day with a start hour or join someone's request; Ben approves on the site in owner mode.
 * @OnlyCurrentDoc keeps its Sheet permission to this Sheet alone: Google blocked the first try,
 * which asked for all Sheets. Its other permission is sending mail (MailApp), from Ben's Gmail:
 * players who leave an email get a Japanese and English message when their meetup is confirmed,
 * declined or cancelled; addresses are never listed and are blanked once the day has passed.
 * Ben's own alerts come from the site posting each change to the old Google Form, whose response
 * notifications are on.
 *
 * GET  → { meetups: [{ id, date, from, place, status, names, ids }] }, requests from today on;
 *        place '' means the usual one (Big Red Miyazaki, named by the site).
 * POST (JSON as text/plain, so browsers skip the CORS preflight) with an `action`; every reply also
 * carries `meetups`, the list after the change, so the page needs no second call:
 *   request { date, from, name, place?, email? } → { ok, id, key }
 *   join    { id, name, email? }  → { ok, id, key }
 *   cancel  { id, key }          → { ok }   a request or join, by the key returned when it was sent
 *   approve | decline | remove { id, admin } → { ok }   Ben only (ADMIN_KEY in Script Properties)
 * Errors come back as { ok: false, error }; 'busy' when another change holds the lock over 10 s.
 *
 * Edit here, then paste into the Apps Script editor and deploy a new version of the web app
 * (Deploy → Manage deployments → edit → New version), which keeps its URL. The pure functions
 * (weekendDays, listMeetups, handle, applyOutcome, expiredEmails, mailText) are tested in site/src/lib/meetups-api.test.ts; the
 * constants and dates match site/src/lib/meetups.ts.
 */
const TAB = 'Meetups';
const COLUMNS = ['id', 'kind', 'joins', 'date', 'from', 'name', 'status', 'keyHash', 'created', 'updated', 'place', 'email'];
const SITE = 'https://telriot.github.io/bens-cube/meetups/';
const FIRST_HOUR = 14;
const LAST_HOUR = 18;
const WEEKS = 6;
const NAME_MAX = 20;
const PLACE_MAX = 40;
const EMAIL_MAX = 100;
/** Where meetups are when a request names no place. */
const USUAL_PLACE = 'Big Red Miyazaki';
/** Sender name on players' emails (the address is Ben's Gmail). */
const MAIL_NAME = "Ben's Cube";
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
const cleanEmail = (text) => String(text || '').trim().slice(0, EMAIL_MAX);
const isEmail = (text) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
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

/** Mails about a meetup (its request row) to those of `people` who left an email. */
const mailsTo = (people, event, request, names) => people
  .filter((row) => row.email)
  .map((row) => ({ to: row.email, name: row.name, event, date: request.date, from: Number(request.from), place: request.place || '', names }));

/**
 * One POST → { result, append?, update?, mails? }. ctx: { today, now, newId(), newKey(), hash(key),
 * isAdmin(key) }. Mails go out when Ben approves (event 'ok'), declines ('declined') or removes
 * ('cancelled') a request, when its sender cancels it ('cancelled', to the joiners) and when someone
 * joins one already confirmed ('ok', to them).
 */
function handle(rows, body, ctx) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const action = String(body.action || '');
  const name = cleanText(body.name, NAME_MAX);
  const email = cleanEmail(body.email);
  const stamp = { created: ctx.now, updated: ctx.now };
  if (email && !isEmail(email)) return fail('email');

  if (action === 'request') {
    const date = String(body.date || '');
    const from = Number(body.from);
    if (!name) return fail('name');
    if (!weekendDays(ctx.today).includes(date)) return fail('date');
    if (!Number.isInteger(from) || from < FIRST_HOUR || from > LAST_HOUR) return fail('from');
    if (rows.filter((row) => isLive(row, ctx.today)).length >= MAX_OPEN) return fail('full');
    const key = ctx.newKey();
    const place = cleanText(body.place, PLACE_MAX);
    const row = { id: ctx.newId(), kind: 'request', joins: '', date, from, name, status: 'pending', keyHash: ctx.hash(key), ...stamp, place, email };
    return { result: { ok: true, id: row.id, key }, append: row };
  }

  if (action === 'join') {
    const target = byId.get(String(body.id || ''));
    if (!name) return fail('name');
    if (!target || !isLive(target, ctx.today)) return fail('gone');
    const everyone = [target, ...joinersOf(rows, target.id)];
    if (everyone.some((row) => row.name === name)) return fail('joined');
    const key = ctx.newKey();
    const row = { id: ctx.newId(), kind: 'join', joins: target.id, date: target.date, from: target.from, name, status: 'joined', keyHash: ctx.hash(key), ...stamp, email };
    const mails = target.status === 'ok' ? mailsTo([row], 'ok', target, [...everyone, row].map((person) => person.name)) : [];
    return { result: { ok: true, id: row.id, key }, append: row, mails };
  }

  if (action === 'cancel') {
    const row = byId.get(String(body.id || ''));
    if (!row || !body.key || row.keyHash !== ctx.hash(String(body.key))) return fail('key');
    if (!['pending', 'ok', 'joined'].includes(row.status)) return fail('gone');
    const joiners = row.kind === 'request' && row.date >= ctx.today ? joinersOf(rows, row.id) : [];
    const mails = mailsTo(joiners, 'cancelled', row, []);
    return { result: { ok: true }, update: { ...row, status: 'cancelled', updated: ctx.now }, mails };
  }

  const STATUS = { approve: 'ok', decline: 'declined', remove: 'removed' };
  if (STATUS[action]) {
    if (!ctx.isAdmin(String(body.admin || ''))) return fail('admin');
    const row = byId.get(String(body.id || ''));
    if (!row || row.kind !== 'request') return fail('gone');
    const status = STATUS[action];
    // Only a real change to a meetup still ahead is news: approving twice mails no one.
    const news = row.date >= ctx.today && row.status !== status
      && (action !== 'remove' || ['pending', 'ok'].includes(row.status));
    const everyone = [row, ...joinersOf(rows, row.id)];
    const event = { approve: 'ok', decline: 'declined', remove: 'cancelled' }[action];
    const mails = news ? mailsTo(everyone, event, row, everyone.map((person) => person.name)) : [];
    return { result: { ok: true }, update: { ...row, status, updated: ctx.now }, mails };
  }

  return fail('action');
}

/** Rows whose day has passed with an email still in them, blanked: addresses are kept no longer. */
function expiredEmails(rows, today) {
  return rows.filter((row) => row.email && row.date < today).map((row) => ({ ...row, email: '' }));
}

const WEEKDAYS_JA = ['日', '月', '火', '水', '木', '金', '土'];
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A mail from handle() → { subject, body }, Japanese then English. */
function mailText(mail) {
  const day = new Date(`${mail.date}T00:00:00Z`);
  const [month, date, weekday] = [day.getUTCMonth(), day.getUTCDate(), day.getUTCDay()];
  const whenJa = `${month + 1}月${date}日(${WEEKDAYS_JA[weekday]}) ${mail.from}:00〜`;
  const whenEn = `${WEEKDAYS_EN[weekday]} ${date} ${MONTHS_EN[month]}, from ${mail.from}:00`;
  const place = mail.place || USUAL_PLACE;
  const TEXT = {
    ok: {
      subject: 'キューブ会 確定 / Cube meetup confirmed',
      ja: `${whenJa}、${place}でのキューブ会が確定しました。`,
      en: `The cube meetup on ${whenEn} at ${place} is confirmed.`,
    },
    declined: {
      subject: 'キューブ会 見送り / Cube meetup declined',
      ja: `${whenJa}のキューブ会は、今回は見送りになりました。よければ別の日で募集してください。`,
      en: `The cube meetup on ${whenEn} won't go ahead this time. Feel free to ask for another day.`,
    },
    cancelled: {
      subject: 'キューブ会 中止 / Cube meetup cancelled',
      ja: `${whenJa}、${place}でのキューブ会は中止になりました。`,
      en: `The cube meetup on ${whenEn} at ${place} has been cancelled.`,
    },
  }[mail.event];
  const players = mail.event === 'ok' ? mail.names : [];
  const body = [
    `${mail.name}さん`,
    '',
    TEXT.ja,
    ...(players.length ? [`参加者：${players.join('、')}`] : []),
    `くわしくはこちら：${SITE}`,
    '',
    `Hi ${mail.name},`,
    '',
    TEXT.en,
    ...(players.length ? [`Players: ${players.join(', ')}`] : []),
    `Details: ${SITE}`,
    '',
    '--',
    'Ben\'s Cube の募集ページでメールアドレスを入力した方にお送りしています。アドレスは公開されず、その日が過ぎると削除されます。',
    "You're getting this because you left your email on the Ben's Cube meetups page. It isn't shown anywhere and is deleted once the day has passed.",
  ].join('\n');
  return { subject: `${TEXT.subject}: ${month + 1}/${date}(${WEEKDAYS_JA[weekday]}) ${mail.from}:00`, body };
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
  let outcome;
  let reply;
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
    outcome = handle(rows, body, ctx);
    if (outcome.append) {
      sheet().appendRow(toValues(outcome.append));
      writeRow(sheet().getLastRow(), outcome.append);
    }
    if (outcome.update) writeRow(rows.findIndex((row) => row.id === outcome.update.id) + 2, outcome.update);
    const next = applyOutcome(rows, outcome);
    for (const row of expiredEmails(next, ctx.today)) writeRow(next.findIndex((item) => item.id === row.id) + 2, row);
    reply = { ...outcome.result, meetups: listMeetups(next, ctx.today, ctx.now) };
  } finally {
    lock.releaseLock();
  }
  sendMails(outcome.mails); // after the lock: Gmail can take a second
  return json(reply);
}

/** A mail that fails is only logged: the change itself went through. */
function sendMails(mails = []) {
  for (const mail of mails) {
    try {
      MailApp.sendEmail({ to: mail.to, name: MAIL_NAME, ...mailText(mail) });
    } catch (error) {
      console.error(`Mail (${mail.event}, ${mail.date}) not sent: ${error}`);
    }
  }
}

// One-off setup, run from the editor -------------------------------------------------------------

/** After a column is added: writes the header row, and (first run) asks Ben to allow sending mail. Sends nothing. */
function updateSheet() {
  sheet().getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
  console.log(`Columns: ${COLUMNS.join(', ')}. Mails left today: ${MailApp.getRemainingDailyQuota()}`);
}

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
