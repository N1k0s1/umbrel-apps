import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server.js';
import { forPerson, search } from '../src/features/knowledge.js';
import { setup } from './helper.js';

let t, app, base, cookie, n = 0;
before(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; cookie = (await post('/api/login', { password: 'setup-password' })).headers.get('set-cookie').split(';')[0]; });
after(async () => { await app.close(); await t.done(); });
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const get = async (path, status = 200) => { const r = await fetch(`${base}/api/${path}`, { headers: { cookie } }); assert.equal(r.status, status, path); return r.json(); };
const send = async (path, body, status = 200) => { const r = await post('/api/' + path, body, { cookie }); const j = await r.json(); assert.equal(r.status, status, JSON.stringify(j)); return j; };
const view = async (id) => (await t.db.reader.query('SELECT folder, title, body, updated_at FROM life.knowledge WHERE id = $1', [id])).rows[0];
const changes = async () => (await t.db.q('SELECT count(*) AS n FROM mine.history'))[0].n;
const note = async (title, body, more = {}) => send('knowledge/save', { uid: `u${++n}`, title, body, rev: '', pen: `p${n}`, ...more });
/** The parts of the page that need no browser. */
const pure = () => import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(new URL('../src/ui/knowledge.js', import.meta.url), 'utf8').replace(/^import .*$/gm, ''))}`);
const titles = async (q = '') => (await get('knowledge' + q)).notes.map((x) => x.title);

test('it starts empty, and needs signing in', async () => {
  assert.equal((await fetch(base + '/api/knowledge')).status, 401);
  const k = await get('knowledge'); assert.deepEqual([k.folders, k.notes, k.deleted, k.apple], [[], [], 0, 0]);
  assert.equal((await fetch(base + '/knowledge')).status, 200); await get('knowledge/note?id=99', 404);
});

test('a note is made by its first words, once, and saves itself in one change', async () => {
  const start = await changes(), a = await note('', 'Rope'), again = await send('knowledge/save', { uid: `u${n}`, title: '', body: 'Rope and', rev: '', pen: `p${n}` });
  assert.ok(a.made && again.made, 'undo would take the note away'); assert.equal(again.key, a.key, 'an answer that got lost does not make a second note'); assert.equal(await changes(), start + 1);
  const b = await send('knowledge/save', { id: a.key, title: 'Boat', body: 'Rope and tape', rev: again.rev, pen: 'x' });
  assert.equal(await changes(), start + 1); assert.deepEqual([(await get(`knowledge/note?id=${a.key}`)).body, (await view(a.key)).title], ['Rope and tape', 'Boat']);
  const c = await send('knowledge/save', { id: a.key, title: 'Boat', body: 'Other', rev: 'old', pen: 'y' }); assert.deepEqual([c.clash, c.body, c.rev], [true, 'Rope and tape', b.rev]);
  await t.db.q("UPDATE mine.history SET at = at - interval '11 minutes'");
  const later = await send('knowledge/save', { id: a.key, title: 'Boat', body: 'Rope, tape, paint', rev: b.rev, pen: 'x' }); assert.equal(await changes(), start + 2); assert.ok(!later.made);
  await send('undo', { id: later.id }); assert.equal((await get(`knowledge/note?id=${a.key}`)).body, 'Rope and tape');
  assert.equal((await send('knowledge/save', { id: a.key, title: 'Boat', body: 'Rope and tape', rev: b.rev })).id, null);
  await send('knowledge/save', { id: 9999, title: '', body: 'x', rev: '' }, 404); await send('knowledge/save', { uid: 'big', title: '', body: 'x'.repeat(200_001), rev: '' }, 400);
  assert.equal((await send('knowledge/save', { uid: 'none', title: ' ', body: '\n', rev: '' })).key, null, 'nothing is made from nothing');
});

test('folders hold notes, and removing one keeps what was in it', async () => {
  const { key } = await send('knowledge/folder', { name: ' Sailing ' }), a = await note('Knots', 'Bowline', { folder: key });
  await send('knowledge/folder', { name: 'sailing' }, 409); await send('knowledge/folder', { name: ' ' }, 400);
  let k = await get('knowledge'); assert.deepEqual(k.folders.map((f) => [f.id, f.name, f.notes]), [[key, 'Sailing', 1]]); assert.equal((await view(a.key)).folder, 'Sailing');
  await send('knowledge/folder', { id: key, name: 'Boats' }); const { id } = await send('knowledge/folder', { id: key, remove: true });
  k = await get('knowledge'); assert.deepEqual(k.folders, []); assert.equal(k.notes.find((x) => x.id === a.key).folder, null); assert.equal((await view(a.key)).folder, null);
  await send('undo', { id }); assert.deepEqual([(await get('knowledge')).folders[0].name, (await view(a.key)).folder], ['Boats', 'Boats']);
  const moved = await send('knowledge/change', { id: a.key, folder: null }); assert.equal((await view(a.key)).folder, null); await send('undo', { id: moved.id });
  await send('knowledge/change', { id: a.key, folder: 9999 }, 404); await send('knowledge/change', { id: a.key }, 400);
});

test('pinned notes come first, and deleted ones can come back', async () => {
  const a = await note('First', 'one'), b = await note('Second', 'two'); await send('knowledge/change', { id: a.key, pinned: true });
  assert.equal((await titles())[0], 'First');
  const { id } = await send('knowledge/remove', { id: b.key }); assert.ok(!(await titles()).includes('Second')); assert.equal(await view(b.key), undefined);
  const gone = await get('knowledge?show=deleted'); assert.deepEqual(gone.notes.map((x) => x.title), ['Second']); assert.equal(gone.deleted, 1); assert.ok((await get(`knowledge/note?id=${b.key}`)).deleted_at);
  await send('knowledge/save', { id: b.key, title: 'Second', body: 'changed', rev: b.rev, pen: 'z' }, 409);
  await send('undo', { id }); assert.ok((await titles()).includes('Second'));
  await send('knowledge/remove', { id: b.key }); await send('knowledge/restore', { id: b.key }); assert.ok((await titles()).includes('Second'));
  const made = await send('knowledge/save', { uid: 'undo-me', title: 'Undone', body: 'x', rev: '' }); await send('undo', { id: made.id }); assert.ok(!(await titles()).includes('Undone'));
});

test('a list has columns and rows, and reads as a table', async () => {
  await send('knowledge/list', { title: '', columns: ['A'] }, 400); await send('knowledge/list', { title: 'X', columns: [] }, 400);
  const { key } = await send('knowledge/list', { title: 'Gear', columns: ['Item', ' Size ', 'Item'] }); let l = await get(`knowledge/note?id=${key}`);
  assert.deepEqual([l.kind, l.columns.map((c) => c.name)], ['list', ['Item', 'Size']]); const [item, size] = l.columns.map((c) => c.id);
  const start = await changes(), r1 = await send('knowledge/row', { list: key, cells: { [item]: 'Rope | thin', [size]: '10 m', bogus: 'x' } }); await send('knowledge/row', { list: key, cells: { [item]: 'Tape\nblue' } });
  await send('knowledge/row', { id: r1.key, cells: { [size]: '12 m' } }); await send('knowledge/row', { id: r1.key, cells: { [size]: '15 m' } }); assert.equal(await changes(), start + 4);
  l = await get(`knowledge/note?id=${key}`); assert.deepEqual(l.rows.map((r) => r.cells), [{ [item]: 'Rope | thin', [size]: '15 m' }, { [item]: 'Tape\nblue' }]);
  const table = '| Item | Size |\n| --- | --- |\n| Rope \\| thin | 15 m |\n| Tape blue |  |'; assert.equal((await view(key)).body, table); assert.equal((await pure()).asMarkdown(l), `# Gear\n\n${table}\n`, 'the page writes it out the same way');
  await send('knowledge/change', { id: key, columns: [{ id: size, name: 'Length' }, { id: item, name: 'Item' }, { name: 'Got it' }] }); l = await get(`knowledge/note?id=${key}`); assert.deepEqual([l.columns.map((c) => c.name), l.columns[0].id, l.rows[0].cells[size]], [['Length', 'Item', 'Got it'], size, '15 m'], 'renaming and moving keeps what is in them');
  await send('knowledge/change', { id: key, columns: [] }, 400); await send('knowledge/change', { id: key, sort: item }); assert.equal((await get(`knowledge/note?id=${key}`)).sort, item); await send('knowledge/change', { id: key, sort: `-${item}` }); await send('knowledge/change', { id: key, sort: 'nope' }, 400);
  const { id } = await send('knowledge/row', { id: r1.key, remove: true }); assert.equal((await get(`knowledge/note?id=${key}`)).rows.length, 1); await send('undo', { id }); assert.equal((await get(`knowledge/note?id=${key}`)).rows.length, 2);
  await send('knowledge/row', { id: 9999, cells: {} }, 404); await send('knowledge/row', { list: 9999, cells: {} }, 404);
});

test('notes and lists are both found by words', async () => {
  await note('Harbour rules', 'Keep **left** near the jetty'); const { key } = await send('knowledge/list', { title: 'Paint', columns: ['Colour'] }); const [c] = (await get(`knowledge/note?id=${key}`)).columns; await send('knowledge/row', { list: key, cells: { [c.id]: 'Turquoise' } });
  assert.deepEqual((await search(t.db, 'jet')).map((x) => [x.title, x.folder]), [['Harbour rules', null]]); assert.match((await search(t.db, 'left'))[0].snippet, /\*\*left\*\*/);
  assert.equal((await search(t.db, 'turquoise'))[0].id, key); assert.equal((await search(t.db, 'harbour'))[0].title, 'Harbour rules'); assert.deepEqual(await search(t.db, ' '), []);
  assert.deepEqual((await get('knowledge?q=turquoise')).notes.map((x) => x.title), ['Paint']);
  assert.deepEqual(await forPerson(t.db, 1), []);
});

test('an Apple Note can be copied in, and stays where it is', async () => {
  await t.store.putRecords([{ source: 'apple-notes', account: 'mac', kind: 'note', id: 'a1', payload: { title: 'Packing', text: 'Packing\nsocks\nhat', folder: 'Notes', modified: '2026-10-01T00:00:00Z' } }, { source: 'documents', account: 'mac', kind: 'note', id: 'a2', payload: { title: 'Packing report', text: 'no' } }]);
  assert.equal((await get('knowledge')).apple, 1);
  const { notes: [a] } = await get('knowledge/apple?q=sock'); assert.deepEqual([a.title, a.folder, a.copied], ['Packing', 'Notes', null]);
  const whole = await get(`knowledge/apple/note?ref=${a.ref}`); assert.deepEqual([whole.title, whole.body, whole.folder], ['Packing', 'socks\nhat', 'Notes']); await get('knowledge/apple/note?ref=99999', 404);
  const { key, id } = await send('knowledge/apple', { ref: a.ref }); assert.deepEqual([(await view(key)).title, (await view(key)).body], ['Packing', 'socks\nhat']); assert.equal((await get('knowledge/apple')).notes[0].copied, key);
  await send('undo', { id }); assert.equal((await get('knowledge/apple')).notes[0].copied, null); await send('knowledge/apple', { ref: 99999 }, 404);
});

test('Markdown becomes a safe tree', async () => {
  const { parse, inline, sorted, tickLine, carryOn } = await pure();
  assert.deepEqual(parse('# One\n\nTwo\nthree'), [['h2', {}, 'One'], ['p', {}, 'Two', ['br', {}], 'three']]);
  assert.deepEqual(inline('a **b** `**c**` *d* 2*3*4 snake_case_name'), ['a ', ['strong', {}, 'b'], ' ', ['code', {}, '**c**'], ' ', ['em', {}, 'd'], ' 2*3*4 snake_case_name']);
  assert.deepEqual(parse('- a\n  - b\n- c\n\n3. d'), [['ul', {}, ['li', {}, 'a', ['ul', {}, ['li', {}, 'b']]], ['li', {}, 'c']], ['ol', { start: 3 }, ['li', {}, 'd']]]);
  assert.deepEqual(parse('x\n- [ ] milk\n- [x] eggs'), [['p', {}, 'x'], ['ul', {}, ['li', { task: 1, on: false }, 'milk'], ['li', { task: 2, on: true }, 'eggs']]]);
  assert.deepEqual(parse('```js\n# no <b>\n```\n> q\n\n---'), [['pre', {}, ['code', {}, '# no <b>']], ['blockquote', {}, ['p', {}, 'q']], ['hr', {}]]);
  assert.deepEqual(parse('```\nnever closed'), [['pre', {}, ['code', {}, 'never closed']]]); assert.deepEqual(parse('<script>alert(1)</script>'), [['p', {}, '<script>alert(1)</script>']]);
  const href = (s) => inline(s).find((x) => x[0] === 'a')?.[1].href;
  assert.deepEqual(['[a](https://example.com/x)', '[a](mailto:a@example.com)', '[a](/people/3?tab=email)', 'see https://example.com/a_b_c.', '[a](https://example.com/x_(y))'].map(href), ['https://example.com/x', 'mailto:a@example.com', '/people/3?tab=email', 'https://example.com/a_b_c', 'https://example.com/x_(y)']);
  for (const s of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', '\\\\evil', 'vbscript:x', 'java\tscript:x', 'file:///etc', 'https:evil']) assert.equal(href(`[a](${s})`), undefined, s);
  assert.equal(tickLine('- [ ] a\n- [x] b', 0), '- [x] a\n- [x] b'); assert.equal(tickLine('- [ ] a\n  * [x] b', 1), '- [ ] a\n  * [ ] b'); assert.equal(tickLine('plain', 0), 'plain');
  const rows = ['10', '9', '', 'b', 'A'].map((v, id) => ({ id, cells: { c: v } })); assert.deepEqual(sorted(rows, 'c').map((r) => r.cells.c), ['9', '10', 'A', 'b', '']); assert.deepEqual(sorted(rows, '-c').map((r) => r.cells.c), ['b', 'A', '10', '9', '']); assert.equal(sorted(rows, null), rows);
  assert.deepEqual(['- a', '  - [x] a', '9. a', '- ', 'a'].map(carryOn), ['\n- ', '\n  - [ ] ', '\n10. ', '', null]);
  const long = '*'.repeat(20000) + '['.repeat(20000), from = Date.now(); parse(long); assert.ok(Date.now() - from < 2000, 'odd text does not hang the page');
});
