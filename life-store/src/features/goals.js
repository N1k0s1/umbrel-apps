import { realDay } from './journal.js';
import { atMost, cleanRepeat, historyOf, hit, nightsOf } from './training.js';

/** What the owner is aiming for. A goal can have a number to reach, and a day to reach it by. Neither is needed. It can also repeat, and count itself: see training.js. */
const SQL = `
CREATE TABLE mine.goals (
  id bigserial PRIMARY KEY, title text NOT NULL, area text, why text, due date, now numeric NOT NULL DEFAULT 0, target numeric, done_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE VIEW life.goals AS SELECT id, title, area, why, due, now, target, done_at, created_at FROM mine.goals WHERE deleted_at IS NULL;`;

/** A day that is not over can already be reached, or already be too much, but not missed. */
const soFar = (g, value) => { const yes = hit(g, value); return atMost(g) ? (yes === false ? false : null) : yes || null; };

/** Open ones first, then the ones that repeat, then soonest first. The ones that repeat say how each day or week went, with null for one nothing is known about. */
export async function goalsOf(db, area = null) {
  const goals = await db.q("SELECT id, title, area, why, due::text AS due, now::float AS now, target::float AS target, done_at, every, counts FROM life.goals WHERE $1::text IS NULL OR area = $1 ORDER BY done_at DESC NULLS FIRST, array_position(ARRAY['day', 'week'], every), due NULLS LAST, id", [area]), past = await historyOf(db, goals);
  return goals.map((g) => ({ ...g, ...(g.every && { at_most: atMost(g), met: hit(g, g.now), past: (past.get(g.id) || []).map((p) => ({ first: p.first, value: p.value, hit: p.over ? hit(g, p.value) : soFar(g, p.value), over: p.over })) }) }));
}

function make({ db, api, edits, people, need, bad }) {
  const repeats = async (id) => (await db.q('SELECT 1 FROM mine.goals WHERE id = $1 AND every IS NOT NULL AND counts IS NULL AND deleted_at IS NULL', [need(id)])).length > 0;
  const text = (v, max) => String(v ?? '').replaceAll('\u0000', '').toWellFormed().trim().slice(0, max) || null;
  const count = (v) => { if (v === null || v === '') return null; const n = Number(v); if (!(n > 0 && n < 1e12)) throw bad('The number to reach has to be more than nought.'); return n; };
  const here = async (w, id) => { const [g] = await w.q('SELECT * FROM mine.goals WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [need(id)]); if (!g) throw bad('That goal is no longer there.', 404); return g; };
  async function save(b) {
    const values = {};
    for (const [k, clean] of [['title', (v) => text(v, 300)], ['area', (v) => text(v, 40)], ['why', (v) => text(v, 5000)], ['due', (v) => (v ? realDay(v) : null)], ['target', count]]) if (b[k] !== undefined) values[k] = clean(b[k]);
    if ((!b.id || 'title' in values) && !values.title) throw bad('Give the goal a name.');
    const { id, result } = await edits.edit(b.id ? 'Changed a goal' : 'Added a goal', async (w) => { const g = b.id && await here(w, b.id), all = { ...values, ...cleanRepeat(b, g || {}, bad) }; if (!g) return w.insert('goals', all); await w.update('goals', g.id, all); return g.id; });
    return { id, goal: Number(result) };
  }
  const change = (label, b, values) => edits.edit(label, async (w) => { const g = await here(w, b.id); await w.update('goals', g.id, values(g)); }).then(({ id }) => ({ id }));
  return { api: {
    'GET /api/goals': async () => ({ goals: await goalsOf(db), areas: await people.areaNames(), nights: await nightsOf(db) }),
    'POST /api/goals/save': save,
    'POST /api/goals/step': async (b) => { const by = Number(b.by); if (!Number.isFinite(by)) throw bad('Say how much to add.'); if (by > 0 && await repeats(b.id)) return api['POST /api/goals/tick']({ id: b.id }); return change('Moved a goal along', b, (g) => { if (g.counts) throw bad('That goal counts itself. Log a session instead.'); return { now: Math.max(0, Number(g.now) + by) }; }); },
    'POST /api/goals/done': (b) => change(b.done ? 'Reached a goal' : 'Opened a goal again', b, () => ({ done_at: b.done ? new Date().toISOString() : null })),
    'POST /api/goals/remove': (b) => change('Removed a goal', b, () => ({ deleted_at: new Date().toISOString() })),
  } };
}
export default { name: 'goals', pages: ['/goals'], tables: ['goals'], migrations: [SQL], make };
