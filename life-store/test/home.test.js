import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, cookie;
before(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; cookie = (await post('/api/login', { password: 'setup-password' })).headers.get('set-cookie').split(';')[0]; });
after(async () => { await app.close(); await t.done(); });
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const get = async (path) => { const r = await fetch(`${base}/api/${path}`, { headers: { cookie } }); assert.equal(r.status, 200, path); return r.json(); };
const send = async (path, body, status = 200) => { const r = await post('/api/' + path, body, { cookie }); const j = await r.json(); assert.equal(r.status, status, JSON.stringify(j)); return j; };

test('people need signing in, and a read token cannot change them', async () => {
  assert.equal((await fetch(base + '/api/people')).status, 401);
  const { token } = await send('tokens', { kind: 'read', name: 'x' });
  assert.equal((await post('/api/people/add', { name: 'X' }, { authorization: `Bearer ${token}` })).status, 401);
});

test('a person can be added, edited, given notes and details, and every step undone', async () => {
  const { id } = await send('people/add', { name: 'Ann Doe' });
  const { id: change } = await send('people/change', { id, patch: { tags: ['sailing'] } });
  await send('people/note', { person: id, body: 'Likes tea' });
  await send('people/field', { person: id, label: 'Boat', value: 'Starling' });
  await send('people/address', { person: id, value: 'ann@example.com' });
  let p = await get(`person?id=${id}`);
  assert.deepEqual([p.tags, p.notes[0].body, p.fields[0].label, p.identities[0].key], [['sailing'], 'Likes tea', 'Boat', 'email:ann@example.com']);
  await send('undo', { id: change });
  assert.deepEqual((await get(`person?id=${id}`)).tags, []);
  assert.equal((await send('undo', { id: change }, 409)).error, 'That was already undone.');
});

test('two people can be merged and related over the API', async () => {
  const a = (await send('people/add', { name: 'Cat Poe' })).id, b = (await send('people/add', { name: 'Dan Poe' })).id, c = (await send('people/add', { name: 'Catherine Poe' })).id;
  await send('people/relate', { person: c, other: b, type: 'Sister' });
  await send('people/merge', { keep: a, other: c });
  assert.equal((await get(`person?id=${c}`)).id, a, 'an old link still opens the right person');
  assert.equal((await get(`person?id=${a}`)).relationships[0].name, 'Dan Poe');
});

test('new mail reaches the person without anyone pressing anything', async () => {
  await t.store.putRecords([{ source: 'gmail', account: 'a', kind: 'email', id: 'm1', payload: { from: 'Eve <eve@example.com>', to: 'me@example.com', subject: 'Hi', text: 'Hello there', thread: 't', date: '2026-12-01T00:00:00Z' } }]);
  const { id } = await send('people/add', { name: 'Eve' });
  await send('people/address', { person: id, value: 'eve@example.com' });
  await app.scheduler.refreshDays();
  const { entries } = await get(`timeline?id=${id}`);
  assert.equal(entries[0].title, 'Hi');
  assert.equal((await get(`thread?ref=${entries[0].ref}`))[0].body, 'Hello there');
});

test('mail stored before this version is linked once, on start', async () => {
  await t.db.q("DELETE FROM life.links"); await t.db.q("DELETE FROM core.settings WHERE key = 'links_filled_to'");
  await t.store.fillLinks(); await t.store.fillLinks();
  assert.equal((await t.db.q('SELECT count(*) n FROM life.links'))[0].n, 2);
});

test('replies, search and writing out work over the API', async () => {
  const at = (d) => new Date(Date.now() - d * 864e5).toISOString();
  await t.store.putRecords([{ source: 'gmail', account: 'a', kind: 'email', id: 'w1', payload: { from: 'Eve <eve@example.com>', to: 'me@example.com', subject: 'Lunch?', text: 'Free on Friday?', thread: 'w', labels: ['INBOX'], date: at(2) } }]);
  const waiting = async (q = '') => (await get('replies' + q)).threads.filter((x) => x.title === 'Lunch?'), before = (await get('counts')).replies, [w] = await waiting();
  assert.equal((await get('find?q=friday')).hits[0].ref, w.ref);
  assert.match((await get(`write?person=${w.person}`)).text, /Free on Friday/);
  const { id } = await send('replies/mark', { ref: w.ref, what: 'done' });
  assert.equal((await waiting()).length, 0); assert.equal((await get('counts')).replies, before - 1);
  await send('undo', { id }); assert.equal((await waiting(`?person=${w.person}`)).length, 1);
  await send('replies/mark', { ref: w.ref, what: 'explode' }, 400);
});

test('Home answers in one call, and only when signed in', async () => {
  assert.equal((await fetch(base + '/api/home')).status, 401);
  const h = await get('home'); assert.match(h.today, /^\d{4}-\d\d-\d\d$/); assert.ok(h.totals.people >= 1);
});

test('bad ids and unknown fields are refused with a reason', async () => {
  assert.equal((await fetch(`${base}/api/person?id=999999`, { headers: { cookie } })).status, 404);
  assert.equal((await fetch(`${base}/api/person?id=abc`, { headers: { cookie } })).status, 400);
  const { id } = await send('people/add', { name: 'Fay' });
  assert.match((await send('people/change', { id, patch: { merged_into: 1 } }, 400)).error, /Unknown field/);
});

test('pages are served, setup moved to /settings, and nothing outside the page folder is', async () => {
  for (const [path, type] of [['/', 'text/html'], ['/people/3', 'text/html'], ['/replies', 'text/html'], ['/reminders', 'text/html'], ['/touch', 'text/html'], ['/events', 'text/html'], ['/money', 'text/html'], ['/more', 'text/html'], ['/search', 'text/html'], ['/settings', 'text/html'], ['/people', 'text/html'], ['/app.js', 'text/javascript'], ['/look.js', 'text/javascript'], ['/app.css', 'text/css'], ['/text.woff2', 'font/woff2'], ['/dots.woff2', 'font/woff2']]) { const r = await fetch(base + path); assert.equal(r.status, 200, path); assert.ok(r.headers.get('content-type').startsWith(type), path); }
  assert.match(await (await fetch(base + '/settings')).text(), /Connect something/);
  assert.ok(!(await fetch(base + '/')).headers.get('content-security-policy').includes("script-src 'unsafe-inline'"));
  for (const path of ['/server.js', '/..%2fserver.js', '/ui/app.js', '/nope.js']) assert.equal((await fetch(base + path)).status, 404, path);
});

test('pages are squeezed, and only sent again when they changed', async () => {
  const r = await fetch(base + '/app.css'); assert.equal(r.headers.get('content-encoding'), 'gzip'); assert.match(await r.text(), /@font-face/);
  const again = await fetch(base + '/app.css', { headers: { 'if-none-match': r.headers.get('etag') } }); assert.equal(again.status, 304);
  const plain = await fetch(base + '/app.css', { headers: { 'accept-encoding': 'identity' } }); assert.equal(plain.headers.get('content-encoding'), null);
});
