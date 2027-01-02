import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { encrypt } from '../src/crypto.js';
import { speakersOf } from '../src/music.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

/** A stand-in for Home Assistant with Music Assistant in it. Searching needs a speaker that is connected, as the real one does. */
const DEN = 'media_player.den', PHONE = 'media_player.phone', SHED = 'media_player.shed';
const SONGS = { 'harvest moon neil young': [['Neil Young - Harvest Moon (Live)', 'apple_music://track/2'], ['Neil Young - Harvest Moon', 'apple_music://track/1']], 'quiet evening': [['Quiet Evening', 'apple_music://playlist/9']] };
const ha = { down: false, mute: false, calls: [], searches: [], states: {} };
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const say = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  if (ha.down) return say(503, {}); if (req.headers.authorization !== 'Bearer t') return say(401, {});
  if (req.url === '/api/config') return say(200, { time_zone: 'Pacific/Auckland' });
  const id = req.url.match(/^\/api\/states\/(.+)$/)?.[1]; if (id) return ha.states[id] ? say(200, { entity_id: id, attributes: {}, ...ha.states[id] }) : say(404, {});
  const b = body ? JSON.parse(body) : {};
  if (req.url === '/api/services/media_player/search_media?return_response') {
    ha.searches.push(b); if (ha.states[b.entity_id]?.state === 'unavailable') return say(500, {});
    return say(200, { changed_states: [], service_response: { [b.entity_id]: { version: 1, result: (SONGS[b.search_query.toLowerCase()] || []).map(([title, uri]) => ({ title, media_content_id: uri, can_play: true })) } } });
  }
  if (req.url === '/api/services/music_assistant/play_media') { ha.calls.push(['play', b]); if (!ha.mute) ha.states[b.entity_id] = { state: 'playing' }; return say(200, []); }
  if (req.url === '/api/services/media_player/media_stop') { ha.calls.push(['stop', b]); ha.states[b.entity_id] = { state: 'idle' }; return say(200, []); }
  say(404, {});
});

let t, app, base, cookie, chat;
const post = (p, body) => fetch(`${base}/api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) }), get = (p) => fetch(`${base}/api/${p}`, { headers: { cookie } }).then((r) => r.json());
const save = async (turn, more) => { const r = await post('ask/save', { turn, n: 0, ...more }); return { status: r.status, ...await r.json() }; };
const offer = async (v) => { const [{ id }] = await t.db.q("INSERT INTO mine.ask_turns (chat_id, role, text, state) VALUES ($1, 'it', $2, 'done') RETURNING id", [chat, '```save\n' + JSON.stringify([v]) + '\n```']); return { id, ...(await get(`ask/offers?turn=${id}`)).offers[0] }; };
const MOON = { do: 'play', what: 'Harvest Moon', artist: 'Neil Young' };

before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t = await setup(); t.config.playWithin = 50; app = await createApp(t.config, { db: t.db }); base = `http://127.0.0.1:${await app.listen()}`;
  cookie = (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"setup-password"}' })).headers.get('set-cookie').split(';')[0];
  [{ id: chat }] = await t.db.q("INSERT INTO mine.ask_chats (title) VALUES ('x') RETURNING id");
});
beforeEach(() => { Object.assign(ha, { down: false, mute: false, calls: [], searches: [], states: { [DEN]: { state: 'idle' }, [PHONE]: { state: 'playing', attributes: { media_title: 'Old Man', media_artist: 'Neil Young' } }, [SHED]: { state: 'unavailable' } } }); });
after(async () => { await app.close(); await t.done(); server.close(); });

test('only speakers can be named', () => {
  assert.deepEqual(speakersOf({ music: `Den = ${DEN}, Lamp = light.lamp\nMy phone=${PHONE}, nonsense` }), [{ name: 'Den', entity: DEN }, { name: 'My phone', entity: PHONE }]); assert.deepEqual(speakersOf(null), []);
});

test('with no speakers named, it says so', async () => { assert.match((await offer(MOON)).problem, /No speakers/); assert.equal(ha.searches.length, 0); });

test('with no speaker said, the card asks which, and the one tapped plays it', async () => {
  await t.db.q("INSERT INTO core.connections (source, label, area, config, secrets) VALUES ('home-assistant', 'h', 'personal', $1, $2)", [JSON.stringify({ music: `Den = ${DEN}, Phone = ${PHONE}, Shed = ${SHED}` }), encrypt(t.config.encryptionKey, { url: `http://127.0.0.1:${server.address().port}/`, token: 't' })]);
  const o = await offer(MOON); assert.equal(o.title, 'Play Harvest Moon'); assert.match(o.detail, /Neil Young/); assert.equal(o.problem, undefined);
  assert.deepEqual(o.choices, [{ on: 'Den', now: null }, { on: 'Phone', now: 'Old Man' }], 'one that is not connected is not a choice'); assert.equal(ha.calls.length, 0, 'nothing plays before a tap');
  const none = await save(o.id); assert.equal(none.status, 400); assert.match(none.error, /Den or Phone/); assert.equal((await save(o.id, { on: 'light.lamp' })).status, 400); assert.equal(ha.calls.length, 0);
  const r = await save(o.id, { on: 'Den' }); assert.equal(r.status, 200); assert.deepEqual(ha.calls, [['play', { entity_id: DEN, media_id: 'apple_music://track/1' }]], 'the song of that name, not the live one'); assert.ok(r.offers[0].saved); assert.match(r.offers[0].detail, /on Den/);
  assert.equal((await save(o.id, { on: 'Phone' })).status, 409, 'two taps play it once');
  const s = await save(o.id, { undo: true }); assert.equal(s.status, 200); assert.deepEqual(ha.calls.at(-1), ['stop', { entity_id: DEN }]); assert.equal(s.offers[0].choices.length, 2);
});

test('with a speaker said, one tap is enough', async () => {
  const o = await offer({ ...MOON, on: 'den' }); assert.equal(o.verb, 'Play'); assert.equal(o.choices, undefined); assert.match(o.detail, /on Den/); assert.equal((await save(o.id)).status, 200); assert.equal(ha.calls[0][1].entity_id, DEN);
});

test('a speaker that is not connected leaves the others to choose from', async () => {
  const o = await offer({ ...MOON, on: 'Shed' }); assert.match(o.detail, /Shed is not connected/); assert.deepEqual(o.choices.map((c) => c.on), ['Den', 'Phone']); assert.match((await save(o.id)).error, /Shed is not connected/);
  for (const e of [DEN, PHONE]) ha.states[e] = { state: 'unavailable' }; assert.match((await offer(MOON)).problem, /No speaker is connected/);
});

test('a playlist is looked for as one', async () => {
  const o = await offer({ do: 'play', what: 'Quiet Evening', type: 'playlist', on: 'Den' }); assert.equal(o.title, 'Play Quiet Evening'); assert.match(o.detail, /^Playlist/); assert.equal(ha.searches[0].media_content_type, 'playlist');
});

test('what cannot be played says why', async () => {
  assert.match((await offer({ do: 'play', what: 'No such song' })).problem, /could not find/i); assert.match((await offer({ do: 'play' })).problem, /what to play/); assert.match((await offer({ ...MOON, type: 'lock' })).problem, /song, album, artist or playlist/); assert.match((await offer({ ...MOON, on: 'Kitchen' })).problem, /Den, Phone, Shed/);
  ha.down = true; assert.match((await offer(MOON)).problem, /not answering/);
});

test('one that does not start is not called playing, and can be tried again', async () => {
  const o = await offer({ ...MOON, on: 'Den' }); ha.mute = true; const r = await save(o.id); assert.equal(r.status, 502); assert.match(r.error, /did not start/); ha.mute = false; assert.equal((await save(o.id)).status, 200);
});

test('the assistant is told which speakers there are and what is on', async () => {
  const asked = []; const bridge = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; if (req.url === '/health') { res.end('{"ok":true}'); return; } asked.push(JSON.parse(b)); res.end('{"type":"start","session":"s"}\n{"type":"text","text":"Yes."}\n{"type":"done"}\n'); });
  await new Promise((r) => bridge.listen(0, '127.0.0.1', r));
  const ask = async () => { await (await post('ask/send', { text: 'Play Harvest Moon' })).text(); return asked.at(-1).context; };
  try {
    await post('ask/settings', { address: `http://127.0.0.1:${bridge.address().port}`, token: 'x' });
    const c = await ask(); assert.match(c, /"do":"play"/); assert.match(c, /Den \(quiet\)/); assert.match(c, /Phone \(playing Old Man, Neil Young\)/); assert.match(c, /Shed \(not connected\)/);
    ha.down = true; assert.match(await ask(), /"do":"play"/); ha.down = false;
    const o = await (await post('ask/options', { off: ['play'] })).json(); assert.deepEqual(o.off, ['play']); assert.doesNotMatch(await ask(), /"do":"play"/); await post('ask/options', { off: [] });
  } finally { bridge.close(); }
});
