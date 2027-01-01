import { decrypt } from './crypto.js';
import { request } from './http.js';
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

const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dayWords = (day) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`)).replace(',', '');
const words = (v) => { const [day, at] = v.split(' '); return at === OFF ? `off on ${dayWords(day)}` : `${dayWords(day)} at ${new Intl.DateTimeFormat('en-NZ', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format(new Date(`${day}T${at}Z`))}`; };

export function makeOnce({ db, config }) {
  async function link() {
    const rows = await db.q("SELECT config, secrets FROM core.connections WHERE source = 'home-assistant' AND enabled ORDER BY id");
    for (const r of rows) { const times = timesOf(r.config), things = thingsOf(r.config); if (times.length || things.length) return { times, things, ...decrypt(config.encryptionKey, r.secrets) }; }
    return null;
  }
  const call = async (s, path, json) => {
    try { return await request(`${s.url.replace(/\/$/, '')}/api/${path}`, { headers: { authorization: `Bearer ${s.token}` }, ...(json && { method: 'POST', json }), tries: 1, allow: [404], signal: AbortSignal.timeout(5000) }); }
    catch (e) { console.error('times:', e.message); throw bad(AWAY, 502); }
  };
  const state = async (s, id) => (await call(s, `states/${id}`))?.state ?? null;
  const clock = async (s) => { const { time_zone: tz } = await call(s, 'config') || {}; if (!tz) throw bad(AWAY, 502); return new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'medium' }).format(new Date()); };
  const usually = async (s, t) => { if (!/^\w+\.\w+$/.test(t.usual || '')) return t.usual; const v = await state(s, t.usual); return ['unknown', 'unavailable'].includes(v) ? null : v; };
  /** What is set and has not passed. Off still counts on its own day. */
  const ahead = (v, now) => (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v || '') && (v.endsWith(OFF) ? v.slice(0, 10) >= now.slice(0, 10) : v > now) ? v : null);

  /** Sets a helper, and looks that it was kept: Home Assistant says yes to one it does not have. */
  async function put(s, entity, value) { await call(s, 'services/input_datetime/set_datetime', { entity_id: entity, datetime: value }); if (await state(s, entity) !== value) throw bad('Home Assistant did not keep that time.', 502); }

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
    const usual = await usually(s, t), had = ahead(was, now);
    return { title: `${t.name}: ${value === NONE ? 'back to usual' : words(value)}`, detail: [value !== NONE && 'Just once', usual && `usually ${usual}`, had && had !== value && `replaces ${words(had)}`].filter(Boolean).join(' \u00b7 '),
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
    return [s.times.length && !off.includes('time') && await aboutTimes(s), home].filter(Boolean).join('\n\n');
  }
  async function aboutTimes(s) {
    let lines; try { const now = await clock(s); lines = await Promise.all(s.times.map(async (t) => { const [usual, v] = await Promise.all([usually(s, t), state(s, t.entity)]), had = ahead(v, now); return `- ${t.name}: ${usual ? `usually ${usual}. ` : ''}${had ? `Set for ${words(had)}` : 'Nothing set'}.`.replace('Set for off', 'Set to off'); })); } catch { lines = [`- ${s.times.map((t) => t.name).join(', ')}. Home Assistant is not answering just now.`]; }
    return `One more kind, for times in Home Assistant that they can change for a single day:
- {"do":"time","which","day","at"}: which is a name from the list below, day is the date it should happen on, at is 24-hour such as 07:00. Use "off":true instead of at to leave it out on that day, where a night belongs to the day it starts on. Use {"do":"time","which","usual":true} to take back what is set.
Each holds one change at a time, so a new one replaces it: say so when they ask for several days. It cannot change the usual time. Between midnight and 4am, "tomorrow" or "in the morning" nearly always means the morning that is coming, so give the date in your answer.
${lines.join('\n')}`;
  }
  return { plan, undo, about, thing, unturn };
}
