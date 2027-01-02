import { decrypt } from './crypto.js';
import { request } from './http.js';
import { makeMusic, speakersOf } from './music.js';
import { list } from './util.js';

/**
 * What the owner can change in Home Assistant from Ask: a time for one day, such as when the lamp comes on, and turning something on or off.
 * Only what was named in the connection's options can be touched. A time is a date and time helper there. What follows from it is up to the automations that read the helper:
 *   that day at 07:00:00   the time to use on that day instead of the usual one
 *   that day at 00:00:01   off on that day. For something that runs past midnight, the day is the one it starts on
 *   a day that has passed  nothing is set
 * A helper holds one time, so a new one replaces the one before.
 */
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const OFF = '00:00:01', NONE = '2000-01-01 00:00:00', AHEAD = 31, AWAY = 'Home Assistant is not answering.';

/** "Wake up = input_datetime.wake_up_once | sensor.wake_up_usual". After the bar: words, or a sensor that says them. */
export const timesOf = (config) => list(config?.times).map((x) => x.match(/^(.+?)\s*=\s*(input_datetime\.\w+)\s*(?:\|\s*(.+))?$/)).filter(Boolean).map(([, name, entity, usual]) => ({ name, entity, usual: usual || null }));

/** "Bedroom lamp = light.bedroom". Only kinds where on and off do no harm: no locks, doors, alarms or heating. */
export const thingsOf = (config) => list(config?.controls).map((x) => x.match(/^(.+?)\s*=\s*((light|switch|input_boolean|fan|media_player|scene|script)\.\w+)$/)).filter(Boolean).map(([, name, entity, kind]) => ({ name, entity, kind }));

/** The morning, as named helpers: weekdays and weekends (when the lamp comes on), once, after, every, count, weekend_alarm and up. The first three are needed. */
const PARTS = { weekdays: 'input_datetime', weekends: 'input_datetime', once: 'input_datetime', after: 'input_number', every: 'input_number', count: 'input_number', weekend_alarm: 'input_boolean', up: 'input_boolean' };
export function morningOf(config) { const m = {}; for (const x of list(config?.morning)) { const [, k, id] = x.match(/^(\w+)\s*=\s*(\w+\.\w+)$/) || []; if (PARTS[k] && id.startsWith(`${PARTS[k]}.`)) m[k] = id; } return m.weekdays && m.weekends && m.once ? m : null; }
const LIMITS = { after: [0, 60, 'Minutes after the lamp go'], every: [1, 15, 'Minutes between alarms go'], count: [0, 10, 'The number of alarms goes'] };
const clockWords = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`; };
/** A time on the wall somewhere, as the moment it is. Twice, so it is right on a day the clocks change. */
export function moment(local, tz) { const wall = (t) => Date.parse(`${new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'medium' }).format(t).replace(' ', 'T')}Z`), want = Date.parse(`${local.replace(' ', 'T')}Z`); let t = want; for (let i = 0; i < 2; i++) t = want - (wall(t) - t); return new Date(t); }

const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dayWords = (day) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`)).replace(',', '');
const words = (v) => { const [day, at] = v.split(' '); return at === OFF ? `off on ${dayWords(day)}` : `${dayWords(day)} at ${new Intl.DateTimeFormat('en-NZ', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format(new Date(`${day}T${at}Z`))}`; };

export function makeOnce({ db, config }) {
  async function link() {
    const rows = await db.q("SELECT config, secrets FROM core.connections WHERE source = 'home-assistant' AND enabled ORDER BY id");
    for (const r of rows) { const times = timesOf(r.config), things = thingsOf(r.config), morning = morningOf(r.config), speakers = speakersOf(r.config); if (times.length || things.length || morning || speakers.length) return { times, things, morning, speakers, ...decrypt(config.encryptionKey, r.secrets) }; }
    return null;
  }
  const call = async (s, path, json, { ms = 5000, words = AWAY, as = 'json' } = {}) => {
    try { return await request(`${s.url.replace(/\/$/, '')}/api/${path}`, { headers: { authorization: `Bearer ${s.token}` }, ...(json && { method: 'POST', json }), tries: 1, as, allow: [404], signal: AbortSignal.timeout(ms) }); }
    catch (e) { console.error('times:', e.message); throw bad(words, 502); }
  };
  const music = makeMusic({ link, call, within: config.playWithin });
  const state = async (s, id) => (await call(s, `states/${id}`))?.state ?? null;
  const clock = async (s) => { const { time_zone: tz } = await call(s, 'config') || {}; if (!tz) throw bad(AWAY, 502); return new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'medium' }).format(new Date()); };
  const usually = async (s, t) => { if (!/^\w+\.\w+$/.test(t.usual || '')) return t.usual; const v = await state(s, t.usual); return ['unknown', 'unavailable'].includes(v) ? null : v; };
  /** What is set and has not passed. Off still counts on its own day. */
  const ahead = (v, now) => (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v || '') && (v.endsWith(OFF) ? v.slice(0, 10) >= now.slice(0, 10) : v > now) ? v : null);

  /** Sets a helper, and looks that it was kept: Home Assistant says yes to one it does not have. */
  async function put(s, entity, value) { await call(s, 'services/input_datetime/set_datetime', { entity_id: entity, datetime: value }); if (await state(s, entity) !== value) throw bad('Home Assistant did not keep that time.', 502); }

  /** How the morning is set: the usual times, and how the alarms follow the lamp. */
  async function setting(s) {
    const m = s.morning, keys = Object.keys(m), values = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await state(s, m[k])]))), num = (k, d) => { const n = Number(values[k]); return m[k] && Number.isFinite(n) ? Math.round(n) : d; };
    for (const k of ['weekdays', 'weekends']) if (!/^\d\d:\d\d/.test(values[k] || '')) throw bad(`Home Assistant does not have ${m[k]}.`);
    return { weekdays: values.weekdays.slice(0, 5), weekends: values.weekends.slice(0, 5), after: num('after', 10), every: num('every', 2), count: num('count', 5), weekend_alarm: m.weekend_alarm ? values.weekend_alarm === 'on' : false, once: values.once, up: values.up === 'on' };
  }
  const series = (lamp, v) => Array.from({ length: v.count }, (_, i) => new Date(+lamp + (v.after + i * v.every) * 60_000).toISOString());
  /** The week ahead, day by day: when the lamp comes on, and the alarms after it. Null when no morning is named. */
  async function morning(now = new Date()) {
    const s = await link(); if (!s?.morning) return null; const { time_zone: tz } = await call(s, 'config') || {}; if (!tz) throw bad(AWAY, 502); const { once, up, ...v } = await setting(s), today = new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(now), days = [];
    for (let i = 0; i < 7; i++) {
      const day = shift(today, i), weekend = [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()), just = once?.slice(0, 10) === day, off = just && once.endsWith(OFF), lamp = off ? null : moment(`${day} ${just ? once.slice(11) : `${weekend ? v.weekends : v.weekdays}:00`}`, tz);
      const alarms = lamp && (just || !weekend || v.weekend_alarm) && !(i === 0 && up) ? series(lamp, v).filter((a) => Date.parse(a) > +now) : []; days.push({ day, lamp: lamp && +lamp > +now ? lamp.toISOString() : null, alarms, why: off ? 'off' : just ? 'once' : 'usual' });
    }
    return { tz, up, settings: v, days };
  }
  /** Changing the usual morning for good. Only what is given changes. */
  async function wake(x) {
    const s = await link(), m = s?.morning; if (!m) throw bad('The morning cannot be changed from here yet.'); const v = await setting(s), next = { ...v }, sets = [];
    for (const k of ['weekdays', 'weekends']) if (x[k] !== undefined) { const t = String(x[k]).replace(/^\d:/, '0$&'); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw bad('That time could not be read.'); next[k] = t; }
    for (const [k, [lo, hi, words]] of Object.entries(LIMITS)) if (x[k] !== undefined) { const n = Number(x[k]); if (!m[k]) throw bad('That cannot be changed from here yet.'); if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${words} from ${lo} to ${hi}.`); next[k] = n; }
    if (x.weekend_alarm !== undefined) { if (!m.weekend_alarm) throw bad('That cannot be changed from here yet.'); if (typeof x.weekend_alarm !== 'boolean') throw bad('Weekend alarms are on or off.'); next.weekend_alarm = x.weekend_alarm; }
    for (const k of Object.keys(next)) if (next[k] !== v[k]) sets.push({ key: k, entity: m[k], was: v[k], now: next[k] }); if (!sets.length) throw bad('It is like that already.');
    const first = (t) => { const [h, mm] = t.split(':').map(Number), n = (h * 60 + mm + next.after) % 1440; return clockWords(`${Math.floor(n / 60)}:${n % 60}`); };
    return { title: `Every morning: ${clockWords(next.weekdays)} on weekdays, ${clockWords(next.weekends)} at weekends`, detail: [next.count ? `${next.count} ${next.count === 1 ? 'alarm' : `alarms, ${next.every} min apart`}, from ${first(next.weekdays)}${next.weekend_alarm ? ` and ${first(next.weekends)}` : ' on weekdays only'}` : 'no alarms, only the lamp', 'from now on'].join(' \u00b7 '),
      go: async () => { for (const c of sets) await putAny(s, c.entity, c.now); return { wake: sets }; } };
  }
  async function putAny(s, entity, v) {
    const kind = entity.split('.')[0]; if (kind === 'input_boolean') return call(s, `services/input_boolean/turn_${v ? 'on' : 'off'}`, { entity_id: entity }); if (kind === 'input_number') return call(s, 'services/input_number/set_value', { entity_id: entity, value: v });
    await call(s, 'services/input_datetime/set_datetime', { entity_id: entity, time: `${v}:00` });
  }
  async function unwake({ wake: sets }) {
    const s = await link(); if (!s?.morning) throw bad('The morning can no longer be changed from here.', 409); const v = await setting(s), ours = new Set(Object.values(s.morning)); if (sets.some((c) => !ours.has(c.entity) || v[c.key] !== c.now)) throw bad('The morning was changed again since.', 409);
    for (const c of sets) await putAny(s, c.entity, c.was);
  }
  /** They are up, so what is still to come this morning can stop. */
  async function up() { const s = await link(); if (!s?.morning?.up) return; await putAny(s, s.morning.up, true); }

  /** What one change would do. go() makes it, and gives back what undo needs. */
  async function plan(x) {
    const s = await link(); if (!s?.times.length) throw bad('No times in Home Assistant can be changed from here yet.');
    const t = s.times.find((y) => y.name.toLowerCase() === String(x.which ?? '').trim().toLowerCase()); if (!t) throw bad(`Only these can be changed: ${s.times.map((y) => y.name).join(' and ')}.`);
    let value = NONE;
    if (x.usual !== true) {
      const day = String(x.day ?? ''), at = x.off === true ? OFF : String(x.at ?? '').replace(/^\d:/, '0$&') + ':00';
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || shift(day, 0) !== day || !/^([01]\d|2[0-3]):[0-5]\d:\d\d$/.test(at)) throw bad('That time could not be read.');
      value = `${day} ${at}`;
    }
    const now = await clock(s), today = now.slice(0, 10), was = await state(s, t.entity); if (was === null) throw bad(`Home Assistant does not have ${t.entity}.`);
    // A night that began yesterday can still be turned off after midnight.
    if (value !== NONE && (x.off === true ? value.slice(0, 10) < shift(today, -1) : value <= now)) throw bad('That time has passed.');
    if (value.slice(0, 10) > shift(today, AHEAD)) throw bad('That is more than a month away.');
    const usual = await usually(s, t), had = ahead(was, now); let alarms = '';
    if (s.morning?.once === t.entity && value !== NONE) { const v = x.off === true ? null : await setting(s), wall = (n) => clockWords(new Date(Date.parse(`${value.replace(' ', 'T')}Z`) + n * 60_000).toISOString().slice(11, 16)); alarms = !v ? 'no lamp and no alarms' : v.count ? `lamp then, alarms ${wall(v.after)}${v.count > 1 ? ` to ${wall(v.after + (v.count - 1) * v.every)}` : ''}` : 'lamp only'; }
    return { title: `${t.name}: ${value === NONE ? 'back to usual' : words(value)}`, detail: [value !== NONE && 'Just once', alarms, usual && `usually ${usual}`, had && had !== value && `replaces ${words(had)}`].filter(Boolean).join(' \u00b7 '),
      go: async () => { await put(s, t.entity, value); return { time: t.entity, was: /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(was) ? was : NONE, now: value }; } };
  }
  async function undo({ time, was, now }) {
    const s = await link(); if (!s?.times.some((t) => t.entity === time)) throw bad('That time can no longer be changed from here.', 409);
    if (await state(s, time) !== now) throw bad('That time was changed again since.', 409); await put(s, time, was);
  }

  /** Turning something on or off. A scene or a script only starts, and cannot be undone. */
  async function thing(x) {
    const s = await link(); if (!s?.things.length) throw bad('Nothing in Home Assistant can be switched from here yet.');
    const t = s.things.find((y) => y.name.toLowerCase() === String(x.which ?? '').trim().toLowerCase()); if (!t) throw bad(`Only these can be switched: ${s.things.map((y) => y.name).join(', ')}.`);
    const starts = ['scene', 'script'].includes(t.kind), on = starts || x.on === true, bright = t.kind === 'light' && on && x.brightness !== undefined ? Math.round(Number(x.brightness)) : null; if (!starts && typeof x.on !== 'boolean') throw bad('It does not say on or off.'); if (bright !== null && !(bright >= 1 && bright <= 100)) throw bad('Brightness is from 1 to 100.');
    const had = await call(s, `states/${t.entity}`); if (!had) throw bad(`Home Assistant does not have ${t.entity}.`); if (had.state === 'unavailable') throw bad(`${t.name} is not answering. Is it switched on at the wall?`);
    return { title: starts ? `Start ${t.name}` : `Turn ${on ? 'on' : 'off'}: ${t.name}`, detail: [bright !== null && `${bright}% bright`, !starts && `it is ${had.state} now`].filter(Boolean).join(' \u00b7 '), verb: starts ? 'Start' : 'Do it',
      go: async () => { await turn(s, t.entity, on, bright); return { home: t.entity, was: starts ? null : had.state === 'off' ? 'off' : 'on', bright: had.attributes?.brightness ? Math.max(1, Math.round(had.attributes.brightness / 2.55)) : null }; } };
  }
  const turn = (s, entity, on, bright) => call(s, `services/${entity.split('.')[0]}/turn_${on ? 'on' : 'off'}`, { entity_id: entity, ...(on && bright && { brightness_pct: bright }) });
  async function unturn({ home, was, bright }) { if (!was) throw bad('That cannot be undone.', 409); const s = await link(); if (!s?.things.some((t) => t.entity === home)) throw bad('That can no longer be switched from here.', 409); await turn(s, home, was === 'on', bright); }

  /** For the assistant: how to offer a change, and how things stand. Nothing when no times are named. */
  async function about(off = []) {
    const s = await link(); if (!s) return '';
    const home = s.things.length && !off.includes('home') ? `Another kind, for things at home:
- {"do":"home","which","on","brightness"}: which is a name from this list: ${s.things.map((t) => `${t.name}${['scene', 'script'].includes(t.kind) ? ' (only starts)' : ''}`).join(', ')}. on is true or false. brightness is 1 to 100, for a light.` : '';
    return [s.times.length && !off.includes('time') && await aboutTimes(s), s.morning && !off.includes('wake') && await aboutMorning(s), home, s.speakers.length && !off.includes('play') && await music.aboutMusic(s)].filter(Boolean).join('\n\n');
  }
  async function aboutMorning(s) {
    const name = s.times.find((t) => t.entity === s.morning.once)?.name; let v; try { v = await setting(s); } catch { return ''; }
    return `The usual morning can be changed for good:
- {"do":"wake","weekdays","weekends","after","every","count","weekend_alarm"}: weekdays and weekends are when the lamp comes on, such as 05:32. after is minutes from the lamp to the first alarm, every is minutes between alarms, count is how many (0 for none), weekend_alarm is true or false. Leave out what stays as it is.
Now: lamp ${clockWords(v.weekdays)} on weekdays and ${clockWords(v.weekends)} at weekends, then ${v.count ? `${v.count} real alarms on their iPhone, the first ${v.after} minutes later and then every ${v.every}` : 'no alarms'}${v.count ? `. Weekend alarms are ${v.weekend_alarm ? 'on' : 'off'}` : ''}.
${name ? `For one day only, use the time kind with ${name}: it moves the lamp and every alarm together, or takes them all away. ` : ''}When they say a time to be woken at, that is the lamp, so say when the first alarm will ring too. If they want the alarm itself at that time, put the lamp ${v.after} minutes earlier. Home Assistant and the iPhone follow the same settings.`;
  }
  async function aboutTimes(s) {
    let lines; try { const now = await clock(s); lines = await Promise.all(s.times.map(async (t) => { const [usual, v] = await Promise.all([usually(s, t), state(s, t.entity)]), had = ahead(v, now); return `- ${t.name}: ${usual ? `usually ${usual}. ` : ''}${had ? `Set for ${words(had)}` : 'Nothing set'}.`.replace('Set for off', 'Set to off'); })); } catch { lines = [`- ${s.times.map((t) => t.name).join(', ')}. Home Assistant is not answering just now.`]; }
    return `One more kind, for times in Home Assistant that they can change for a single day:
- {"do":"time","which","day","at"}: which is a name from the list below, day is the date it should happen on, at is 24-hour such as 07:00. Use "off":true instead of at to leave it out on that day, where a night belongs to the day it starts on. Use {"do":"time","which","usual":true} to take back what is set.
Each holds one change at a time, so a new one replaces it: say so when they ask for several days. It cannot change the usual time. Between midnight and 4am, "tomorrow" or "in the morning" nearly always means the morning that is coming, so give the date in your answer.
${lines.join('\n')}`;
  }
  const named = async () => (await link())?.things || [];
  return { things: named, plan, undo, about, thing, unturn, morning, wake, unwake, up, music };
}
