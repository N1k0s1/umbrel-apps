import { cleanText } from './util.js';

const MAX_ROWS = 500;
const day = /^\d{4}-\d{2}-\d{2}$/;
const checkDay = (d, name) => { if (d && !day.test(d)) throw new Error(`${name} must be YYYY-MM-DD.`); return d || null; };

/** Everything here runs as the read-only role. */
export function makeQueries(db) {
  const r = (text, values = []) => db.reader.query(text, values).then((x) => x.rows);

  async function status() {
    // Counted in one pass. Counting for each source in turn took seconds, which left Settings blank.
    return r(`WITH n AS MATERIALIZED (SELECT source, account, count(*) AS items, max(at) FILTER (WHERE at <= now()) AS newest FROM life.items GROUP BY 1, 2)
      SELECT s.*, coalesce(c.items, 0) AS items, c.newest FROM life.source_status s, LATERAL (SELECT sum(n.items)::bigint AS items, max(n.newest) AS newest FROM n WHERE n.source = s.source AND (s.account = '' OR n.account = s.account)) c ORDER BY source, account`);
  }

  async function warnings(sources) {
    const rows = await r("SELECT source, account, status, last_ok, last_error, notice FROM life.source_status WHERE status IN ('stale','failing') OR notice IS NOT NULL");
    const groups = new Map();
    for (const x of rows.filter((r) => !sources?.length || sources.includes(r.source))) {
      const why = x.status === 'ok' ? x.notice : `${x.status}${x.last_error ? `, ${x.last_error}` : ''}`;
      const when = x.status === 'ok' ? '' : ` (${x.last_ok ? `last updated ${x.last_ok.toISOString().slice(0, 16)}Z` : 'never updated'})`;
      groups.set(why, [...(groups.get(why) || []), `${x.source}${x.account ? ` [${x.account}]` : ''}${when}`]);
    }
    return [...groups].map(([why, who]) => `${who.join(', ')}: ${why}`);
  }

  /** Ranked full-text search. Page visits rank lower and are grouped by address, or they would drown everything else. */
  async function search({ query, from, to, source, area, kind, limit = 20 }) {
    const n = Math.min(Math.max(1, limit | 0 || 20), 100);
    const values = [query, checkDay(from, 'from'), checkDay(to, 'to'), source || null, area || null, kind || null, n];
    const filter = `($2::date IS NULL OR at >= $2::date::timestamp AT TIME ZONE life.tz_at($2::date::timestamptz)) AND ($3::date IS NULL OR at < ($3::date + 1)::timestamp AT TIME ZONE life.tz_at($3::date::timestamptz))
      AND ($4::text IS NULL OR source = $4) AND ($5::text IS NULL OR area = $5) AND ($6::text IS NULL OR kind = $6)`;
    const run = (q) => r(
      `WITH q AS (SELECT ${q} AS q), hit AS (
         SELECT id, source, account, area, kind, at, title, url, people, ts_rank_cd(tsv, q, 1) * CASE kind WHEN 'photo' THEN 0.02 WHEN 'page' THEN 0.2 WHEN 'activity' THEN 0.2 WHEN 'search' THEN 0.4 WHEN 'file' THEN 0.6 ELSE 1 END
           * (1 + 0.5 * exp(-greatest(0, extract(epoch FROM now() - coalesce(at, '2000-01-01'))) / 31536000)) AS score
         FROM life.items, q WHERE tsv @@ q AND ${filter}),
       one AS (SELECT DISTINCT ON (CASE kind WHEN 'page' THEN url WHEN 'photo' THEN 'photo ' || life.local_day(at) ELSE id::text END) *, count(*) OVER (PARTITION BY CASE kind WHEN 'page' THEN url WHEN 'photo' THEN 'photo ' || life.local_day(at) ELSE id::text END) AS times FROM hit
         ORDER BY CASE kind WHEN 'page' THEN url WHEN 'photo' THEN 'photo ' || life.local_day(at) ELSE id::text END, at DESC),
       top AS (SELECT * FROM one ORDER BY score DESC LIMIT $7)
       SELECT top.id, top.source, top.account, top.area, top.kind, top.at, top.title, top.url, left(top.people, 200) AS people, top.times,
         ts_headline('english', left(coalesce(i.body, ''), 50000), q.q, 'MaxFragments=2, MaxWords=30, MinWords=10, StartSel=**, StopSel=**') AS snippet
       FROM top JOIN life.items i USING (id), q ORDER BY score DESC`, values);
    let rows = await run("websearch_to_tsquery('english', $1) || websearch_to_tsquery('simple', $1)");
    let note;
    if (!rows.length && query.trim().split(/\s+/).length > 1) {
      rows = await run("replace(plainto_tsquery('english', $1)::text, '&', '|')::tsquery");
      if (rows.length) note = 'Nothing matched every word, so these match some of them.';
    }
    return { rows, note };
  }

  async function item(id, offset = 0) {
    const [row] = await r('SELECT id, source, account, area, kind, at, end_at, title, people, url, meta, length(body) AS body_length, substr(body, $2, 20000) AS body FROM life.items WHERE id = $1', [id, offset + 1]);
    if (!row) throw new Error(`No item with id ${id}.`);
    if (row.kind === 'message' && row.meta.chat_id) {
      const chat = (cmp, order) => r(`SELECT id, at, meta->>'from' AS "from", left(body, 500) AS text FROM life.items WHERE kind = 'message' AND source = $1 AND meta->>'chat_id' = $2 AND at ${cmp} $3 AND at BETWEEN $3::timestamptz - interval '7 days' AND $3::timestamptz + interval '7 days' ORDER BY at ${order} LIMIT 12`, [row.source, String(row.meta.chat_id), row.at]);
      row.conversation = [...(await chat('<', 'DESC')).reverse(), ...(await chat('>=', 'ASC'))];
    }
    if (row.body_length > offset + 20000) row.next_offset = offset + 20000;
    return row;
  }

  async function dayView(date) {
    if (!day.test(date || '')) throw new Error('date must be YYYY-MM-DD.');
    const [summary] = await r('SELECT * FROM life.days WHERE day = $1', [date]);
    const [{ tz }] = await r("SELECT life.tz_at(($1::date + interval '12 hours')::timestamp AT TIME ZONE life.tz_at($1::date::timestamptz)) AS tz", [date]);
    const rows = await r(
      `SELECT to_char(at AT TIME ZONE $2, 'HH24:MI') AS time, source, kind, title, left(detail, 140) AS detail, item_id FROM life.timeline
       WHERE at >= $1::date::timestamp AT TIME ZONE $2 AND at < ($1::date + 1)::timestamp AT TIME ZONE $2 ORDER BY at LIMIT 5000`, [date, tz]);
    // Long runs of the same thing (page visits, photos, messages) become one line.
    const out = [];
    for (const x of rows) {
      const last = out.at(-1);
      const same = last && last.kind === x.kind && ['page', 'photo', 'message', 'song', 'app', 'file', 'search', 'activity', 'watched'].includes(x.kind) && (x.kind !== 'message' || last.title === x.title);
      if (same) { last.count = (last.count || 1) + 1; last.until = x.time; if (last.kind !== 'photo' && (last.also ||= []).length < 5 && x.title !== last.title && !last.also.includes(x.title)) last.also.push(x.title); } else out.push({ ...x });
    }
    for (const x of out) if (x.also && !x.also.length) delete x.also;
    return { date, timezone: tz, summary: summary || null, timeline: out.slice(0, 400), entries: rows.length, truncated: out.length > 400 || rows.length === 5000 };
  }

  /** One read-only SELECT. The extended protocol refuses stacked statements and the role cannot write. */
  async function sql(text) {
    const q = String(text || '').trim().replace(/;\s*$/, '');
    if (!/^(select|with|values|table)\b/i.test(q)) throw new Error('Only SELECT queries are allowed.');
    const c = await db.reader.connect();
    let res;
    try {
      await c.query('BEGIN READ ONLY');
      await c.query("SET LOCAL statement_timeout = '15s'");
      res = await c.query({ text: `SELECT * FROM (${q}\n) AS result LIMIT ${MAX_ROWS + 1}`, values: [], queryMode: 'extended' });
    } finally {
      // A query can change session settings, so wipe them before anyone else uses this connection.
      await c.query('ROLLBACK').then(() => c.query('DISCARD ALL')).then(() => c.release(), (e) => c.release(e));
    }
    const rows = res.rows.slice(0, MAX_ROWS).map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'tsv').map(([k, v]) => [k, typeof v === 'string' && v.length > 4000 ? cleanText(v, 4000) + ' [cut]' : v])));
    return { rows, truncated: res.rows.length > MAX_ROWS };
  }

  async function schema() {
    const cols = await r("SELECT table_name, string_agg(column_name || ' ' || data_type, ', ' ORDER BY ordinal_position) AS columns FROM information_schema.columns WHERE table_schema = 'life' AND column_name <> 'tsv' GROUP BY 1 ORDER BY 1");
    const kinds = await r('SELECT source, account, area, kind, count(*) AS n, min(at)::date AS first, max(at)::date AS last FROM life.items GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 4');
    return { tables: Object.fromEntries(cols.map((c) => [c.table_name, c.columns])), items: kinds };
  }

  return { status, warnings, search, item, day: dayView, sql, schema };
}
