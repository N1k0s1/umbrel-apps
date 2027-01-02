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
const ha = { art: 'image/jpeg', asked: [], down: false, mute: false, calls: [], searches: [], states: {} };
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const say = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  if (ha.down) return say(503, {}); if (req.headers.authorization !== 'Bearer t') return say(401, {});
  if (req.url === '/api/config') return say(200, { time_zone: 'Pacific/Auckland' });
  const id = req.url.match(/^\/api\/states\/(.+)$/)?.[1]; if (id) return ha.states[id] ? say(200, { entity_id: id, attributes: {}, ...ha.states[id] }) : say(404, {});
  if (req.url.startsWith('/api/media_player_proxy/')) { ha.asked.push(req.url); res.writeHead(200, { 'content-type': ha.art }); return res.end('picture'); }
  const b = body ? JSON.parse(body) : {};
  const does = req.url.match(/^\/api\/services\/media_player\/(media_play|media_pause|media_next_track|media_previous_track|media_seek|volume_set|volume_mute)$/)?.[1]; if (does) { ha.calls.push([does, b]); return say(200, []); }
  if (req.url === '/api/services/media_player/search_media?return_response') {
    ha.searches.push(b); if (ha.states[b.entity_id]?.state === 'unavailable') return say(500, {});
    return say(200, { changed_states: [], service_response: { [b.entity_id]: { version: 1, result: (SONGS[b.search_query.toLowerCase()] || []).map(([title, uri]) => ({ title, media_content_id: uri, can_play: true })) } } });
  }
  if (req.url === '/api/services/music_assistant/play_media') { ha.calls.push(['play', b]); if (!ha.mute && !b.enqueue) ha.states[b.entity_id] = { state: 'playing', attributes: { media_title: 'Harvest Moon' } }; return say(200, []); }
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
beforeEach(() => { Object.assign(ha, { art: 'image/jpeg', asked: [], down: false, mute: false, calls: [], searches: [], states: { [DEN]: { state: 'idle' }, [PHONE]: { state: 'playing', attributes: { media_title: 'Old Man', media_artist: 'Neil Young' } }, [SHED]: { state: 'unavailable' } } }); });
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

/** What a speaker says while a song is on. It was 10 seconds in, 20 seconds ago. */
const song = (more = {}) => ({ state: 'playing', attributes: { media_title: 'Old Man', media_artist: 'Neil Young', media_album_name: 'Harvest', media_duration: 203, media_position: 10, media_position_updated_at: new Date(Date.now() - 20_000).toISOString(), volume_level: 0.56, is_volume_muted: false, shuffle: true, supported_features: 8320575, entity_picture: `/api/media_player_proxy/${PHONE}?token=secret&cache=abc123`, ...more } });
const on = async (name) => (await get('music')).speakers.find((k) => k.on === name);

test('what is playing comes with its picture, how far it is and what can be done', async () => {
  ha.states[PHONE] = song(); const { speakers } = await get('music'); assert.deepEqual(speakers.map((k) => [k.on, k.state]), [['Den', 'idle'], ['Phone', 'playing'], ['Shed', 'away']]);
  const k = speakers[1]; assert.deepEqual([k.title, k.by, k.album, k.length, k.volume, k.muted], ['Old Man', 'Neil Young', 'Harvest', 203, 56, false]); assert.ok(k.at >= 29 && k.at <= 32, `${k.at}`); assert.deepEqual(k.can, { seek: true, back: true, next: true, volume: true }); assert.equal(k.art, 'music/art?on=Phone&v=abc123'); assert.ok(!JSON.stringify(speakers).includes('secret'));
  ha.states[PHONE] = { ...song(), state: 'paused' }; assert.deepEqual([(await on('Phone')).state, (await on('Phone')).at], ['paused', 10]); assert.equal((await on('Den')).title, null);
});

test('the picture comes through Sauron, and only from Home Assistant', async () => {
  ha.states[PHONE] = song(); const art = (q) => fetch(`${base}/api/music/art?${q}`, { headers: { cookie } }), r = await art('on=Phone&v=abc123'); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg'); assert.match(r.headers.get('cache-control'), /max-age/); assert.equal(await r.text(), 'picture');
  assert.equal((await art('on=Phone&v=older')).headers.get('cache-control'), 'no-store', 'the song changed in between'); assert.equal((await fetch(`${base}/api/music/art?on=Phone`)).status, 401);
  ha.art = 'text/html'; assert.equal((await art('on=Phone')).status, 404); ha.art = 'image/svg+xml'; assert.equal((await art('on=Phone')).status, 404); ha.art = 'image/jpeg'; assert.equal((await art('on=Den')).status, 404); assert.equal((await art('on=Kitchen')).status, 400);
  ha.asked = []; ha.states[PHONE] = song({ entity_picture: 'https://elsewhere.example/x.jpg' }); assert.equal((await on('Phone')).art, null); assert.equal((await art('on=Phone')).status, 404); assert.equal(ha.asked.length, 0);
  ha.states[PHONE] = song({ entity_picture: 'https://elsewhere.example/x.jpg', entity_picture_local: `/api/media_player_proxy/${PHONE}?token=secret&cache=def` }); assert.match((await on('Phone')).art, /v=def$/);
});

test('the buttons do one thing each, on named speakers only', async () => {
  const tap = async (b) => { const r = await post('music/do', { on: 'Phone', ...b }); return [r.status, (await r.json()).error]; };
  for (const b of [{ do: 'pause' }, { do: 'play' }, { do: 'next' }, { do: 'back' }, { do: 'seek', to: 42 }, { do: 'volume', to: 30 }, { do: 'mute', to: true }]) assert.equal((await tap(b))[0], 200, b.do);
  assert.deepEqual(ha.calls.map(([k, { entity_id, ...b }]) => [k, entity_id === PHONE, b]), [['media_pause', true, {}], ['media_play', true, {}], ['media_next_track', true, {}], ['media_previous_track', true, {}], ['media_seek', true, { seek_position: 42 }], ['volume_set', true, { volume_level: 0.3 }], ['volume_mute', true, { is_volume_muted: true }]]); ha.calls = [];
  for (const b of [{ do: 'turn_off' }, { do: 'volume', to: 300 }, { do: 'volume' }, { do: 'seek', to: -1 }, { do: 'pause', on: 'light.lamp' }, { do: 'constructor' }]) assert.equal((await tap(b))[0], 400, JSON.stringify(b)); assert.equal(ha.calls.length, 0);
});

test('a song can go next or at the end of the queue, where the music is', async () => {
  const o = await offer({ ...MOON, when: 'next' }); assert.equal(o.title, 'Play next: Harvest Moon'); assert.match(o.detail, /on Phone, after Old Man/); assert.equal(o.verb, 'Play next'); assert.equal(o.choices, undefined, 'only one speaker is playing, so there is nothing to ask');
  const r = await save(o.id); assert.equal(r.status, 200); assert.deepEqual(ha.calls, [['play', { entity_id: PHONE, media_id: 'apple_music://track/1', enqueue: 'next' }]]); assert.equal(r.offers[0].fixed, true); assert.equal(r.offers[0].live, undefined); assert.equal((await save(o.id, { undo: true })).status, 409);
  const l = await offer({ ...MOON, when: 'last', on: 'Phone' }); assert.equal(l.verb, 'Add to queue'); await save(l.id); assert.equal(ha.calls.at(-1)[1].enqueue, 'add');
  const idle = await offer({ ...MOON, when: 'next', on: 'Den' }); assert.equal(idle.title, 'Play Harvest Moon', 'with nothing on, next is now'); await save(idle.id); assert.equal(ha.calls.at(-1)[1].enqueue, undefined);
  ha.states[DEN] = song(); ha.states[PHONE] = song(); assert.deepEqual((await offer({ ...MOON, when: 'next' })).choices.map((c) => c.on), ['Den', 'Phone']); assert.match((await offer({ ...MOON, when: 'tomorrow' })).problem, /now, next or last/);
});

test('undo leaves another song alone', async () => {
  const o = await offer({ ...MOON, on: 'Den' }); await save(o.id); ha.states[DEN] = song(); assert.equal((await save(o.id, { undo: true })).status, 200); assert.equal(ha.calls.filter(([k]) => k === 'stop').length, 0);
});

test('a song that was started, and a question about what is on, show the player', async () => {
  const o = await offer({ ...MOON, on: 'Den' }); assert.equal(o.live, undefined); assert.deepEqual((await save(o.id)).offers[0].live, ['Den']);
  await t.db.q("UPDATE mine.ask_turns SET saved = jsonb_set(saved, '{0,at}', to_jsonb((now() - interval '13 hours')::text)) WHERE id = $1", [o.id]); assert.equal((await get(`ask/offers?turn=${o.id}`)).offers[0].live, undefined, 'an old chat does not turn into a player for something else');
  ha.states[DEN] = { state: 'idle' }; ha.states[PHONE] = song(); const q = await offer({ do: 'playing' }); assert.deepEqual(q.live, ['Phone']); assert.equal(q.title, 'Old Man'); assert.equal((await save(q.id)).status, 400);
  ha.states[DEN] = { ...song(), state: 'paused' }; assert.deepEqual((await offer({ do: 'playing' })).live, ['Phone']); assert.deepEqual((await offer({ do: 'playing', on: 'den' })).live, ['Den']); ha.states[PHONE] = { state: 'idle' }; assert.deepEqual((await offer({ do: 'playing' })).live, ['Den']);
  ha.states[DEN] = { state: 'idle' }; assert.match((await offer({ do: 'playing' })).problem, /Nothing is playing/);
});

test('the assistant is told which speakers there are and what is on', async () => {
  const asked = []; const bridge = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; if (req.url === '/health') { res.end('{"ok":true}'); return; } asked.push(JSON.parse(b)); res.end('{"type":"start","session":"s"}\n{"type":"text","text":"Yes."}\n{"type":"done"}\n'); });
  await new Promise((r) => bridge.listen(0, '127.0.0.1', r));
  const ask = async () => { await (await post('ask/send', { text: 'Play Harvest Moon' })).text(); return asked.at(-1).context; };
  try {
    await post('ask/settings', { address: `http://127.0.0.1:${bridge.address().port}`, token: 'x' });
    const c = await ask(); assert.match(c, /"do":"play"/); assert.match(c, /Den \(quiet\)/); assert.match(c, /"do":"playing"/); assert.match(c, /Phone \(playing Old Man, Neil Young\)/); assert.match(c, /Shed \(not connected\)/);
    ha.down = true; assert.match(await ask(), /"do":"play"/); ha.down = false;
    const o = await (await post('ask/options', { off: ['play'] })).json(); assert.deepEqual(o.off, ['play']); assert.doesNotMatch(await ask(), /"do":"play/); assert.match((await offer({ do: 'playing' })).problem, /switched that off/); await post('ask/options', { off: [] });
  } finally { bridge.close(); }
});
