import { list } from './util.js';

/**
 * Playing music from Ask, on speakers Music Assistant has given to Home Assistant.
 * Only speakers named in the connection's options are used. When it was not said where, the card asks, and the tap that answers also starts it.
 * Searching goes through a speaker that is connected, because that needs no more rights than playing does.
 */
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const TYPES = { track: 'Song', album: 'Album', artist: 'Artist', playlist: 'Playlist' }, KEEP = 10 * 60_000, AWAY = ['unavailable', 'unknown'];
const line = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
const or = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]);

/** "Den = media_player.den, My phone = media_player.phone". */
export const speakersOf = (config) => list(config?.music).map((x) => x.match(/^(.+?)\s*=\s*(media_player\.\w+)$/)).filter(Boolean).map(([, name, entity]) => ({ name, entity }));

export function makeMusic({ link, call, within = 10_000 }) {
  const found = new Map(); // what a search gave, so what was on the card is what plays

  const look = (s) => Promise.all(s.speakers.map(async (k) => { const e = await call(s, `states/${k.entity}`), a = e?.attributes || {}, playing = e?.state === 'playing'; return { ...k, on: !!e && !AWAY.includes(e.state), playing, title: playing ? line(a.media_title, 100) || null : null, by: line(a.media_artist, 100) }; }));

  async function search(s, through, what, artist, type) {
    const query = [what, artist].filter(Boolean).join(' '), key = `${type} ${query.toLowerCase()}`, had = found.get(key); if (had && Date.now() - had.at < KEEP) return had.hit;
    const r = await call(s, 'services/media_player/search_media?return_response', { entity_id: through.entity, search_query: query, media_content_type: type }, { ms: 15_000, words: 'Music Assistant did not answer the search. Try again.' });
    const all = (r?.service_response?.[through.entity]?.result || []).filter((x) => x?.media_content_id && x.title && x.can_play !== false); if (!all.length) throw bad(`Music Assistant could not find ${query}.`, 404);
    // A song or an album comes as "Artist - Name". The one of exactly that name comes before a live one or a cover.
    const split = (t) => { const i = type === 'track' || type === 'album' ? t.indexOf(' - ') : -1; return i < 0 ? { name: t, by: '' } : { name: t.slice(i + 3), by: t.slice(0, i) }; }, same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const rows = all.map((x) => ({ id: x.media_content_id, ...split(line(x.title)) })), hit = rows.find((x) => same(x.name, what) && (!artist || same(x.by, artist))) || rows.find((x) => same(x.name, what) && (!artist || x.by.toLowerCase().includes(artist.toLowerCase()))) || rows[0];
    if (found.size > 200) found.clear(); found.set(key, { at: Date.now(), hit }); return hit;
  }

  /** What would play, and where. With choices there is still a speaker to choose. */
  async function play(x) {
    const s = await link(); if (!s?.speakers.length) throw bad('No speakers can be used from here yet.');
    const what = line(x.what), artist = line(x.artist), type = x.type ?? 'track', said = line(x.on), named = said && s.speakers.find((k) => k.name.toLowerCase() === said.toLowerCase());
    if (!what) throw bad('It does not say what to play.'); if (!Object.hasOwn(TYPES, type)) throw bad('It can be a song, album, artist or playlist.'); if (said && !named) throw bad(`Only these can play: ${s.speakers.map((k) => k.name).join(', ')}.`);
    const all = await look(s), ready = all.filter((k) => k.on), to = named && ready.find((k) => k.entity === named.entity); if (!ready.length) throw bad('No speaker is connected just now. Open Music Assistant on one, then try again.');
    const hit = await search(s, to || ready[0], what, artist, type), off = named && !to ? `${named.name} is not connected` : '', plan = { title: `Play ${hit.name}`, detail: [type !== 'track' && TYPES[type], hit.by, off, to && `on ${to.name}`, to?.title && `instead of ${to.title}`].filter(Boolean).join(' \u00b7 ') };
    if (!to) return { ...plan, choices: ready.map((k) => ({ on: k.name, now: k.title })), choose: `${off ? `${off}. ` : ''}Choose where: ${or(ready.map((k) => k.name))}.` };
    return { ...plan, verb: 'Play', go: async () => {
      await call(s, 'services/music_assistant/play_media', { entity_id: to.entity, media_id: hit.id }, { ms: 15_000, words: `Music Assistant could not play that on ${to.name}.` });
      for (const end = Date.now() + within; ;) { if ((await call(s, `states/${to.entity}`))?.state === 'playing') return { play: to.entity }; if (Date.now() >= end) throw bad(`${to.name} did not start playing. Check that it is on, then try again.`, 502); await new Promise((r) => setTimeout(r, Math.min(700, within))); }
    } };
  }
  /** Taking it back is stopping it. What was on before does not come back. */
  async function unplay({ play: entity }) { const s = await link(); if (!s?.speakers.some((k) => k.entity === entity)) throw bad('That speaker can no longer be used from here.', 409); await call(s, 'services/media_player/media_stop', { entity_id: entity }); }

  async function aboutMusic(s) {
    let now; try { now = (await look(s)).map((k) => `${k.name} (${!k.on ? 'not connected' : k.title ? `playing ${[k.title, k.by].filter(Boolean).join(', ')}` : k.playing ? 'playing' : 'quiet'})`); } catch { now = s.speakers.map((k) => k.name); }
    return `Another kind, for playing music at home:
- {"do":"play","what","artist","type","on"}: what is the name of a song, album, artist or playlist, and type is track, album, artist or playlist. on is a speaker from this list: ${now.join('; ')}.
Give on only when they said where. When they did not, leave it out and still give the block: the card has a button for each speaker that is connected, so say what you found and ask where, in one short sentence. If they answer with a speaker, give the block again with on. If they describe a mood, choose something that fits. It plays when they tap, so never say that it is playing.`;
  }
  return { play, unplay, aboutMusic };
}
