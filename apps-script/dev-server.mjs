/**
 * Runs Code.js on this computer with a pretend Sheet kept in memory, to try the draft and meetups
 * pages without touching the real one. The pretend owner key is "local".
 *
 *   npm run draft-api                                               (port 4399)
 *   PUBLIC_API=http://localhost:4399 npm run dev                    the site, talking to it
 * STATE=file.json keeps the Sheet in that file between runs.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createContext, runInContext } from 'node:vm';

const PORT = Number(process.env.PORT ?? 4399);
/** Google takes a second or two to answer; DELAY=0 answers at once. */
const DELAY = Number(process.env.DELAY ?? 600);

class Tab {
  rows = [];
  getLastRow() { return this.rows.length; }
  getMaxRows() { return 1000; }
  setFrozenRows() {}
  deleteRow(row) { this.rows.splice(row - 1, 1); }
  appendRow(values) { this.rows.push([...values]); }
  getDataRange() { return this.getRange(1, 1, this.rows.length, Math.max(...this.rows.map((row) => row.length))); }
  getRange(row, column, height, width) {
    const { rows } = this;
    return {
      setNumberFormat() { return this; },
      getValues: () => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => rows[row - 1 + y]?.[column - 1 + x] ?? '')),
      setValues(values) {
        values.forEach((line, y) => line.forEach((value, x) => {
          if (String(value).length > 50000) throw new Error('Cell over 50,000 characters');
          (rows[row - 1 + y] ??= [])[column - 1 + x] = value;
        }));
        return this;
      },
    };
  }
}

const { STATE } = process.env;
const tabs = new Map();
if (STATE && existsSync(STATE)) {
  for (const [name, rows] of JSON.parse(readFileSync(STATE, 'utf8'))) tabs.set(name, Object.assign(new Tab(), { rows }));
}
const book = {
  getSheetByName: (name) => tabs.get(name) ?? null,
  insertSheet: (name) => tabs.set(name, new Tab()).get(name),
};
const properties = new Map([['ADMIN_KEY', 'local']]);
const context = createContext({
  console: { log() {} },
  SpreadsheetApp: { getActiveSpreadsheet: () => book },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (key) => properties.get(key) ?? null, setProperty: (key, value) => properties.set(key, value) }) },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (text) => ({ text, setMimeType() { return this; } }) },
  Utilities: {
    DigestAlgorithm: { SHA_256: 'sha256' },
    getUuid: () => randomUUID(),
    computeDigest: (_, text) => [...createHash('sha256').update(text).digest()].map((byte) => (byte > 127 ? byte - 256 : byte)),
    formatDate: (date, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(date),
  },
});
const api = runInContext(`${readFileSync(new URL('./Code.js', import.meta.url), 'utf8')}\n;({ doGet, doPost, setup })`, context);
api.setup();

createServer(async (request, response) => {
  let contents = '';
  for await (const chunk of request) contents += chunk;
  const parameter = Object.fromEntries(new URL(request.url, 'http://localhost').searchParams);
  const output = request.method === 'POST' ? api.doPost({ postData: { contents } }) : api.doGet({ parameter });
  if (STATE && request.method === 'POST') writeFileSync(STATE, JSON.stringify([...tabs].map(([name, tab]) => [name, tab.rows])));
  setTimeout(() => {
    response.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    response.end(output.text);
  }, DELAY);
}).listen(PORT, 'localhost', () => console.log(`Draft and meetups API on http://localhost:${PORT} (pretend Sheet)`));
