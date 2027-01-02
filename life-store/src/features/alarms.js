import { pushTo } from './alerts.js';
import { makeOnce } from '../once.js';

/**
 * Real alarms on the owner's iPhone. Apple only lets an app set them on the phone it runs on, so this decides what there should be,
 * the app sets them each time it runs, and then says what it has. When the two differ for a few minutes, a push asks them to open the app.
 * The morning ones follow the wake-up in Home Assistant (see morning in once.js). The others are the owner's own, in mine.alarms.
 */
const SQL = `
CREATE TABLE mine.alarms (id bigserial PRIMARY KEY, at timestamptz NOT NULL, title text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE TABLE core.phones (device text PRIMARY KEY, name text, alarms jsonb NOT NULL DEFAULT '[]', full_up boolean NOT NULL DEFAULT false, seen_at timestamptz NOT NULL DEFAULT now(), told text);
CREATE VIEW life.alarms AS SELECT id, at, title FROM mine.alarms WHERE deleted_at IS NULL AND at > now();`;
const MIN = 60_000, SOON = 36 * 60 * MIN, LATE = 4 * MIN;

/** Whether a phone has what it should for the next day and a half. Times are compared to the minute. */
export function behind(want, have, now) {
  const near = (list) => new Set(list.map((a) => Math.round(Date.parse(a.at) / MIN)).filter((m) => m * MIN > +now + MIN && m * MIN < +now + SOON)), a = near(want), b = near(have);
  return a.size !== b.size || [...a].some((m) => !b.has(m));
}

function make({ db, edits, config, dec, need, bad, done }) {
  const once = makeOnce({ db, config }), since = new Map(); // when each phone was first seen to be behind
  const clean = (v, max) => String(v ?? '').replaceAll('\u0000', '').toWellFormed().replace(/\s+/g, ' ').trim().slice(0, max);
  const own = () => db.q('SELECT id, at, title FROM mine.alarms WHERE deleted_at IS NULL AND at > now() ORDER BY at, id');

  async function all(now = new Date()) {
    let m = null, problem = null; try { m = await once.morning(now); } catch (e) { problem = e.message; }
    const mine = await own(), want = [...(m?.days || []).flatMap((d) => d.alarms.map((at, i) => ({ key: `m-${at}`, at, title: i ? `Get up (${i + 1} of ${d.alarms.length})` : 'Get up', kind: 'morning' }))), ...mine.map((a) => ({ key: `o-${a.id}`, at: a.at.toISOString(), title: a.title, kind: 'own' }))].filter((a) => Date.parse(a.at) > +now).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const phones = await db.q("SELECT device, name, alarms, full_up, seen_at, told FROM core.phones WHERE seen_at > now() - interval '30 days' ORDER BY seen_at DESC");
    return { ready: !!m, set_up: !!m || !!problem, problem, tz: m?.tz || null, settings: m?.settings || null, up: m?.up || false, days: m?.days || [], own: mine, want, phones: phones.map(({ told, ...p }) => ({ ...p, alarms: p.alarms.filter((a) => Date.parse(a.at) > +now), behind: !problem && behind(want, p.alarms, now) })), told: Object.fromEntries(phones.map((p) => [p.device, p.told])) };
  }
  const shown = async () => { const { told, ...r } = await all(); return r; };

  async function have(b) {
    const device = clean(b.device, 80), list = (Array.isArray(b.alarms) ? b.alarms : []).slice(0, 200).filter((a) => !Number.isNaN(Date.parse(a?.at))).map((a) => ({ at: new Date(a.at).toISOString(), title: clean(a.title, 100), kind: a.kind === 'morning' ? 'morning' : 'own' })); if (!device) throw bad('Which phone?');
    await db.q('INSERT INTO core.phones (device, name, alarms, full_up) VALUES ($1, $2, $3, $4) ON CONFLICT (device) DO UPDATE SET name = $2, alarms = $3, full_up = $4, seen_at = now()', [device, clean(b.name, 80) || 'iPhone', JSON.stringify(list), b.full === true]); since.delete(device); return { ok: true };
  }
  async function add(b) { const at = new Date(b.at); if (Number.isNaN(+at)) throw bad('That time could not be read.'); if (+at <= Date.now()) throw bad('That time has passed.'); if (+at > Date.now() + 366 * 24 * 60 * MIN) throw bad('That is more than a year away.'); const { id, result } = await edits.edit('Set an alarm', (w) => w.insert('alarms', { at: at.toISOString(), title: clean(b.title, 100) || 'Alarm' })); return { id, alarm: Number(result) }; }

  /** A phone that is out of step is told about once for each thing it is missing. */
  async function check(now = new Date()) {
    if (!(await db.q("SELECT 1 FROM core.phones WHERE seen_at > now() - interval '30 days' LIMIT 1")).length) return; const [r] = await db.q("SELECT value FROM core.settings WHERE key = 'alerts'"), to = r && dec(r.value).url; if (!to) return;
    const s = await all(now); if (s.problem) return;
    for (const p of s.phones) {
      if (!p.behind) { since.delete(p.device); continue; } if (!since.has(p.device)) since.set(p.device, +now); if (+now - since.get(p.device) < LATE) continue;
      const near = s.want.filter((a) => Date.parse(a.at) < +now + SOON), sign = near.map((a) => a.at).join(',') || 'none'; if (s.told[p.device] === sign) continue;
      const say = (at) => new Intl.DateTimeFormat('en-NZ', { weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true, ...(s.tz && { timeZone: s.tz }) }).format(new Date(at));
      await pushTo(to, { title: 'Tap to update your alarms', message: near.length ? `Your next one should be ${say(near[0].at)}. Your iPhone does not have that yet.` : 'Your iPhone still has alarms that were called off.', url: 'sauron://open/alarms' }); await db.q('UPDATE core.phones SET told = $2 WHERE device = $1', [p.device, sign]);
    }
  }
  return { often: () => check().catch((e) => console.error('alarms:', e.message)), expose: { alarms: { all, check } }, api: {
    'GET /api/alarms': shown, 'POST /api/alarms/have': have, 'POST /api/alarms/add': add,
    'POST /api/alarms/remove': async (b) => done(await edits.edit('Removed an alarm', async (w) => { if (!(await w.q('SELECT 1 FROM mine.alarms WHERE id = $1 AND deleted_at IS NULL', [need(b.id)])).length) throw bad('That alarm is no longer there.', 404); await w.remove('alarms', b.id); })),
    'POST /api/alarms/settings': async (b) => { const p = await once.wake(b); await p.go(); return shown(); },
    'POST /api/alarms/up': async () => { await once.up(); return { ok: true }; },
  } };
}
export default { name: 'alarms', pages: ['/alarms'], tables: ['alarms'], migrations: [SQL], make };
