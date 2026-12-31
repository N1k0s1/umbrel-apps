/**
 * Clears copies of the same heart rate reading, which the phone used to send up to 59 times a minute.
 * A copy has the same minute, the same device and the same values to two decimals as one that is kept. The earliest is kept, so sending a day again changes nothing.
 * It only looks, unless it is told how many to remove and that is exactly how many there are.
 */
const COPIES = `
WITH r AS (
  SELECT r.id, s.at, date_trunc('minute', s.at) AS minute, (SELECT jsonb_object_agg(k, CASE jsonb_typeof(v) WHEN 'number' THEN to_jsonb(round((v #>> '{}')::numeric, 2)) ELSE v END) FROM jsonb_each(r.payload - 'date' - 'startDate') AS e(k, v)) AS reading
  FROM core.raw r JOIN life.health_samples s ON s.raw_id = r.id WHERE r.source = 'apple-health' AND r.account = 'iphone' AND r.kind = 'sample' AND s.metric = 'heart_rate')
SELECT id, at, row_number() OVER (PARTITION BY minute, reading ORDER BY at, id) AS n FROM r`;

function make({ db, store, bad }) {
  return { api: { 'POST /api/health/tidy': async (b) => {
    const c = await db.pool.connect();
    try {
      await c.query('BEGIN'); await c.query('SET LOCAL statement_timeout = 0');
      await c.query(`CREATE TEMP TABLE copies ON COMMIT DROP AS ${COPIES}`);
      const { rows: [seen] } = await c.query("SELECT count(*)::int AS readings, count(*) FILTER (WHERE n > 1)::int AS copies, min(at) FILTER (WHERE n > 1) AS first, max(at) FILTER (WHERE n > 1) AS last, life.local_day(min(at) FILTER (WHERE n > 1))::text AS from_day, life.local_day(max(at) FILTER (WHERE n > 1))::text AS to_day FROM copies");
      const { from_day, to_day, ...found } = seen; let removed = 0;
      if (b.remove !== undefined) {
        if (b.remove !== seen.copies) throw bad(`There are ${seen.copies} copies, not ${b.remove}. Nothing was removed.`, 409);
        removed = (await c.query('DELETE FROM core.raw WHERE id IN (SELECT id FROM copies WHERE n > 1)')).rowCount;
        if (removed !== seen.copies) throw bad('That did not add up. Nothing was removed.', 409);
      }
      await c.query('COMMIT');
      if (removed) await store.refreshDays(from_day, to_day);
      return { ...found, removed };
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  } } };
}
export default { name: 'tidy', make };
