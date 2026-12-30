import assert from 'node:assert/strict';
import http from 'node:http';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

/** Stands in for whatever sends the push, and for the status page of a backup. */
let t, app, base, admin, phone, got, answer, page, on;
before(async () => {
  phone = http.createServer(async (req, res) => {
    if (req.url === '/status') { if (!page) return req.socket.destroy(); res.writeHead(200, { 'last-modified': new Date(page.at).toUTCString() }); return res.end(page.text); }
    let b = ''; for await (const c of req) b += c;
    if (answer === 200) got.push(JSON.parse(b)); res.writeHead(answer); res.end('ok');
  });
  await new Promise((r) => phone.listen(0, '127.0.0.1', r)); on = `http://127.0.0.1:${phone.address().port}`;
});
after(() => { phone.closeAllConnections(); phone.close(); });
beforeEach(async () => {
  got = []; answer = 200; page = null;
  t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; admin = await app.auth.create('admin', 'test');
});
afterEach(async () => { await app.close(); await t.done(); });

const send = (path, body, token = admin) => fetch(base + path, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });
const ok = async (path, body) => { const r = await send(path, body), j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); return j; };
const HOUR = 3_600_000, NOON = Date.parse('2026-12-30T23:00:00Z'); // midday on the 31st in Auckland
const at = (h) => new Date(NOON + h * HOUR);
const feed = (source, account, hours, more = {}) => t.db.q(`INSERT INTO core.feeds (source, account, live, every_min, last_ok, last_try, last_error, notice, failures) VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8)
  ON CONFLICT (source, account) DO UPDATE SET live = $3, every_min = $4, last_ok = $5, last_error = $6, notice = $7, failures = $8`, [source, account, more.live ?? true, more.every || 60, hours === null ? null : at(-hours), more.error || null, more.notice || null, more.failures || 0]);
const turnOn = (watch = []) => ok('/api/alerts', { url: `${on}/push`, watch });
/** Two looks ten minutes apart, which is what it takes before anything is sent. */
const look = async (h = 0) => { await app.alerts.check(at(h)); await app.alerts.check(at(h + 1 / 6)); };

test('nothing is sent until an address is saved, or while all is well', async () => {
  await feed('gmail', 'me', 90); await look(); assert.deepEqual(got, []);
  await turnOn(); await feed('gmail', 'me', 0.1); await look(); assert.deepEqual(got, []);
});

test('a source that stopped is said once, and again only if it comes back and stops again', async () => {
  await turnOn(); await feed('gmail', 'me', 40);
  await app.alerts.check(at(0)); assert.equal(got.length, 0, 'one bad look is not enough');
  await app.alerts.check(at(1 / 6)); assert.equal(got.length, 1);
  assert.equal(got[0].title, 'Sauron'); assert.match(got[0].message, /^Gmail \(me\) has sent nothing since 29 Dec$/);
  for (const h of [1, 24, 72, 200]) await look(h); assert.equal(got.length, 1);
  await feed('gmail', 'me', -201); await look(201); await look(203); await look(260); assert.equal(got.length, 2);
});

test('a source that comes and goes is not a new problem each time', async () => {
  await turnOn(); await feed('gmail', 'me', 40); await look(); assert.equal(got.length, 1);
  await feed('gmail', 'me', 0); await app.alerts.check(at(0.4)); await feed('gmail', 'me', 40); await look(0.6); assert.equal(got.length, 1);
});

test('a source that keeps failing is sent with no detail that could be private', async () => {
  await turnOn(); await feed('drive', 'me', 7, { failures: 9, error: 'Sign-in refused for someone@example.com' }); await feed('github', 'me', 1, { failures: 4, error: 'busy' });
  await look(); assert.equal(got.length, 1); assert.equal(got[0].message, 'Drive (me) keeps failing'); assert.ok(!JSON.stringify(got).includes('example.com'));
});

test('a computer that is off is one line, not one for each thing it sends', async () => {
  await turnOn(); for (const [s, h] of [['photos', 50], ['calls', 49], ['imessage', 48], ['browsing', 47], ['whatsapp', 46]]) await feed(s, 'laptop', h, { every: 360 }); await feed('files', 'laptop', 45, { every: 720 });
  await look(); assert.equal(got.length, 1); assert.equal(got[0].message, 'laptop has sent nothing since 29 Dec (browsing, calls, imessage and 2 more)');
  await look(4); await look(100); assert.equal(got.length, 1, 'the slower one joins the same line');
});

test('things that are connected but bring nothing new are said too, one by one', async () => {
  await turnOn(); await feed('akahu', 'Banks', 1, { notice: 'Kea Bank has not updated since 2026-12-01' }); await look();
  assert.equal(got[0].message, 'Akahu (Banks): Kea Bank has not updated since 2026-12-01');
  await feed('akahu', 'Banks', 0, { notice: 'Kea Bank has not updated since 2026-12-01; Tui Bank has not updated since 2026-12-20' }); await look(1);
  assert.equal(got.length, 2); assert.equal(got[1].message, 'Akahu (Banks): Tui Bank has not updated since 2026-12-20');
});

test('one that is paused, or only ever a copy, is left alone', async () => {
  await turnOn(); await feed('gmail', 'me', 90); await feed('slack', 'import', 900, { live: false });
  await t.db.q("INSERT INTO core.connections (source, label, area, config, enabled) VALUES ('gmail', 'me', 'personal', '{}', false)");
  await look(); assert.deepEqual(got, []);
});

test('nothing is sent at night, and it is sent in the morning instead', async () => {
  await turnOn(); await feed('gmail', 'me', 40); await look(10.5); await look(15); assert.equal(got.length, 0); // half past ten, then three in the morning
  await look(20.1); assert.equal(got.length, 1);
});

test('a message that could not be sent is tried again', async () => {
  await turnOn(); await feed('gmail', 'me', 40); answer = 500; await look(); assert.equal(got.length, 0);
  answer = 200; await app.alerts.check(at(0.5)); assert.equal(got.length, 1);
});

test('a backup is watched: failed, late, or not answering', async () => {
  const watch = [{ name: 'Drive backup', url: `${on}/status`, hours: 26 }];
  await turnOn(watch); page = { at: at(-5), text: 'OK Wed: 900 files' }; await look(); assert.deepEqual(got, []);
  page = { at: at(-5), text: 'FAILED Wed: is the disk in?' }; await look(1); assert.equal(got.at(-1).message, 'Drive backup failed');
  page = { at: at(-30), text: 'OK Tue: 900 files' }; await look(3); assert.equal(got.at(-1).message, 'Drive backup has not run since 30 Dec');
  page = null; await look(6); assert.equal(got.at(-1).message, 'Drive backup is not answering'); assert.equal(got.length, 3);
});

test('settings: what is wrong now is shown, the address is not, and a test can be sent', async () => {
  assert.deepEqual(await ok('/api/alerts'), { on: false, watch: [], problems: [] });
  assert.equal((await send('/api/alerts/test', {})).status, 400);
  await turnOn([{ name: 'Backup', url: `${on}/status`, hours: 26 }, { name: '', url: '' }]);
  await t.db.q("INSERT INTO core.feeds (source, account, live, every_min, last_ok) VALUES ('gmail', 'me', true, 60, now() - interval '40 hours')"); page = { at: Date.now(), text: 'OK' };
  const s = await ok('/api/alerts'); assert.equal(s.on, true); assert.deepEqual(s.watch, [{ name: 'Backup', hours: 26 }]); assert.equal(s.problems.length, 1); assert.ok(!JSON.stringify(s).includes(on));
  assert.ok(!JSON.stringify(await t.db.q('SELECT * FROM core.settings')).includes(on));
  await ok('/api/alerts/test', {}); assert.match(got[0].message, /test/i);
  answer = 500; const r = await send('/api/alerts/test', {}); assert.equal(r.status, 502); assert.match((await r.json()).error, /did not accept/);
  for (const bad of [{ url: 'file:///etc/passwd' }, { url: 'nonsense' }, { url: `${on}/push`, watch: [{ name: 'x', url: 'ftp://x' }] }]) assert.equal((await send('/api/alerts', bad)).status, 400);
  await ok('/api/alerts', { url: '' }); assert.equal((await ok('/api/alerts')).on, false);
  assert.equal((await send('/api/alerts', null, null)).status, 401);
});
