import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { encrypt } from '../src/crypto.js';
import { behind } from '../src/features/alarms.js';
import { makeOnce, morningOf } from '../src/once.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

const M = { weekdays: 'input_datetime.wd', weekends: 'input_datetime.we', once: 'input_datetime.once', after: 'input_number.after', every: 'input_number.every', count: 'input_number.count', weekend_alarm: 'input_boolean.we', up: 'input_boolean.up' };
const ha = { tz: 'Pacific/Auckland', down: false, states: {}, pushed: [] };
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c; const b = body ? JSON.parse(body) : {}, say = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  if (req.url === '/push') { ha.pushed.push(b); return say(200, {}); } if (ha.down) return say(503, {}); if (req.url === '/api/config') return say(200, { time_zone: ha.tz });
  const id = req.url.match(/^\/api\/states\/(.+)$/)?.[1]; if (id) return ha.states[id] === undefined ? say(404, {}) : say(200, { state: ha.states[id] });
  const s = req.url.match(/^\/api\/services\/(\w+)\/(\w+)$/); if (!s || ha.states[b.entity_id] === undefined) return say(200, []);
  ha.states[b.entity_id] = s[2] === 'set_value' ? `${b.value}.0` : s[2] === 'turn_on' ? 'on' : s[2] === 'turn_off' ? 'off' : b.time || b.datetime; say(200, []);
});
let t, app, base, cookie, chat, once;
const call = async (p, body) => { const r = await fetch(`${base}/api/${p}`, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { 'content-type': 'application/json', cookie } }); return { status: r.status, ...await r.json() }; };
const offer = async (v) => { const [{ id }] = await t.db.q("INSERT INTO mine.ask_turns (chat_id, role, text, state) VALUES ($1, 'it', $2, 'done') RETURNING id", [chat, '```save\n' + JSON.stringify(v) + '\n```']); return { id, ...(await call(`ask/offers?turn=${id}`)).offers[0] }; }, save = (id, undo) => call('ask/save', { turn: id, n: 0, undo });
const at = (d, time) => new Date(`${d}T${time}:00+13:00`), hm = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: ha.tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${server.address().port}`; t = await setup(); app = await createApp(t.config, { db: t.db }); base = `http://127.0.0.1:${await app.listen()}`; once = makeOnce({ db: t.db, config: t.config });
  cookie = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"setup-password"}' })).headers.get('set-cookie').split(';')[0]; [{ id: chat }] = await t.db.q("INSERT INTO mine.ask_chats (title) VALUES ('x') RETURNING id");
  await t.db.q("INSERT INTO core.connections (source, label, area, config, secrets) VALUES ('home-assistant', 'h', 'personal', $1, $2)", [JSON.stringify({ times: `Wake up = ${M.once}`, morning: Object.entries(M).map(([k, v]) => `${k} = ${v}`).join(', ') }), encrypt(t.config.encryptionKey, { url, token: 't' })]); await call('alerts', { url: url + '/push' });
});
beforeEach(async () => { Object.assign(ha, { tz: 'Pacific/Auckland', down: false, pushed: [], states: { [M.weekdays]: '05:32:00', [M.weekends]: '06:32:00', [M.once]: '2000-01-01 00:00:00', [M.after]: '10.0', [M.every]: '2.0', [M.count]: '5.0', [M.weekend_alarm]: 'on', [M.up]: 'off' } }); await t.db.q('DELETE FROM core.phones'); await t.db.q('DELETE FROM mine.alarms'); });
after(async () => { await app.close(); await t.done(); server.close(); });

test('the morning needs its three times, and takes only the right kind of helper', () => {
  assert.equal(morningOf({ morning: 'weekdays = input_datetime.a, weekends = input_datetime.b' }), null); assert.deepEqual(morningOf({ morning: 'weekdays = input_datetime.a, weekends = input_datetime.b, once = input_datetime.c, up = lock.front, after = input_number.d' }), { weekdays: 'input_datetime.a', weekends: 'input_datetime.b', once: 'input_datetime.c', after: 'input_number.d' });
});

test('a week of alarms follows the lamp, two minutes apart', async () => {
  const { days } = await once.morning(at('2027-01-01', '20:00')); assert.equal(days.length, 7); assert.deepEqual(days[0].alarms, [], 'this morning has gone');
  assert.deepEqual(days[1].alarms.map(hm), ['06:42', '06:44', '06:46', '06:48', '06:50'], 'Saturday'); assert.deepEqual(days[3].alarms.map(hm), ['05:42', '05:44', '05:46', '05:48', '05:50'], 'Monday'); assert.equal(hm(days[3].lamp), '05:32');
  ha.states[M.weekend_alarm] = 'off'; const quiet = (await once.morning(at('2027-01-01', '20:00'))).days; assert.deepEqual(quiet[1].alarms, []); assert.ok(quiet[1].lamp); assert.equal(quiet[3].alarms.length, 5);
});

test('a time for one day moves that day only, off takes it away, and being up ends today', async () => {
  ha.states[M.once] = '2027-01-04 08:00:00'; let { days } = await once.morning(at('2027-01-03', '20:00')); assert.deepEqual([days[1].why, hm(days[1].alarms[0]), hm(days[2].alarms[0])], ['once', '08:10', '05:42']);
  ha.states[M.once] = '2027-01-04 00:00:01'; ({ days } = await once.morning(at('2027-01-03', '20:00'))); assert.deepEqual([days[1].why, days[1].lamp, days[1].alarms], ['off', null, []]);
  ha.states[M.once] = '2000-01-01 00:00:00'; assert.equal((await once.morning(at('2027-01-04', '05:45'))).days[0].alarms.length, 3); ha.states[M.up] = 'on'; assert.equal((await once.morning(at('2027-01-04', '05:45'))).days[0].alarms.length, 0);
});

test('times are right where Home Assistant is, on a day the clocks change too', async () => {
  ha.tz = 'America/New_York'; const { days } = await once.morning(new Date('2027-03-13T20:00:00-05:00')); assert.equal(days[1].day, '2027-03-14'); assert.equal(days[1].lamp, '2027-03-14T10:32:00.000Z', 'summer time began that night'); assert.equal(days[0].day, '2027-03-13');
});

test('Ask changes the usual morning for good, with undo, and only what was asked', async () => {
  const o = await offer([{ do: 'wake', weekdays: '6:00', every: 3 }]); assert.match(o.title, /6:00am on weekdays, 6:32am at weekends/); assert.match(o.detail, /5 alarms, 3 min apart, from 6:10am and 6:42am/); assert.equal(ha.states[M.weekdays], '05:32:00');
  assert.equal((await save(o.id)).status, 200); assert.deepEqual([ha.states[M.weekdays], ha.states[M.every], ha.states[M.weekends], ha.states[M.count]], ['06:00:00', '3.0', '06:32:00', '5.0']); assert.equal((await save(o.id, true)).status, 200); assert.deepEqual([ha.states[M.weekdays], ha.states[M.every]], ['05:32:00', '2.0']);
  for (const x of [{ weekdays: '25:00' }, { count: 99 }, { every: 0 }, { weekend_alarm: 'yes' }, {}, { count: 5 }]) assert.ok((await offer([{ do: 'wake', ...x }])).problem, JSON.stringify(x));
  await save(o.id); ha.states[M.weekdays] = '07:00:00'; assert.equal((await save(o.id, true)).status, 409, 'not over a later change');
});

test('moving one day says what happens to the alarms', async () => {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: ha.tz }).format(new Date(Date.now() + 864e5)); assert.match((await offer([{ do: 'time', which: 'Wake up', day, at: '07:30' }])).detail, /alarms 7:40am to 7:48am/); assert.match((await offer([{ do: 'time', which: 'Wake up', day, off: true }])).detail, /no lamp and no alarms/);
});

test('one alarm of their own can be set from Ask or by hand, and taken away', async () => {
  const when = new Date(Date.now() + 5 * 36e5).toISOString(), o = await offer([{ do: 'alarm', at: when, title: 'Bus' }]); assert.equal((await save(o.id)).status, 200); let a = await call('alarms'); assert.deepEqual(a.own.map((x) => x.title), ['Bus']); assert.ok(a.want.some((x) => x.kind === 'own' && x.at === when));
  await save(o.id, true); assert.equal((await call('alarms')).own.length, 0); assert.equal((await call('alarms/add', { at: '2020-01-01T00:00:00Z' })).status, 400); await call('alarms/add', { at: when }); a = await call('alarms'); assert.equal((await call('alarms/remove', { id: a.own[0].id })).status, 200); assert.equal((await call('alarms')).own.length, 0);
});

test('a phone says what it has, and is told once when that is wrong', async () => {
  const { want } = await call('alarms'); assert.ok(want.length >= 25); await call('alarms/have', { device: 'd1', name: 'Phone', alarms: want }); assert.equal((await call('alarms')).phones[0].behind, false); const { check } = app.alarms, now = Date.now(), T = (m) => new Date(now + m * 6e4);
  await check(T(0)); assert.equal(ha.pushed.length, 0); await call('alarms/settings', { every: 4 }); assert.equal((await call('alarms')).phones[0].behind, true); await check(T(0)); assert.equal(ha.pushed.length, 0, 'it gets a few minutes'); await check(T(5)); await check(T(6)); assert.equal(ha.pushed.length, 1); assert.equal(ha.pushed[0].url, 'sauron://open/alarms');
  await call('alarms/have', { device: 'd1', name: 'Phone', alarms: (await call('alarms')).want }); await check(T(20)); assert.equal(ha.pushed.length, 1);
});

test('when Home Assistant is off nothing is called wrong, and nothing is taken away', async () => {
  const { want } = await call('alarms'); await call('alarms/have', { device: 'd1', alarms: want }); ha.down = true; const a = await call('alarms'); assert.equal(a.ready, false); assert.match(a.problem, /not answering/); assert.equal(a.phones[0].behind, false); await app.alarms.check(new Date(Date.now() + 6e5)); assert.equal(ha.pushed.length, 0);
});

test('behind compares by the minute, and looks only at what is near', () => {
  const now = new Date('2027-01-04T00:00:00Z'), a = (m, s = 0) => ({ at: new Date(+now + m * 6e4 + s * 1000).toISOString() }); assert.equal(behind([a(60)], [a(60, 5)], now), false); assert.equal(behind([a(60)], [], now), true); assert.equal(behind([a(60 * 72)], [], now), false); assert.equal(behind([], [a(60)], now), true); assert.equal(behind([a(-5)], [], now), false);
});

test('being up is passed on, and stops what is left of this morning', async () => { await call('alarms/up', {}); assert.equal(ha.states[M.up], 'on'); });
