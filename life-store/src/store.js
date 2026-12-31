import { cleanJson, cleanText, chunks } from './util.js';
import { sha256 } from './crypto.js';
import { normalise } from './normalise.js';

const COLUMNS = {
  items: 'raw_id bigint, source text, account text, area text, kind text, at timestamptz, end_at timestamptz, title text, body text, people text, url text, meta jsonb',
  health_samples: 'raw_id bigint, metric text, at timestamptz, end_at timestamptz, value float8, unit text, device text, source text',
  workouts: 'raw_id bigint, name text, at timestamptz, end_at timestamptz, minutes float8, energy_kj float8, distance_km float8, source text',
  money_accounts: 'raw_id bigint, account_id text, name text, institution text, type text, balance numeric, currency text, updated_at timestamptz, source text',
  money_tx: 'raw_id bigint, account_id text, at timestamptz, amount numeric, currency text, description text, merchant text, category text, is_transfer boolean, source text',
  receipts: 'raw_id bigint, vendor text, at timestamptz, total numeric, currency text, title text, meta jsonb',
  flights: 'raw_id bigint, ref text, number text, "from" text, "to" text, leaves timestamp, lands timestamp, who text, more jsonb',
  app_usage: 'raw_id bigint, app text, at timestamptz, end_at timestamptz, seconds float8, device text, method text',
  plays: 'raw_id bigint, at timestamptz, track text, artist text, album text, seconds float8, url text, source text',
  coding: 'raw_id bigint, day date, project text, seconds float8, source text',
  links: 'raw_id bigint, key text, name text, at timestamptz, kind text, source text, mine boolean, few boolean, sender boolean',
  school: 'raw_id bigint, type text, day date, subject text, title text, result text, credits numeric, meta jsonb',
};
export const TABLES = Object.keys(COLUMNS);

async function insertRows(c, raws, only = TABLES) {
  const byTable = {};
  for (const raw of raws) {
    let rows = [];
    try { rows = normalise(raw); } catch (e) { console.error(`normalise ${raw.source}/${raw.kind} ${raw.id}: ${e.message}`); }
    for (const [t, row] of rows) if (only.includes(t)) (byTable[t] ||= []).push(row);
  }
  for (const [t, rows] of Object.entries(byTable)) {
    const names = COLUMNS[t].split(', ').map((x) => x.split(' ')[0]).join(', ');
    await c.query(`INSERT INTO life.${t} (${names}) SELECT ${names} FROM jsonb_to_recordset($1::jsonb) AS x(${COLUMNS[t]})`, [JSON.stringify(rows)]);
  }
}

export function makeStore(db) {
  /** Save records and refresh the clean rows of anything new or changed. Safe to repeat. */
  async function putRecords(records) {
    let received = 0, changed = 0;
    for (const batch of chunks(records, 500)) {
      const seen = new Map();
      for (const r of batch) {
        if (!r || !r.source || !r.kind || r.id === undefined || r.id === null || r.id === '' || typeof r.payload !== 'object' || !r.payload) throw new Error('Each record needs source, kind, id and payload.');
        const row = { source: String(r.source), account: cleanText(r.account ?? ''), kind: String(r.kind), ext_id: cleanText(String(r.id), 1000), area: r.area || 'personal', payload: cleanJson(r.payload) };
        row.hash = sha256(row.area + JSON.stringify(row.payload));
        seen.set([row.source, row.account, row.kind, row.ext_id].join('\u0001'), row);
      }
      received += batch.length;
      const c = await db.pool.connect();
      try {
        await c.query('BEGIN');
        const { rows } = await c.query(
          `INSERT INTO core.raw AS r (source, account, kind, ext_id, area, payload, hash)
           SELECT source, account, kind, ext_id, area, payload, hash FROM jsonb_to_recordset($1::jsonb) AS x(source text, account text, kind text, ext_id text, area text, payload jsonb, hash text)
           ORDER BY source, account, kind, ext_id
           ON CONFLICT (source, account, kind, ext_id) DO UPDATE SET payload = EXCLUDED.payload, hash = EXCLUDED.hash, area = EXCLUDED.area, fetched_at = now()
           WHERE r.hash <> EXCLUDED.hash
           RETURNING id, source, account, kind, area, payload, (xmax::text <> '0') AS updated`, [JSON.stringify([...seen.values()])]);
        const old = rows.filter((r) => r.updated).map((r) => r.id);
        if (old.length) for (const t of TABLES) await c.query(`DELETE FROM life.${t} WHERE raw_id = ANY($1)`, [old]);
        await insertRows(c, rows);
        await c.query('COMMIT');
        changed += rows.length;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    }
    return { received, changed };
  }

  /** Remake the clean tables from raw, for one source or everything. */
  async function rebuild(source) {
    let last = 0, n = 0;
    for (;;) {
      const c = await db.pool.connect();
      try {
        const { rows } = await c.query(`SELECT id, source, account, kind, area, payload FROM core.raw WHERE id > $1 ${source ? 'AND source = $2' : ''} ORDER BY id LIMIT 500`, source ? [last, source] : [last]);
        if (!rows.length) break;
        await c.query('BEGIN');
        for (const t of TABLES) await c.query(`DELETE FROM life.${t} WHERE raw_id = ANY($1)`, [rows.map((r) => r.id)]);
        await insertRows(c, rows);
        await c.query('COMMIT');
        last = rows.at(-1).id; n += rows.length;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    }
    await refreshDays();
    return n;
  }

  /** Links came later than the rest, so work them out once for what is already stored. Picks up where it stopped. */
  async function fillLinks() {
    const get = async () => (await db.q("SELECT value FROM core.settings WHERE key = 'links_filled_to'"))[0]?.value ?? 0;
    for (let last = await get(); last !== 'done';) {
      const c = await db.pool.connect();
      try {
        await c.query('BEGIN');
        const { rows } = await c.query("SELECT id, source, account, kind, area, payload FROM core.raw WHERE id > $1 AND kind IN ('email','message','call','event','meeting') ORDER BY id LIMIT 1000 FOR SHARE", [last]);
        await c.query('DELETE FROM life.links WHERE raw_id = ANY($1)', [rows.map((r) => r.id)]);
        await insertRows(c, rows, ['links']);
        last = rows.length ? rows.at(-1).id : 'done';
        await c.query("INSERT INTO core.settings VALUES ('links_filled_to', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(last)]);
        await c.query('COMMIT');
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    }
  }

  async function removeAll(source, account) {
    const r = await db.pool.query('DELETE FROM core.raw WHERE source = $1 AND ($2::text IS NULL OR account = $2)', [source, account ?? null]);
    await db.pool.query('DELETE FROM core.feeds WHERE source = $1 AND ($2::text IS NULL OR account = $2)', [source, account ?? null]);
    return r.rowCount;
  }

  /** Recompute the one-row-per-day table. Dates are YYYY-MM-DD; leave out for everything. */
  async function refreshDays(from = '1990-01-01', to = '2200-01-01') {
    const currency = (await db.q("SELECT value FROM core.settings WHERE key = 'currency'"))[0]?.value || 'NZD';
    const c = await db.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL work_mem = '64MB'");
      await c.query('SELECT pg_advisory_xact_lock(727002)');
      await c.query('DELETE FROM life.days WHERE day BETWEEN $1 AND $2', [from, to]);
      await c.query(DAYS_SQL, [from, to, currency]);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }

  async function feedResult(source, account, { ok, error, notice, everyMin, live = true }) {
    await db.q(
      `INSERT INTO core.feeds AS f (source, account, live, every_min, last_ok, last_try, last_error, notice, failures)
       VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END, now(), $6, $7, CASE WHEN $5 THEN 0 ELSE 1 END)
       ON CONFLICT (source, account) DO UPDATE SET live = $3, every_min = $4, last_try = now(),
         last_ok = CASE WHEN $5 THEN now() ELSE f.last_ok END, last_error = $6, notice = $7, failures = CASE WHEN $5 THEN 0 ELSE f.failures + 1 END`,
      [source, account || '', live, everyMin || 60, ok, ok ? null : cleanText(error, 500), notice || null]);
  }

  return { putRecords, rebuild, fillLinks, removeAll, refreshDays, feedResult };
}

/*
 * A phone and a watch both count steps, so steps and sleep are added up per device and the
 * highest device wins. Sleep that ends after 6pm counts towards the next morning. Screen time prefers the Mac's own record over the agent's sampling.
 */
const DAYS_SQL = `
WITH b AS (SELECT ($1::date - 2)::timestamptz AS lo, (least($2::date, '2199-12-30'::date) + 2)::timestamptz AS hi),
it AS MATERIALIZED (SELECT i.source, i.kind, i.at, i.end_at, i.title, i.meta, life.local_day(i.at) AS day FROM life.items i, b
  WHERE i.at >= b.lo AND i.at < b.hi AND i.kind IN ('page','event','meeting','email','commit','message')),
h AS MATERIALIZED (SELECT s.metric, s.value, s.at, s.end_at, s.source || '/' || s.device AS dev,
    life.local_day(CASE WHEN s.metric LIKE 'sleep%' THEN coalesce(s.end_at, s.at) + interval '6 hours' ELSE s.at END) AS day
  FROM life.health_samples s, b WHERE s.at >= b.lo AND s.at < b.hi AND (s.metric LIKE 'sleep%' OR s.metric IN ('step_count','resting_heart_rate','heart_rate_variability','active_energy'))),
steps AS (SELECT day, max(v) AS steps FROM (SELECT day, dev, sum(value) v FROM h WHERE metric = 'step_count' GROUP BY 1, 2) x GROUP BY 1),
energy AS (SELECT day, max(v) AS active_kj FROM (SELECT day, dev, sum(value) v FROM h WHERE metric = 'active_energy' GROUP BY 1, 2) x GROUP BY 1),
sl AS (SELECT DISTINCT ON (day) day, v AS sleep_hours, s AS sleep_start, e AS sleep_end FROM (
    SELECT day, dev, coalesce(max(value) FILTER (WHERE metric = 'sleep_total'), sum(value) FILTER (WHERE metric IN ('sleep_core','sleep_deep','sleep_rem','sleep_asleep'))) v,
      min(at) FILTER (WHERE metric NOT IN ('sleep_inbed','sleep_awake')) s, max(end_at) FILTER (WHERE metric NOT IN ('sleep_inbed','sleep_awake')) e
    FROM h WHERE metric LIKE 'sleep%' GROUP BY 1, 2) x WHERE v > 0 ORDER BY day, v DESC),
hr AS (SELECT day, avg(value) FILTER (WHERE metric = 'resting_heart_rate') resting_hr, avg(value) FILTER (WHERE metric = 'heart_rate_variability') hrv FROM h GROUP BY 1),
wo AS (SELECT day, count(*) workouts, sum(minutes) workout_minutes FROM (SELECT DISTINCT ON (date_trunc('minute', at)) life.local_day(at) AS day, minutes FROM life.workouts, b WHERE at >= b.lo AND at < b.hi) x GROUP BY 1),
tx AS (SELECT life.local_day(at) AS day, currency, coalesce(-sum(amount) FILTER (WHERE amount < 0), 0) spent, coalesce(sum(amount) FILTER (WHERE amount > 0), 0) earned
  FROM life.money_tx, b WHERE at >= b.lo AND at < b.hi AND NOT is_transfer GROUP BY 1, 2),
mo AS (SELECT day, coalesce(sum(spent) FILTER (WHERE currency = $3), 0) spent, coalesce(sum(earned) FILTER (WHERE currency = $3), 0) earned, jsonb_object_agg(currency, spent) spent_by_currency FROM tx GROUP BY 1),
au AS (SELECT life.local_day(at) AS day, device, method, app, sum(seconds) s FROM life.app_usage, b WHERE at >= b.lo AND at < b.hi GROUP BY 1, 2, 3, 4),
ph AS (SELECT day, sum(s) / 60 phone_minutes, jsonb_object_agg(app, round((s / 60)::numeric)) FILTER (WHERE n <= 6) phone_apps FROM (SELECT day, app, sum(s) s, row_number() OVER (PARTITION BY day ORDER BY sum(s) DESC) n FROM au WHERE method = 'phone' GROUP BY 1, 2) x GROUP BY 1),
best AS (SELECT DISTINCT ON (day, device) day, device, method FROM (SELECT day, device, method, sum(s) t FROM au WHERE method <> 'phone' GROUP BY 1, 2, 3) x ORDER BY day, device, (method = 'system') DESC, t DESC),
apps AS (SELECT day, app, sum(s) s, row_number() OVER (PARTITION BY day ORDER BY sum(s) DESC) n FROM au JOIN best USING (day, device, method) GROUP BY 1, 2),
sc AS (SELECT day, sum(s) / 60 screen_minutes, jsonb_object_agg(app, round((s / 60)::numeric)) FILTER (WHERE n <= 6) top_apps FROM apps GROUP BY 1),
site AS (SELECT day, coalesce(meta->>'site', '?') site, count(*) c, row_number() OVER (PARTITION BY day ORDER BY count(*) DESC) n FROM it WHERE kind = 'page' GROUP BY 1, 2),
pg AS (SELECT day, sum(c)::int pages, jsonb_object_agg(site, c) FILTER (WHERE n <= 6) top_sites FROM site GROUP BY 1),
ev AS (SELECT day, count(*) meetings, sum(extract(epoch FROM end_at - at) / 60) meeting_minutes FROM it WHERE kind = 'event' AND NOT coalesce((meta->>'all_day')::boolean, false) AND end_at > at AND end_at - at < interval '12 hours' GROUP BY 1),
cnt AS (SELECT day, count(*) FILTER (WHERE kind = 'email' AND NOT (meta->>'sent')::boolean) emails_received, count(*) FILTER (WHERE kind = 'email' AND (meta->>'sent')::boolean) emails_sent,
  count(*) FILTER (WHERE kind = 'commit') commits, count(*) FILTER (WHERE kind = 'message') messages FROM it GROUP BY 1),
so AS (SELECT life.local_day(at) AS day, count(*) songs FROM life.plays, b WHERE at >= b.lo AND at < b.hi GROUP BY 1),
co AS (SELECT day, sum(seconds) / 60 coding_minutes FROM life.coding GROUP BY 1),
d AS (SELECT day FROM it UNION SELECT day FROM h UNION SELECT day FROM wo UNION SELECT day FROM mo UNION SELECT day FROM sc UNION SELECT day FROM so UNION SELECT day FROM co)
INSERT INTO life.days (day, sleep_hours, sleep_start, sleep_end, steps, resting_hr, hrv, active_kj, workouts, workout_minutes, spent, earned, spent_by_currency, screen_minutes, top_apps, pages, top_sites,
  meetings, meeting_minutes, emails_received, emails_sent, commits, messages, songs, coding_minutes, phone_minutes, phone_apps)
SELECT day, sleep_hours, sleep_start, sleep_end, steps, resting_hr, hrv, active_kj, workouts, workout_minutes, spent, earned, spent_by_currency, screen_minutes, top_apps, pages, top_sites,
  meetings, meeting_minutes, emails_received, emails_sent, commits, messages, songs, coding_minutes, phone_minutes, phone_apps
FROM d LEFT JOIN sl USING (day) LEFT JOIN steps USING (day) LEFT JOIN energy USING (day) LEFT JOIN hr USING (day) LEFT JOIN wo USING (day) LEFT JOIN mo USING (day) LEFT JOIN sc USING (day)
  LEFT JOIN pg USING (day) LEFT JOIN ev USING (day) LEFT JOIN cnt USING (day) LEFT JOIN so USING (day) LEFT JOIN co USING (day) LEFT JOIN ph USING (day)
WHERE day BETWEEN $1 AND $2`;
