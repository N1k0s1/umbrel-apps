import { iso } from './util.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const text = (v, max) => String(v ?? '').trim().slice(0, max) || null;
const LIST = 'Life Store';
const CAN_CHANGE = ['title', 'note', 'due', 'done'];
const same = (a, b) => (a ?? null) === (b ?? null);

/** A day on its own, or a moment with its time zone. */
function dueDate(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v), [, day, time] = s.match(/^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/) || [];
  const d = day && new Date(`${day}T00:00:00Z`);
  if (!d || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== day || (time && !iso(s))) throw bad('That date could not be read.');
  return time ? iso(s) : day;
}

function clean(b) {
  const out = {};
  for (const k of CAN_CHANGE) if (b[k] !== undefined) out[k] = k === 'title' ? text(b.title, 500) : k === 'note' ? text(b.note, 20_000) : k === 'due' ? dueDate(b.due) : b.done === true;
  if ('title' in out && !out.title) throw bad('A reminder needs a title.');
  return out;
}

/**
 * Apple Reminders stays the real list. What the owner does here waits in mine.outbox until a device with access to
 * Reminders (the Mac, in agent/reminders) collects it, makes the change and says what happened. Until then lists show it as if it were made.
 */
export function makeReminders(db, edits, store) {
  /** Every reminder as the owner should see it: what the devices last saw, with waiting changes on top. */
  async function all() {
    const seen = await db.q("SELECT DISTINCT ON (ext_id) ext_id, payload FROM core.raw WHERE source = 'reminders' AND kind = 'reminder' ORDER BY ext_id, fetched_at DESC");
    const links = await db.q(`WITH RECURSIVE who AS (SELECT r.id AS rid, p.id, p.merged_into FROM mine.reminders r JOIN mine.people p ON p.id = r.person_id UNION ALL SELECT w.rid, p.id, p.merged_into FROM who w JOIN mine.people p ON p.id = w.merged_into)
      SELECT r.id, r.ext_id, r.page, p.id AS person_id, p.name AS person_name FROM mine.reminders r LEFT JOIN who w ON w.rid = r.id AND w.merged_into IS NULL LEFT JOIN life.people p ON p.id = w.id`);
    const waiting = await db.q("SELECT reminder_id, op, fields FROM mine.outbox WHERE status = 'waiting' AND deleted_at IS NULL ORDER BY id");
    const byId = new Map(links.map((l) => [l.id, l])), byExt = new Map(links.filter((l) => l.ext_id).map((l) => [l.ext_id, l]));
    const show = (key, p, l, isWaiting = false) => ({ key, title: p.title ?? '', note: p.note ?? null, due: p.due ?? null, done: !!p.done, done_at: p.done_at ?? null, list: p.list ?? null, repeats: !!p.repeats, created: p.created ?? null, waiting: isWaiting, person: l?.person_id ? { id: l.person_id, name: l.person_name } : null, page: l?.page ?? null });
    const out = new Map(seen.filter((r) => !r.payload.deleted).map((r) => [r.ext_id, show(r.ext_id, r.payload, byExt.get(r.ext_id))]));
    for (const w of waiting) {
      const l = byId.get(w.reminder_id), key = l.ext_id || `new-${l.id}`;
      if (w.op === 'create') out.set(key, show(key, w.fields, l, true));
      else if (out.has(key)) Object.assign(out.get(key), w.fields, { waiting: true });
    }
    return out;
  }

  /** Reminders kept somewhere else, such as a Personal OS. They can be read here but not changed, so they have no key. */
  const elsewhere = () => db.q("SELECT DISTINCT ON (lower(title), meta->>'due') title, body AS note, meta->>'due' AS due, coalesce((meta->>'done')::boolean, false) AS done, meta->>'done_at' AS done_at, source FROM life.items WHERE kind = 'reminder' AND source <> 'reminders' AND title IS NOT NULL ORDER BY lower(title), meta->>'due', source")
    .then((rows) => rows.map(({ source, ...r }) => ({ key: null, ...r, list: null, source, repeats: false, created: null, waiting: false, person: null, page: null })));

  async function list({ show, person, now = new Date() } = {}) {
    const ours = [...(await all()).values()], id = (r) => `${r.title.trim().toLowerCase()}|${iso(r.due)}`, had = new Set(ours.map(id)), done = show === 'done';
    const rows = [...ours, ...(person ? [] : (await elsewhere()).filter((r) => !had.has(id(r))))];
    const [days] = await db.q("SELECT life.local_day($1)::text AS today, coalesce((SELECT jsonb_object_agg(d, life.local_day(d::timestamptz)::text) FROM unnest($2::text[]) d), '{}') AS of", [now, [...new Set(rows.filter((r) => r.due?.length > 10).map((r) => iso(r.due)).filter(Boolean))]]);
    for (const r of rows) r.day = r.due && (r.due.length === 10 ? r.due : days.of[iso(r.due)]) || null;
    const when = (r) => +new Date(iso(r.due) || 8.64e15), ticked = (r) => +new Date(r.done_at || Date.now());
    const [mac] = await db.q("SELECT last_try AS seen_at, last_error AS error FROM core.feeds WHERE source = 'reminders' ORDER BY last_try DESC NULLS LAST LIMIT 1");
    return {
      today: days.today, reminders: rows.filter((r) => r.done === done && (!person || r.person?.id === Number(person))).sort((a, b) => (done ? ticked(b) - ticked(a) : when(a) - when(b)) || a.title.localeCompare(b.title)).slice(0, done ? 200 : undefined),
      lists: [...new Set(ours.map((r) => r.list).filter(Boolean))].sort(),
      mac: mac || null,
      problems: await db.q("SELECT o.id, o.status, o.error, o.updated_at AS at, coalesce(o.fields->>'title', o.was->>'title', c.fields->>'title', x.payload->>'title') AS title, o.fields FROM mine.outbox o JOIN mine.reminders r ON r.id = o.reminder_id LEFT JOIN mine.outbox c ON c.reminder_id = r.id AND c.op = 'create' LEFT JOIN LATERAL (SELECT payload FROM core.raw WHERE source = 'reminders' AND kind = 'reminder' AND ext_id = r.ext_id ORDER BY fetched_at DESC LIMIT 1) x ON true WHERE o.status IN ('lost','failed') AND o.deleted_at IS NULL AND o.updated_at > now() - interval '7 days' ORDER BY o.id DESC LIMIT 20"),
    };
  }

  /** How many are for today or already late. */
  const due = async () => { const l = await list(); return l.reminders.filter((r) => r.day && r.day <= l.today).length; };

  async function add(b) {
    const fields = { title: null, note: null, due: null, ...clean({ ...b, done: undefined }), list: text(b.list, 200) || LIST };
    if (!fields.title) throw bad('A reminder needs a title.');
    let page = null;
    if (b.page) {
      let u; try { u = new URL(b.page); } catch { /* refused below */ }
      if (!u || !/^https?:$/.test(u.protocol) || b.page.length > 1000) throw bad('That page address could not be read.');
      page = u.pathname + u.search;
      fields.note = [fields.note, u.href].filter(Boolean).join('\n\n');
    }
    if (b.person && !(await db.q('SELECT 1 FROM mine.people WHERE id = $1 AND deleted_at IS NULL', [b.person])).length) throw bad('No such person.', 404);
    const { id, result } = await edits.edit('Added a reminder', async (w) => {
      if (b.person) w.about(b.person);
      const [r] = await w.q('INSERT INTO mine.reminders (person_id, page) VALUES ($1, $2) RETURNING id', [b.person || null, page]);
      await w.insert('outbox', { reminder_id: r.id, op: 'create', fields });
      return `new-${r.id}`;
    });
    return { id, key: result };
  }

  /** Finds a reminder by Apple's id, or by the name it had while it was waiting to be made. */
  async function find(key) {
    const made = /^new-(\d{1,15})$/.exec(key)?.[1];
    const ext = made && (await db.q('SELECT ext_id FROM mine.reminders WHERE id = $1', [made]))[0]?.ext_id;
    const now = (await all()).get(ext || String(key));
    if (!now) throw bad('That reminder is no longer there.', 404);
    return { now, made: made && Number(made), ext: ext || (made ? null : String(key)) };
  }

  const queue = async (w, r, fields) => {
    const id = r.made || (await w.q('INSERT INTO mine.reminders (ext_id) VALUES ($1) ON CONFLICT (ext_id) DO UPDATE SET updated_at = now() RETURNING id', [r.ext]))[0].id;
    if (r.now.person) w.about(r.now.person.id);
    await w.insert('outbox', { reminder_id: id, op: 'change', fields, was: Object.fromEntries(Object.keys(fields).map((k) => [k, r.now[k]])) });
  };

  async function change(key, patch) {
    const fields = clean(patch || {}), r = await find(key);
    for (const k of Object.keys(fields)) if (same(fields[k], r.now[k])) delete fields[k];
    if (!Object.keys(fields).length) throw bad('Nothing to change.');
    return edits.edit(fields.done ? 'Ticked off a reminder' : fields.done === false ? 'Unticked a reminder' : 'Changed a reminder', (w) => queue(w, r, fields));
  }

  /** Undo for a change to a reminder. Returns null when the change was about something else. */
  async function undo(id) {
    const [h] = await db.q('SELECT label, changes, people, undone_at FROM mine.history WHERE id = $1', [id]);
    const box = h?.changes.find((c) => c.table === 'outbox');
    if (!box) return null;
    if (h.undone_at) throw bad('That was already undone.', 409);
    // Taken out in one step, so a device cannot collect it in between.
    if ((await db.q("UPDATE mine.outbox SET status = 'undone' WHERE id = $1 AND status = 'waiting' AND taken_at IS NULL RETURNING id", [box.id])).length) return edits.undo(id);
    const [o] = await db.q('SELECT o.*, r.ext_id FROM mine.outbox o JOIN mine.reminders r ON r.id = o.reminder_id WHERE o.id = $1', [box.id]);
    if (o.status === 'waiting') throw bad('That is on its way to your Mac. Try again in a minute.', 409);
    if (o.status !== 'done') throw bad('That change was never made.', 409);
    if (o.op === 'create') throw bad('That is already in Apple Reminders. Tick it off, or delete it there.', 409);
    const r = await find(o.ext_id);
    if (Object.keys(o.fields).some((k) => !same(o.fields[k], r.now[k]))) throw bad('That has changed since, so it was left alone.', 409);
    await edits.edit(`Undid: ${h.label}`, async (w) => {
      if (!(await w.q('UPDATE mine.history SET undone_at = now() WHERE id = $1 AND undone_at IS NULL RETURNING id', [id])).length) throw bad('That was already undone.', 409);
      await queue(w, r, o.was);
    });
    return { ok: true, people: h.people };
  }

  /**
   * One round with a device: {device, results?, reminders?, error?}. reminders is everything it can see, and is left out when nothing changed.
   * Returns the changes for it to make. One that is never answered is given out again.
   */
  async function sync(b) {
    const device = text(b.device, 200);
    if (!device) throw bad('device is needed.');
    await store.feedResult('reminders', device, { ok: !b.error, error: b.error, everyMin: 60 });
    for (const r of b.results || []) {
      const status = ['done', 'lost', 'failed'].includes(r.status) ? r.status : 'failed';
      const [o] = await db.q("UPDATE mine.outbox SET status = $2, error = $3, updated_at = now() WHERE id = $1 AND status = 'waiting' RETURNING reminder_id, op", [r.id, status, text(r.error, 500)]);
      if (o?.op !== 'create') continue;
      if (status === 'done' && r.reminder) await db.q('UPDATE mine.reminders SET ext_id = $2, updated_at = now() WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM mine.reminders WHERE ext_id = $2)', [o.reminder_id, r.reminder]);
      else await db.q("UPDATE mine.outbox SET status = 'dropped', updated_at = now() WHERE reminder_id = $1 AND status = 'waiting'", [o.reminder_id]);
    }
    let changed = 0;
    if (Array.isArray(b.reminders)) {
      const here = new Set(b.reminders.map((r) => String(r.id)));
      const gone = (await db.q("SELECT ext_id, area, payload FROM core.raw WHERE source = 'reminders' AND kind = 'reminder' AND account = $1 AND NOT coalesce((payload->>'deleted')::boolean, false)", [device])).filter((r) => !here.has(r.ext_id));
      const record = (id, payload, area) => ({ source: 'reminders', account: device, kind: 'reminder', id, area, payload });
      ({ changed } = await store.putRecords([...b.reminders.map(({ id, ...p }) => record(id, p)), ...gone.map((r) => record(r.ext_id, { ...r.payload, deleted: true }, r.area))]));
    }
    // The oldest change for each reminder, unless another device has just taken it.
    const changes = b.error ? [] : await db.q(`UPDATE mine.outbox o SET device = $1, taken_at = now() FROM mine.reminders r
      WHERE r.id = o.reminder_id AND o.status = 'waiting' AND o.deleted_at IS NULL AND (o.op = 'create' OR r.ext_id IS NOT NULL)
        AND (o.taken_at IS NULL OR o.device = $1 OR o.taken_at < now() - interval '10 minutes')
        AND NOT EXISTS (SELECT 1 FROM mine.outbox e WHERE e.reminder_id = o.reminder_id AND e.id < o.id AND e.status = 'waiting' AND e.deleted_at IS NULL)
      RETURNING o.id, o.op, r.ext_id AS reminder, o.fields, o.was, o.created_at AS at`, [device]);
    return { changed, changes: changes.sort((a, z) => a.id - z.id) };
  }

  return { list, due, add, change, undo, sync };
}
