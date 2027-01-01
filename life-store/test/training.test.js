import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { homeAssistant } from '../src/connectors/life.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, admin, n = 0;
beforeEach(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; admin = await app.auth.create('admin', 'test'); });
afterEach(async () => { await app.close(); await t.done(); });
const send = (path, body) => fetch(base + path, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { 'content-type': 'application/json', authorization: `Bearer ${admin}` } });
const ok = async (path, body) => { const r = await send(path, body), j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); return j; };
const no = async (status, path, body) => assert.equal((await send(path, body)).status, status);

const ago = (days, hours = 0, minutes = 0) => new Date(Date.now() - days * 864e5 - hours * 36e5 - minutes * 6e4);
const workout = (name, start, minutes, km, source = 'x') => ({ source: 'apple-health', account: 'iphone', kind: 'workout', id: `w${++n}`, payload: { name, start: start.toISOString(), end: new Date(+start + minutes * 6e4).toISOString(), ...(km && { distance: { qty: km, units: 'km' } }), source } });
const place = (state, at) => ({ source: 'home-assistant', account: 'h', kind: 'place', id: `p${++n}`, payload: { who: 'sam', state, at: at.toISOString() } });
const flip = (app, state, at) => ({ source: 'home-assistant', account: 'h', kind: 'signal', id: `s${++n}`, payload: { entity: `input_boolean.${app.toLowerCase()}_open`, name: `${app} open`, state, at: at.toISOString() } });
const put = (...r) => t.store.putRecords(r);
const rows = (sql) => t.db.q(sql);
const list = async () => (await ok('/api/training?days=30')).sessions;

test('the same run from a watch and another app is one run, and a false start is none', async () => {
  const at = ago(3); await put(workout('Running', at, 34, 5.29), workout('Running', at, 33.9, 5.3), workout('Outdoor Run', new Date(+at + 45 * 6e4), 3.5, 0.5), workout('Traditional Strength Training', ago(2), 50), workout('Indoor Cycling', ago(2, 3), 20));
  const s = await list(); assert.deepEqual(s.map((x) => x.kind).sort(), ['bike', 'gym', 'run']); assert.equal(s.find((x) => x.kind === 'run').km, 5.29); assert.ok(s.every((x) => x.source === 'watch'));
});

test('a session is logged by hand, changed, removed and undone', async () => {
  const { session } = await ok('/api/training/save', { kind: 'gym', at: ago(1).toISOString(), minutes: 55, sets: 'Bench 60 x 8 x 3' });
  await ok('/api/training/save', { id: session, minutes: 60, note: 'Felt good' }); const [s] = await list(); assert.deepEqual([s.kind, s.minutes, s.sets, s.note, s.source, s.id], ['gym', 60, 'Bench 60 x 8 x 3', 'Felt good', 'you', session]);
  const { id } = await ok('/api/training/remove', { id: session }); assert.equal((await list()).length, 0); await ok('/api/undo', { id }); assert.equal((await list()).length, 1);
  for (const bad of [{ kind: 'chess' }, {}, { kind: 'run', km: -1 }, { kind: 'run', at: 'soon' }, { kind: 'run', at: new Date(Date.now() + 864e5).toISOString() }]) await no(400, '/api/training/save', bad); await no(404, '/api/training/remove', { id: 999 });
});

test('logging one the watch already has adds to it instead of counting twice', async () => {
  const at = ago(1); await put(workout('Functional Strength Training', at, 48)); await ok('/api/training/save', { kind: 'gym', at: new Date(+at + 36e5).toISOString(), sets: 'Squat 80 x 5' });
  const s = await list(); assert.equal(s.length, 1); assert.deepEqual([s[0].source, s[0].sets, Math.round(s[0].minutes)], ['watch', 'Squat 80 x 5', 48]);
});

test('being at the gym is a session, unless it was only the treadmill or is known already', async () => {
  await put(place('home', ago(9)), place('Gym', ago(8, 2)), place('not_home', ago(8, 1)), // an hour there
    place('Gym', ago(6, 2)), place('home', ago(6, 1, 50)), // ten minutes, to pick something up
    place('Gym', ago(4, 2)), place('home', ago(4, 1, 20)), workout('Indoor Run', ago(4, 1, 55), 30, 5), // forty minutes with a run in it
    place('Gym', ago(2, 2)), place('home', ago(2, 1)), workout('Strength Training', ago(2, 1, 50), 40));
  assert.deepEqual((await list()).map((x) => [x.kind, x.source]), [['gym', 'watch'], ['run', 'watch'], ['gym', 'place']]); assert.equal((await ok('/api/training')).knows_gym, true);
});

test('a run from home says when he left and got back', async () => {
  const run = ago(2); await put(place('home', ago(3)), place('not_home', new Date(+run - 4 * 6e4)), workout('Running', run, 30, 5), place('home', new Date(+run + 33 * 6e4)));
  const [s] = await list(); assert.equal(+new Date(s.left_home), +run - 4 * 6e4); assert.equal(+new Date(s.got_home), +run + 33 * 6e4);
});

test('a weekly goal counts itself and remembers the weeks before', async () => {
  const { goal } = await ok('/api/goals/save', { title: 'Gym 4x a week', every: 'week', counts: 'gym', target: 4 }), one = async () => (await ok('/api/goals')).goals.find((g) => g.id === goal);
  await ok('/api/training/save', { kind: 'gym' }); let g = await one(); assert.deepEqual([g.now, g.target, g.every, g.counts, g.met, g.at_most], [1, 4, 'week', 'gym', false, false]); assert.deepEqual(g.past.map((p) => [p.value, p.hit, p.over]), [[1, null, false]], 'this week is not missed until it is over');
  await no(400, '/api/goals/step', { id: goal, by: 1 });
  await rows("UPDATE mine.goals SET created_at = now() - interval '14 days'"); for (const d of [14, 14.2, 14.4, 14.6]) await t.db.q("INSERT INTO mine.sessions (kind, at) SELECT 'gym', (date_trunc('week', life.local_day(now())::timestamp) - interval '14 days' + interval '30 hours') AT TIME ZONE 'Pacific/Auckland'");
  g = await one(); assert.deepEqual(g.past.map((p) => [p.value, p.hit]), [[4, true], [0, false], [1, null]]);
  assert.equal((await t.queries.sql(`SELECT now FROM life.goals WHERE id = ${goal}`)).rows[0].now, 1);
});

test('social media is a goal to stay under, and a day the phone has not sent is not a good day', async () => {
  const { goal } = await ok('/api/goals/save', { title: 'Use social media less', every: 'day', counts: 'social', target: 120 }); await rows("UPDATE mine.goals SET created_at = now() - interval '3 days'");
  const use = (app, day, m) => t.db.q("INSERT INTO core.raw (source, account, kind, ext_id, payload, hash) VALUES ('screen-time', 'x', 'usage', $1, '{}', 'x') RETURNING id", [`u${++n}`]).then(([r]) => t.db.q("INSERT INTO life.app_usage (raw_id, app, at, end_at, seconds, device, method) SELECT $1, $2, x, x + interval '1 hour', $4, 'iPhone', 'phone' FROM (SELECT (life.local_day(now()) - $3::int + time '00:01') AT TIME ZONE 'Pacific/Auckland' AS x) y", [r.id, app, day, m * 60]));
  await use('Instagram', 3, 100); await use('TikTok', 3, 90); await use('Instagram', 1, 30); await use('Maps', 1, 200); await use('TikTok', 0, 15);
  const g = (await ok('/api/goals')).goals[0]; assert.deepEqual(g.past.map((p) => [p.value, p.hit]), [[190, false], [null, null], [30, true], [15, null]]); assert.deepEqual([g.now, g.met, g.at_most], [15, true, true]);
  await no(400, '/api/goals/save', { title: 'x', counts: 'social', target: 5 }); await no(400, '/api/goals/save', { title: 'x', counts: 'social', every: 'day' }); await no(400, '/api/goals/save', { title: 'x', every: 'hour' }); await no(400, '/api/goals/save', { title: 'x', counts: 'vibes' });
  assert.ok(goal);
});

test('a daily goal is ticked once a day, with a line about it', async () => {
  const { goal } = await ok('/api/goals/save', { title: 'Believe in it', every: 'day' }), one = async () => (await ok('/api/goals')).goals[0];
  assert.equal((await one()).target, 1); await ok('/api/goals/tick', { id: goal, note: 'Sent the scary email' }); await ok('/api/goals/step', { id: goal, by: 1 }); const g = await one(); assert.deepEqual([g.now, g.met, g.past.at(-1).hit], [1, true, true]);
  assert.deepEqual((await rows('SELECT note FROM mine.goal_days')).map((r) => r.note), ['Sent the scary email']);
  const { id } = await ok('/api/goals/tick', { id: goal, on: false }); assert.equal((await one()).now, 0); await ok('/api/undo', { id }); assert.equal((await one()).now, 1);
  await no(400, '/api/goals/tick', { id: goal, day: '2999-01-01' }); const plain = (await ok('/api/goals/save', { title: 'Plain', target: 5 })).goal; await no(400, '/api/goals/tick', { id: plain }); await ok('/api/goals/step', { id: plain, by: 2 });
  const back = (await ok('/api/goals')).goals; assert.deepEqual(back.map((x) => [x.title, x.now]), [['Believe in it', 1], ['Plain', 2]]); await ok('/api/goals/save', { id: goal, every: '', counts: '' }); assert.equal((await ok('/api/goals')).goals.find((x) => x.id === goal).every, null);
});

test('Home Assistant switches are logged, and late nights add up to 5am', async () => {
  const seen = [], ctx = { secrets: { url: 'http://ha', token: 't' }, config: { switches: 'input_boolean.tiktok_open' }, state: {}, put: async (r) => seen.push(...r), saveState: async () => {} }, real = globalThis.fetch;
  globalThis.fetch = async (u) => new Response(JSON.stringify(String(u).endsWith('/api/states') ? [{ entity_id: 'person.sam' }, { entity_id: 'light.x' }] : [[{ entity_id: 'person.sam', state: 'home', attributes: { friendly_name: 'sam' }, last_changed: 'a' }, { state: 'not_home', last_changed: 'b' }], [{ entity_id: 'input_boolean.tiktok_open', state: 'off', attributes: { friendly_name: 'TikTok open' }, last_changed: 'a' }, { state: 'on', last_changed: 'c' }]]), { headers: { 'content-type': 'application/json' } });
  try { await homeAssistant.sync(ctx); } finally { globalThis.fetch = real; }
  assert.deepEqual(seen.map((r) => [r.kind, r.payload.state, r.payload.name ?? r.payload.who]), [['place', 'not_home', 'sam'], ['signal', 'on', 'TikTok open']]);
  const [{ y }] = await rows('SELECT (life.local_day(now()) - 2)::text AS y'), nz = async (later, time) => (await t.db.q("SELECT (($1::date + $2::int) + $3::time) AT TIME ZONE 'Pacific/Auckland' AS at", [y, later, time]))[0].at;
  for (const [a, state, later, time] of [['Instagram', 'on', 0, '15:00'], ['Instagram', 'off', 0, '15:30'], ['Instagram', 'on', 0, '21:10'], ['Instagram', 'off', 0, '21:30'], ['TikTok', 'on', 1, '01:00'], ['TikTok', 'off', 1, '01:10']]) await put(flip(a, state, await nz(later, time)));
  assert.deepEqual((await ok('/api/goals')).nights, [{ night: y, times: 2, minutes: 30, apps: ['Instagram', 'TikTok'] }]);
});
