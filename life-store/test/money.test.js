import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import { makeMoney } from '../src/money.js';
import { setup } from './helper.js';

let t, edits, money, n = 0;
beforeEach(async () => { t = await setup(); edits = makeEdits(t.db); money = makeMoney(t.db, edits); });
afterEach(() => t.done());
const NOW = new Date('2026-12-15T00:00:00Z');
/** Straight into the clean table, as every bank connector ends up there. */
const tx = async (at, amount, o = {}) => {
  const [r] = await t.db.q("INSERT INTO core.raw (source, account, kind, ext_id, payload, hash) VALUES ('bank', 'b', 'tx', $1, '{}', 'x') RETURNING id", [`t${++n}`]);
  await t.db.q('INSERT INTO life.money_tx (raw_id, account_id, at, amount, currency, description, merchant, category, is_transfer, source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [r.id, o.account || 'a1', at, amount, o.currency || 'NZD', o.description || 'CARD 1234', o.merchant ?? 'Shop', o.category ?? null, !!o.transfer, 'bank']); return r.id;
};
const account = async (id, name, balance) => { const [r] = await t.db.q("INSERT INTO core.raw (source, account, kind, ext_id, payload, hash) VALUES ('bank', 'b', 'account', $1, '{}', 'x') RETURNING id", [id]); await t.db.q("INSERT INTO life.money_accounts (raw_id, account_id, name, institution, type, balance, currency, updated_at, source) VALUES ($1,$2,$3,'Bank','CHECKING',$4,'NZD',now(),'bank')", [r.id, id, name, balance]); };
const month = (o) => money.month({ now: NOW, ...o });
const cats = async (o) => Object.fromEntries((await month(o)).categories.map((c) => [c.name, c.spent]));

test('a month adds up, without transfers, other currencies or refunds counted as income', async () => {
  await tx('2026-12-02T00:00:00Z', -20, { category: 'Eats', merchant: 'Cafe' }); await tx('2026-12-03T00:00:00Z', -30.5, { category: 'Groceries' }); await tx('2026-12-03T01:00:00Z', 5.5, { category: 'Groceries' });
  await tx('2026-12-04T00:00:00Z', -500, { transfer: true }); await tx('2026-12-05T00:00:00Z', -9, { currency: 'USD' }); await tx('2026-12-06T00:00:00Z', 900, { merchant: 'Employer' }); await tx('2026-11-20T00:00:00Z', -40, { category: 'Eats' }); await tx('2026-11-03T00:00:00Z', -10, { category: 'Eats' });
  const m = await month();
  assert.deepEqual([m.spent, m.earned, m.before], [45, 900, 10]);
  assert.deepEqual(await cats(), { 'Eating out': 20, Groceries: 25 });
  assert.deepEqual(m.months.slice(-2).map((x) => [x.month, x.spent]), [['2026-11', 50], ['2026-12', 45]]);
  assert.deepEqual(m.other, [{ currency: 'USD', spent: 9 }]);
  assert.equal((await month({ month: '2026-11' })).spent, 50);
});

test('the bank\'s category is tidied, and the shop decides when the bank is vague', async () => {
  await tx('2026-12-02T00:00:00Z', -1, { category: 'Food' }); await tx('2026-12-02T00:00:00Z', -2, { category: 'Lifestyle', merchant: 'Burger King' }); await tx('2026-12-02T00:00:00Z', -4, { category: 'General' }); await tx('2026-12-02T00:00:00Z', -8, { category: 'Lifestyle', merchant: 'Cinema' });
  assert.deepEqual(await cats(), { Fun: 8, Other: 4, 'Eating out': 2, Groceries: 1 });
});

test('one payment can be filed elsewhere, or that shop from now on, and undone', async () => {
  const a = await tx('2026-12-02T00:00:00Z', -10, { merchant: 'Corner 12' }), b = await tx('2026-12-03T00:00:00Z', -5, { merchant: 'CORNER 99' });
  const one = await money.file({ ref: a, category: 'gifts' });
  assert.deepEqual(await cats(), { Gifts: 10, Other: 5 });
  await edits.undo(one.id);
  const all = await money.file({ ref: b, category: 'Gifts', always: true });
  assert.deepEqual(await cats(), { Gifts: 15 });
  await tx('2026-12-04T00:00:00Z', -1, { merchant: 'Corner 7' });
  assert.deepEqual(await cats(), { Gifts: 16 });
  await money.file({ ref: a, category: 'Groceries' });
  assert.deepEqual(await cats(), { Groceries: 10, Gifts: 6 });
  await edits.undo((await money.file({ ref: b, category: 'Fun', always: true })).id);
  await edits.undo(all.id).catch((e) => assert.match(e.message, /changed since/));
});

test('a payment or a whole account can be left out', async () => {
  await account('a1', 'Mine', 100); await account('a2', 'Club', 5000);
  const a = await tx('2026-12-02T00:00:00Z', -10); await tx('2026-12-02T00:00:00Z', -70, { account: 'a2' });
  const { id } = await money.leaveOut({ ref: a, on: true });
  assert.equal((await month()).spent, 70);
  await edits.undo(id); await money.account({ account: 'a2', on: false });
  const m = await month();
  assert.deepEqual([m.spent, m.total, m.accounts.map((x) => [x.name, x.counted])], [10, 100, [['Mine', true], ['Club', false]]]);
  await money.account({ account: 'a2', on: true });
  assert.equal((await month()).spent, 80);
});

test('accounts are grouped by what they are, can be moved, and each day is kept', async () => {
  await account('a1', 'Mine', 100); await account('s1', 'Shares', 540); await t.db.q("UPDATE life.money_accounts SET type = 'INVESTMENT' WHERE account_id = 's1'");
  const kinds = async () => Object.fromEntries((await money.month()).accounts.map((a) => [a.name, a.kind]));
  assert.deepEqual(await kinds(), { Mine: 'everyday', Shares: 'stocks' });
  const { id } = await money.account({ account: 'a1', kind: 'savings' });
  assert.deepEqual(await kinds(), { Mine: 'savings', Shares: 'stocks' });
  await edits.undo(id);
  assert.equal((await kinds()).Mine, 'everyday');
  await money.keep(); await money.keep();
  await t.db.q("INSERT INTO life.balance_days SELECT day - 40, account_id, balance - 40, currency FROM life.balance_days WHERE account_id = 's1'");
  const m = await money.month();
  assert.equal(m.accounts.find((a) => a.name === 'Shares').month_ago, 500);
  assert.deepEqual(m.history.map((h) => h.total), [500, 640]);
  await assert.rejects(money.account({ account: 'a1', kind: 'gold' }), /kind of account/);
});

test('budgets say what is left, and show before anything is spent', async () => {
  await tx('2026-12-02T00:00:00Z', -30, { category: 'Eats' });
  await money.budget({ category: 'Eating out', amount: 50 }); await money.budget({ category: 'fun', amount: '20' });
  const row = async (x) => (await month()).categories.find((c) => c.name === x);
  assert.deepEqual([(await row('Eating out')).budget, (await row('Eating out')).spent, (await row('Fun')).budget, (await row('Fun')).spent], [50, 30, 20, 0]);
  await money.budget({ category: 'Eating out', amount: 60 });
  assert.equal((await row('Eating out')).budget, 60);
  await money.budget({ category: 'Fun', amount: null });
  assert.equal(await row('Fun'), undefined);
  assert.deepEqual((await t.db.reader.query("SELECT category, spent, budget FROM life.budgets WHERE month = '2026-12'")).rows, [{ category: 'Eating out', spent: 30, budget: 60 }]);
});

test('each month and the comparison are kept by account, so a filter can follow', async () => {
  await tx('2026-12-02T00:00:00Z', -20); await tx('2026-12-02T00:00:00Z', -7, { account: 'a2' }); await tx('2026-11-02T00:00:00Z', -4, { account: 'a2' });
  const m = await month();
  assert.deepEqual([m.months.at(-1).by, m.months.at(-2).by, m.before_by], [{ a1: 20, a2: 7 }, { a2: 4 }, { a2: 4 }]);
  assert.deepEqual((await month({ month: '2025-03' })).months.at(-1).month, '2025-03');
});

test('a category knows its usual month once there is enough to go on', async () => {
  for (const [d, a] of [['2026-09-05', 10], ['2026-10-05', 30], ['2026-11-05', 20], ['2026-12-05', 90]]) await tx(`${d}T00:00:00Z`, -a, { category: 'Eats' });
  await tx('2026-12-05T00:00:00Z', -5, { category: 'Fun' });
  const usual = Object.fromEntries((await month()).categories.map((c) => [c.name, c.usual]));
  assert.deepEqual(usual, { 'Eating out': 20, Fun: 0 });
  assert.equal((await month({ month: '2026-11' })).categories[0].usual, null);
});

test('nonsense is refused', async () => {
  await assert.rejects(money.budget({ category: 'x', amount: -4 }), /amount/);
  await assert.rejects(money.budget({ category: ' ', amount: 4 }), /category/);
  await assert.rejects(money.file({ ref: 99, category: 'x' }), /no longer there/);
  await assert.rejects(money.month({ month: '2026-13' }), /month/);
});
