import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

/** The part that runs on the Umbrel, against made-up databases and drawn pictures. It needs ImageMagick, as umbrelOS has. */
const skip = spawnSync('convert', ['-version']).status === 0 && spawnSync('python3', ['--version']).status === 0 ? false : 'needs ImageMagick and Python';
const reader = path.resolve(import.meta.dirname, '../agent/faces/faces.py'), carry = path.resolve(import.meta.dirname, '../agent/faces/carry.mjs');
let root;
const hash = (n) => String(n).repeat(64).slice(0, 64), db = (sql) => execFileSync('python3', ['-I', '-c', `
import sqlite3, sys, os
r = sys.argv[1]
c = sqlite3.connect(os.path.join(r, 'umbrel.db'))
c.execute("attach ? as e", (os.path.join(r, 'embeddings/embeddings.db'),)); c.execute("attach ? as i", (os.path.join(r, 'file-index/index.db'),))
for s in sys.stdin.read().split(';;'): c.execute(s)
c.commit()`, root], { input: sql });
const TABLES = `CREATE TABLE photos_people (id TEXT, account_id TEXT, name TEXT, is_hidden INT DEFAULT 0, cover_content_hash BLOB, created_at INT, hides_photos INT DEFAULT 0);;
CREATE TABLE photos_faces (account_id TEXT, content_hash BLOB, face INT, person_id TEXT, clarity REAL, at_ms INT);;
CREATE TABLE e.faces (id INTEGER PRIMARY KEY, hash BLOB, face INT, at_ms INT, x REAL, y REAL, width REAL, height REAL, score REAL, embedding BLOB);;
CREATE TABLE i.photos_library_items (account_id TEXT, root_kind TEXT, content_hash BLOB, relative_path TEXT, kind TEXT, logical_taken_at INT, taken_at_offset_minutes INT, width INT, height INT, is_hidden INT DEFAULT 0)`;
const photo = (n, file, w, h, o = {}) => `;;INSERT INTO i.photos_library_items VALUES ('${o.account || 0}','home',x'${hash(n)}','${file}','${o.kind || 'photo'}',${Date.parse(o.day || '2026-05-0' + n)},0,${w},${h},${o.hidden ? 1 : 0})`;
const face = (n, i, who, [x, y, w, h], score = 0.9, at = 'NULL', account = 0) => `;;INSERT INTO photos_faces VALUES ('${account}',x'${hash(n)}',${i},'${who}',${score * w * h},${at});;INSERT INTO e.faces (hash,face,at_ms,x,y,width,height,score) VALUES (x'${hash(n)}',${i},${at},${x},${y},${w},${h},${score})`;
const human = (id, o = {}) => `;;INSERT INTO photos_people (id,account_id,is_hidden,hides_photos) VALUES ('${id}','${o.account || 0}',${o.hidden ? 1 : 0},${o.hides ? 1 : 0})`;
const run = (known = [], dir = root) => { const r = spawnSync('python3', ['-I', reader, dir], { input: JSON.stringify({ groups: known }), maxBuffer: 1e8 }); return { code: r.status, err: String(r.stderr), out: r.status ? null : JSON.parse(r.stdout) }; };
/** The colour in the middle of a crop, and its size. */
const look = (b64) => { const [w, h, ...rgb] = execFileSync('convert', ['jpeg:-', '-format', '%w %h %[fx:round(255*p{w/2,h/2}.r)] %[fx:round(255*p{w/2,h/2}.g)] %[fx:round(255*p{w/2,h/2}.b)]', 'info:'], { input: Buffer.from(b64, 'base64'), stdio: ['pipe', 'pipe', 'ignore'] }).toString().split(' ').map(Number); return { w, h, colour: ['red', 'green', 'blue'][rgb.indexOf(Math.max(...rgb))] }; };

before(() => {
  if (skip) return; root = fs.mkdtempSync(path.join(os.tmpdir(), 'faces-')); for (const d of ['home/Pics', 'embeddings', 'file-index']) fs.mkdirSync(path.join(root, d), { recursive: true });
  const draw = (name, ...args) => { const plain = path.join(root, 'drawn' + path.extname(name)); execFileSync('convert', [...args, plain], { stdio: 'ignore' }); fs.renameSync(plain, path.join(root, 'home/Pics', name)); };
  /** Says in the file that it has to be turned a quarter to the right, as phones do. */
  const turn = (name) => { const f = path.join(root, 'home/Pics', name), b = fs.readFileSync(f); fs.writeFileSync(f, Buffer.concat([b.subarray(0, 2), Buffer.from('ffe10022457869660000' + '4d4d002a00000008' + '0001' + '011200030000000100060000' + '00000000', 'hex'), b.subarray(2)])); };
  // A red face on the left, a blue one in the corner, on green.
  for (const n of [1, 2, 3]) draw(`${n} [a]%d.jpg`, '-size', '1000x800', 'xc:green', '-fill', 'red', '-draw', 'rectangle 100,200 300,440', '-fill', 'blue', '-draw', 'rectangle 900,700 999,799');
  // Taken sideways: stored lying down, and shown upright as 600x900 with the red face at the top.
  draw('4.jpg', '-size', '600x900', 'xc:green', '-fill', 'red', '-draw', 'rectangle 200,50 400,290', '-rotate', '-90'); turn('4.jpg'); draw('5.svg', '-size', '10x10', 'xc:red');
  const left = [0.1, 0.25, 0.2, 0.3], corner = [0.9, 0.875, 0.1, 0.125];
  db(TABLES + [1, 2, 3].map((n) => photo(n, `Pics/${n} [a]%d.jpg`, 1000, 800) + face(n, 0, 'red', left, 0.8 + n / 100) + face(n, 1, 'corner', corner)).join('') + human('red') + human('corner')
    + photo(4, 'Pics/4.jpg', 600, 900) + face(4, 0, 'side', [1 / 3, 50 / 900, 1 / 3, 240 / 900]) + face(1, 2, 'side', corner, 0.61) + face(2, 2, 'side', corner, 0.61) + human('side')
    + face(1, 3, 'twice', left) + face(2, 3, 'twice', left) + human('twice')
    + [1, 2, 3].map((n) => face(n, 4, 'hidden', left) + face(n, 5, 'private', left)).join('') + human('hidden', { hidden: true }) + human('private', { hides: true })
    + [6, 7, 8].map((n) => photo(n, `Pics/${n}.mp4`, 100, 100, { kind: 'video' }) + face(n, 0, 'moving', left, 0.9, 1500)).join('') + human('moving')
    + photo(9, 'Pics/gone.jpg', 1000, 800, { hidden: true }) + face(9, 0, 'red', left, 0.99));
});
after(() => { if (root) fs.rmSync(root, { recursive: true }); });

test('everyone in three photos or more comes with a crop of their clearest face', { skip }, () => {
  const { out } = run(), by = Object.fromEntries(out.groups.map((g) => [g.id, g]));
  assert.deepEqual(Object.keys(by).sort(), ['corner', 'moving', 'red', 'side'], 'not someone seen twice, nor anyone hidden');
  assert.deepEqual([by.red.photos, by.red.first, by.red.last], [3, '2026-05-01', '2026-05-03'], 'a photo in Hidden does not count');
  assert.deepEqual([look(by.red.crop), look(by.corner.crop).colour, look(by.side.crop).colour], [{ w: 320, h: 320, colour: 'red' }, 'blue', 'red']);
  assert.equal(by.moving.crop, undefined, 'faces only seen in videos have no crop'); assert.match(by.red.key, /^3{12}-0-/); assert.ok(by.red.anchors.includes(`${hash(3)}/0`));
});

test('nothing goes out but the crop, counts, days and ids', { skip }, () => {
  const { out } = run(); assert.deepEqual([...new Set(out.groups.flatMap(Object.keys))].sort(), ['anchors', 'crop', 'first', 'id', 'key', 'last', 'photos']);
  assert.doesNotMatch(JSON.stringify(out), /Pics|\.jpg/);
});

test('a crop that is already there is not made again', { skip }, () => {
  const red = run().out.groups.find((g) => g.id === 'red'), again = run([{ id: 'red', key: red.key, anchors: [] }]).out.groups;
  assert.equal(again.find((g) => g.id === 'red').crop, undefined); assert.ok(again.find((g) => g.id === 'corner').crop);
});

test('a person who is gone is found again by their faces, but only when they all went to one place', { skip }, () => {
  const at = (n, i) => `${hash(n)}/${i}`;
  assert.deepEqual(run([{ id: 'old', key: 'k', anchors: [at(1, 0), at(2, 0)] }, { id: 'split', key: 'k', anchors: [at(1, 0), at(2, 1)] }, { id: 'lost', key: 'k', anchors: [at(1, 60)] }, { id: 'red', key: 'k', anchors: [at(1, 1)] }]).out.moved, { old: 'red' });
});

test('a file that is not a picture, or not the one Umbrel saw, is passed over', { skip }, () => {
  db(photo(5, 'Pics/5.svg', 10, 10).slice(2) + face(5, 0, 'odd', [0.1, 0.1, 0.8, 0.8], 0.99) + face(1, 7, 'odd', [0.1, 0.25, 0.2, 0.3], 0.7) + face(2, 7, 'odd', [0.1, 0.25, 0.2, 0.3], 0.7) + human('odd'));
  const odd = run().out.groups.find((g) => g.id === 'odd'); assert.equal(look(odd.crop).colour, 'red'); assert.match(odd.key, /^[12]{12}-7-/);
});

test('an update that changed Umbrel\'s tables stops it with a reason', { skip }, () => {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'faces-')); try {
    fs.cpSync(root, other, { recursive: true }); const was = root; root = other; db('ALTER TABLE photos_faces RENAME COLUMN clarity TO sharpness'); root = was;
    const r = run([], other); assert.notEqual(r.code, 0); assert.match(r.err, /photos_faces.*clarity/); assert.doesNotMatch(r.err, /Traceback/);
  } finally { fs.rmSync(other, { recursive: true }); }
});

test('the carrier takes what is known to the reader and brings the faces back, and says when it failed', { skip }, async () => {
  const got = []; const server = http.createServer(async (req, res) => { let s = ''; for await (const c of req) s += c; got.push([req.url, JSON.parse(s), req.headers.authorization]); res.setHeader('content-type', 'application/json'); res.end(req.url.endsWith('/known') ? '{"groups":[]}' : req.url.endsWith('/wanted') ? '{"days":[["2026-05-01","2026-05-02"]],"have":[]}' : req.url.endsWith('/photos') ? '{"added":0,"gone":0}' : '{"groups":1}'); }).listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const go = (command) => new Promise((r) => { const c = spawn(process.execPath, [carry], { env: { ...process.env, LIFE_URL: `http://127.0.0.1:${server.address().port}`, FACES_TOKEN: 'tok', FACES_COMMAND: JSON.stringify(command) } }); let err = ''; c.stderr.on('data', (d) => { err += d; }); c.on('close', (code) => r({ code, err })); });
  try {
    assert.equal((await go(['python3', '-I', reader, root])).code, 0);
    assert.deepEqual(got.map((g) => g[0]), ['/ingest/v1/faces/known', '/ingest/v1/faces', '/ingest/v1/photos/wanted', '/ingest/v1/photos']); assert.ok(got[1][1].groups.length >= 4); assert.equal(got[1][2], 'Bearer tok');
    got.length = 0; assert.notEqual((await go(['python3', '-I', reader, '/nowhere'])).code, 0);
    assert.deepEqual([got[1][0], got[1][1].source, got[1][1].ok], ['/ingest/v1/feed', 'umbrel-photos', false]); assert.match(got[1][1].error, /database/i);
  } finally { server.close(); }
});

test('photos of the days asked for come as the small previews Umbrel made', { skip }, () => {
  const dir = path.join(root, 'thumbnails/content/preview-512-webp-v2'), webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([16, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(20)]);
  for (const n of [1, 2, 6, 9]) { const h = hash(n); fs.mkdirSync(path.join(dir, h.slice(0, 2)), { recursive: true }); fs.writeFileSync(path.join(dir, h.slice(0, 2), `${h}.webp`), webp); }
  const ask = (photos) => { const r = spawnSync('python3', ['-I', reader, root], { input: JSON.stringify({ photos }), maxBuffer: 1e8 }); return r.status ? String(r.stderr) : JSON.parse(r.stdout); };
  const got = ask({ days: [['2026-05-01', '2026-05-02'], ['2026-05-06', '2026-05-09']], have: [] });
  assert.equal(typeof got, 'object', String(got)); assert.deepEqual(got.photos.map((p) => [p.hash, p.day, p.video]), [[hash(1), '2026-05-01', false], [hash(2), '2026-05-02', false], [hash(6), '2026-05-06', true]], 'not other days, one with no preview, or one that is hidden');
  assert.deepEqual(Buffer.from(got.photos[0].picture, 'base64'), webp); assert.equal(got.more, false); assert.doesNotMatch(JSON.stringify(got), /Pics|\.jpg/, 'no file names');
  const again = ask({ days: [['2026-05-01', '2026-05-02']], have: [hash(1)] }); assert.deepEqual(again.photos.map((p) => p.hash), [hash(2)]); assert.deepEqual(again.all, [hash(1), hash(2)]);
  assert.match(ask({ days: [['yesterday', 'today']] }), /not in the right form/);
});
