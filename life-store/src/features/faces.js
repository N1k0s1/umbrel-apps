import { fileType } from './ledger.js';

/**
 * Faces for people. A picture is either added by hand, or comes from Umbrel Photos, which finds the faces in the owner's photos and groups them by person.
 * agent/faces sends in one small crop for each of those groups. The owner says who each one is, and nothing here ever guesses.
 * A group has an id of its own here, because Umbrel's changes when two of its people are joined or taken apart. core.face_groups can be sent again; the rest is the owner's.
 */
const SQL = `
CREATE TABLE core.face_groups (
  id bigserial PRIMARY KEY, umbrel_id text NOT NULL UNIQUE, photos int NOT NULL, first_on date, last_on date, crop bytea, crop_key text, anchors text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), gone_at timestamptz);
-- One row for each group that was ever decided. Nobody in person_id means it is left out.
CREATE TABLE mine.face_links (
  id bigserial PRIMARY KEY, group_id bigint NOT NULL UNIQUE REFERENCES core.face_groups, person_id bigint REFERENCES mine.people, main boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE INDEX ON mine.face_links (person_id);
CREATE TABLE mine.face_files (id bigserial PRIMARY KEY, type text NOT NULL, bytes bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mine.face_photos (
  id bigserial PRIMARY KEY, person_id bigint NOT NULL REFERENCES mine.people, file_id bigint NOT NULL REFERENCES mine.face_files,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE INDEX ON mine.face_photos (person_id);
`;

const TYPES = ['image/jpeg', 'image/png', 'image/webp'], MOST = 400_000, NAME = 'coalesce(p.name, p.auto_name)', LIVE = 'p.deleted_at IS NULL AND p.merged_into IS NULL';
const DAY = /^\d{4}-\d\d-\d\d$/, day = (d) => d == null || (DAY.test(d) && !Number.isNaN(Date.parse(d)));
/** The groups matched to someone who is still there, with the one to show first: the one picked for them, then the one seen most. */
const MATCHED = `SELECT l.id AS link, l.person_id, l.main, g.* FROM mine.face_links l JOIN core.face_groups g ON g.id = l.group_id JOIN mine.people p ON p.id = l.person_id AND ${LIVE} WHERE l.deleted_at IS NULL`;
const FIRST = 'main DESC, gone_at IS NULL DESC, photos DESC, g.id';
const named = (g) => `g${g.id}-${String(g.crop_key || '').replace(/[^\w]/g, '').slice(-12)}`;

function make({ db, edits, store, need, done, bad }) {
  const live = async (id) => { const [p] = await db.q(`SELECT p.id, ${NAME} AS name FROM mine.people p WHERE p.id = $1 AND ${LIVE}`, [id]); if (!p) throw bad('Nobody with that id.', 404); return p; };
  const group = async (id) => { const [g] = await db.q('SELECT id FROM core.face_groups WHERE id = $1', [id]); if (!g) throw bad('That face is no longer there.', 404); return g; };
  const link = (w, id) => w.q('SELECT id, person_id, deleted_at FROM mine.face_links WHERE group_id = $1 FOR UPDATE', [id]).then((r) => r[0]);
  const own = (w, person) => w.q('SELECT id FROM mine.face_photos WHERE person_id = $1 AND deleted_at IS NULL', [person]);
  const takeOff = async (w, person) => { const rows = await own(w, person); for (const r of rows) await w.remove('face_photos', r.id); return rows.length; };

  /** Which picture stands for each person. The name of a picture changes when the picture does, so a browser can keep it for good. */
  async function who() {
    const [hand, matched] = await Promise.all([
      db.q(`SELECT DISTINCT ON (f.person_id) f.person_id, f.id FROM mine.face_photos f JOIN mine.people p ON p.id = f.person_id AND ${LIVE} WHERE f.deleted_at IS NULL ORDER BY f.person_id, f.id DESC`),
      db.q(`SELECT DISTINCT ON (person_id) person_id, id, crop_key FROM (${MATCHED} AND g.crop IS NOT NULL) g ORDER BY person_id, ${FIRST}`),
    ]);
    return Object.fromEntries([...matched.map((g) => [g.person_id, named(g)]), ...hand.map((f) => [f.person_id, `p${f.id}`])]);
  }

  async function picture(req, res, url) {
    const of = url.searchParams.get('of') || '', [, kind, id] = of.match(/^([pg])(\d{1,15})(?:-\w*)?$/) || [];
    const [f] = kind === 'p' ? await db.q('SELECT f.type, f.bytes FROM mine.face_photos x JOIN mine.face_files f ON f.id = x.file_id WHERE x.id = $1 AND x.deleted_at IS NULL', [id])
      : kind === 'g' ? await db.q("SELECT id, crop_key, 'image/jpeg' AS type, crop AS bytes FROM core.face_groups WHERE id = $1 AND crop IS NOT NULL", [id]) : [];
    if (!f) throw bad('That picture is no longer there.', 404);
    const same = kind === 'p' || named(f) === of;
    res.writeHead(200, { 'content-type': f.type, 'content-length': f.bytes.length, 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'cache-control': same ? 'private, max-age=31536000, immutable' : 'no-store' }); res.end(f.bytes);
  }

  async function add(b) {
    const p = await live(need(b.person, 'person')), bytes = Buffer.from(String(b.data || ''), 'base64'), type = fileType(bytes);
    if (!TYPES.includes(type)) throw bad('Only JPEG, PNG and WebP pictures can be added.');
    return edits.edit(`Added a picture of ${p.name}`, async (w) => { w.about(p.id); await takeOff(w, p.id); const [f] = await w.q('INSERT INTO mine.face_files (type, bytes) VALUES ($1, $2) RETURNING id', [type, bytes]); return w.insert('face_photos', { person_id: p.id, file_id: f.id }); });
  }

  /** What is showing comes off: their own picture first, and otherwise the match with Umbrel. */
  async function remove(b) {
    const p = await live(need(b.person, 'person'));
    return edits.edit(`Took off a picture of ${p.name}`, async (w) => {
      w.about(p.id); if (await takeOff(w, p.id)) return;
      const [g] = await w.q(`SELECT link FROM (${MATCHED} AND l.person_id = $1) g ORDER BY ${FIRST} LIMIT 1`, [p.id]);
      if (!g) throw bad('There is no picture to take off.'); await w.remove('face_links', g.link);
    });
  }

  /** main is for a picture picked from a person's own page: it is the one to show, whatever else they have. */
  async function match(b) {
    const g = await group(need(b.group, 'group')), p = b.never ? null : await live(need(b.person, 'person')), main = !b.never && b.main === true;
    return edits.edit(p ? `Matched a face to ${p.name}` : 'Left out a face', async (w) => {
      const had = await link(w, g.id); if (p) w.about(p.id); if (had?.person_id && !had.deleted_at) w.about(had.person_id);
      if (main) { await takeOff(w, p.id); for (const o of await w.q('SELECT id FROM mine.face_links WHERE person_id = $1 AND main AND deleted_at IS NULL AND group_id <> $2', [p.id, g.id])) await w.update('face_links', o.id, { main: false }); }
      // Always an update, so undoing an older match cannot take a newer one with it.
      await w.update('face_links', had?.id || await w.insert('face_links', { group_id: g.id, main: false }), { person_id: p?.id ?? null, main, deleted_at: null });
    });
  }

  async function unlink(b) {
    const g = await group(need(b.group, 'group'));
    return edits.edit('Took a face off', async (w) => { const had = await link(w, g.id); if (!had || had.deleted_at) throw bad('That face is not matched to anyone.'); if (had.person_id) w.about(had.person_id); await w.remove('face_links', had.id); });
  }

  async function list() {
    const [groups, [feed]] = await Promise.all([
      db.q(`SELECT g.id, g.photos, g.first_on::text AS first, g.last_on::text AS last, g.crop_key, g.gone_at IS NOT NULL AS lost, p.id AS person_id, ${NAME} AS name, l.id IS NOT NULL AND l.person_id IS NULL AS never
        FROM core.face_groups g LEFT JOIN mine.face_links l ON l.group_id = g.id AND l.deleted_at IS NULL LEFT JOIN mine.people p ON p.id = l.person_id AND ${LIVE}
        WHERE g.crop IS NOT NULL AND (g.gone_at IS NULL OR p.id IS NOT NULL) ORDER BY g.photos DESC, g.id`),
      db.q("SELECT last_ok FROM core.feeds WHERE source = 'umbrel-photos'"),
    ]);
    return { groups: groups.map(({ crop_key, person_id, name, ...g }) => ({ ...g, of: named({ id: g.id, crop_key }), person: person_id ? { id: person_id, name } : null })), checked_at: feed?.last_ok || null };
  }

  async function about(id) {
    const [[g], [f]] = await Promise.all([db.q(`SELECT coalesce(sum(photos), 0)::int AS photos, min(first_on)::text AS first, max(last_on)::text AS last, count(*)::int AS linked FROM (${MATCHED} AND l.person_id = $1) g`, [id]), db.q('SELECT EXISTS (SELECT 1 FROM mine.face_photos WHERE person_id = $1 AND deleted_at IS NULL) AS own', [id])]);
    return { photos: g.photos, first: g.first, last: g.last, own: f.own, linked: g.linked };
  }

  /* ---------- what agent/faces sends ---------- */

  /** What is here already, so only new crops are made, and matched groups can be found again if their id changed. */
  const known = async () => ({ groups: (await db.q(`SELECT g.umbrel_id AS id, g.crop_key AS key, CASE WHEN l.person_id IS NULL THEN '{}' ELSE g.anchors END AS anchors FROM core.face_groups g LEFT JOIN mine.face_links l ON l.group_id = g.id AND l.deleted_at IS NULL ORDER BY g.id`)) });

  const ID = /^[\w-]{1,64}$/, wrong = () => { throw bad('A face was not in the right form.'); };
  function read(g) {
    if (!g || !ID.test(g.id) || !ID.test(g.key) || !Number.isInteger(g.photos) || g.photos < 1 || !day(g.first) || !day(g.last) || !Array.isArray(g.anchors) || g.anchors.length > 60 || !g.anchors.every((a) => /^[0-9a-f]{8,64}\/\d{1,6}$/.test(a))) wrong();
    const crop = g.crop ? Buffer.from(String(g.crop), 'base64') : null; if (crop && (fileType(crop) !== 'image/jpeg' || crop.length > MOST)) wrong();
    return { ...g, crop };
  }

  /** groups is everyone Umbrel has now. moved says where the faces of a group that is gone went, when they all went to one place. */
  async function sync(b) {
    if (!Array.isArray(b.groups)) throw bad('Send {"groups": [...]}.');
    const groups = b.groups.map(read), moved = Object.entries(b.moved || {}); if (!moved.every((m) => m.every((x) => ID.test(x)))) wrong();
    const c = await db.pool.connect();
    try {
      await c.query('BEGIN'); const q = (text, values) => c.query(text, values).then((r) => r.rows);
      const find = (id) => q('SELECT g.id, l.id IS NOT NULL AS decided, l.person_id FROM core.face_groups g LEFT JOIN mine.face_links l ON l.group_id = g.id AND l.deleted_at IS NULL WHERE g.umbrel_id = $1', [id]).then((r) => r[0]);
      for (const [from, to] of moved) {
        const a = await find(from), z = await find(to); if (!a?.person_id || z?.decided) continue; // the owner decides when both are taken
        if (z) await q('UPDATE core.face_groups SET umbrel_id = $2 WHERE id = $1', [z.id, `was-${z.id}`]);
        await q('UPDATE core.face_groups SET umbrel_id = $2 WHERE id = $1', [a.id, to]);
      }
      for (const g of groups) await q(`INSERT INTO core.face_groups AS f (umbrel_id, photos, first_on, last_on, crop, crop_key, anchors) VALUES ($1, $2, $3, $4, $5, CASE WHEN $5::bytea IS NOT NULL THEN $6 END, $7)
        ON CONFLICT (umbrel_id) DO UPDATE SET photos = $2, first_on = $3, last_on = $4, crop = coalesce($5, f.crop), crop_key = CASE WHEN $5::bytea IS NOT NULL THEN $6 ELSE f.crop_key END, anchors = $7, gone_at = NULL`, [g.id, g.photos, g.first ?? null, g.last ?? null, g.crop, g.key, g.anchors]);
      await q('UPDATE core.face_groups SET gone_at = coalesce(gone_at, now()) WHERE NOT umbrel_id = ANY($1)', [groups.map((g) => g.id)]);
      // Strangers nobody decided about are not kept once Umbrel has let go of them.
      await q('DELETE FROM core.face_groups g WHERE gone_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM mine.face_links l WHERE l.group_id = g.id)');
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    await store.feedResult('umbrel-photos', '', { ok: true, everyMin: 360 });
    return { groups: groups.length };
  }

  return {
    api: {
      'GET /api/faces': list, 'GET /api/faces/who': who, 'GET /api/faces/person': async (_, url) => about(need(url.searchParams.get('id'))),
      'POST /api/faces/add': async (b) => done(await add(b)), 'POST /api/faces/remove': async (b) => done(await remove(b)),
      'POST /api/faces/link': async (b) => done(await match({ ...b, never: false })), 'POST /api/faces/never': async (b) => done(await match({ group: b.group, never: true })), 'POST /api/faces/unlink': async (b) => done(await unlink(b)),
    },
    raw: { 'GET /api/face': picture },
    ingest: { 'POST /ingest/v1/faces/known': known, 'POST /ingest/v1/faces': sync },
  };
}

export default { name: 'faces', pages: ['/faces'], css: true, tables: ['face_links', 'face_photos'], migrations: [SQL], make };
