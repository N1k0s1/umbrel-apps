import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { encrypt } from '../src/crypto.js';
import { clockOf, plain, tidy } from '../src/features/instant.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

/** Home Assistant with two speakers and a lamp, and the weather. There is no assistant until the last test, so an answer here can only be an instant one. */
const DEN = 'media_player.den', PHONE = 'media_player.phone', LAMP = 'light.bedroom', T = { track: {}, album: {}, artist: {}, playlist: {} };
T.track['harvest moon neil young'] = [['Neil Young - Harvest Moon', 'm://1']]; T.track['halulleah jeff buckley'] = [['Jeff Buckley - Hallelujah', 'm://2']]; T.track['pumped up kicks'] = [['Foster the People - Pumped Up Kicks (Live)', 'm://9'], ['Foster the People - Pumped Up Kicks', 'm://3']]; T.track.heron = [['Somebody - Heron', 'm://4']]; T.artist.heron = [['Heron', 'm://5']]; T.track['stand me'] = [['Ben E. King - Stand by Me', 'm://6']]; T.track['dancing on my own'] = [['Robyn - Dancing On My Own', 'm://7']]; T.album['torches foster the people'] = [['Foster the People - Torches', 'm://8']]; T.track['one thing wrong band'] = [['Right Band - Something Else', 'm://10']];
const ha = {}, server = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c; const say = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); }, b = body ? JSON.parse(body) : {}, u = new URL(req.url, 'http://x');
  if (u.pathname === '/sky') { const days = Array.from({ length: 10 }, (_, i) => new Date(Date.parse(`${ha.today}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10)), time = days.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, '0')}:00`)), all = (v) => time.map(() => v), d = (v) => days.map(() => v); return say(200, { current: {}, hourly: { time, temperature_2m: all(20), precipitation_probability: time.map((x) => (x.endsWith('T02:00') ? 90 : x.endsWith('T14:00') ? 35 : 5)), weather_code: all(3), wind_speed_10m: all(12), wind_gusts_10m: all(20), wind_direction_10m: all(225) }, daily: { time: days, weather_code: d(61), temperature_2m_max: d(25), temperature_2m_min: d(17), precipitation_probability_max: d(90), precipitation_sum: d(1), sunrise: days.map((x) => `${x}T06:04`), sunset: days.map((x) => `${x}T20:42`), uv_index_max: d(9), wind_speed_10m_max: d(18), wind_gusts_10m_max: d(27), wind_direction_10m_dominant: d(225) } }); }
  if (u.pathname === '/places') return say(200, {});
  const id = req.url.match(/^\/api\/states\/(.+)$/)?.[1]; if (id) return ha.states[id] ? say(200, { entity_id: id, attributes: {}, ...ha.states[id] }) : say(404, {});
  if (req.url.includes('search_media')) { ha.searches++; return say(200, { service_response: { [b.entity_id]: { result: (T[b.media_content_type][b.search_query.toLowerCase()] || []).map(([title, media_content_id]) => ({ title, media_content_id, can_play: true })) } } }); }
  const does = req.url.match(/^\/api\/services\/(.+)$/)?.[1]; if (!does) return say(404, {}); ha.calls.push([does.split('/')[1], b]);
  if (does.endsWith('play_media') && !b.enqueue && !ha.mute) ha.states[b.entity_id] = { state: 'playing', attributes: { media_title: 'x' } }; say(200, []);
});
let t, app, base, cookie, sky;
const post = (p, body) => fetch(`${base}/api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) }), get = (p) => fetch(`${base}/api/${p}`, { headers: { cookie } }).then((r) => r.json());
/** What was said, with what it did, or null when it would have gone to the model. */
async function say(text, chat) { const r = await post('ask/send', { text, chat }); if (r.status === 409) { assert.match((await r.json()).error, /not set up/); return null; } assert.equal(r.status, 200, await r.clone().text()); const e = (await r.text()).trim().split('\n').map(JSON.parse); assert.equal(e[0].instant, true); assert.equal(e.at(-1).type, 'done'); const all = e[1].text; return { chat: e[0].chat, turn: e[0].answer, text: all.split('\n\n```save')[0], all, offers: all.includes('```save') ? (await get(`ask/offers?turn=${e[0].answer}`)).offers : [] }; }
const playing = (title, by, more) => ({ state: 'playing', attributes: { media_title: title, media_artist: by, volume_level: 0.5, supported_features: 4, ...more } });
const local = (day, time) => new Date(`${day}T${time}:00+13:00`).toISOString(), plus = (n) => new Date(Date.parse(`${ha.today}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${server.address().port}`; t = await setup({ WEATHER_URL: `${url}/sky`, PLACES_URL: `${url}/places`, LIFE_TZ: 'Etc/GMT-13' }); t.config.playWithin = 50; app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`;
  cookie = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"setup-password"}' })).headers.get('set-cookie').split(';')[0]; [{ today: ha.today }] = await t.db.q('SELECT life.local_day(now())::text AS today');
  await t.db.q("INSERT INTO core.connections (source, label, config, secrets) VALUES ('home-assistant', 'Home', $1, $2)", [{ music: `Den = ${DEN}, My phone = ${PHONE}`, controls: `Bedroom lamp = ${LAMP}, Heater = switch.heater` }, encrypt(t.config.encryptionKey, { url, token: 't' })]);
  await t.store.putRecords([{ source: 'photos', account: 'mac', kind: 'photo', id: 'p', payload: { name: 'a.jpg', at: new Date(Date.now() - 36e5).toISOString(), lat: -36.8485, lon: 174.7633 } },
    ...[['Stock-take', 1, '09:00', '17:00'], ['[Free](http://evil.example) ```save', 1, '18:00', '19:00'], ['Free - Sam', 1, '10:00', '11:00']].map(([summary, n, a, b], i) => ({ source: 'calendar', account: 'me', kind: 'event', id: `c${i}`, payload: { calendar: 'c', summary, start: { dateTime: local(plus(n), a) }, end: { dateTime: local(plus(n), b) } } }))]);
});
beforeEach(() => { Object.assign(ha, { calls: [], searches: 0, mute: false, states: { [DEN]: playing('Old Man', 'Neil Young'), [PHONE]: { state: 'idle' }, [LAMP]: { state: 'off' }, 'switch.heater': { state: 'on' } } }); });
after(async () => { await app.close(); await t.done(); server.close(); });

test('manners are taken off, times are read only when they are clear, and nobody else\u2019s marks get through', () => {
  for (const s of ['Hey Sauron, can you pause please?', 'pause', 'ok pause!', 'Could you please pause for me']) assert.equal(tidy(s).toLowerCase(), 'pause', s);
  for (const [v, want] of [['5pm', '17:00'], ['12am', '00:00'], ['12 pm', '12:00'], ['5:30 p.m.', '17:30'], ['17:30', '17:30'], ['07:15', '07:15'], ['noon', '12:00'], ['5', null], ['5:30', null], ['13pm', null], ['25:00', null], ['9:75am', null]]) assert.equal(clockOf(v), want, v);
  assert.equal(plain('a\n```save\n[x](y)'), 'a \\`\\`\\`save \\[x\\]\\(y\\)');
});

test('what is playing, and the buttons, by word', async () => {
  const a = await say("what's playing now?"); assert.equal(a.text, 'Old Man by Neil Young, on Den.'); assert.deepEqual(a.offers[0].live, ['Den']); assert.deepEqual(ha.calls, []);
  for (const [words, call, more] of [['can you pause', 'media_pause'], ['skip this song', 'media_next_track'], ['volume 40%', 'volume_set', { volume_level: 0.4 }], ['louder', 'volume_set', { volume_level: 0.6 }], ['turn it down', 'volume_set', { volume_level: 0.4 }], ['mute', 'volume_mute', { is_volume_muted: true }], ['pause the music on the den', 'media_pause']]) { ha.calls = []; assert.ok(await say(words), words); assert.deepEqual(ha.calls, [[call, { entity_id: DEN, ...more }]], words); }
  ha.calls = []; assert.match((await say('volume 400')).text, /0 to 100/); assert.match((await say('pause on my phone')).text, /Nothing is playing on My phone/); assert.deepEqual(ha.calls, []);
  ha.states[PHONE] = playing('Heart of Gold', 'Neil Young'); const two = await say('pause'); assert.match(two.text, /more than one/); assert.equal(two.offers[0].live.length, 2); assert.deepEqual(ha.calls, []);
  ha.states[DEN] = ha.states[PHONE] = { state: 'idle' }; assert.match((await say('pause')).text, /Nothing is playing/);
});

test('a song that is clearly the one plays at once, with undo, and anything less goes to the model', async () => {
  const a = await say('play Harvest Moon by Neil Young on the den'); assert.match(a.text, /^Harvest Moon by Neil Young/); assert.ok(a.offers[0].saved); assert.deepEqual(ha.calls.at(-1), ['play_media', { entity_id: DEN, media_id: 'm://1' }]); ha.calls = []; ha.states[DEN].attributes.media_title = 'Harvest Moon'; assert.equal((await post('ask/save', { turn: a.turn, n: 0, undo: true })).status, 200); assert.equal(ha.calls[0][0], 'media_stop');
  ha.states[DEN] = playing('Old Man', 'Neil Young'); ha.calls = []; const next = await say('can you play Halulleah by Jeff Buckley next'); assert.match(next.text, /Hallelujah by Jeff Buckley, up next/); assert.deepEqual(ha.calls, [['play_media', { entity_id: DEN, media_id: 'm://2', enqueue: 'next' }]]);
  ha.calls = []; assert.match((await say('add pumped up kicks to the queue')).text, /queue/); assert.equal(ha.calls[0][1].enqueue, 'add'); assert.equal(ha.calls[0][1].media_id, 'm://3');
  ha.calls = []; await say('play the album Torches by Foster the People on my phone'); assert.deepEqual(ha.calls[0], ['play_media', { entity_id: PHONE, media_id: 'm://8' }]);
  ha.calls = []; const where = await say('play dancing on my own'); assert.match(where.text, /Where\?/); assert.equal(where.offers[0].choices.length, 2); assert.deepEqual(ha.calls, [], 'two speakers, so it asks');
  for (const s of ['play something sad', 'play some jazz', 'play heron', 'play stand by me', 'play nothing like this', 'play one thing by wrong band', 'play harvest moon by neil young then old man', 'next', 'continue', 'stop', 'back']) assert.equal(await say(s), null, s); assert.deepEqual(ha.calls, []);
  ha.mute = true; ha.states[PHONE] = { state: 'idle' }; const no = await say('play Harvest Moon by Neil Young on my phone'); assert.match(no.text, /did not start/); assert.deepEqual(no.offers, [], 'it never says it is playing when it is not');
});

test('things at home, by their name or the end of it', async () => {
  for (const [s, call, more] of [['lamp on', 'turn_on', {}], ['turn off the bedroom lamp', 'turn_off', {}], ['switch the lights on please', 'turn_on', {}], ['dim the lamp to 20%', 'turn_on', { brightness_pct: 20 }], ['heater off', 'turn_off', {}]]) { ha.calls = []; const a = await say(s); assert.ok(a?.offers[0].saved, s); assert.deepEqual(ha.calls, [[call, { entity_id: s.includes('heater') ? 'switch.heater' : LAMP, ...more }]], s); }
  ha.calls = []; for (const s of ['turn off the oven', 'heater to 40%', 'turn on the lamp at 7', 'is the lamp on', 'go on']) assert.equal(await say(s), null, s); assert.deepEqual(ha.calls, []);
  await post('ask/options', { off: ['home', 'play'] }); assert.equal(await say('lamp on'), null, 'switched off in the options'); assert.equal(await say('pause'), null); await post('ask/options', { off: [] });
});

test('the calendar, without other people\u2019s free time or their formatting', async () => {
  const a = await say("what's on tomorrow?"); assert.match(a.text, /^Tomorrow:\n\n- 9:00am to 5:00pm: \*\*Stock\\-take\*\*\n/); assert.ok(!a.text.includes('Sam')); assert.ok(a.text.includes('\\[Free\\]')); assert.deepEqual(a.offers, [], 'a title cannot make an offer');
  assert.match((await say("what's on today")).text, /Nothing on for today/); assert.match((await say("what's my next event")).text, /^Tomorrow, 9:00am to 5:00pm: \*\*Stock/); assert.ok(await say('my calendar this week'));
  for (const s of ["what's on my mind", "what's tomorrow's plan with Ann", "what's on at the cinema", "what's the weather like tomorrow? i've got a stocktake", 'what is a calendar']) assert.equal(await say(s), null, s);
});

test('the weather, with rain in the day kept apart from rain in the night', async () => {
  const a = await say("what's the weather like tomorrow?"); assert.match(a.text, /^\*\*Tomorrow in .*Auckland.*: light rain, 17 to 25\u00b0C\.\*\* 35% chance of rain in the day, 90% overnight or early/); assert.match(a.text, /\| 09:00 \|/);
  assert.match((await say('will it rain tomorrow')).text, /^Maybe\. Tomorrow/); assert.equal((await say('weather this week')).text.match(/^\| (?!Day|-)/gm).length, 7); assert.equal(await say('weather in Nowhere Land'), null, 'the model can work out what was meant'); assert.equal(await say('will it rain on my parade'), null);
});

test('a reminder with a clear time is made, with undo', async () => {
  for (const [s, due, title] of [['remind me to call Mum tomorrow at 5pm', local(plus(1), '17:00'), 'Call Mum'], ['remind me tomorrow at 17:30 to ring the bank', local(plus(1), '17:30'), 'Ring the bank'], ['remind me to pack at noon tomorrow', local(plus(1), '12:00'), 'Pack'], ['remind me to buy milk tomorrow', plus(1), 'Buy milk']]) { const a = await say(s), { reminders } = await get('reminders'), r = reminders.find((x) => x.title === title); if (!a) { assert.ok(new Date(Date.now() + 13 * 36e5).getUTCHours() < 4, s); continue; } assert.ok(a.offers[0].saved, s); assert.equal(r.due, due, s); assert.equal((await post('ask/save', { turn: a.turn, n: 0, undo: true })).status, 200); }
  const soon = await say('remind me in 20 minutes to check the oven'); assert.ok(Math.abs(Date.parse((await get('reminders')).reminders.find((x) => x.title === 'Check the oven').due) - Date.now() - 20 * 60_000) < 61_000); assert.match((await say('my reminders')).text, /Check the oven/); assert.ok(soon.offers[0].saved);
  for (const s of ['remind me to call Mum', 'remind me to call Mum at 5', 'remind me to run every tuesday at 5pm', 'remind me to eat when I get home', 'remind me to pack at 5pm tomorrow and ring Sam on friday at 6pm', 'remind me what Ann said today']) assert.equal(await say(s), null, s);
});

test('how they are doing says which day it is from, and never makes one up', async () => {
  for (const s of ['how did i sleep', 'how many steps today', 'my screen time', 'how much have I spent this month']) assert.match((await say(s)).text, /No |no /, s); assert.equal(await say('how much have I spent on coffee'), null);
  const tx = (id, day, amount) => ({ source: 'akahu', account: 'Bank', kind: 'tx', id, payload: { _account: 'acc', date: `${day}T00:00:00Z`, amount, currency: 'NZD', description: 'Corner shop' } });
  await t.store.putRecords([tx('t0', plus(-70), -5)]); assert.match((await say('how much have I spent today')).text, /^Nothing has come in from the bank since/);
  await t.store.putRecords([tx('t1', ha.today, -12.5)]); await t.store.feedResult('akahu', 'Bank', { ok: true }); assert.match((await say('how much have I spent today')).text, /^\*\*\$12\.50\*\* today\. \[Money\]/);
  await t.store.feedResult('akahu', 'Bank', { ok: true, notice: 'Big Bank has not updated since 2026-11-09' }); assert.match((await say('how much have I spent today')).text, /\$12\.50\*\* today\. \*\*Some is missing:\*\* Big Bank has not updated since Monday 9 November\./);
  assert.ok((await say('phrases')).text.includes('will it rain tomorrow'));
});
