import crypto from 'node:crypto';
import { QUERY, SNIPPET, queryFor, revOf, sitting, words } from './journal.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const gone = () => bad('That is no longer there.', 404);

/** Notes and lists with these words in them: [{id, title, folder, snippet, updated_at}], best first. */
export async function search(db, text, limit = 30) {
  const q = queryFor(text); if (!q) return [];
  return (await db.reader.query(`SELECT id, title, folder, ${SNIPPET('body')} AS snippet, updated_at FROM life.knowledge, (SELECT ${QUERY} AS q) q, LATERAL (SELECT setweight(to_tsvector('english', title) || to_tsvector('simple', title), 'A') || to_tsvector('english', left(body, 200000)) || to_tsvector('simple', left(body, 200000)) AS v) t
    WHERE v @@ q ORDER BY ts_rank_cd(v, q, 1) DESC, updated_at DESC LIMIT $3`, [...q, limit])).rows;
}
/** Notes are not about people, so there is nothing to show on a person's page. */
export const forPerson = async () => [];

function columns(list, had = []) {
  const out = [];
  for (const c of (Array.isArray(list) ? list : []).slice(0, 12)) {
    const name = line(typeof c === 'string' ? c : c?.name, 80); if (!name || out.some((x) => x.name === name)) continue;
    out.push({ id: had.find((x) => x.id === c.id)?.id || crypto.randomBytes(4).toString('hex'), name });
  }
  if (!out.length) throw bad('A list needs at least one column.');
  return out;
}

function make({ db, edits, need, ask, done }) {
  const one = async (id) => (await db.q('SELECT * FROM mine.knowledge WHERE id = $1', [id]))[0];
  const here = async (id) => { const n = await one(id); if (!n || n.deleted_at) throw gone(); return n; };
  const inFolder = async (id) => { if (id === null || id === undefined) return null; if (!(await db.q('SELECT 1 FROM mine.folders WHERE id = $1 AND deleted_at IS NULL', [need(id, 'folder')])).length) throw bad('That folder is no longer there.', 404); return Number(id); };

  async function all({ show, q } = {}) {
    const trash = show === 'deleted', found = q ? await search(db, q, 100) : null;
    const notes = await db.q(`SELECT n.id, n.kind, f.id AS folder, coalesce(nullif(n.title, ''), left(split_part(btrim(n.body, E' \\n\\t#'), E'\\n', 1), 120), '') AS title, n.pinned, n.deleted_at, coalesce(k.updated_at, n.updated_at) AS updated_at,
        CASE WHEN n.kind = 'list' THEN (SELECT count(*) FROM mine.list_rows r WHERE r.list_id = n.id AND r.deleted_at IS NULL)::int END AS rows, CASE WHEN n.kind = 'note' THEN left(n.body, 200) END AS start
      FROM mine.knowledge n LEFT JOIN mine.folders f ON f.id = n.folder_id AND f.deleted_at IS NULL LEFT JOIN life.knowledge k ON k.id = n.id
      WHERE (n.deleted_at IS NOT NULL) = $1 AND ($2::bigint[] IS NULL OR n.id = ANY($2)) ORDER BY n.deleted_at DESC, n.pinned DESC, 7 DESC, n.id DESC`, [trash, found && found.map((x) => x.id)]);
    if (found) { const at = new Map(found.map((x, i) => [x.id, i])); for (const n of notes) n.snippet = found[at.get(n.id)].snippet; notes.sort((a, b) => at.get(a.id) - at.get(b.id)); }
    const [{ deleted, apple }] = await db.q("SELECT (SELECT count(*) FROM mine.knowledge WHERE deleted_at IS NOT NULL) AS deleted, (SELECT count(*) FROM life.items WHERE source = 'apple-notes' AND kind = 'note') AS apple");
    return { folders: await db.q('SELECT f.id, f.name, (SELECT count(*) FROM mine.knowledge n WHERE n.folder_id = f.id AND n.deleted_at IS NULL)::int AS notes FROM mine.folders f WHERE f.deleted_at IS NULL ORDER BY lower(f.name)'), notes, deleted, apple };
  }

  async function get(id) {
    const n = await one(id); if (!n) throw gone();
    const { folder_id, uid, pen, sort_by, ...out } = n, [f] = await db.q('SELECT id FROM mine.folders WHERE id = $1 AND deleted_at IS NULL', [folder_id]);
    return { ...out, folder: f?.id ?? null, sort: sort_by, rev: revOf(n.title, n.body), rows: n.kind === 'list' ? await db.q('SELECT id, cells FROM mine.list_rows WHERE list_id = $1 AND deleted_at IS NULL ORDER BY id', [id]) : undefined };
  }

  /** The first save makes the note. uid is the page's own name for it, so a save sent twice still makes one. made says undo would take the whole note away. */
  async function save(b) {
    const title = line(words(b.title, 2000), 300), body = words(b.body), pen = line(b.pen, 40) || null, uid = line(b.uid, 60) || null, rev = revOf(title, body);
    const [n] = b.id ? await db.q('SELECT * FROM mine.knowledge WHERE id = $1', [need(b.id)]) : uid ? await db.q('SELECT * FROM mine.knowledge WHERE uid = $1', [uid]) : [];
    if (!n) {
      if (b.id) throw gone(); if (!title && !body.trim()) return { key: null, id: null, rev };
      if (!uid) throw bad('uid is needed.');
      const folder_id = await inFolder(b.folder).catch(() => null); // a folder removed meanwhile is no reason to lose the words
      const r = await edits.edit('Wrote a note', async (w) => { await w.q('SELECT pg_advisory_xact_lock(727011, hashtext($1))', [uid]); if ((await w.q('SELECT 1 FROM mine.knowledge WHERE uid = $1', [uid])).length) throw bad('That is being saved already.', 409); return w.insert('knowledge', { kind: 'note', uid, title, body, pen, folder_id }); });
      return { key: r.result, id: r.id, rev, made: true };
    }
    const clash = {}, check = (x) => { if (x.deleted_at) throw bad('This note was deleted. Put it back first.', 409); if ((x.title !== title || x.body !== body) && revOf(x.title, x.body) !== b.rev && !(pen && x.pen === pen)) throw clash; };
    try {
      check(n); if (n.title === title && n.body === body) return { key: n.id, id: null, rev };
      return { key: n.id, rev, ...await sitting({ db, edits }, { table: 'knowledge', id: n.id, label: 'Wrote a note', values: { title, body, pen }, check }) };
    } catch (e) { if (e !== clash) throw e; const now = await one(n.id); return { clash: true, key: n.id, title: now.title, body: now.body, rev: revOf(now.title, now.body) }; }
  }

  async function list(b) {
    const title = line(b.title, 300); if (!title) throw bad('Give the list a name.');
    const cols = columns(b.columns), folder_id = await inFolder(b.folder), r = await edits.edit(`Added ${title}`, (w) => w.insert('knowledge', { kind: 'list', title, body: '', columns: cols, folder_id }));
    return { key: r.result, id: r.id };
  }

  async function change(b) {
    const n = await here(need(b.id)), values = {}; let label = `Changed ${n.title || 'a note'}`;
    if (b.folder !== undefined) { values.folder_id = await inFolder(b.folder); label = 'Moved a note'; }
    if (b.pinned !== undefined) { values.pinned = b.pinned === true; label = values.pinned ? 'Pinned a note' : 'Unpinned a note'; }
    if (n.kind === 'list') {
      if (b.title !== undefined && !(values.title = line(b.title, 300))) throw bad('Give the list a name.');
      if (b.columns !== undefined) values.columns = columns(b.columns, n.columns);
      if (b.sort !== undefined) { if (b.sort !== null && !(values.columns || n.columns).some((c) => c.id === String(b.sort).replace(/^-/, ''))) throw bad('No such column.'); values.sort_by = b.sort; }
    }
    if (!Object.keys(values).length) throw bad('Nothing to change.');
    return done(await edits.edit(label, (w) => w.update('knowledge', n.id, values)));
  }
  const remove = async (id) => { const n = await here(id); return done(await edits.edit(`Deleted ${n.title || 'a note'}`, (w) => w.remove('knowledge', id))); };
  const restore = async (id) => { const n = await one(id); if (!n) throw gone(); return done(await edits.edit(`Put back ${n.title || 'a note'}`, (w) => w.update('knowledge', id, { deleted_at: null }))); };

  async function folder(b) {
    if (b.id) { const [f] = await db.q('SELECT name FROM mine.folders WHERE id = $1 AND deleted_at IS NULL', [need(b.id)]); if (!f) throw gone(); if (b.remove) return done(await edits.edit(`Removed the folder ${f.name}`, (w) => w.remove('folders', b.id))); }
    const name = line(b.name, 80); if (!name) throw bad('Give the folder a name.');
    if ((await db.q('SELECT 1 FROM mine.folders WHERE lower(name) = lower($1) AND deleted_at IS NULL AND id <> $2', [name, b.id || 0])).length) throw bad(`There is already a folder called ${name}.`, 409);
    const r = await edits.edit(b.id ? `Renamed the folder ${name}` : `Added the folder ${name}`, (w) => (b.id ? w.update('folders', b.id, { name }) : w.insert('folders', { name })));
    return { id: r.id, key: b.id || r.result };
  }

  async function row(b) {
    const [r] = b.id ? await db.q('SELECT * FROM mine.list_rows WHERE id = $1 AND deleted_at IS NULL', [need(b.id)]) : []; if (b.id && !r) throw gone();
    const l = await here(r?.list_id ?? need(b.list, 'list')); if (l.kind !== 'list') throw bad('That is not a list.');
    if (b.remove && r) return done(await edits.edit(`Removed a row from ${l.title}`, (w) => w.remove('list_rows', r.id)));
    const given = Object.fromEntries(l.columns.filter((c) => typeof b.cells?.[c.id] === 'string').map((c) => [c.id, words(b.cells[c.id], 5000).trim()]));
    if (!r) { const x = await edits.edit(`Added a row to ${l.title}`, (w) => w.insert('list_rows', { list_id: l.id, cells: given })); return { key: x.result, id: x.id }; }
    // Merged on the locked row, so two boxes left one straight after the other both count.
    const x = await edits.edit(`Changed ${l.title}`, async (w) => { const [now] = await w.q('SELECT cells FROM mine.list_rows WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [r.id]); if (!now) throw gone(); await w.update('list_rows', r.id, { cells: { ...now.cells, ...given } }); });
    return { key: r.id, id: x.id };
  }

  /** Apple Notes stay where they are. This copies one, once, and nothing keeps the two the same. */
  const appleNotes = async (q) => ({ notes: await db.q(`SELECT DISTINCT ON (at, i.raw_id) i.raw_id AS ref, coalesce(nullif(i.title, ''), 'No title') AS title, i.meta->>'folder' AS folder, i.at, left(i.body, 160) AS start, (SELECT max(n.id) FROM mine.knowledge n WHERE n.uid LIKE 'apple:' || i.raw_id || ':%' AND n.deleted_at IS NULL) AS copied
    FROM life.items i WHERE i.source = 'apple-notes' AND i.kind = 'note' AND i.body IS NOT NULL AND ($1 = '' OR strpos(lower(concat_ws(' ', i.title, i.body)), lower($1)) > 0) ORDER BY i.at DESC NULLS LAST, i.raw_id LIMIT 2000`, [line(q, 200)]) });
  /** One Apple Note in full. It is only read here: Apple Notes on the owner's devices stays the place it is written. */
  async function appleNote(ref) { const [a] = await db.q("SELECT i.raw_id AS ref, coalesce(nullif(i.title, ''), 'No title') AS title, i.meta->>'folder' AS folder, i.at, i.body, (SELECT max(n.id) FROM mine.knowledge n WHERE n.uid LIKE 'apple:' || i.raw_id || ':%' AND n.deleted_at IS NULL) AS copied FROM life.items i WHERE i.raw_id = $1 AND i.source = 'apple-notes' AND i.kind = 'note' LIMIT 1", [need(ref, 'ref')]); if (!a) throw gone(); const [first, ...rest] = String(a.body || '').trim().split('\n'); return { ...a, body: line(first, 300) === line(a.title, 300) ? rest.join('\n').trim() : String(a.body || '').trim() }; }
  async function copyApple(b) {
    const [a] = await db.q("SELECT title, body FROM life.items WHERE raw_id = $1 AND source = 'apple-notes' AND kind = 'note'", [need(b.ref, 'ref')]); if (!a) throw gone();
    const title = line(a.title, 300), [first, ...rest] = (a.body || '').trim().split('\n'), body = line(first, 300) === title ? rest.join('\n').trim() : (a.body || '').trim(), folder_id = await inFolder(b.folder);
    const r = await edits.edit(`Copied in ${title || 'an Apple Note'}`, (w) => w.insert('knowledge', { kind: 'note', uid: `apple:${b.ref}:${crypto.randomUUID()}`, title, body: words(body.slice(0, 200_000)), folder_id }));
    return { key: r.result, id: r.id };
  }

  return { api: {
    'GET /api/knowledge': (_, url) => { const p = ask(url); return all({ show: p('show'), q: p('q') }); },
    'GET /api/knowledge/note': (_, url) => get(need(ask(url)('id'))),
    'GET /api/knowledge/apple': (_, url) => appleNotes(ask(url)('q')), 'GET /api/knowledge/apple/note': (_, url) => appleNote(ask(url)('ref')),
    'POST /api/knowledge/save': save, 'POST /api/knowledge/list': list, 'POST /api/knowledge/change': change, 'POST /api/knowledge/folder': folder, 'POST /api/knowledge/row': row, 'POST /api/knowledge/apple': copyApple,
    'POST /api/knowledge/remove': (b) => remove(need(b.id)), 'POST /api/knowledge/restore': (b) => restore(need(b.id)),
  } };
}

const STAMPS = 'created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz';
export default {
  name: 'knowledge', pages: ['/knowledge'], css: true, tables: ['folders', 'knowledge', 'list_rows'], make,
  migrations: [`
CREATE TABLE mine.folders (id bigserial PRIMARY KEY, name text NOT NULL, ${STAMPS});
-- Notes, and lists. columns is [{"id": "a1", "name": "Item"}] and sort_by is a column's id, with - in front for the other way round. pen is the editor that saved last.
CREATE TABLE mine.knowledge (
  id bigserial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('note', 'list')), uid text UNIQUE, folder_id bigint REFERENCES mine.folders, title text NOT NULL DEFAULT '', body text NOT NULL DEFAULT '',
  pinned boolean NOT NULL DEFAULT false, columns jsonb NOT NULL DEFAULT '[]', sort_by text, pen text, ${STAMPS});
CREATE INDEX ON mine.knowledge (folder_id);
CREATE TABLE mine.list_rows (id bigserial PRIMARY KEY, list_id bigint NOT NULL REFERENCES mine.knowledge, cells jsonb NOT NULL DEFAULT '{}', ${STAMPS});
CREATE INDEX ON mine.list_rows (list_id);
CREATE VIEW life.knowledge AS
  SELECT n.id, f.name AS folder, coalesce(nullif(n.title, ''), nullif(left(split_part(btrim(n.body, E' \\n\\t#'), E'\\n', 1), 120), ''), 'No title') AS title,
    CASE WHEN n.kind = 'note' THEN n.body ELSE
      (SELECT '| ' || string_agg(replace(c->>'name', '|', '\\|'), ' | ' ORDER BY o) || ' |' || E'\\n| ' || string_agg('---', ' | ') || ' |' FROM jsonb_array_elements(n.columns) WITH ORDINALITY AS x(c, o))
      || coalesce((SELECT string_agg(E'\\n| ' || (SELECT string_agg(regexp_replace(replace(coalesce(r.cells->>(c->>'id'), ''), '|', '\\|'), '\\s+', ' ', 'g'), ' | ' ORDER BY o) FROM jsonb_array_elements(n.columns) WITH ORDINALITY AS x(c, o)) || ' |', '' ORDER BY r.id) FROM mine.list_rows r WHERE r.list_id = n.id AND r.deleted_at IS NULL), '')
    END AS body, greatest(n.updated_at, (SELECT max(r.updated_at) FROM mine.list_rows r WHERE r.list_id = n.id)) AS updated_at
  FROM mine.knowledge n LEFT JOIN mine.folders f ON f.id = n.folder_id AND f.deleted_at IS NULL WHERE n.deleted_at IS NULL;
`],
};
