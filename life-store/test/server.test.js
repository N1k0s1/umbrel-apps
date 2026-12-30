import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import zlib from 'node:zlib';
import { createApp } from '../src/server.js';
import { AuthError } from '../src/http.js';
import { setup } from './helper.js';

let t, app, base, cookie, tokens = {};
const calls = { good: 0 };
const connectors = {
  good: { id: 'good', name: 'Good', every: 60, fields: [{ key: 'token', label: 'Token', secret: true }], async sync(ctx) { calls.good++; calls.secret = ctx.secrets.token; await ctx.saveSecrets({ extra: 'kept' }); await ctx.put([{ kind: 'note', id: 1, payload: { title: 'Hello from good', text: 'body' } }]); await ctx.saveState({ n: (ctx.state.n || 0) + 1 }); } },
  broken: { id: 'broken', name: 'Broken', every: 60, fields: [], async sync() { throw new AuthError('Sign-in expired or refused.'); } },
};
before(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors }); base = `http://127.0.0.1:${await app.listen()}`; });
after(async () => { await app.close(); await t.done(); });
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const admin = (path, body) => post('/api/' + path, body, { cookie }).then((r) => r.json());
const rpc = (method, params, token = tokens.read) => post('/mcp', { jsonrpc: '2.0', id: 1, method, params }, { authorization: `Bearer ${token}` });

test('the password opens the API and nothing else does', async () => {
  assert.equal((await fetch(base + '/api/status')).status, 401);
  assert.equal((await post('/api/login', { password: 'wrong' })).status, 401);
  const r = await post('/api/login', { password: 'setup-password' });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(base + '/api/status', { headers: { cookie } })).status, 200);
  assert.match((await fetch(base + '/api/areas', { headers: { cookie } })).headers.get('x-version'), /^\d+\.\d+\.\d+$/, 'pages can tell when there is a newer version');
  assert.equal((await fetch(base + '/api/status', { headers: { cookie: cookie.replace(/.$/, (c) => (c === '0' ? '1' : '0')) } })).status, 401);
  assert.equal((await fetch(base + '/api/rebuild', { method: 'POST', headers: { cookie, 'content-type': 'text/plain' }, body: '{}' })).status, 415);
});

test('each token kind only opens its own door', async () => {
  for (const kind of ['ingest', 'read', 'admin']) tokens[kind] = (await admin('tokens', { kind, name: kind })).token;
  const h = (k) => ({ authorization: `Bearer ${tokens[k]}` });
  const doors = { ingest: (k) => post('/ingest/v1/records', { records: [] }, h(k)), read: (k) => rpc('ping', {}, tokens[k]), admin: (k) => fetch(base + '/api/status', { headers: h(k) }) };
  for (const door of Object.keys(doors)) for (const key of Object.keys(tokens)) assert.equal((await doors[door](key)).status, door === key ? 200 : 401, `${key} token on ${door}`);
});

test('one failing connection does not stop another, and answers carry the warning', async () => {
  const a = await admin('connections', { source: 'broken', label: 'x' });
  const b = await admin('connections', { source: 'good', label: 'y', secrets: { token: 'hunter2' } });
  const [ra, rb] = await Promise.all([app.scheduler.run(a.id), app.scheduler.run(b.id)]);
  assert.equal(ra.ok, false); assert.equal(rb.ok, true); assert.equal(calls.secret, 'hunter2');
  const j = await (await rpc('tools/call', { name: 'life_search', arguments: { query: 'hello' } })).json();
  const out = JSON.parse(j.result.content[0].text);
  assert.equal(out.data.rows[0].title, 'Hello from good');
  assert.match(out.warnings[0], /broken \[x\].*failing/);
});

test('secrets are encrypted at rest and never come back out', async () => {
  const text = await (await fetch(base + '/api/status', { headers: { cookie } })).text();
  assert.ok(!text.includes('hunter2'));
  const [row] = await t.db.q("SELECT secrets FROM core.connections WHERE source = 'good'");
  assert.ok(row.secrets && !row.secrets.includes('hunter2'));
  assert.ok(!JSON.stringify(await t.db.q('SELECT * FROM core.tokens')).includes(tokens.read));
});

test('MCP starts, lists read-only tools, and reports bad calls without crashing', async () => {
  const init = await (await rpc('initialize', { protocolVersion: '2025-06-18' })).json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  const { result } = await (await rpc('tools/list')).json();
  assert.deepEqual(result.tools.map((x) => x.name), ['life_search', 'life_item', 'life_day', 'life_sql', 'life_schema', 'life_status']);
  assert.ok(result.tools.every((x) => x.annotations.readOnlyHint));
  for (const args of [{ name: 'life_day', arguments: { date: 'yesterday' } }, { name: 'life_sql', arguments: { query: 'DROP TABLE life.items' } }, { name: 'life_item', arguments: { id: 999999 } }, { name: 'life_search', arguments: {} }]) assert.equal((await (await rpc('tools/call', args)).json()).result.isError, true);
  for (const name of ['life_schema', 'life_status']) assert.ok(!(await (await rpc('tools/call', { name })).json()).result.isError);
  assert.equal((await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, { authorization: `Bearer ${tokens.read}` })).status, 202);
});

test('the phone health format is accepted, zipped or not', async () => {
  const body = JSON.stringify({ data: { metrics: [{ name: 'step_count', units: 'count', data: [{ date: '2026-12-01 09:00:00 +1300', qty: 1200, source: 'Watch' }] }, { name: 'sleep_analysis', units: 'hr', data: [{ date: '2026-12-01', sleepStart: '2026-11-30 23:00:00 +1300', sleepEnd: '2026-12-01 07:00:00 +1300', totalSleep: 7.5, deep: 1, core: 5, rem: 1.5, source: 'Watch' }] }], workouts: [{ id: 'w1', name: 'Run', start: '2026-12-01 17:00:00 +1300', end: '2026-12-01 17:30:00 +1300', distance: { qty: 5, units: 'km' } }] } });
  const r = await fetch(base + '/ingest/v1/health', { method: 'POST', headers: { authorization: `Bearer ${tokens.ingest}`, 'content-type': 'application/json', 'content-encoding': 'gzip' }, body: zlib.gzipSync(body) });
  assert.equal((await r.json()).changed, 3);
  await app.scheduler.refreshDays();
  const [d] = await t.db.q("SELECT sleep_hours, steps, workouts, workout_minutes FROM life.days WHERE day = '2026-12-01'");
  assert.deepEqual(d, { sleep_hours: 7.5, steps: 1200, workouts: 1, workout_minutes: 30 });
});

test('one heart rate is kept for a minute, and every step count', async () => {
  const many = (name, qty) => Array.from({ length: 5 }, (_, i) => ({ date: `2026-12-02 09:00:0${i} +1300`, ...qty, source: 'Watch' }));
  const metrics = [{ name: 'heart_rate', units: 'count/min', data: [...many('hr', { Avg: 60 }), { date: '2026-12-02 09:00:30 +1300', Avg: 71, source: 'Watch' }, { date: '2026-12-02 09:01:00 +1300', Avg: 60, source: 'Watch' }] }, { name: 'step_count', units: 'count', data: many('steps', { qty: 10 }) },
    { name: 'basal_energy_burned', units: 'kJ', data: [{ date: '2026-12-02 09:00:00 +1300', qty: 5 }] }, { name: 'blood_oxygen_saturation', units: '%', data: [{ date: '2026-12-02 09:00:00 +1300', qty: 98 }] }];
  const go = async () => (await (await post('/ingest/v1/health', { data: { metrics } }, { authorization: `Bearer ${tokens.ingest}` })).json()).changed;
  assert.equal(await go(), 3 + 5 + 2); assert.equal(await go(), 0);
  const rows = Object.fromEntries((await t.db.q("SELECT metric, count(*)::int AS n, sum(value) AS v FROM life.health_samples WHERE life.local_day(at) = '2026-12-02' GROUP BY 1")).map((r) => [r.metric, [r.n, r.v]]));
  assert.deepEqual(rows, { heart_rate: [3, 191], step_count: [5, 50], basal_energy: [1, 5], blood_oxygen_saturation: [1, 0.98] });
});

test('bad records are refused with a reason', async () => {
  const r = await post('/ingest/v1/records', { records: [{ source: 'x' }] }, { authorization: `Bearer ${tokens.ingest}` });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /needs source/);
});

test('removing a connection can keep or delete its data', async () => {
  const { connections } = await (await fetch(base + '/api/status', { headers: { cookie } })).json();
  const id = connections.find((c) => c.source === 'good').id;
  assert.equal((await admin('connections/remove', { id, delete_data: true })).removed, 1);
  assert.equal((await t.db.q("SELECT count(*) n FROM life.items WHERE source = 'good'"))[0].n, 0);
});

test('a reminder goes from the page to the Mac and back, and undo works through the same address', async () => {
  const device = (body, token = tokens.ingest) => post('/ingest/v1/reminders', { device: 'mac', ...body }, { authorization: `Bearer ${token}` });
  const list = () => fetch(base + '/api/reminders', { headers: { cookie } }).then((r) => r.json());
  assert.equal((await device({}, tokens.read)).status, 401);
  assert.equal((await fetch(base + '/api/reminders')).status, 401);
  const { key, id } = await admin('reminders/add', { title: 'Post the parcel' });
  assert.deepEqual((await list()).reminders.map((r) => [r.key, r.waiting]), [[key, true]]);
  assert.equal((await admin('undo', { id })).ok, true);
  assert.deepEqual((await list()).reminders, []);
  await admin('reminders/add', { title: 'Post the letter' });
  const { changes: [c] } = await (await device({ reminders: [] })).json();
  await device({ reminders: [{ id: 'x1', title: c.fields.title, list: 'Sauron', done: false }], results: [{ id: c.id, status: 'done', reminder: 'x1' }] });
  await admin('reminders/change', { key: 'x1', patch: { done: true } });
  assert.deepEqual((await list()).reminders, []);
});
