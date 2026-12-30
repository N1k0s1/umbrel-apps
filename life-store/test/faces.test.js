import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, admin, ingest;
beforeEach(async () => {
  t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`;
  admin = await app.auth.create('admin', 'test'); ingest = await app.auth.create('ingest', 'test');
});
afterEach(async () => { await app.close(); await t.done(); });

const send = (path, body, token = admin) => fetch(base + path, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });
const ok = async (path, body, token) => { const r = await send(path, body, token), j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); return j; };
const no = async (status, words, path, body, token) => { const r = await send(path, body, token); assert.equal(r.status, status); assert.match((await r.json()).error, words); };
/** Not real pictures: the first bytes of one, and then something to tell them apart. */
const jpeg = (word) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(word)]), b64 = (word) => jpeg(word).toString('base64');
const person = (name) => ok('/api/people/add', { name }).then((r) => r.id);
const add = (id, word) => ok('/api/faces/add', { person: id, data: b64(word) });
const who = () => ok('/api/faces/who');
const seen = async (id) => { const of = (await who())[id]; if (!of) return null; const r = await send(`/api/face?of=${of}`); assert.equal(r.status, 200); return Buffer.from(await r.arrayBuffer()).subarray(4).toString(); };
const undo = (id) => ok('/api/undo', { id });
const group = (id, photos, o = {}) => ({ id, photos, first: '2026-01-02', last: '2026-12-03', key: `${id}-k1`, crop: b64(id), anchors: [`${'ab'.repeat(8)}/${id.length}`], ...o });
const sync = (groups, moved) => ok('/ingest/v1/faces', { groups, moved }, ingest);
const list = async () => (await ok('/api/faces')).groups;
const idOf = async (photos) => (await list()).find((g) => g.photos === photos).id;

test('a picture added by hand is shown, a newer one replaces it, and both can be undone', async () => {
  const ann = await person('Ann Example'); assert.deepEqual(await who(), {});
  const first = await add(ann, 'one'); assert.equal(await seen(ann), 'one');
  const second = await add(ann, 'two'); assert.equal(await seen(ann), 'two');
  await undo(second.id); assert.equal(await seen(ann), 'one');
  await undo(first.id); assert.equal(await seen(ann), null);
});

test('a picture can be taken off', async () => {
  const ann = await person('Ann Example'); await add(ann, 'one');
  const { id } = await ok('/api/faces/remove', { person: ann }); assert.equal(await seen(ann), null);
  await no(400, /no picture/, '/api/faces/remove', { person: ann });
  await undo(id); assert.equal(await seen(ann), 'one');
});

test('only pictures are taken, whatever they are called, and only for someone who is there', async () => {
  const ann = await person('Ann Example');
  await no(400, /JPEG/, '/api/faces/add', { person: ann, data: Buffer.from('<svg onload=alert(1)>').toString('base64') });
  await no(400, /JPEG/, '/api/faces/add', { person: ann, data: Buffer.from('%PDF-1.7').toString('base64') });
  await no(400, /JPEG/, '/api/faces/add', { person: ann });
  await no(404, /Nobody/, '/api/faces/add', { person: 999, data: b64('x') });
  await no(413, /large/i, '/api/faces/add', { person: ann, data: 'A'.repeat(1_100_000) });
});

test('a picture needs a sign-in, and is sent so that a browser can only show it', async () => {
  const ann = await person('Ann Example'); await add(ann, 'one'); const of = (await who())[ann];
  assert.equal((await send(`/api/face?of=${of}`, null, null)).status, 401); assert.equal((await send(`/api/face?of=${of}`, null, ingest)).status, 401);
  const h = (await send(`/api/face?of=${of}`)).headers;
  assert.deepEqual([h.get('content-type'), h.get('x-content-type-options'), h.get('cache-control')], ['image/jpeg', 'nosniff', 'private, max-age=31536000, immutable']); assert.match(h.get('content-security-policy'), /default-src 'none'/);
  for (const bad of ['p999', 'g999-x', 'x', "p1'", '']) assert.equal((await send(`/api/face?of=${encodeURIComponent(bad)}`)).status, 404);
});

test('faces from Umbrel wait in a list, most seen first, until someone says who they are', async () => {
  await sync([group('a', 5), group('bb', 40)]); assert.deepEqual(await who(), {});
  const [b, a] = await list(); assert.deepEqual([b.photos, a.photos, b.first, b.last, b.person, b.never, b.lost], [40, 5, '2026-01-02', '2026-12-03', null, false, false]);
  const ann = await person('Ann Example'), { id } = await ok('/api/faces/link', { group: b.id, person: ann });
  assert.equal(await seen(ann), 'bb'); assert.deepEqual((await list())[0].person, { id: ann, name: 'Ann Example' });
  assert.deepEqual(await ok(`/api/faces/person?id=${ann}`), { photos: 40, first: '2026-01-02', last: '2026-12-03', own: false, linked: 1 });
  await undo(id); assert.equal(await seen(ann), null); assert.equal((await list())[0].person, null);
});

test('several faces can be one person: the one seen most is shown, unless another was picked', async () => {
  await sync([group('a', 5), group('bb', 40)]); const ann = await person('Ann Example'), a = await idOf(5), b = await idOf(40);
  await ok('/api/faces/link', { group: a, person: ann }); await ok('/api/faces/link', { group: b, person: ann });
  assert.equal(await seen(ann), 'bb'); assert.equal((await ok(`/api/faces/person?id=${ann}`)).photos, 45);
  await ok('/api/faces/link', { group: a, person: ann, main: true }); assert.equal(await seen(ann), 'a');
  await ok('/api/faces/link', { group: b, person: ann, main: true }); assert.equal(await seen(ann), 'bb');
});

test('a face belongs to one person, so naming it again moves it', async () => {
  await sync([group('a', 5)]); const [ann, bo] = [await person('Ann Example'), await person('Bo Example')], a = await idOf(5);
  const first = await ok('/api/faces/link', { group: a, person: ann }), { id } = await ok('/api/faces/link', { group: a, person: bo });
  assert.deepEqual([await seen(ann), await seen(bo)], [null, 'a']); await no(409, /later change first/, '/api/undo', { id: first.id });
  await undo(id); assert.deepEqual([await seen(ann), await seen(bo)], ['a', null]);
});

test('a picture added by hand beats one from Umbrel, until the Umbrel one is picked for them', async () => {
  await sync([group('a', 5)]); const ann = await person('Ann Example'), a = await idOf(5);
  await add(ann, 'mine'); await ok('/api/faces/link', { group: a, person: ann }); assert.equal(await seen(ann), 'mine');
  const { id } = await ok('/api/faces/link', { group: a, person: ann, main: true }); assert.equal(await seen(ann), 'a');
  await undo(id); assert.equal(await seen(ann), 'mine');
  await ok('/api/faces/remove', { person: ann }); assert.equal(await seen(ann), 'a');
  await ok('/api/faces/remove', { person: ann }); assert.equal(await seen(ann), null); assert.equal((await list())[0].person, null);
});

test('a face can be left out for good, and brought back', async () => {
  await sync([group('a', 5)]); const a = await idOf(5);
  const { id } = await ok('/api/faces/never', { group: a }); assert.equal((await list())[0].never, true);
  await sync([group('a', 6)]); assert.equal((await list())[0].never, true);
  await undo(id); assert.equal((await list())[0].never, false);
  await ok('/api/faces/never', { group: a }); await ok('/api/faces/unlink', { group: a }); assert.equal((await list())[0].never, false);
  await no(400, /not matched/, '/api/faces/unlink', { group: a }); await no(404, /no longer there/, '/api/faces/never', { group: 999 });
});

test('merging two people keeps both their faces, and the picture of the one kept', async () => {
  await sync([group('a', 5), group('bb', 40)]); const [ann, annie] = [await person('Ann Example'), await person('Annie Example')];
  await ok('/api/faces/link', { group: await idOf(5), person: ann }); await ok('/api/faces/link', { group: await idOf(40), person: annie });
  const { id } = await ok('/api/people/merge', { keep: ann, other: annie });
  assert.equal(await seen(ann), 'bb'); assert.equal((await ok(`/api/faces/person?id=${ann}`)).linked, 2); assert.deepEqual(Object.keys(await who()), [String(ann)]);
  await undo(id); assert.deepEqual([await seen(ann), await seen(annie)], ['a', 'bb']);
  await add(ann, 'kept'); await add(annie, 'other'); await ok('/api/people/merge', { keep: ann, other: annie }); assert.equal(await seen(ann), 'kept');
});

test('merging into someone without a picture brings the picture along', async () => {
  const [ann, annie] = [await person('Ann Example'), await person('Annie Example')]; await add(annie, 'other');
  await ok('/api/people/merge', { keep: ann, other: annie }); assert.equal(await seen(ann), 'other');
});

test('the same faces sent twice change nothing, and a crop is only needed when it is new', async () => {
  await sync([group('a', 5)]); const ann = await person('Ann Example'), a = await idOf(5); await ok('/api/faces/link', { group: a, person: ann }); const before = await who();
  await sync([group('a', 5)]); assert.deepEqual(await who(), before);
  await sync([group('a', 9, { crop: undefined, key: 'later' })]); assert.deepEqual(await who(), before); assert.equal((await list())[0].photos, 9);
  assert.deepEqual((await ok('/ingest/v1/faces/known', {}, ingest)).groups, [{ id: 'a', key: 'a-k1', anchors: group('a').anchors }]);
  await sync([group('a', 9, { crop: b64('new'), key: 'later' })]); assert.notDeepEqual(await who(), before); assert.equal(await seen(ann), 'new');
});

test('a face without a picture yet is not asked about', async () => {
  await sync([group('a', 5, { crop: undefined })]); assert.deepEqual(await list(), []);
  await sync([group('a', 5)]); assert.equal((await list()).length, 1);
});

test('when Umbrel joins a person into another, the match follows', async () => {
  await sync([group('a', 5), group('bb', 40)]); const ann = await person('Ann Example'); await ok('/api/faces/link', { group: await idOf(5), person: ann });
  await sync([group('bb', 45)], { a: 'bb' });
  const groups = await list(); assert.deepEqual(groups.map((g) => [g.photos, g.person?.id, g.lost]), [[45, ann, false]]); assert.equal(await seen(ann), 'bb');
  await sync([group('bb', 46)], { a: 'bb' }); assert.deepEqual((await list()).map((g) => [g.photos, g.person?.id]), [[46, ann]]);
});

test('when Umbrel gives a person a new id, the match follows', async () => {
  await sync([group('a', 5)]); const ann = await person('Ann Example'); await ok('/api/faces/link', { group: await idOf(5), person: ann });
  await sync([group('new', 5)], { a: 'new' }); assert.deepEqual((await list()).map((g) => [g.person?.id, g.lost]), [[ann, false]]); assert.equal(await seen(ann), 'new');
});

test('a face that joined one already matched to someone else, or was left out, is not guessed at', async () => {
  await sync([group('a', 5), group('bb', 40), group('ccc', 7)]); const [ann, bo, cy] = [await person('Ann Example'), await person('Bo Example'), await person('Cy Example')];
  await ok('/api/faces/link', { group: await idOf(5), person: ann }); await ok('/api/faces/link', { group: await idOf(40), person: bo }); await ok('/api/faces/link', { group: await idOf(7), person: cy });
  await sync([group('bb', 45)], { a: 'bb' });
  assert.deepEqual([await seen(ann), await seen(bo), await seen(cy)], ['a', 'bb', 'ccc'], 'the old pictures stay');
  assert.deepEqual((await list()).filter((g) => g.lost).map((g) => g.person.name).sort(), ['Ann Example', 'Cy Example']);
});

test('a stranger Umbrel no longer has is not kept', async () => {
  await sync([group('a', 5), group('bb', 40)]); await sync([group('bb', 40)]);
  assert.deepEqual((await t.db.q('SELECT umbrel_id FROM core.face_groups')).map((r) => r.umbrel_id), ['bb']);
});

test('what is sent in is checked, needs an ingest token, and shows as a source', async () => {
  await no(401, /ingest token/, '/ingest/v1/faces', { groups: [] }, admin);
  for (const g of [{ ...group('a', 5), id: 'a b' }, { ...group('a', 5), photos: 'x' }, { ...group('a', 5), crop: Buffer.from('nope').toString('base64') }, { ...group('a', 5), anchors: ['<b>'] }, { ...group('a', 5), first: 'soon' }]) await no(400, /face/i, '/ingest/v1/faces', { groups: [g] }, ingest);
  await no(400, /groups/, '/ingest/v1/faces', {}, ingest); assert.deepEqual(await list(), []);
  await sync([group('a', 5)]); const s = (await ok('/api/status')).sources.find((x) => x.source === 'umbrel-photos'); assert.ok(s); assert.ok((await ok('/api/faces')).checked_at);
});

test('questions asked over MCP never reach the pictures', async () => {
  await sync([group('a', 5)]);
  for (const table of ['core.face_groups', 'mine.face_photos', 'mine.face_files', 'mine.face_links']) await assert.rejects(t.queries.sql(`SELECT * FROM ${table}`), /permission denied/);
});
