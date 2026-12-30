import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setup } from './helper.js';

let t;
before(async () => { t = await setup(); });
after(() => t.done());
const count = async (sql, v) => (await t.db.q(sql, v))[0].n;
const mail = (id, p, extra) => ({ source: 'gmail', account: 'me', kind: 'email', id, payload: { subject: 'Flat in Burlington', text: 'The rent is 625 a month', from: 'Sam <sam@example.com>', date: '2026-12-01T00:00:00Z', ...p }, ...extra });

test('sending a record twice stores it once, and an edit replaces it', async () => {
  assert.deepEqual(await t.store.putRecords([mail('a')]), { received: 1, changed: 1 });
  assert.deepEqual(await t.store.putRecords([mail('a')]), { received: 1, changed: 0 });
  assert.equal((await t.store.putRecords([mail('a', { text: 'The rent is 700 a month' })])).changed, 1);
  assert.equal(await count("SELECT count(*) n FROM life.items WHERE source = 'gmail'"), 1);
  assert.equal((await t.queries.search({ query: '700' })).rows.length, 1);
  assert.equal((await t.queries.search({ query: '625' })).rows.length, 0);
});

test('the same record twice in one batch is fine', async () => {
  await t.store.putRecords([mail('dup'), mail('dup', { text: 'second version' })]);
  assert.equal((await t.queries.search({ query: '"second version"' })).rows.length, 1);
});

test('null bytes and broken emoji are cleaned, not fatal', async () => {
  await t.store.putRecords([mail('b', { subject: 'bad\u0000bytes', text: 'half an emoji \ud83d here' })]);
  assert.equal((await t.db.q("SELECT title FROM life.items WHERE title LIKE 'bad%'"))[0].title, 'badbytes');
});

test('days follow local time, across a move to another time zone', async () => {
  await t.db.q("INSERT INTO core.timezones VALUES ('2027-01-23T00:00:00Z', 'America/New_York')");
  const tx = (id, at) => ({ source: 'bank-file', kind: 'tx', id, payload: { account: 'x', at, amount: -10, currency: 'NZD', description: 'Lunch' } });
  // 11:30 UTC on 1 Dec is 00:30 on 2 Dec in Auckland. 03:00 UTC on 2 Feb is still 1 Feb in Vermont.
  await t.store.putRecords([tx(1, '2026-12-01T11:30:00Z'), tx(2, '2027-02-02T03:00:00Z')]);
  await t.store.refreshDays();
  const days = await t.db.q('SELECT day, spent FROM life.days WHERE spent > 0 ORDER BY day');
  assert.deepEqual(days, [{ day: '2026-12-02', spent: 10 }, { day: '2027-02-01', spent: 10 }]);
  const view = await t.queries.day('2027-02-01');
  assert.equal(view.timezone, 'America/New_York');
  assert.equal(view.timeline[0].time, '22:00');
});

test('a date with no time stays on that day', async () => {
  await t.store.putRecords([{ source: 'bank-file', kind: 'tx', id: 'dateonly', payload: { account: 'x', at: '2026-10-05', amount: -3, currency: 'NZD' } }]);
  await t.store.refreshDays();
  assert.equal((await t.db.q("SELECT spent FROM life.days WHERE day = '2026-10-05'"))[0].spent, 3);
});

test('steps from a phone and a watch are not added together', async () => {
  const s = (id, source, qty) => ({ source: 'apple-health', kind: 'sample', id, payload: { metric: 'step_count', source, qty, date: '2026-11-10 09:00:00 +1300', units: 'count' } });
  await t.store.putRecords([s(1, 'iPhone', 4000), s(2, 'Watch', 5000), s(3, 'Watch', 300)]);
  await t.store.refreshDays('2026-11-10', '2026-11-10');
  assert.equal((await t.db.q("SELECT steps FROM life.days WHERE day = '2026-11-10'"))[0].steps, 5300);
});

test('sleep belongs to the morning you woke up', async () => {
  const seg = (id, value, a, b) => ({ source: 'apple-health', kind: 'sample', id, payload: { type: 'HKCategoryTypeIdentifierSleepAnalysis', sourceName: 'Watch', value: `HKCategoryValueSleepAnalysis${value}`, startDate: a, endDate: b } });
  await t.store.putRecords([seg('s1', 'AsleepCore', '2026-11-11 23:00:00 +1300', '2026-11-11 23:59:00 +1300'), seg('s2', 'AsleepDeep', '2026-11-12 00:00:00 +1300', '2026-11-12 06:00:00 +1300'), seg('s3', 'InBed', '2026-11-11 22:00:00 +1300', '2026-11-12 07:00:00 +1300')]);
  await t.store.refreshDays();
  const [d] = await t.db.q("SELECT sleep_hours, sleep_end FROM life.days WHERE day = '2026-11-12'");
  assert.equal(d.sleep_hours.toFixed(2), '6.98');
});

test('screen time does not count the same hour from two methods', async () => {
  const u = (id, method, seconds) => ({ source: 'screen-time', kind: 'usage', id, payload: { app: 'com.x', name: 'X', at: '2026-11-20T00:00:00Z', end: '2026-11-20T01:00:00Z', seconds, device: 'mac', method } });
  await t.store.putRecords([u(1, 'system', 3600), u(2, 'sampled', 3500)]);
  await t.store.refreshDays();
  assert.equal((await t.db.q("SELECT screen_minutes m FROM life.days WHERE day = '2026-11-20'"))[0].m, 60);
});

test('rebuild gives the same rows back', async () => {
  const before = await count('SELECT count(*) n FROM life.items');
  await t.store.rebuild();
  assert.equal(await count('SELECT count(*) n FROM life.items'), before);
});

test('SQL is read-only and cannot reach private tables', async () => {
  assert.equal((await t.queries.sql('SELECT 1 AS one;')).rows[0].one, 1);
  assert.equal((await t.queries.sql('WITH x AS (SELECT 2 AS n) SELECT * FROM x -- note')).rows[0].n, 2);
  for (const bad of ['DELETE FROM life.items', 'SELECT 1; DROP TABLE life.items', 'WITH x AS (DELETE FROM life.items RETURNING 1) SELECT * FROM x', 'SELECT * FROM core.logins', 'SELECT * FROM core.raw', "SELECT pg_read_file('/etc/passwd')", "SELECT set_config('statement_timeout','0',false), 1 FROM core.tokens"]) {
    await assert.rejects(t.queries.sql(bad), undefined, bad);
  }
  assert.ok(await count('SELECT count(*) n FROM life.items') > 0);
});

test('a slow query is cut off, even after a query that tries to lift the limit', async () => {
  for (let i = 0; i < 4; i++) await t.queries.sql("SELECT set_config('statement_timeout', '0', false)");
  await assert.rejects(t.queries.sql('SELECT pg_sleep(30)'), /timeout/);
});

test('search finds people, filters by date, and falls back to some of the words', async () => {
  assert.ok((await t.queries.search({ query: 'sam@example.com' })).rows.length);
  assert.equal((await t.queries.search({ query: 'rent', to: '2020-01-01' })).rows.length, 0);
  const r = await t.queries.search({ query: 'rent zebra' });
  assert.ok(r.rows.length && r.note);
  for (const odd of ['"', "it's & | ! ( :*", '   ', '\\']) await t.queries.search({ query: odd });
});

test('a failing source produces a warning, a snapshot does not', async () => {
  await t.store.feedResult('gmail', 'me', { ok: false, error: 'login expired', everyMin: 30 });
  await t.store.feedResult('slack', 'export', { ok: true, live: false });
  await t.db.q("INSERT INTO core.feeds (source, account, last_ok, every_min) VALUES ('akahu', '', now() - interval '3 days', 60)");
  const w = await t.queries.warnings();
  assert.equal(w.length, 2);
  assert.match(w.join('\n'), /gmail \[me\] \(never updated\): failing, login expired/);
  assert.match(w.join('\n'), /akahu \(last updated .*\): stale/);
});

test('time on a phone is kept apart from time on the Mac', async () => {
  const u = (id, method, device, name, mins) => ({ source: 'screen-time', kind: 'usage', id, payload: { app: name, name, at: '2026-11-22T00:00:00Z', end: new Date(Date.parse('2026-11-22T00:00:00Z') + mins * 6e4).toISOString(), device, method } });
  await t.store.putRecords([u('p1', 'phone', 'iPhone', 'Chat', 30), u('p2', 'phone', 'iPhone', 'Maps', 5), u('m9', 'system', 'mac9', 'Editor', 60)]); await t.store.refreshDays();
  const [d] = await t.db.q("SELECT screen_minutes, top_apps, phone_minutes, phone_apps FROM life.days WHERE day = '2026-11-22'"); assert.deepEqual(d, { screen_minutes: 60, top_apps: { Editor: 60 }, phone_minutes: 35, phone_apps: { Chat: 30, Maps: 5 } });
});
