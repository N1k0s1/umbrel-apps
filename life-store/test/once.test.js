import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { encrypt } from '../src/crypto.js';
import { thingsOf, timesOf } from '../src/once.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

/** A stand-in for Home Assistant, which keeps its own clock zone and answers 200 with nothing for a helper it does not have. */
const ha = { tz: 'Pacific/Auckland', down: false, calls: [], states: {} };
const OLD = '2000-01-01 00:00:00', WAKE = 'input_datetime.wake_once', NAG = 'input_datetime.nag_once';
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const say = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  if (ha.down) return say(503, {}); if (req.headers.authorization !== 'Bearer t') return say(401, {});
  if (req.url === '/api/config') return say(200, { time_zone: ha.tz });
  const id = req.url.match(/^\/api\/states\/(.+)$/)?.[1]; if (id) return ha.states[id] === undefined ? say(404, {}) : say(200, { entity_id: id, state: ha.states[id] });
  if (req.method === 'POST' && req.url === '/api/services/input_datetime/set_datetime') { const b = JSON.parse(body); ha.calls.push(b); if (ha.states[b.entity_id] !== undefined) ha.states[b.entity_id] = b.datetime; return say(200, []); }
  const turn = req.url.match(/^\/api\/services\/(\w+)\/turn_(on|off)$/); if (turn) { const b = JSON.parse(body); ha.calls.push([turn[2], b]); if (!['scene', 'script'].includes(turn[1])) ha.states[b.entity_id] = turn[2]; return say(200, []); }
  say(404, {});
});

let t, app, base, cookie, chat;
const post = (p, body) => fetch(`${base}/api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) }), get = (p) => fetch(`${base}/api/${p}`, { headers: { cookie } }).then((r) => r.json());
const answer = async (v) => (await t.db.q("INSERT INTO mine.ask_turns (chat_id, role, text, state) VALUES ($1, 'it', $2, 'done') RETURNING id", [chat, '```save\n' + JSON.stringify(v) + '\n```']))[0].id;
const save = async (turn, n = 0, undo) => { const r = await post('ask/save', { turn, n, undo }); return { status: r.status, ...await r.json() }; };
const offer = async (v) => { const id = await answer(v); return { id, ...(await get(`ask/offers?turn=${id}`)).offers[0] }; };
const local = (days, tz = ha.tz) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 864e5));

before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t = await setup(); app = await createApp(t.config, { db: t.db }); base = `http://127.0.0.1:${await app.listen()}`;
  cookie = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"setup-password"}' })).headers.get('set-cookie').split(';')[0];
  [{ id: chat }] = await t.db.q("INSERT INTO mine.ask_chats (title) VALUES ('x') RETURNING id");
});
beforeEach(() => { Object.assign(ha, { tz: 'Pacific/Auckland', down: false, calls: [], states: { [WAKE]: OLD, [NAG]: OLD, 'sensor.wake_usual': '5:30am on weekdays' } }); });
after(async () => { await app.close(); await t.done(); server.close(); });

test('the times are read from the option, and anything else in it is left out', () => {
  assert.deepEqual(timesOf({ times: `Wake up = ${WAKE} | sensor.wake_usual, Nag=${NAG}|9pm to 4am\nLamp = light.lamp, nonsense` }), [{ name: 'Wake up', entity: WAKE, usual: 'sensor.wake_usual' }, { name: 'Nag', entity: NAG, usual: '9pm to 4am' }]);
  assert.deepEqual(timesOf({}), []); assert.deepEqual(timesOf(null), []);
});

test('with no times named, it says so and changes nothing', async () => {
  assert.match((await offer([{ do: 'time', which: 'Wake up', day: local(1), at: '07:00' }])).problem, /No times/); assert.equal(ha.calls.length, 0);
});

test('a time is set once after Save, and undo puts back what was there', async () => {
  await t.db.q("INSERT INTO core.connections (source, label, area, config, secrets) VALUES ('home-assistant', 'h', 'personal', $1, $2)", [JSON.stringify({ times: `Wake up = ${WAKE} | sensor.wake_usual, Nag = ${NAG} | 9pm to 4am` }), encrypt(t.config.encryptionKey, { url: `http://127.0.0.1:${server.address().port}/`, token: 't' })]);
  const o = await offer([{ do: 'time', which: 'wake UP', day: local(1), at: '07:05' }]);
  assert.match(o.title, /^Wake up: \w{3} \d+ \w{3,4} at 7:05\s?am$/); assert.match(o.detail, /just once/i); assert.match(o.detail, /usually 5:30am on weekdays/); assert.equal(ha.calls.length, 0, 'nothing before Save');
  assert.equal((await save(o.id)).status, 200); assert.deepEqual(ha.calls, [{ entity_id: WAKE, datetime: `${local(1)} 07:05:00` }]);
  const other = await offer([{ do: 'time', which: 'Wake up', day: local(2), at: '9:00' }]); assert.match(other.detail, /replaces \w{3} \d+ \w{3,4} at 7:05/);
  assert.equal((await save(o.id, 0, true)).status, 200); assert.equal(ha.states[WAKE], OLD);
});

test('off is that day at one second past midnight, and back to usual clears it', async () => {
  const o = await offer([{ do: 'time', which: 'Nag', day: local(0), off: true }]); assert.match(o.title, /^Nag: off on/); await save(o.id); assert.equal(ha.states[NAG], `${local(0)} 00:00:01`);
  assert.match((await offer([{ do: 'time', which: 'Nag', day: local(2), off: true }])).detail, /replaces off on/);
  const b = await offer([{ do: 'time', which: 'Nag', usual: true }]); assert.match(b.title, /back to usual/); await save(b.id); assert.equal(ha.states[NAG], OLD);
});

test('undo leaves a time alone that was changed again since', async () => {
  const o = await offer([{ do: 'time', which: 'Wake up', day: local(1), at: '07:00' }]); await save(o.id); ha.states[WAKE] = `${local(1)} 08:00:00`;
  const r = await save(o.id, 0, true); assert.equal(r.status, 409); assert.equal(ha.states[WAKE], `${local(1)} 08:00:00`);
});

test('what cannot be done says why', async () => {
  const why = async (x) => (await offer([{ do: 'time', which: 'Wake up', ...x }])).problem;
  assert.match(await why({ day: local(-2), at: '07:00' }), /passed/); assert.match(await why({ day: local(1), at: '25:00' }), /could not be read/); assert.match(await why({ day: local(1) }), /could not be read/); assert.ok(await why({ day: '2026-02-31', at: '07:00' }));
  assert.match(await why({ day: local(90), at: '07:00' }), /month/); assert.match(await why({ which: 'light.lamp', day: local(1), at: '07:00' }), /Wake up and Nag/);
  delete ha.states[WAKE]; assert.match(await why({ day: local(1), at: '07:00' }), /does not have/);
  ha.down = true; assert.match(await why({ day: local(1), at: '07:00' }), /Home Assistant is not answering/); assert.equal(ha.calls.length, 0);
});

test('a save that Home Assistant does not keep is not called saved', async () => {
  const o = await offer([{ do: 'time', which: 'Wake up', day: local(1), at: '07:00' }]); ha.down = true;
  assert.ok((await save(o.id)).status >= 500); ha.down = false; const [again] = (await get(`ask/offers?turn=${o.id}`)).offers; assert.equal(again.saved, undefined); assert.equal((await save(o.id)).status, 200);
});

test('days are counted where Home Assistant is', async () => {
  ha.tz = 'America/New_York'; const o = await offer([{ do: 'time', which: 'Wake up', day: local(1), at: '07:00' }]); await save(o.id); assert.equal(ha.states[WAKE], `${local(1)} 07:00:00`);
});

test('the assistant is told which times there are and what is set, and a question still goes out when Home Assistant is off', async () => {
  const asked = []; const bridge = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; if (req.url === '/health') { res.end('{"ok":true}'); return; } asked.push(JSON.parse(b)); res.end('{"type":"start","session":"s"}\n{"type":"text","text":"Yes."}\n{"type":"done"}\n'); });
  await new Promise((r) => bridge.listen(0, '127.0.0.1', r));
  try {
    await post('ask/settings', { address: `http://127.0.0.1:${bridge.address().port}`, token: 'x' });
    ha.states[WAKE] = `${local(1)} 07:00:00`; await (await post('ask/send', { text: 'When do I get up?' })).text();
    assert.match(asked[0].context, /"do":"time"/); assert.match(asked[0].context, /Wake up: usually 5:30am on weekdays\. Set for \w{3} \d+ \w{3,4} at 7:00/); assert.match(asked[0].context, /Nag: usually 9pm to 4am\. Nothing set/);
    ha.down = true; await (await post('ask/send', { text: 'And now?' })).text(); assert.equal(asked.length, 2); assert.match(asked[1].context, /not answering/);
  } finally { bridge.close(); }
});

test('only things that are safe to switch can be named', () => {
  assert.deepEqual(thingsOf({ controls: 'Lamp = light.lamp, Door = lock.front, Garage = cover.garage, Alarm = alarm_control_panel.home, Film = scene.film' }).map((x) => x.name), ['Lamp', 'Film']);
});

test('a light goes on after the tap, with undo, and one with no power says so', async () => {
  await t.db.q("UPDATE core.connections SET config = config || $1 WHERE source = 'home-assistant'", [JSON.stringify({ controls: 'Lamp = light.lamp, Film = scene.film' })]); ha.states['light.lamp'] = 'off'; ha.states['scene.film'] = 'unknown';
  const o = await offer([{ do: 'home', which: 'lamp', on: true, brightness: 40 }]); assert.equal(o.title, 'Turn on: Lamp'); assert.equal(o.verb, 'Do it'); assert.equal(ha.calls.length, 0);
  assert.equal((await save(o.id)).status, 200); assert.deepEqual(ha.calls.at(-1), ['on', { entity_id: 'light.lamp', brightness_pct: 40 }]); assert.equal((await save(o.id, 0, true)).status, 200); assert.equal(ha.states['light.lamp'], 'off');
  const f = await offer([{ do: 'home', which: 'Film' }]); assert.equal(f.verb, 'Start'); await save(f.id); assert.equal((await save(f.id, 0, true)).status, 409, 'a scene cannot be taken back');
  ha.states['light.lamp'] = 'unavailable'; assert.match((await offer([{ do: 'home', which: 'Lamp', on: false }])).problem, /at the wall/); assert.ok((await offer([{ do: 'home', which: 'Lamp', on: true, brightness: 900 }])).problem); assert.ok((await offer([{ do: 'home', which: 'lock.front', on: true }])).problem);
});
