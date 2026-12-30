/**
 * What was bought, from the emails shops send. src/receipts.js reads them into life.receipts as they arrive.
 * An order is often emailed more than once, so life.bought shows each one once, the newest telling of it.
 */
const SQL = `
CREATE TABLE life.flights (raw_id bigint NOT NULL REFERENCES core.raw ON DELETE CASCADE, ref text, number text, "from" text, "to" text, leaves timestamp, lands timestamp, who text);
CREATE INDEX ON life.flights (raw_id);
CREATE VIEW life.bought AS SELECT DISTINCT ON (vendor, coalesce(meta->>'ref', raw_id::text)) raw_id, vendor, at, life.local_day(at) AS day, total, currency, title, meta->>'type' AS type, meta->>'shop' AS shop, coalesce(meta->'items', '[]') AS items, meta->>'ref' AS ref
  FROM life.receipts WHERE total > 0 ORDER BY vendor, coalesce(meta->>'ref', raw_id::text), (jsonb_array_length(coalesce(meta->'items', '[]')) > 0) DESC, at DESC;`;

function make({ db }) {
  return { api: {
    /** q looks in the shop and in what was bought. */
    'GET /api/bought': async (_, url) => {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 100), type = url.searchParams.get('type');
      const receipts = await db.q(`SELECT b.raw_id AS ref, b.vendor, b.shop, b.day::text AS day, b.at, b.total::float AS total, b.currency, b.title, b.type, b.items, r.raw_id AS payment FROM life.bought b LEFT JOIN LATERAL (SELECT raw_id FROM mine.receipts r WHERE r.email = b.raw_id AND r.deleted_at IS NULL LIMIT 1) r ON true
        WHERE ($1 = '' OR strpos(lower(concat_ws(' ', b.vendor, b.shop, b.items::text)), lower($1)) > 0) AND CASE $2 WHEN 'things' THEN b.type IS NULL WHEN '' THEN true ELSE b.type = $2 END ORDER BY b.at DESC LIMIT 200`, [q, type || '']);
      const shops = await db.q("SELECT coalesce(shop, vendor) AS name, count(*)::int AS n, sum(total)::float AS total, currency FROM life.bought WHERE at > now() - interval '365 days' AND type IS DISTINCT FROM 'trip' GROUP BY 1, 4 ORDER BY 3 DESC LIMIT 12");
      return { receipts, shops };
    },
  } };
}
export default { name: 'bought', migrations: [SQL, 'ALTER TABLE life.days ADD phone_minutes double precision, ADD phone_apps jsonb;'], make };
