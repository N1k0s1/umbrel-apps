import { list } from './util.js';

/**
 * Playing music from Ask, on speakers Music Assistant has given to Home Assistant.
 * Only speakers named in the connection's options are used. When it was not said where, the card asks, and the tap that answers also starts it.
 * While something plays there is a player: what is on, its picture, and the usual buttons. The picture is passed on from Home Assistant, whose address for it has a key in it.
 * Searching goes through a speaker that is connected, because that needs no more rights than playing does.
 */
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const TYPES = { track: 'Song', album: 'Album', artist: 'Artist', playlist: 'Playlist' }, WHEN = { now: null, next: { as: 'next', verb: 'Play next' }, last: { as: 'add', verb: 'Add to queue' } }, KEEP = 10 * 60_000, BIG = 5_000_000, AWAY = ['unavailable', 'unknown'];
const line = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
const or = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]);

/** "Den = media_player.den, My phone = media_player.phone". */
export const speakersOf = (config) => list(config?.music).map((x) => x.match(/^(.+?)\s*=\s*(media_player\.\w+)$/)).filter(Boolean).map(([, name, entity]) => ({ name, entity }));

export function makeMusic({ link, call, within = 10_000 }) {
  const found = new Map(); // what a search gave, so what was on the card is what plays

  const look = (s) => Promise.all(s.speakers.map(async (k) => {
    const e = await call(s, `states/${k.entity}`), a = e?.attributes || {}, playing = ['playing', 'buffering'].includes(e?.state), paused = e?.state === 'paused';
    return { ...k, on: !!e && !AWAY.includes(e.state), playing, paused, title: playing || paused ? line(a.media_title) || null : null, by: line(a.media_artist), a };
  }));
  const picture = (a) => [a.entity_picture_local, a.entity_picture].find((u) => typeof u === 'string' && /^\/api\/media_player_proxy\/media_player\.\w+\?[\w=&%.~-]+$/.test(u)) || null, mark = (u) => new URLSearchParams(u.split('?')[1]).get('cache') || '';
  const speaker = async (name) => { const s = await link(), k = s?.speakers.find((x) => x.name.toLowerCase() === line(name).toLowerCase()); if (!k) throw bad('That speaker cannot be used from here.'); return { s, k }; };

  /** Every speaker and what is on it, for the player. */
  async function now() {
    const s = await link(); if (!s?.speakers.length) return { speakers: [] }; const n = (v) => (Number.isFinite(v) ? v : null);
    return { speakers: (await look(s)).map(({ name, on, playing, paused, title, by, a }) => {
      const state = !on ? 'away' : playing ? 'playing' : paused ? 'paused' : 'idle', busy = playing || paused, length = busy ? n(a.media_duration) : null, art = busy && picture(a), f = Number(a.supported_features) || 0, since = (Date.now() - Date.parse(a.media_position_updated_at)) / 1000;
      const at = busy && n(a.media_position) !== null ? Math.round(Math.max(0, Math.min(length ?? Infinity, a.media_position + (playing && since > 0 ? since : 0)))) : null;
      return { on: name, state, title, by: busy ? by || null : null, album: busy ? line(a.media_album_name) || null : null, at, length, volume: n(a.volume_level) === null ? null : Math.round(a.volume_level * 100), muted: a.is_volume_muted === true, can: { seek: !!(f & 2), back: !!(f & 16), next: !!(f & 32), volume: !!(f & 4) }, art: art ? `music/art?${new URLSearchParams({ on: name, v: mark(art) })}` : null };
    }) };
  }
  async function art(name, v) {
    const { s, k } = await speaker(name), e = await call(s, `states/${k.entity}`), u = picture(e?.attributes || {}), none = () => bad('There is no picture.', 404); if (!u) throw none();
    const r = await call(s, u.slice(5), undefined, { ms: 10_000, as: 'whole' }), type = r?.headers.get('content-type')?.split(';')[0]; if (!r || !/^image\/(jpeg|png|webp|gif)$/.test(type) || Number(r.headers.get('content-length')) > BIG) { await r?.body?.cancel(); throw none(); }
    const body = Buffer.from(await r.arrayBuffer()); if (body.length > BIG) throw none(); return { type, body, same: !!v && v === mark(u) };
  }
  const upTo = (v, most, word) => { if (typeof v !== 'number' || !(v >= 0 && v <= most)) throw bad(word); return v; };
  const DO = { play: () => ['media_play'], pause: () => ['media_pause'], next: () => ['media_next_track'], back: () => ['media_previous_track'], seek: (v) => ['media_seek', { seek_position: upTo(v, 86_400, 'That is not in the song.') }], volume: (v) => ['volume_set', { volume_level: upTo(v, 100, 'Volume is from 0 to 100.') / 100 }], mute: (v) => ['volume_mute', { is_volume_muted: v === true }] };
  async function control(b) {
    if (!Object.hasOwn(DO, b.do)) throw bad('That is not a button.'); const [service, more] = DO[b.do](b.to), { s, k } = await speaker(b.on);
    await call(s, `services/media_player/${service}`, { entity_id: k.entity, ...more }, { ms: 10_000, words: `${k.name} did not take that. Try again.` }); return { ok: true };
  }
  /** What is on now, as a card. The player on it is what does things, so there is nothing to save. */
  async function playing(x) {
    const s = await link(), said = line(x.on).toLowerCase(), all = s?.speakers.length ? (await look(s)).filter((k) => k.on && (!said || k.name.toLowerCase() === said)) : [], on = all.filter((k) => k.playing), list = on.length ? on : all.filter((k) => k.paused);
    if (!list.length) throw bad('Nothing is playing just now.'); return { title: list[0].title || 'Music', detail: list[0].by, live: list.map((k) => k.name) };
  }

  async function search(s, through, what, artist, type) {
    const query = [what, artist].filter(Boolean).join(' '), key = `${type} ${query.toLowerCase()}`, had = found.get(key); if (had && Date.now() - had.at < KEEP) return had.hit;
    const r = await call(s, 'services/media_player/search_media?return_response', { entity_id: through.entity, search_query: query, media_content_type: type }, { ms: 15_000, words: 'Music Assistant did not answer the search. Try again.' });
    const all = (r?.service_response?.[through.entity]?.result || []).filter((x) => x?.media_content_id && x.title && x.can_play !== false); if (!all.length) throw bad(`Music Assistant could not find ${query}.`, 404);
    // A song or an album comes as "Artist - Name". The one of exactly that name comes before a live one or a cover.
    const split = (t) => { const i = type === 'track' || type === 'album' ? t.indexOf(' - ') : -1; return i < 0 ? { name: t, by: '' } : { name: t.slice(i + 3), by: t.slice(0, i) }; }, same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const rows = all.map((x) => ({ id: x.media_content_id, ...split(line(x.title)) })), hit = rows.find((x) => same(x.name, what) && (!artist || same(x.by, artist))) || rows.find((x) => same(x.name, what) && (!artist || x.by.toLowerCase().includes(artist.toLowerCase()))) || rows[0];
    if (found.size > 200) found.clear(); found.set(key, { at: Date.now(), hit }); return hit;
  }

  /** What a search would give, so that whoever asked can see whether it is the right one. */
  async function match({ what, artist = '', type = 'track' }) { const s = await link(), ready = (s?.speakers.length ? await look(s) : []).filter((k) => k.on); if (!ready.length) throw bad('No speaker is connected just now. Open Music Assistant on one, then try again.'); return search(s, ready[0], line(what), line(artist), type); }

  /** What would play, and where. With choices there is still a speaker to choose. */
  async function play(x) {
    const s = await link(); if (!s?.speakers.length) throw bad('No speakers can be used from here yet.');
    const what = line(x.what), artist = line(x.artist), type = x.type ?? 'track', when = x.when ?? 'now', said = line(x.on), named = said && s.speakers.find((k) => k.name.toLowerCase() === said.toLowerCase());
    if (!what) throw bad('It does not say what to play.'); if (!Object.hasOwn(TYPES, type)) throw bad('It can be a song, album, artist or playlist.'); if (!Object.hasOwn(WHEN, when)) throw bad('It can play now, next or last.'); if (said && !named) throw bad(`Only these can play: ${s.speakers.map((k) => k.name).join(', ')}.`);
    const all = await look(s), ready = all.filter((k) => k.on), busy = ready.filter((k) => k.playing || k.paused), to = named ? ready.find((k) => k.entity === named.entity) : when !== 'now' && busy.length === 1 && busy[0], queue = when !== 'now' && (to ? busy.includes(to) : busy.length > 0) && WHEN[when]; if (!ready.length) throw bad('No speaker is connected just now. Open Music Assistant on one, then try again.');
    const hit = await search(s, to || ready[0], what, artist, type), off = named && !to ? `${named.name} is not connected` : '', plan = { title: queue ? `${queue.verb}: ${hit.name}` : `Play ${hit.name}`, detail: [type !== 'track' && TYPES[type], hit.by, off, to && `on ${to.name}${queue && when === 'next' && to.title ? `, after ${to.title}` : ''}`, !queue && to?.title && `instead of ${to.title}`].filter(Boolean).join(' \u00b7 ') };
    if (!to) return { ...plan, choices: (queue ? busy : ready).map((k) => ({ on: k.name, now: k.playing ? k.title : null })), choose: `${off ? `${off}. ` : ''}Choose where: ${or((queue ? busy : ready).map((k) => k.name))}.` };
    return { ...plan, verb: queue ? queue.verb : 'Play', go: async () => {
      await call(s, 'services/music_assistant/play_media', { entity_id: to.entity, media_id: hit.id, ...(queue && { enqueue: queue.as }) }, { ms: 15_000, words: `Music Assistant could not play that on ${to.name}.` });
      if (queue) return { queued: to.entity };
      for (const end = Date.now() + within; ;) { if ((await call(s, `states/${to.entity}`))?.state === 'playing') return { play: to.entity, song: type === 'track' ? hit.name : null }; if (Date.now() >= end) throw bad(`${to.name} did not start playing. Check that it is on, then try again.`, 502); await new Promise((r) => setTimeout(r, Math.min(700, within))); }
    } };
  }
  /** Taking it back is stopping it, unless another song is on by now. What was on before does not come back. */
  async function unplay({ play: entity, song, queued }) {
    if (queued) throw bad('Take it out of the queue in Music Assistant.', 409);
    const s = await link(); if (!s?.speakers.some((k) => k.entity === entity)) throw bad('That speaker can no longer be used from here.', 409); if (song && line((await call(s, `states/${entity}`))?.attributes?.media_title).toLowerCase() !== song.toLowerCase()) return; await call(s, 'services/media_player/media_stop', { entity_id: entity }); }

  async function aboutMusic(s) {
    let now; try { now = (await look(s)).map((k) => `${k.name} (${!k.on ? 'not connected' : k.title ? `playing ${[k.title, k.by].filter(Boolean).join(', ')}` : k.playing ? 'playing' : 'quiet'})`.replace('(playing', k.paused ? '(paused on' : '(playing')); } catch { now = s.speakers.map((k) => k.name); }
    return `Another kind, for playing music at home:
- {"do":"play","what","artist","type","on","when"}: what is the name of a song, album, artist or playlist, and type is track, album, artist or playlist. on is a speaker from this list: ${now.join('; ')}.
when is next for straight after this song, or last for the end of the queue. Leave it out to play now, which cuts in on what is playing. Next and last go where the music already is, so do not ask where for those.
Give on only when they said where. When they did not, leave it out and still give the block: the card has a button for each speaker that is connected, so say what you found and ask where, in one short sentence. If they answer with a speaker, give the block again with on. If they describe a mood, choose something that fits. It plays when they tap, so never say that it is playing.
- {"do":"playing","on"}: a player for what is on already, with its picture, pause, skip and volume. Give it when they ask what is playing, or want to pause, skip or change the volume, because its buttons do that and you cannot. Leave it out when nothing is playing or paused.`;
  }
  /** The names of what an undo would stop, for the player on a card that was saved. */
  const named = async (undo) => { const s = await link(); return (undo || []).map((u) => s?.speakers.find((k) => k.entity === u?.play)?.name).filter(Boolean); };
  return { match, play, unplay, aboutMusic, playing, named, now, art, control };
}
