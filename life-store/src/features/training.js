import { realDay } from './journal.js';

/**
 * Runs, gym and other training. Most of it arrives by itself: a watch sends workouts, and Home Assistant says when its owner was at a place called Gym.
 * What those miss is logged here. The same session is often known from two of them, so life.training holds each one once.
 * Goals can count from it, by the day or the week, in life.goal_count.
 */
export const KINDS = { run: 'Run', gym: 'Gym', bike: 'Bike', foil: 'Windfoil', sail: 'Sail', swim: 'Swim', walk: 'Walk', other: 'Other' };
/** What a goal can count by itself. Social media is minutes, and is the one where less is better. */
export const COUNTS = { ...KINDS, social: 'Minutes on social media' };
const ATMOST = new Set(['social']);

const SQL = `
ALTER TABLE mine.goals ADD every text CHECK (every IN ('day', 'week')), ADD counts text;
CREATE TABLE mine.sessions (
  id bigserial PRIMARY KEY, kind text NOT NULL, at timestamptz NOT NULL, minutes double precision, km double precision, sets text, note text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE INDEX ON mine.sessions (at);
CREATE TABLE mine.goal_days (
  id bigserial PRIMARY KEY, goal_id bigint NOT NULL REFERENCES mine.goals, day date NOT NULL, note text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE UNIQUE INDEX ON mine.goal_days (goal_id, day) WHERE deleted_at IS NULL;

-- There are a handful of these among hundreds of thousands of everything else.
CREATE INDEX ON life.items (kind, at) WHERE kind IN ('place', 'signal');

CREATE FUNCTION life.exercise(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE
  WHEN name ~* 'foil|wind.?surf|kite|surfing' THEN 'foil' WHEN name ~* 'sail' THEN 'sail' WHEN name ~* 'swim' THEN 'swim'
  WHEN name ~* '\\mrun|jog|treadmill' THEN 'run' WHEN name ~* 'cycl|bik' THEN 'bike'
  WHEN name ~* 'strength|weight|gym|core|functional|interval|cross.?train|elliptic|stair|\\mrow' THEN 'gym' WHEN name ~* 'walk|hik' THEN 'walk' ELSE 'other' END $$;

-- Each stay at a place whose name has the word gym in it. One with no end yet, or a phone that lost its place for hours, is left out.
CREATE VIEW life.gym_visits AS SELECT raw_id, at, end_at, extract(epoch FROM end_at - at) / 60 AS minutes FROM (
    SELECT raw_id, at, meta->>'state' AS state, lead(at) OVER (PARTITION BY meta->>'who' ORDER BY at, raw_id) AS end_at FROM life.items WHERE kind = 'place') p
  WHERE state ~* '\\mgym\\M' AND end_at - at BETWEEN interval '20 minutes' AND interval '5 hours';

-- One row for each session. Anything under ten minutes that did not go a kilometre is a false start.
CREATE VIEW life.training AS
WITH w AS MATERIALIZED (SELECT raw_id, life.exercise(name) AS kind, name, at, coalesce(end_at, at + coalesce(minutes, 0) * interval '1 minute') AS end_at, minutes, energy_kj, nullif(distance_km, 0) AS km
    FROM life.workouts WHERE minutes >= 10 OR distance_km >= 1),
watch AS MATERIALIZED (SELECT * FROM w a WHERE NOT EXISTS (SELECT 1 FROM w b WHERE b.kind = a.kind AND b.raw_id <> a.raw_id AND b.at <= a.end_at AND b.end_at >= a.at
    AND (coalesce(b.minutes, 0), coalesce(b.km, 0), b.raw_id) > (coalesce(a.minutes, 0), coalesce(a.km, 0), a.raw_id))),
mine AS MATERIALIZED (SELECT s.*, (SELECT x.raw_id FROM watch x WHERE x.kind = s.kind AND x.at BETWEEN s.at - interval '3 hours' AND s.at + interval '3 hours' ORDER BY abs(extract(epoch FROM x.at - s.at)) LIMIT 1) AS watch_id
    FROM mine.sessions s WHERE s.deleted_at IS NULL),
known AS MATERIALIZED (
  SELECT s.kind, coalesce(x.at, s.at) AS at, coalesce(x.end_at, s.at + coalesce(s.minutes, 0) * interval '1 minute') AS end_at, coalesce(s.minutes, x.minutes) AS minutes, coalesce(s.km, x.km) AS distance_km, x.energy_kj,
      CASE WHEN x.raw_id IS NULL THEN 'you' ELSE 'watch' END AS source, x.name, s.sets, s.note, s.id AS session_id, x.raw_id
    FROM mine s LEFT JOIN watch x ON x.raw_id = s.watch_id
  UNION ALL SELECT x.kind, x.at, x.end_at, x.minutes, x.km, x.energy_kj, 'watch', x.name, NULL, NULL, NULL, x.raw_id FROM watch x WHERE NOT EXISTS (SELECT 1 FROM mine s WHERE s.watch_id = x.raw_id)),
visits AS (SELECT v.* FROM life.gym_visits v WHERE NOT EXISTS (SELECT 1 FROM known k WHERE k.kind = 'gym' AND k.at BETWEEN v.at - interval '3 hours' AND v.end_at + interval '3 hours')
    -- A run on the treadmill is a run. The visit is only a gym session too when there was time for one.
    AND v.minutes - coalesce((SELECT sum(extract(epoch FROM least(k.end_at, v.end_at) - greatest(k.at, v.at)) / 60) FROM known k WHERE k.at < v.end_at AND k.end_at > v.at), 0) >= 20)
SELECT kind, life.local_day(at) AS day, at, end_at, minutes, distance_km, energy_kj, source, name, sets, note, session_id, raw_id FROM (
  SELECT * FROM known UNION ALL SELECT 'gym', at, end_at, minutes, NULL, NULL, 'place', NULL, NULL, NULL, NULL, raw_id FROM visits) t;

-- Each time an app that reports to Home Assistant was opened, until it was closed. The night belongs to the day it began on, until 5am.
CREATE VIEW life.app_opens AS SELECT raw_id, app, at, end_at, life.local_day(at - interval '5 hours') AS night, extract(hour FROM at AT TIME ZONE life.tz_at(at)) NOT BETWEEN 5 AND 20 AS late FROM (
    SELECT raw_id, regexp_replace(meta->>'name', ' open$', '') AS app, at, meta->>'state' AS state, lead(at) OVER (PARTITION BY meta->>'entity' ORDER BY at, raw_id) AS end_at
      FROM life.items WHERE kind = 'signal' AND meta->>'name' ~ ' open$') s WHERE state = 'on';

-- Nothing at all when the phone has not reported that day yet, because that is not the same as none.
CREATE FUNCTION life.goal_count(what text, first date, last date) RETURNS double precision LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN what = 'social' THEN (SELECT CASE WHEN count(*) > 0 THEN coalesce(sum(seconds) FILTER (WHERE app IN ('Instagram', 'TikTok', 'Facebook', 'Snapchat', 'X', 'Twitter', 'Threads', 'Reddit')), 0) / 60 END
      FROM life.app_usage WHERE method = 'phone' AND at >= first::timestamptz - interval '1 day' AND at < last::timestamptz + interval '2 days' AND life.local_day(at) BETWEEN first AND last)
    ELSE (SELECT count(*) FROM life.training t WHERE t.kind = what AND t.day BETWEEN first AND last)::double precision END $$;
CREATE FUNCTION life.goal_from(every text, day date, began date) RETURNS date LANGUAGE sql IMMUTABLE AS $$ SELECT CASE every WHEN 'day' THEN day WHEN 'week' THEN date_trunc('week', day::timestamp)::date ELSE began END $$;
CREATE OR REPLACE VIEW life.goals AS SELECT g.id, g.title, g.area, g.why, g.due,
    CASE WHEN g.counts IS NOT NULL THEN life.goal_count(g.counts, f.first, t.today)::numeric
      WHEN g.every IS NOT NULL THEN (SELECT count(*) FROM mine.goal_days d WHERE d.goal_id = g.id AND d.deleted_at IS NULL AND d.day BETWEEN f.first AND t.today)::numeric ELSE g.now END AS now,
    g.target, g.done_at, g.created_at, g.every, g.counts
  FROM mine.goals g CROSS JOIN LATERAL (SELECT life.local_day(now()) AS today) t CROSS JOIN LATERAL (SELECT life.goal_from(g.every, t.today, life.local_day(g.created_at)) AS first) f WHERE g.deleted_at IS NULL;`;

/** How each open goal that repeats has gone: the last 14 days or 8 weeks, since it was set. Oldest first. */
export async function historyOf(db, goals) {
  const ids = goals.filter((g) => g.every && !g.done_at).map((g) => g.id); if (!ids.length) return new Map();
  const rows = await db.q(`SELECT g.id, p.first::text AS first, p.last < t.today AS over,
      CASE WHEN g.counts IS NULL THEN (SELECT count(*) FROM mine.goal_days d WHERE d.goal_id = g.id AND d.deleted_at IS NULL AND d.day BETWEEN p.first AND p.last)::float ELSE life.goal_count(g.counts, p.first, p.last) END AS value
    FROM mine.goals g CROSS JOIN LATERAL (SELECT life.local_day(now()) AS today, life.local_day(g.created_at) AS began) t
      CROSS JOIN LATERAL (SELECT x::date AS first, CASE g.every WHEN 'day' THEN x::date ELSE x::date + 6 END AS last FROM generate_series(life.goal_from(g.every, t.today, t.today) - CASE g.every WHEN 'day' THEN 13 ELSE 49 END,
        life.goal_from(g.every, t.today, t.today)::timestamp, CASE g.every WHEN 'day' THEN interval '1 day' ELSE interval '1 week' END) x) p
    WHERE g.id = ANY($1) AND p.last >= t.began ORDER BY g.id, p.first`, [ids]);
  return Map.groupBy(rows, (r) => r.id);
}
/** The last two weeks of nights the phone said one of those apps was opened after 9pm. An app that never said it closed counts for two hours at most. */
export const nightsOf = async (db) => (await db.q("SELECT night::text AS night, count(*)::int AS times, round(sum(extract(epoch FROM least(coalesce(end_at, now()), at + interval '2 hours') - at) / 60))::int AS minutes, array_agg(DISTINCT app ORDER BY app) AS apps FROM life.app_opens WHERE late AND night > life.local_day(now()) - 14 GROUP BY 1 ORDER BY 1 DESC"));
export const atMost = (g) => ATMOST.has(g.counts);
export const hit = (g, value) => (value === null ? null : atMost(g) ? value <= g.target : value >= g.target);

/** A goal that counts itself needs something it can count, and how much. */
export function cleanRepeat(b, had, bad) {
  const out = {};
  if (b.every !== undefined) { out.every = b.every || null; if (out.every && !['day', 'week'].includes(out.every)) throw bad('A goal can repeat every day or every week.'); }
  if (b.counts !== undefined) { out.counts = b.counts || null; if (out.counts && !Object.hasOwn(COUNTS, out.counts)) throw bad('Sauron cannot count that by itself.'); }
  const now = { ...had, ...out, ...(b.target !== undefined && { target: b.target || null }) };
  if (atMost(now) && !now.every) throw bad('Choose every day or every week for that one.');
  if (atMost(now) && !now.target) throw bad('Say how many minutes at most.');
  if (now.every && !now.target) out.target = 1;
  return out;
}

function make({ db, edits, need, bad, ask }) {
  const text = (v, max) => String(v ?? '').replaceAll('\u0000', '').toWellFormed().trim().slice(0, max) || null;
  const amount = (v, most, what) => { if (v === null || v === '' || v === undefined) return null; const n = Number(v); if (!(n > 0 && n <= most)) throw bad(`${what} could not be read.`); return n; };
  const when = (v) => { const d = new Date(v); if (!v || Number.isNaN(+d)) throw bad('Say when it was.'); if (+d > Date.now() + 36e5) throw bad('That has not happened yet.'); return d.toISOString(); };

  async function save(b) {
    const v = {};
    if (!b.id || b.kind !== undefined) { if (!Object.hasOwn(KINDS, b.kind)) throw bad('Choose what it was.'); v.kind = b.kind; }
    if (!b.id || b.at !== undefined) v.at = b.at ? when(b.at) : new Date().toISOString();
    if (b.minutes !== undefined) v.minutes = amount(b.minutes, 1440, 'The minutes'); if (b.km !== undefined) v.km = amount(b.km, 1000, 'The distance');
    if (b.sets !== undefined) v.sets = text(b.sets, 5000); if (b.note !== undefined) v.note = text(b.note, 5000);
    const { id, result } = await edits.edit(b.id ? 'Changed a session' : `Logged: ${KINDS[v.kind]}`, async (w) => {
      if (!b.id) return w.insert('sessions', v);
      const [s] = await w.q('SELECT id FROM mine.sessions WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [need(b.id)]); if (!s) throw bad('That session is no longer there.', 404);
      await w.update('sessions', s.id, v); return s.id;
    });
    return { id, session: Number(result) };
  }

  /** The latest sessions, with when he left home and got back for the ones that began there. */
  async function list(days) {
    const [{ today }] = await db.q('SELECT life.local_day(now())::text AS today');
    const [sessions, [gym]] = await Promise.all([
      db.q(`SELECT t.kind, t.day::text AS day, t.at, t.end_at, t.minutes, t.distance_km AS km, t.energy_kj, t.source, t.sets, t.note, t.session_id AS id, o.at AS left_home, h.at AS got_home FROM life.training t
        LEFT JOIN LATERAL (SELECT i.at, i.raw_id FROM life.items i WHERE i.kind = 'place' AND i.meta->>'state' <> 'home' AND i.at BETWEEN t.at - interval '45 minutes' AND t.at + interval '10 minutes'
          AND (SELECT p.meta->>'state' FROM life.items p WHERE p.kind = 'place' AND p.meta->>'who' = i.meta->>'who' AND p.at < i.at ORDER BY p.at DESC LIMIT 1) = 'home' ORDER BY i.at DESC LIMIT 1) o ON true
        LEFT JOIN LATERAL (SELECT i.at FROM life.items i WHERE i.kind = 'place' AND i.meta->>'state' = 'home' AND i.at > o.at AND i.at < t.end_at + interval '3 hours' ORDER BY i.at LIMIT 1) h ON true
        WHERE t.day > $1::date - $2::int ORDER BY t.at DESC LIMIT 500`, [today, days]),
      db.q("SELECT EXISTS (SELECT 1 FROM life.items WHERE kind = 'place' AND meta->>'state' ~* '\\mgym\\M') AS known"),
    ]);
    return { today, kinds: KINDS, sessions, knows_gym: gym.known };
  }

  /** One line for today, for a goal that is ticked by hand. Ticking twice changes the line and counts once. */
  async function tick(b) {
    const [{ today }] = await db.q('SELECT life.local_day(now())::text AS today'), day = b.day ? realDay(b.day) : today; if (day > today) throw bad('That day has not happened yet.');
    const on = b.on !== false;
    const { id } = await edits.edit(on ? 'Ticked a goal' : 'Took back a tick', async (w) => {
      const [g] = await w.q('SELECT id, every, counts FROM mine.goals WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [need(b.id)]); if (!g) throw bad('That goal is no longer there.', 404);
      if (!g.every || g.counts) throw bad(g.counts ? 'That goal counts itself. Log a session instead.' : 'That goal does not repeat.');
      const [had] = await w.q('SELECT id FROM mine.goal_days WHERE goal_id = $1 AND day = $2 AND deleted_at IS NULL', [g.id, day]), note = b.note === undefined ? undefined : text(b.note, 2000);
      if (!on) { if (had) await w.remove('goal_days', had.id); } else if (!had) await w.insert('goal_days', { goal_id: g.id, day, note: note ?? null }); else if (note !== undefined) await w.update('goal_days', had.id, { note });
    });
    return { id };
  }

  const api = {
    'GET /api/training': (_, url) => list(Math.min(3650, Math.max(1, Number(ask(url)('days')) || 60))),
    'POST /api/training/save': save,
    'POST /api/training/remove': async (b) => ({ id: (await edits.edit('Removed a session', async (w) => { const [s] = await w.q('SELECT id FROM mine.sessions WHERE id = $1 AND deleted_at IS NULL', [need(b.id)]); if (!s) throw bad('That session is no longer there.', 404); await w.remove('sessions', s.id); })).id }),
    'POST /api/goals/tick': tick,
  };
  return { api };
}
export default { name: 'training', pages: ['/training'], css: true, tables: ['sessions', 'goal_days'], migrations: [SQL], make };
