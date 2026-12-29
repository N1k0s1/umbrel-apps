import { FEATURES } from './features/index.js';

/**
 * Every change the owner makes goes through edit(), which keeps the rows as they were before and after.
 * That is what makes undo possible. Nothing here deletes a row: removing sets deleted_at.
 */
const TABLES = new Set([...FEATURES.flatMap((f) => f.tables || []), 'people', 'identities', 'notes', 'fields', 'relationships', 'matches', 'threads', 'senders', 'outbox', 'rhythms', 'moments', 'guests', 'budgets', 'tx_edits', 'tx_rules', 'accounts', 'learned', 'insights']);
const table = (t) => { if (!TABLES.has(t)) throw new Error(`Unknown table ${t}.`); return `mine.${t}`; };
const column = (c) => { if (!/^[a-z_]+$/.test(c)) throw new Error(`Unknown field ${c}.`); return c; };
const pickKeys = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));
const refuse = (message) => Object.assign(new Error(message), { status: 409 });

export function makeEdits(db) {
  let changes = 0; // goes up with every change, so anything remembered can tell that it is out of date
  async function inTransaction(fn) {
    const c = await db.pool.connect();
    try { await c.query('BEGIN'); const out = await fn(c); await c.query('COMMIT'); changes++; return out; } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }
  const readRow = async (c, t, id) => (await c.query(`SELECT to_jsonb(x) AS row FROM ${table(t)} x WHERE id = $1 FOR UPDATE`, [id])).rows[0]?.row;
  /** Values go through jsonb_populate_record so arrays, dates and nulls come back as the types they were. */
  const write = (c, t, id, values) => {
    const cols = Object.keys(values).map(column);
    return c.query(`UPDATE ${table(t)} x SET ${cols.map((k) => `${k} = n.${k}`).join(', ')}, updated_at = now() FROM jsonb_populate_record(NULL::${table(t)}, $2::jsonb) n WHERE x.id = $1`, [id, JSON.stringify(values)]);
  };

  /** fn(w) makes the changes with w.insert, w.update and w.remove, and names who it is about with w.about(personId). */
  const edit = (label, fn) => inTransaction(async (c) => {
    const changes = [], people = new Set();
    const w = {
      q: (text, values) => c.query(text, values).then((r) => r.rows),
      about: (...ids) => ids.forEach((id) => people.add(Number(id))),
      async insert(t, values) {
        const cols = Object.keys(values).map(column);
        const { rows: [{ row }] } = await c.query(`INSERT INTO ${table(t)} AS x (${cols.join(', ')}) SELECT ${cols.join(', ')} FROM jsonb_populate_record(NULL::${table(t)}, $1::jsonb) RETURNING to_jsonb(x) AS row`, [JSON.stringify(values)]);
        changes.push({ table: t, id: row.id, before: null, after: { deleted_at: null } });
        return row.id;
      },
      async update(t, id, values) {
        const before = await readRow(c, t, id);
        if (!before) throw Object.assign(new Error('That is no longer there.'), { status: 404 });
        await write(c, t, id, values);
        const after = await readRow(c, t, id), keys = Object.keys(values);
        changes.push({ table: t, id: Number(id), before: pickKeys(before, keys), after: pickKeys(after, keys) });
      },
      remove: (t, id) => w.update(t, id, { deleted_at: new Date().toISOString() }),
    };
    const result = await fn(w);
    const { rows: [h] } = await c.query('INSERT INTO mine.history (label, people, changes) VALUES ($1, $2, $3) RETURNING id', [label, [...people], JSON.stringify(changes)]);
    return { id: h.id, result };
  });

  const undo = (id) => inTransaction(async (c) => {
    const h = (await c.query('SELECT * FROM mine.history WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!h) throw Object.assign(new Error('No such change.'), { status: 404 });
    if (h.undone_at) throw refuse('That was already undone.');
    for (const ch of h.changes.toReversed()) {
      const now = await readRow(c, ch.table, ch.id);
      if (!now || JSON.stringify(pickKeys(now, Object.keys(ch.after))) !== JSON.stringify(ch.after)) throw refuse('That has changed since, so undo the later change first.');
      await write(c, ch.table, ch.id, ch.before || { deleted_at: new Date().toISOString() });
    }
    await c.query('UPDATE mine.history SET undone_at = now() WHERE id = $1', [id]);
    return { ok: true, people: h.people };
  });

  const history = ({ person, limit = 50 } = {}) => db.q('SELECT id, at, label, people, undone_at FROM mine.history WHERE ($1::bigint IS NULL OR people @> ARRAY[$1::bigint]) ORDER BY id DESC LIMIT $2', [person ?? null, limit]);

  return { edit, undo, history, changes: () => changes, touched: () => { changes++; } };
}
