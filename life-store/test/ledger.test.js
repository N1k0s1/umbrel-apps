import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import ledger, { fileType, nameFits, owedBy, spot } from '../src/features/ledger.js';
import { makeMoney } from '../src/money.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, edits, money, api, raw, n = 0;
const need = (v) => { if (!/^\d{1,15}$/.test(String(v ?? ''))) throw Object.assign(new Error('must be a number'), { status: 400 }); return Number(v); };
beforeEach(async () => { t = await setup(); edits = makeEdits(t.db); money = makeMoney(t.db, edits); ({ api, raw } = ledger.make({ db: t.db, edits, need })); });
afterEach(() => t.done());

const NOW = new Date('2026-12-15T00:00:00Z');
const row = async (kind) => (await t.db.q("INSERT INTO core.raw (source, account, kind, ext_id, payload, hash) VALUES ('bank', 'b', $1, $2, '{}', 'x') RETURNING id", [kind, `t${++n}`]))[0].id;
const tx = async (day, amount, o = {}) => { const id = await row('tx'); await t.db.q("INSERT INTO life.money_tx (raw_id, account_id, at, amount, currency, description, merchant, category, is_transfer, source) VALUES ($1,'a1',$2,$3,$4,$5,$6,$7,$8,'bank')", [id, `${day}T00:00:00Z`, amount, o.currency || 'NZD', o.description || 'CARD', o.merchant ?? 'Shop', o.category ?? null, !!o.transfer]); return id; };
const person = async (name) => (await t.db.q('INSERT INTO mine.people (name) VALUES ($1) RETURNING id', [name]))[0].id;
const email = async (day, title, body, o = {}) => { const id = await row('email'); await t.db.q("INSERT INTO life.items (raw_id, source, account, area, kind, at, title, body, people, meta) VALUES ($1,'gmail','me','personal','email',$2,$3,$4,$5,$6)", [id, `${day}T00:00:00Z`, title, body, o.from || 'shop@example.com', JSON.stringify({ from: o.from || 'shop@example.com', sent: !!o.sent })]); return id; };
const post = (path, body) => api[`POST /api/${path}`](body);
const get = (path) => { const url = new URL(`/api/${path}`, 'http://x'); return api[`GET ${url.pathname}`]({}, url); };
const month = (m = '2026-12') => money.month({ month: m, now: NOW });

test('a split payment counts only the owner\'s part, and undo puts it back', async () => {
  const [mia, leo] = [await person('Mia Tane'), await person('Leo Park')], ref = await tx('2026-12-02', -30, { category: 'Eats' }); await tx('2026-12-03', -5, { category: 'Eats' });
  const { id } = await post('money/split', { ref, people: [{ person: mia, amount: 10 }, { person: leo, amount: '7.50' }] });
  let m = await month();
  assert.deepEqual([m.spent, m.theirs, m.categories[0].spent, m.months.at(-1).spent], [17.5, 17.5, 17.5, 17.5]);
  assert.deepEqual([m.tx[1].amount, m.tx[1].mine, m.tx[1].theirs], [-30, -12.5, 17.5]);
  const one = await get(`owed?person=${mia}`);
  assert.deepEqual([one.totals, one.items.map((x) => [x.amount, x.what, x.day, x.ref])], [[{ currency: 'NZD', amount: 10 }], [[10, 'Shop', '2026-12-02', ref]]]);
  assert.deepEqual(await owedBy(t.db, mia), one);
  await edits.undo(id); m = await month();
  assert.deepEqual([m.spent, m.theirs, (await get('owed')).people], [35, 0, []]);
});

test('a split can be changed or taken off, but not to more than was paid', async () => {
  const [mia, leo] = [await person('Mia Tane'), await person('Leo Park')], ref = await tx('2026-12-02', -30);
  await post('money/split', { ref, people: [{ person: mia, amount: 10 }] });
  await post('money/split', { ref, people: [{ person: mia, amount: 12 }, { person: leo, amount: 18 }] });
  assert.equal((await month()).spent, 0);
  await assert.rejects(post('money/split', { ref, people: [{ person: mia, amount: 31 }] }), /more than/);
  await assert.rejects(post('money/split', { ref, people: [{ person: mia, amount: 0 }] }), /amount/);
  await assert.rejects(post('money/split', { ref, people: [{ person: mia, amount: 1 }, { person: mia, amount: 1 }] }), /twice/);
  await assert.rejects(post('money/split', { ref: await tx('2026-12-03', 50), people: [{ person: mia, amount: 5 }] }), /paid out/);
  await assert.rejects(post('money/split', { ref, people: [{ person: 999, amount: 5 }] }), /No such person/);
  const share = (await get(`owed?person=${leo}`)).items[0].id; await post('money/settle', { ids: [share] });
  await assert.rejects(post('money/split', { ref, people: [{ person: mia, amount: 12 }] }), /paid back/);
  assert.deepEqual((await get(`payment?ref=${ref}`)).shares.map((s) => [s.name, s.amount, s.settled]), [['Mia Tane', 12, false], ['Leo Park', 18, true]]);
  await post('money/settle', { ids: [share], on: false }); await post('money/split', { ref, people: [] });
  assert.equal((await month()).spent, 30);
});

test('debts without a payment, both ways, and settling one or all', async () => {
  const mia = await person('Mia Tane');
  await post('money/debt', { person: mia, amount: 20, note: 'Concert' }); await post('money/debt', { person: mia, amount: 5, i_owe: true, note: 'Lunch' }); const { id } = await post('money/debt', { person: mia, amount: 9, currency: 'usd' });
  const [p] = (await get('owed')).people;
  assert.deepEqual([p.name, p.totals], ['Mia Tane', [{ currency: 'NZD', amount: 15 }, { currency: 'USD', amount: 9 }]]);
  await edits.undo(id);
  const items = (await get('owed')).people[0].items, lunch = items.find((x) => x.i_owe);
  await post('money/debt', { id: lunch.id, amount: 6, note: 'Late lunch' });
  assert.equal((await get('owed')).people[0].totals[0].amount, 14);
  const done = await post('money/settle', { ids: items.map((x) => x.id) });
  assert.deepEqual((await get('owed')).people, []);
  await edits.undo(done.id); await post('money/debt', { remove: lunch.id });
  assert.equal((await get('owed')).people[0].totals[0].amount, 20);
  await assert.rejects(post('money/debt', { person: mia, amount: 'x' }), /amount/);
  await assert.rejects(post('money/settle', { ids: [] }), /Choose/);
});

test('someone merged into another keeps what they owe', async () => {
  const [a, b] = [await person('Mia'), await person('Mia Tane')];
  await post('money/debt', { person: a, amount: 20 }); await t.db.q('UPDATE mine.people SET merged_into = $2 WHERE id = $1', [a, b]);
  assert.equal((await get(`owed?person=${b}`)).items.length, 1);
});

test('money coming in from them is suggested, never settled by itself, and is not income once it is', async () => {
  const mia = await person('Mia Tane'), ref = await tx('2026-12-02', -30);
  await post('money/split', { ref, people: [{ person: mia, amount: 10 }] });
  await tx('2026-12-01', 10, { merchant: '', description: 'M TANE' }); await tx('2026-12-05', 10, { merchant: 'Sam Smith' }); await tx('2026-12-05', 11, { merchant: 'Mia Tane' });
  assert.deepEqual((await get('owed')).maybe, []);
  const paid = await tx('2026-12-06', 10, { merchant: '', description: 'M TANE DINNER' });
  const [s] = (await get('owed')).maybe;
  assert.deepEqual([s.name, s.amount, s.by, s.day, s.ids.length], ['Mia Tane', 10, paid, '2026-12-06', 1]);
  assert.equal((await get('owed')).people.length, 1);
  const before = (await month()).earned, { id } = await post('money/settle', { ids: s.ids, by: s.by });
  assert.equal((await month()).earned, before - 10); assert.equal((await month()).spent, 20);
  assert.deepEqual([(await get('owed')).people, (await get('owed')).maybe], [[], []]);
  await edits.undo(id); await post('money/skip', { key: s.key });
  assert.deepEqual((await get('owed')).maybe, []);
});

test('one payment for everything they owe is spotted, and an old one is not', async () => {
  const mia = await person('Mia Tane');
  await post('money/debt', { person: mia, amount: 10, day: '2026-12-01' }); await post('money/debt', { person: mia, amount: 15, day: '2026-12-02' });
  const all = await tx('2026-12-06', 25, { merchant: 'Mia Tane', transfer: true });
  assert.deepEqual((await get('owed')).maybe.map((s) => [s.by, s.ids.length]), [[all, 2]]);
  await t.db.q("UPDATE mine.debts SET day = '2026-09-01'");
  assert.deepEqual((await get('owed')).maybe, []);
});

test('names on a bank line', () => {
  for (const x of ['MIA TANE', 'Tane M', 'M J TANE dinner', 'mia']) assert.ok(nameFits(x, 'Mia T\u0101ne'), x);
  for (const x of ['J TANE', 'Mial', 'Shop', '']) assert.ok(!nameFits(x, 'Mia T\u0101ne'), x);
});

test('subscriptions: steady shops, what they cost a month, when next, and a rise', () => {
  const at = (shop, amount, ...days) => days.map((day) => ({ shop, who: shop, amount, currency: 'NZD', day, category: 'Fun' }));
  const rows = [...at('music', 10, '2026-08-14', '2026-09-14', '2026-10-14'), ...at('music', 12, '2026-11-14', '2026-12-14'), ...at('gym', 6, '2026-11-20', '2026-11-27', '2026-12-04', '2026-12-11'), ...at('domain', 24, '2025-06-01', '2026-06-02'), ...at('ended', 9, '2026-05-01', '2026-06-01', '2026-07-01'),
    ...at('cafe', 5.5, '2026-10-01', '2026-10-05', '2026-10-20', '2026-11-01', '2026-11-03', '2026-11-12', '2026-11-25', '2026-12-01', '2026-12-09'), ...[41, 77, 58, 90].map((a, i) => at('market', a, `2026-${9 + i > 9 ? 9 + i : '09'}-10`)[0])];
  const found = spot(rows.sort((a, b) => (a.day < b.day ? -1 : 1)), '2026-12-15');
  assert.deepEqual(found.map((s) => [s.who, s.every, s.amount, s.monthly, s.next, s.was]), [['gym', 'week', 6, 26, '2026-12-18', null], ['music', 'month', 12, 12, '2027-01-14', 10], ['domain', 'year', 24, 2, '2027-06-02', null]]);
});

test('a subscription can be hidden', async () => {
  for (const d of ['2026-10-14', '2026-11-14', '2026-12-14']) await tx(d, -10, { merchant: 'Music' });
  const [s] = await ledger.make({ db: t.db, edits, need, now: () => NOW }).api['GET /api/subscriptions']();
  assert.equal(s.who, 'Music'); await post('money/skip', { key: s.key });
  assert.deepEqual(await ledger.make({ db: t.db, edits, need, now: () => NOW }).api['GET /api/subscriptions'](), []);
  await assert.rejects(post('money/skip', { key: 'x' }), /hide/);
});

test('a receipt in the email is found by amount and day, and attached with undo', async () => {
  const ref = await tx('2026-12-05', -42.6, { merchant: 'Book Nook' }), other = await tx('2026-12-05', -8, { merchant: 'Cafe' });
  await email('2026-12-05', 'Lunch?', 'I owe you 42.60'); await email('2026-12-09', 'Your receipt', 'Total $42.60'); await email('2026-12-05', 'Re: receipt', '$42.60', { sent: true }); await email('2026-12-05', 'Receipt', 'Total 142.60 or 42.605');
  assert.deepEqual((await get('receipts?month=2026-12')).pairs, []);
  const plain = await email('2026-12-04', 'Your receipt', 'Total $42.60'), best = await email('2026-12-07', 'Your Book Nook order', 'Paid NZ$42.60 today');
  assert.deepEqual((await get(`payment?ref=${ref}`)).maybe.map((x) => x.email), [best, plain]);
  const { pairs } = await get('receipts?month=2026-12');
  assert.deepEqual(pairs.map((p) => [p.ref, p.email, p.who]), [[ref, best, 'Book Nook']]);
  const { id } = await post('receipts/email', { pairs: [{ ref, email: best }] });
  const p = await get(`payment?ref=${ref}`);
  assert.deepEqual([p.receipts.map((r) => [r.email, r.name]), p.maybe], [[[best, 'Your Book Nook order']], []]);
  assert.deepEqual((await month()).tx.map((x) => [x.ref, x.receipts]), [[other, 0], [ref, 1]]);
  await edits.undo(id); assert.equal((await month()).tx[1].receipts, 0);
  await assert.rejects(post('receipts/email', { pairs: [{ ref, email: ref }] }), /email/);
});

test('what an Uber receipt says it cost is enough', async () => {
  const ref = await tx('2026-12-05', -18.2, { merchant: 'Uber' }), mail = await email('2026-12-05', 'Your trip', 'Thanks for riding');
  await t.db.q("INSERT INTO life.receipts (raw_id, vendor, at, total, currency) VALUES ($1, 'Uber', '2026-12-05', 18.2, 'NZD')", [mail]);
  assert.deepEqual((await get('receipts?month=2026-12')).pairs.map((p) => [p.ref, p.email]), [[ref, mail]]);
});

test('files are known by their first bytes', () => {
  const b = (...x) => Buffer.concat(x.map((y) => Buffer.from(y)));
  assert.equal(fileType(b([0xff, 0xd8, 0xff, 0xe0], 'xxxxxxxxxxxx')), 'image/jpeg'); assert.equal(fileType(b([0x89], 'PNG\r\n', [0x1a, 0x0a], 'xxxxxxxx')), 'image/png'); assert.equal(fileType(b('RIFF', [1, 2, 3, 4], 'WEBPVP8 ')), 'image/webp'); assert.equal(fileType(b([0, 0, 0, 24], 'ftypheic', [0, 0, 0, 0])), 'image/heic'); assert.equal(fileType(b('%PDF-1.7 and more')), 'application/pdf');
  for (const x of ['<html>hello there</html>', '<svg xmlns="x"></svg>', 'GIF89a and some more', '', '\0\0\0\x18ftypmp42\0\0\0\0']) assert.equal(fileType(Buffer.from(x)), null);
});

test('a receipt goes up, comes back safely, and comes off with undo', async () => {
  const app = await createApp(t.config, { db: t.db, connectors: {} }), at = `http://127.0.0.1:${await app.listen()}`;
  try {
    const ref = await tx('2026-12-05', -42.6), token = await app.auth.create('admin', 'x'), headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, send = (path, body) => fetch(`${at}/api/${path}`, { method: 'POST', headers, body: JSON.stringify(body) }), png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n'), Buffer.from([0x1a, 0x0a]), Buffer.alloc(40)]);
    const up = await send('receipt', { ref, name: '../a "b"\r\n.pdf', data: png.toString('base64') }), { id, receipt } = await up.json();
    assert.equal(up.status, 200);
    const r = await fetch(`${at}/api/receipt?id=${receipt}`, { headers });
    assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options'), r.headers.get('content-security-policy')], [200, 'image/png', 'nosniff', "default-src 'none'; sandbox"]);
    assert.match(r.headers.get('content-disposition'), /^inline; filename\*=UTF-8''/); assert.deepEqual(Buffer.from(await r.arrayBuffer()), png);
    const pdf = await (await send('receipt', { ref, name: 'bill.pdf', data: Buffer.from('%PDF-1.7 and more').toString('base64') })).json();
    assert.match((await fetch(`${at}/api/receipt?id=${pdf.receipt}`, { headers })).headers.get('content-disposition'), /^attachment; /);
    assert.equal((await fetch(`${at}/api/receipt?id=${receipt}`)).status, 401);
    assert.equal((await send('receipt', { ref, name: 'x.png', data: Buffer.from('<html><script>1</script>').toString('base64') })).status, 400);
    assert.equal((await send('receipt', { ref: 999, name: 'x.png', data: png.toString('base64') })).status, 404);
    const big = await send('receipt', { ref, name: 'x.png', data: Buffer.concat([png, Buffer.alloc(12 * 1024 * 1024)]).toString('base64') }); assert.equal(big.status, 413);
    const off = await (await send('receipts/remove', { id: receipt })).json();
    assert.equal((await fetch(`${at}/api/receipt?id=${receipt}`, { headers })).status, 404);
    await send('undo', { id: off.id }); assert.equal((await fetch(`${at}/api/receipt?id=${receipt}`, { headers })).status, 200);
    await send('undo', { id }); assert.equal((await fetch(`${at}/api/receipt?id=${receipt}`, { headers })).status, 404);
    assert.ok(!JSON.stringify(await t.db.q('SELECT changes FROM mine.history')).includes('bytes'));
  } finally { await app.close(); }
});

test('an assistant can read the same numbers, but not the files', async () => {
  const mia = await person('Mia Tane'), ref = await tx('2026-12-02', -30); await post('money/split', { ref, people: [{ person: mia, amount: 10 }] });
  assert.deepEqual((await t.db.reader.query('SELECT mine, theirs FROM life.my_spending')).rows, [{ mine: -20, theirs: 10 }]);
  assert.deepEqual((await t.db.reader.query('SELECT name, amount, what FROM life.owed')).rows, [{ name: 'Mia Tane', amount: 10, what: 'Shop' }]);
  await assert.rejects(t.db.reader.query('SELECT * FROM mine.receipt_files'), /permission/);
});
