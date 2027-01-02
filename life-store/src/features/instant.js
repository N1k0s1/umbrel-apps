import { moment } from '../once.js';

/**
 * Phrases Ask answers by itself, with no model: straight away, free, and also when the assistant's machine is off.
 * A phrase has to fit from its first word to its last. Anything more, or anything that could mean two things, goes to the model, because a wrong quick answer is worse than a slow right one.
 * What the owner typed is the order here, and nothing anybody else wrote can choose it. So unlike an offer from the model it is done at once, as the same kind of saved change with the same undo.
 * Each answer is {text, offer?, now?, on?}: offer is written into the answer as the model would, and now does it.
 */
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], WHEN = `today|tonight|tomorrow|(?:on |this )?(?:${DAYS.join('|')})`, MOST = 15;
const flat = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Titles come from other people, so none of their marks may turn into a link, a heading or an offer. */
export const plain = (v) => flat(v).replace(/[\\`*_{}[\]()#+\-!|~>]/g, '\\$&');
const simple = (v) => flat(v).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\bfeat\.? .*$/, ' ').replace(/&/g, ' and ').replace(/['\u2019]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/^ ?the /, '').trim();
function apart(a, b) { let row = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; } return row[b.length]; }
/** The same words, give or take a slip of the fingers. */
const close = (a, b, slack = 0.3) => { const [x, y] = [simple(a), simple(b)]; return !!x && !!y && (x === y || apart(x, y) <= Math.floor(Math.max(x.length, y.length) * slack)); };

/** What was typed, without the manners around it. */
export const tidy = (text) => { let s = flat(text, 300).replace(/[\u2018\u2019]/g, "'"); for (let was; was !== s;) { was = s; s = s.replace(/^(?:hey|hi|ok|okay|please|henry|sauron|can you|could you|would you|will you|can u|just)[,\s]+/i, '').replace(/[\s,]+(?:please|pls|thanks|thank you|for me)$/i, '').replace(/[\s?!.]+$/, ''); } return s; };

/** "5pm", "5:30 pm", "17:30" or "noon" as 24-hour time. "5" could be either end of the day, so it is nothing. */
export function clockOf(v) {
  if (/^(noon|midday)$/i.test(v)) return '12:00'; const [, h, m = '00', half] = String(v).toLowerCase().replace(/\s|\./g, '').match(/^(\d{1,2})(?::(\d\d))?(am|pm)?$/) || []; if (!h || Number(m) > 59) return null;
  if (half) return h < 1 || h > 12 ? null : `${String((h % 12) + (half === 'pm' ? 12 : 0)).padStart(2, '0')}:${m}`;
  return String(v).includes(':') && (h > 12 || h.startsWith('0')) && h < 24 ? `${h.padStart(2, '0')}:${m}` : null;
}

export const PHRASES = [
  ['Music', ["what's playing", 'pause', 'resume', 'skip', 'previous song', 'volume 40', 'louder', 'quieter', 'mute', 'play Hallelujah by Jeff Buckley', 'play Hallelujah by Jeff Buckley next', 'queue Pumped Up Kicks', 'play the album Torches by Foster the People']],
  ['Home', ['lamp on', 'turn off the lamp', 'lamp to 40%']],
  ['Your day', ["what's on today", "what's on tomorrow", "what's on friday", "what's on this week", "what's my next event", 'my reminders', 'remind me to call Mum tomorrow at 5pm', 'remind me in 20 minutes to check the oven', "when's my alarm"]],
  ['Weather', ['weather', 'weather tomorrow', 'weather this week', 'will it rain tomorrow', 'weather in Portland, Oregon']],
  ['You', ['how did I sleep', 'how many steps today', 'my screen time', 'how much have I spent this week', 'how much have I spent this month']],
];

export function makeInstant({ db, home, reminders, once, exposed, off }) {
  const music = once.music, add = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10), weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();
  const clock = async () => { const [r] = await db.q("SELECT tz, to_char(now() AT TIME ZONE tz, 'YYYY-MM-DD') AS today, to_char(now() AT TIME ZONE tz, 'HH24:MI') AS time FROM (SELECT life.tz_at(now()) AS tz) z"); return r; };
  const time = (at, tz) => new Intl.DateTimeFormat('en-NZ', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(new Date(at)).replace(/\s/g, '').toLowerCase();
  const long = (day) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`)).replace(',', '');
  const called = (day, today) => (day === today ? 'Today' : day === add(today, 1) ? 'Tomorrow' : day === add(today, -1) ? 'Yesterday' : long(day));
  /** "friday" is the next one. On a Friday it could be today or in a week, so it is nothing. */
  function dayOf(words, today) { const w = String(words || 'today').toLowerCase().replace(/^(on|this) /, ''); if (w === 'today' || w === 'tonight') return today; if (w === 'tomorrow') return add(today, 1); const n = (DAYS.indexOf(w) - weekday(today) + 7) % 7; return DAYS.includes(w) && n ? add(today, n) : null; }

  /* ---------- music ---------- */

  const speakers = async () => (await music.now()).speakers;
  /** The end of "... on the Den", when that is a speaker. Songs have "on" in them too. */
  function where(text, all) { for (const s of [...all].sort((a, b) => b.on.length - a.on.length)) { const m = text.match(new RegExp(`^(.*?)\\s*\\b(?:on|in) (?:the |my )?${s.on.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')); if (m) return { rest: m[1].trim(), on: s }; } return { rest: text, on: null }; }
  const SIMPLE = [
    [/^(?:what(?:'s| is)? (?:currently )?playing(?: (?:right )?now| at the moment)?|what (?:song|track) is (?:this|playing|on)(?: now)?|what(?:'s| is) this (?:song|track)(?: called)?|now playing)$/i, 'what'],
    [/^(?:pause(?: (?:it|this|the song|the music|music))?|stop (?:the )?(?:music|song))$/i, 'pause'], [/^(?:resume|unpause|play|keep playing)(?: (?:it|the song|the music|music))?$/i, 'play'],
    [/^(?:skip(?: (?:it|this|this song|this one|song|the song|track))?|next (?:song|track)|play the next song)$/i, 'next'], [/^(?:previous (?:song|track)|go back a (?:song|track)|play the (?:last|previous) song)$/i, 'back'], [/^(?:restart|start) (?:the|this) song(?: again| over)?$/i, 'again'],
    [/^(?:set |turn |put )?(?:the )?(?:volume|sound)(?: (?:to|at))? (\d{1,3})\s?(?:%|percent)?$/i, 'volume'], [/^(?:louder|volume up|turn (?:it|the (?:music|volume)) up|turn up the (?:music|volume))$/i, 'up'], [/^(?:quieter|volume down|turn (?:it|the (?:music|volume)) down|turn down the (?:music|volume))$/i, 'down'],
    [/^mute(?: (?:it|the music))?$/i, 'mute'], [/^unmute(?: (?:it|the music))?$/i, 'unmute'],
  ];
  async function controls(said) {
    if (!/play|song|track|music|pause|resume|skip|volume|sound|louder|quieter|mute|turn (it )?(up|down)/i.test(said)) return null;
    const all = await speakers(); if (!all.length) return null; const { rest, on } = where(said, all), hit = SIMPLE.map(([re, what]) => [rest.match(re), what]).find(([m]) => m); if (!hit) return null;
    const [m, what] = hit, going = all.filter((s) => s.state === 'playing'), held = all.filter((s) => s.state === 'paused'), some = on ? [on] : what === 'play' ? (held.length ? held : going) : going.length ? going : held, song = (s) => `${plain(s.title || 'Something')}${s.by ? ` by ${plain(s.by)}` : ''}`;
    if (on?.state === 'away') return { text: `${on.on} is not connected.` };
    if (!some.length || (on && !['playing', 'paused'].includes(on.state))) return { text: on ? `Nothing is playing on ${on.on} just now.` : 'Nothing is playing just now.' };
    const offer = { do: 'playing', ...(some.length === 1 && { on: some[0].on }) };
    if (what === 'what') return { text: some.map((s) => `${song(s)}, ${s.state === 'paused' ? 'paused ' : ''}on ${s.on}.`).join('\n\n'), offer };
    if (some.length > 1) return { text: 'There is music on more than one. Use the buttons on the one you mean.', offer };
    const s = some[0], level = what === 'volume' ? Number(m[1]) : what === 'up' || what === 'down' ? (s.volume === null ? null : Math.max(0, Math.min(100, s.volume + (what === 'up' ? 10 : -10)))) : null; if (what === 'volume' && level > 100) return { text: 'Volume is from 0 to 100.' }; if (['up', 'down'].includes(what) && level === null) return null;
    const act = { pause: ['pause'], play: ['play'], next: ['next'], back: ['back'], again: ['seek', 0], mute: ['mute', true], unmute: ['mute', false] }[what] || ['volume', level];
    await music.control({ do: act[0], to: act[1], on: s.on });
    return { text: { pause: `Paused on ${s.on}.`, play: `${song(s)}, back on ${s.on}.`, next: `Skipped ${plain(s.title || 'that one')}.`, back: `Back one on ${s.on}.`, again: `${plain(s.title || 'It')}, from the start.`, mute: `${s.on} is muted.`, unmute: `${s.on} has its sound back.` }[what] || `${s.on} is at ${level}%.`, offer };
  }
  async function songs(said) {
    let m = said.match(/^(?:add|put) (.+?) (?:to|in|on) (?:the |my )?queue(.*)$/i), when = m ? 'last' : 'now', text = m ? m[1] + m[2] : null; if (!m) { m = said.match(/^(play|queue(?: up)?|put on) (.+)$/i); if (!m) return null; text = m[2]; if (/^queue/i.test(m[1])) when = 'last'; }
    const all = await speakers(); if (!all.length) return null; let on = null, rest = text, was = null;
    while (rest !== was) { was = rest; const w = where(rest, all); if (w.on) { on = w.on; rest = w.rest; } const n = rest.match(/^(.+?)(?:,? (?:next|after this(?: song| one)?))$/i); if (n && when === 'now') { when = 'next'; rest = n[1]; } }
    const t = rest.match(/^(?:the |my )?(album|playlist|artist|song|track) (.+)$/i) || rest.match(/^(?:the |my )?(.+) (album|playlist)$/i)?.map((x, i, a) => (i === 1 ? a[2] : i === 2 ? a[1] : x)), type = t ? { song: 'track' }[t[1].toLowerCase()] || t[1].toLowerCase() : 'track'; if (t) rest = t[2];
    const by = type === 'artist' || type === 'playlist' ? null : rest.match(/^(.+) by (.+)$/i), what = flat(by ? by[1] : rest), artist = by ? flat(by[2]) : '';
    if (!what || /^(?:some|something|someone|anything|any|a|an|more|my|music|songs?|that|this|it|what|another|random|the (?:new|latest|last|same|next|other))\b/i.test(what) || /\b(?:and then|then|but|instead)\b/i.test(rest)) return null;
    const x = { do: 'play', what, ...(artist && { artist }), ...(type !== 'track' && { type }), ...(when !== 'now' && { when }), ...(on && { on: on.on }) };
    let hit; try { hit = await music.match(x); } catch (e) { if (e.status === 404) return null; throw e; }
    if (!close(hit.name, what, artist && simple(hit.by) === simple(artist) ? 0.4 : 0.3) || (artist && !(close(hit.by, artist) || simple(hit.by).split(/ and |, /).some((a) => close(a, artist)) || simple(hit.by).includes(simple(artist))))) return null;
    // A name alone can be a song and also a band.
    if (!artist && type === 'track') { if (simple(hit.name) !== simple(what)) return null; const band = await music.match({ what, type: 'artist' }).catch(() => null); if (band && simple(band.name) === simple(what)) return null; }
    const p = await music.play(x), one = p.choices?.length === 1 ? p.choices[0].on : null, name = `${plain(hit.name)}${hit.by ? ` by ${plain(hit.by)}` : ''}`;
    if (p.choices && !one) return { text: `${name}. Where?`, offer: x };
    return { text: when === 'next' ? `${name}, up next.` : when === 'last' ? `${name}, added to the queue.` : `${name}.`, offer: one ? { ...x, on: one } : x, now: true };
  }

  /* ---------- things at home ---------- */

  async function things(said) {
    let m, which, on, brightness;
    if ((m = said.match(/^(?:turn|switch|put) (on|off) (.+)$/i))) [, on, which] = m; else if ((m = said.match(/^(?:turn |switch |put )?(.+?) (on|off)$/i))) [, which, on] = m; else if ((m = said.match(/^(?:set |turn |dim |put )?(.+?)(?: (?:to|at))? (\d{1,3})\s?(?:%|percent)$/i))) { [, which] = m; brightness = Number(m[2]); } else return null;
    const all = (await once.things()).filter((t) => !['scene', 'script'].includes(t.kind)), want = simple(which).replace(/^my /, ''), lights = all.filter((t) => t.kind === 'light'), some = all.filter((t) => simple(t.name) === want), last = all.filter((t) => simple(t.name).split(' ').at(-1) === want), hit = some.length ? some : last.length ? last : /^(lights?|lamps?)$/.test(want) ? lights : []; if (hit.length !== 1) return null;
    if (brightness !== undefined && hit[0].kind !== 'light') return null; if (brightness === 0) { brightness = undefined; on = 'off'; } const yes = brightness !== undefined || on.toLowerCase() === 'on';
    return { text: `${plain(hit[0].name)} ${brightness !== undefined ? `at ${brightness}%` : yes ? 'on' : 'off'}.`, offer: { do: 'home', which: hit[0].name, on: yes, ...(brightness !== undefined && { brightness }) }, now: true };
  }

  /* ---------- the day ---------- */

  const spoken = (e, tz, day) => `${e.all_day ? 'All day' : e.from < day ? 'Still on' : `${time(e.at, tz)}${e.end_at && +new Date(e.end_at) > +new Date(e.at) ? ` to ${time(e.end_at, tz)}` : ''}`}: **${plain(e.title || 'No title')}**${e.people?.length ? `, with ${e.people.slice(0, 3).map((p) => plain(p.name)).join(', ')}${e.people.length > 3 ? ` and ${e.people.length - 3} more` : ''}` : ''}`;
  async function calendar(said) {
    const m = said.match(new RegExp(`^(?:what(?:'s| is)(?: happening)?(?: on)?|what (?:have i got|do i have|am i doing|have i got on|do i have on)|what(?:'s| is) on (?:my|the) calendar|my (?:calendar|schedule|day)|calendar|schedule)(?: (?:for )?(${WHEN}|this week))?$`, 'i'));
    if (/^(?:what(?:'s| is) )?my next (?:event|meeting)$|^what(?:'s| is) next (?:on|in) my calendar$|^next event$/i.test(said)) {
      const { tz, today } = await clock(), e = (await home.span(today, add(today, 14))).find((x) => !x.all_day && +new Date(x.at) > Date.now()); return { text: e ? `${called(e.from, today)}, ${spoken(e, tz, e.from)}.` : 'Nothing in the next two weeks.' };
    }
    if (!m || (!m[1] && !/calendar|schedule|day|\bon$/i.test(said))) return null; const { tz, today } = await clock(), week = /week/i.test(m[1] || ''), from = week ? today : dayOf(m[1], today); if (!from) return null;
    const to = week ? add(today, (7 - weekday(today)) % 7) : from, all = await home.span(from, to), days = []; for (let d = from; d <= to; d = add(d, 1)) { const rows = all.filter((e) => e.from <= d && e.to >= d); if (rows.length) days.push([d, rows]); }
    const named = week ? 'the rest of this week' : called(from, today).toLowerCase().replace(/^(?!today|tomorrow)./, (c) => c.toUpperCase()); if (!days.length) return { text: `Nothing on ${named.startsWith('to') || week ? `for ${named}` : named}.`.replace('on for', 'on for') };
    let left = MOST * (week ? 2 : 1); const out = []; for (const [d, rows] of days) { const some = rows.slice(0, left); left -= some.length; if (some.length) out.push(`${week || days.length > 1 || !out.length ? `${called(d, today)}:\n\n` : ''}${some.map((e) => `- ${spoken(e, tz, d)}`).join('\n')}`); } const total = days.reduce((n, [, r]) => n + r.length, 0), shown = Math.min(total, MOST * (week ? 2 : 1));
    return { text: `${out.join('\n\n')}${total > shown ? `\n\nAnd ${total - shown} more in the [calendar](/calendar).` : ''}` };
  }
  async function todo(said) {
    if (!/^(?:(?:what are|show(?: me)?|list) )?my (?:reminders|to ?dos|to-dos|to do list)(?: (?:for )?today)?$|^reminders$/i.test(said)) return null; const { reminders: all, today } = await reminders.list(), { tz } = await clock(), due = all.filter((r) => r.day && r.day <= today), next = all.filter((r) => r.day > today), some = due.length ? due : next.slice(0, 5);
    if (!some.length) return { text: all.length ? `Nothing with a date. There are ${all.length} without one in [To do](/reminders).` : 'No reminders.' };
    return { text: `${due.length ? 'Due now:' : 'Nothing due today. Coming up:'}\n\n${some.slice(0, MOST).map((r) => `- **${plain(r.title)}**, ${r.day < today ? `from ${long(r.day)}` : `${called(r.day, today).toLowerCase() === 'today' ? 'today' : called(r.day, today)}${r.due.length > 10 ? ` at ${time(r.due, tz)}` : ''}`}`).join('\n')}${some.length > MOST ? `\n\nAnd ${some.length - MOST} more in [To do](/reminders).` : ''}` };
  }
  /** "remind me to X tomorrow at 5pm", in either order. Without a clear day or time the model asks. */
  async function remind(said) {
    const m = said.match(/^(?:remind me|set a reminder|add a reminder)\s+(.+)$/i); if (!m) return null; const { tz, today, time: now } = await clock(), T = '(\\d{1,2}(?::\\d\\d)?\\s?(?:[ap]\\.?m\\.?)?|noon|midday)';
    let rest = m[1], title, day, at, due = null; const IN = 'in (\\d{1,3}|an?|half an) (minutes?|mins?|hours?|hrs?|days?)', D = `(today|tomorrow|(?:on |this )?(?:${DAYS.join('|')}))`, WHENS = [[IN, (g) => { const n = /^an?$/i.test(g[0]) ? 1 : /half/i.test(g[0]) ? 0.5 : Number(g[0]), u = g[1][0].toLowerCase(); if (u === 'd') day = Number.isInteger(n) ? add(today, n) : null; else due = new Date(Math.ceil((Date.now() + n * (u === 'm' ? 1 : 60) * 60_000) / 60_000) * 60_000); }], [`${D} at ${T}`, (g) => { day = dayOf(g[0], today); at = clockOf(g[1]); if (!at) day = null; }], [`at ${T} ${D}`, (g) => { day = dayOf(g[1], today); at = clockOf(g[0]); if (!at) day = null; }], [`at ${T}`, (g) => { at = clockOf(g[0]); day = at && today; }], [D, (g) => { day = dayOf(g[0], today); }]];
    for (const [re, set] of WHENS) { const first = rest.match(new RegExp(`^${re},? (?:to|about) (.+)$`, 'i')), last = !first && rest.match(new RegExp(`^(?:to|about) (.+?),? ${re}$`, 'i')), g = first || last; if (!g) continue; title = first ? g.at(-1) : g[1]; set(first ? g.slice(1, -1) : g.slice(2)); break; }
    if (!title || (!day && !due) || (now < '04:00' && !due) || new RegExp(`\\b(?:every|each|daily|weekly|monthly|when|until|unless|before|after|and remind|next week|${DAYS.join('|')}|today|tonight|tomorrow|at \\d)\\b`, 'i').test(title)) return null;
    if (at) { due = moment(`${day} ${at}:00`, tz); if (+due <= Date.now()) return null; } title = flat(title.replace(/^to /i, '')); title = title[0].toUpperCase() + title.slice(1);
    const when = due ? new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(due) : day; return { text: `I'll remind you ${called(when, today).replace(/^To/, 'to').replace(/^(?=[A-Z])/, 'on ')}${due ? ` at ${time(due, tz)}` : ''}.`, offer: { do: 'reminder', title, due: due ? due.toISOString() : day }, now: true };
  }
  async function alarms(said) {
    if (!/^(?:when(?:'s| is) my (?:next )?alarm|what time(?:'s| is) my alarm|my alarms?|when (?:do|am) i (?:wak(?:e|ing) up|get(?:ting)? up)(?: tomorrow)?|what time (?:do|am) i (?:wak(?:e|ing) up|get(?:ting)? up)(?: tomorrow)?)$/i.test(said) || !exposed.alarms) return null;
    const a = await exposed.alarms.all(); if (!a.ready) return null; const { tz: here, today } = await clock(), tz = a.tz || here, on = (at) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(new Date(at)); if (!a.want.length) return a.days.some((d) => d.lamp) ? null : { text: 'No alarms in the next week.' };
    const day = on(a.want[0].at), some = a.want.filter((x) => on(x.at) === day), lamp = a.days.find((d) => d.day === day)?.lamp, up = some.filter((x) => x.kind === 'morning'), own = some.filter((x) => x.kind === 'own'), slow = a.phones.some((p) => p.behind);
    return { text: [`${called(day, today)}: ${[lamp && `lamp at ${time(lamp, tz)}`, up.length && `${up.length > 1 ? `${up.length} alarms, ${time(up[0].at, tz)} to ${time(up.at(-1).at, tz)}` : `alarm at ${time(up[0].at, tz)}`}`, ...own.map((x) => `${plain(x.title)} at ${time(x.at, tz)}`)].filter(Boolean).join(', ')}.`, slow && 'Your iPhone has not picked that up yet. Open the app on it once.'].filter(Boolean).join(' ') };
  }

  /* ---------- the weather ---------- */

  async function weather(said) {
    const m = said.match(new RegExp(`^(?:what(?:'s| is| will)? (?:the )?(?:weather|forecast)(?: (?:be|look(?:s|ing)?))?(?: like)?|how(?:'s| is) the weather(?: looking)?|(?:the )?(?:weather|forecast))(?: (?:in|for|at) (?!(?:${WHEN}|this week|the week)\\b)([\\p{L}][\\p{L}' .,-]{1,60}?))?(?: (?:for )?(?:the )?(${WHEN}|this week|week))?$`, 'iu')), r = !m && said.match(new RegExp(`^(?:is it going to|will it|is it gonna) rain(?: (${WHEN}|this week))?$`, 'i')); if (!m && !r) return null;
    const place = m?.[1]?.trim(), words = (m ? m[2] : r[1]) || 'today'; let w; try { w = await exposed.written.weather.forecast({ place }); } catch (e) { if (place) return null; return { text: e.message }; }
    const today = w.days[0].day, sky = (d) => d.words.toLowerCase(), chance = (d) => `${d.rain_chance_daytime ?? d.rain_chance ?? 0}% chance of rain in the day${(d.rain_chance ?? 0) >= (d.rain_chance_daytime ?? 100) + 25 ? `, ${d.rain_chance}% overnight or early` : ''}`, from = w.place_from && Date.now() - Date.parse(w.place_from.slice(-10)) > 4 * 864e5 ? ` That is where ${w.place_from.replace('their', 'your')} was taken.` : '';
    if (/week/i.test(words)) return { text: `${plain(w.place)}:\n\n| Day | | Low to high | Rain in the day | Wind |\n|---|---|---|---|---|\n${w.days.slice(0, 7).map((d) => `| ${called(d.day, today)} | ${d.words} | ${d.low} to ${d.high}\u00b0C | ${d.rain_chance_daytime ?? d.rain_chance ?? 0}% | ${d.from} ${d.wind} kn |`).join('\n')}${from && `\n\n${from.trim()}`}` };
    const day = dayOf(words, today), d = day && w.days.find((x) => x.day === day); if (!d) return null; const p = d.rain_chance_daytime ?? d.rain_chance ?? 0, name = called(d.day, today);
    if (r) return { text: `${p >= 60 ? 'Probably' : p >= 30 ? 'Maybe' : 'Unlikely'}. ${name} in ${plain(w.place)}: ${chance(d)}.${from}` };
    const hours = w.hours.filter((h) => h.day === d.day); return { text: `**${name} in ${plain(w.place)}: ${sky(d)}, ${d.low} to ${d.high}\u00b0C.** ${chance(d)[0].toUpperCase()}${chance(d).slice(1)}. Wind ${d.from} ${d.wind} knots, gusts ${d.gusts}. Sunset ${d.sunset}.${from}${hours.length ? `\n\n| Time | | Temp | Rain | Wind |\n|---|---|---|---|---|\n${hours.map((h) => `| ${h.time} | ${h.words} | ${h.temp}\u00b0C | ${h.rain_chance ?? 0}% | ${h.from} ${h.wind} kn |`).join('\n')}` : ''}` };
  }

  /* ---------- how they are doing ---------- */

  async function numbers(said) {
    const sleep = /^(?:how (?:did|have) i (?:sleep|slept)(?: last night)?|how (?:much|long) (?:sleep did i get|did i sleep)(?: last night)?|my sleep(?: last night)?)$/i.test(said), steps = said.match(/^(?:how many steps(?: (?:have i done|did i do|have i taken))?|my steps|steps)(?: (today|yesterday))?$/i), screen = /^(?:my screen ?time|how much screen ?time(?: have i had)?)(?: today)?$/i.test(said), spent = said.match(/^(?:how much (?:have i spent|did i spend|money have i spent)|my spending|what have i spent)(?: (today|yesterday|this week|this month))?$/i);
    if (!sleep && !steps && !screen && !spent) return null; const { today } = await clock(), h = (n) => `${Math.floor(Math.round(n) / 60)}h ${Math.round(n) % 60}m`;
    if (spent) {
      const span = (spent[1] || 'this month').toLowerCase(), from = { today, yesterday: add(today, -1), 'this week': add(today, -((weekday(today) + 6) % 7)), 'this month': `${today.slice(0, 8)}01` }[span], to = span === 'yesterday' ? from : today, [r] = await db.q("WITH c AS (SELECT coalesce((SELECT value #>> '{}' FROM core.settings WHERE key = 'currency'), 'NZD') AS c) SELECT c.c AS currency, (SELECT coalesce(sum(-mine), 0)::float FROM life.my_spending WHERE counts AND NOT income AND currency = c.c AND day BETWEEN $1 AND $2) AS total, (SELECT max(day)::text FROM life.my_spending WHERE day <= $2) AS newest FROM c", [from, to]); if (!r.newest) return { text: 'No bank transactions are here yet.' };
      if (r.newest < from) return { text: `Nothing has come in from the bank since ${called(r.newest, today).replace('Yesterday', 'yesterday')}, so there is no figure for ${span} yet. [Money](/money)` };
      // A total with a bank missing looks as sure as one without.
      const gaps = (await db.q("SELECT account, status, notice FROM life.source_status WHERE source IN (SELECT DISTINCT source FROM life.money_tx) AND (status IN ('stale', 'failing') OR notice IS NOT NULL)")).map((x) => plain(x.notice || `${x.account || 'One account'} is not updating`).replace(/(\d{4})\\-(\d\d)\\-(\d\d)/g, (_, y, m, d) => long(`${y}-${m}-${d}`))), short = gaps.length ? ` **Some is missing:** ${gaps.join('; ')}.` : '';
      const cash = new Intl.NumberFormat('en-NZ', { style: 'currency', currency: r.currency, currencyDisplay: 'narrowSymbol' }).format(r.total), late = r.newest < to ? ` The newest transaction here is from ${called(r.newest, today).replace('Yesterday', 'yesterday')}.` : ''; return { text: `**${cash}** ${span === 'this week' ? 'since Monday' : span}.${short}${late} [Money](/money)` };
    }
    const d = await home.get(), on = (day) => called(day, today).toLowerCase().replace(/^(?!today|yesterday)./, (c) => `on ${c.toUpperCase()}`);
    if (sleep) { const s = d.sleep; return { text: s ? `**${h(s.hours * 60)}**, ${s.day === today ? 'last night' : `the night before ${long(s.day)}`}.${s.usual ? ` You usually get ${h(s.usual * 60)}.` : ''}${s.day === today ? '' : ' Nothing newer has come in.'}` : 'No sleep has been recorded.' }; }
    if (screen) { const s = d.screen; return { text: s ? `**${h(s.minutes)}** ${on(s.day)}. ${s.apps.slice(0, 3).map((a) => `${plain(a[0])} ${h(a[1])}`).join(', ')}.` : 'No screen time has been recorded.' }; }
    const want = steps[1]?.toLowerCase() === 'yesterday' ? add(today, -1) : today, [r] = await db.q('SELECT day::text AS day, steps::float AS steps FROM life.days WHERE steps IS NOT NULL AND day <= $1 ORDER BY day DESC LIMIT 1', [want]); return { text: !r ? 'No steps have been recorded.' : r.day === want ? `**${Math.round(r.steps).toLocaleString('en-NZ')}** steps ${on(r.day)}${r.day === today ? ' so far, as of the last sync' : ''}.` : `None for ${called(want, today).toLowerCase()} yet. The newest is **${Math.round(r.steps).toLocaleString('en-NZ')}** ${on(r.day)}.` };
  }

  const help = (said) => (/^(?:phrases|instant phrases|quick phrases|commands|help)$/i.test(said) ? { text: `These are answered straight away, without Claude. Use your own songs, people, days and places. Anything else goes to Claude.\n\n${PHRASES.map(([name, some]) => `**${name}**\n\n${some.map((p) => `- ${p}`).join('\n')}`).join('\n\n')}` } : null);

  /** The answer, or null when this one is for the model. */
  return async function instant(text) {
    if (String(text).includes('\n') || String(text).length > 160) return null; const said = tidy(text); if (!said) return null; const no = await off();
    for (const [kind, f] of [[null, help], ['play', controls], ['play', songs], [null, weather], [null, calendar], [null, todo], ['reminder', remind], [null, alarms], [null, numbers], ['home', things]]) { if (kind && no.includes(kind)) continue; try { const a = await f(said); if (a) return a; } catch (e) { if (!e.status) { console.error('instant:', e.message); return null; } return { text: e.message }; } }
    return null;
  };
}
