/**
 * Small pictures of the photos taken on a trip, from Umbrel Photos. agent/faces asks which days are wanted and which pictures are here already, and sends the rest.
 * They are the previews Umbrel has made itself. One that Umbrel no longer shows, or that was hidden there, goes from here too.
 */
const SQL = [`
CREATE TABLE core.trip_photos (hash text PRIMARY KEY, taken_at timestamptz NOT NULL, day date NOT NULL, video boolean NOT NULL DEFAULT false, w int, h int, picture bytea NOT NULL, fetched_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON core.trip_photos (day);`, 'ALTER TABLE life.flights ADD COLUMN more jsonb;'];
const HASH = /^[0-9a-f]{64}$/, DAY = /^\d{4}-\d{2}-\d{2}$/, MOST = 400_000, WAY = 14; // days to look for when the way back is not known
const add = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

function make({ db, exposed, bad }) {
  async function wanted() {
    const [{ today }] = await db.q('SELECT life.local_day(now())::text AS today'), { trips } = await exposed.trips.all();
    return { days: trips.filter((t) => t.start <= today).map((t) => { const end = t.end || add(t.start, WAY); return [t.start, end < today ? end : today]; }), have: (await db.q('SELECT hash FROM core.trip_photos ORDER BY hash')).map((r) => r.hash) };
  }
  /** photos are new ones. all is every photo Umbrel shows for the days asked about, so the others can go. */
  async function take(b) {
    if (!Array.isArray(b.photos) || !Array.isArray(b.all) || !b.all.every((h) => HASH.test(h))) throw bad('Send {"photos": [...], "all": [...]}.');
    const rows = b.photos.map((p) => { const picture = Buffer.from(String(p.picture || ''), 'base64'); if (!HASH.test(p.hash) || !DAY.test(p.day || '') || Number.isNaN(Date.parse(p.taken)) || !(picture.toString('latin1', 0, 4) === 'RIFF' && picture.toString('latin1', 8, 12) === 'WEBP') || picture.length > MOST) throw bad('A photo was not in the right form.'); return [p.hash, p.taken, p.day, !!p.video, p.w | 0 || null, p.h | 0 || null, picture]; });
    for (const r of rows) await db.q('INSERT INTO core.trip_photos (hash, taken_at, day, video, w, h, picture) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (hash) DO UPDATE SET taken_at = $2, day = $3, video = $4, w = $5, h = $6, picture = $7, fetched_at = now()', r);
    // Nothing at all is more likely to be a library that is not there than every photo gone.
    const gone = b.all.length ? (await db.q('DELETE FROM core.trip_photos WHERE NOT hash = ANY($1) RETURNING hash', [b.all])).length : 0;
    return { added: rows.length, gone };
  }
  async function show(req, res, url) {
    const h = url.searchParams.get('h') || '', [p] = HASH.test(h) ? await db.q('SELECT picture FROM core.trip_photos WHERE hash = $1', [h]) : []; if (!p) throw bad('That photo is no longer there.', 404);
    res.writeHead(200, { 'content-type': 'image/webp', 'content-length': p.picture.length, 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'cache-control': 'private, max-age=31536000, immutable' }); res.end(p.picture);
  }
  return { raw: { 'GET /api/trip/photo': show }, ingest: { 'POST /ingest/v1/photos/wanted': wanted, 'POST /ingest/v1/photos': take } };
}
export default { name: 'pictures', migrations: SQL, make };
