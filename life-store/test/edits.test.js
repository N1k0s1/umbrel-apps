import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import { setup } from './helper.js';

let t, edits;
before(async () => { t = await setup(); edits = makeEdits(t.db); });
after(() => t.done());
const person = (id) => t.db.q('SELECT name, tags, deleted_at FROM mine.people WHERE id = $1', [id]).then((r) => r[0]);
const add = (name) => edits.edit('Added', async (w) => { const id = await w.insert('people', { name }); w.about(id); return id; });

test('an edit is saved with what it was before, and can be undone', async () => {
  const { result: id } = await add('Ada Test');
  const e = await edits.edit('Renamed', async (w) => { w.about(id); await w.update('people', id, { name: 'Ada Example', tags: ['sailing'] }); });
  assert.deepEqual([(await person(id)).name, (await person(id)).tags], ['Ada Example', ['sailing']]);
  await edits.undo(e.id);
  assert.deepEqual([(await person(id)).name, (await person(id)).tags], ['Ada Test', []]);
});

test('undoing an addition removes it without destroying it', async () => {
  const { id: change, result: id } = await add('Short Lived');
  await edits.undo(change);
  assert.ok((await person(id)).deleted_at);
});

test('an undo that would trample a later edit is refused', async () => {
  const { result: id } = await add('One');
  const first = await edits.edit('Renamed', (w) => w.update('people', id, { name: 'Two' }));
  await edits.edit('Renamed', (w) => w.update('people', id, { name: 'Three' }));
  await assert.rejects(edits.undo(first.id), /changed since/);
  assert.equal((await person(id)).name, 'Three');
});

test('undoing twice is refused', async () => {
  const { id } = await add('Twice');
  await edits.undo(id);
  await assert.rejects(edits.undo(id), /already undone/);
});

test('if any part of an edit fails, none of it is kept', async () => {
  const { result: id } = await add('Whole');
  await assert.rejects(edits.edit('Bad', async (w) => { await w.update('people', id, { name: 'Half' }); await w.update('people', id, { nonsense: 1 }); }), /nonsense/);
  assert.equal((await person(id)).name, 'Whole');
});

test('history lists changes to one person, newest first', async () => {
  const { result: id } = await add('Listed');
  await edits.edit('Renamed', async (w) => { w.about(id); await w.update('people', id, { name: 'Listed Again' }); });
  assert.deepEqual((await edits.history({ person: id })).map((h) => h.label), ['Renamed', 'Added']);
});

test('a rebuild of the collected data leaves edits alone', async () => {
  const { result: id } = await add('Survivor');
  await t.store.putRecords([{ source: 'x', kind: 'note', id: 1, payload: { title: 'n', text: 't' } }]);
  await t.store.rebuild();
  assert.equal((await person(id)).name, 'Survivor');
});

test('the read-only role cannot reach the edit tables', async () => {
  await assert.rejects(t.queries.sql('SELECT * FROM mine.people'), /permission denied/);
});
