import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import { makeInsights } from '../src/insights.js';
import { makeMoney } from '../src/money.js';
import { makePeople } from '../src/people.js';
import { makeReplies } from '../src/replies.js';
import { setup } from './helper.js';

let t, edits, people, insights;
const NOW = new Date('2026-12-15T00:00:00Z');
beforeEach(async () => { t = await setup(); edits = makeEdits(t.db); people = makePeople(t.db, edits); insights = makeInsights(t.db, edits, { replies: makeReplies(t.db, edits), money: makeMoney(t.db, edits), now: () => NOW }); });
afterEach(() => t.done());
const titles = async () => (await insights.list()).insights.map((x) => x.title);

test('birthdays, budgets and promises all show, and stay gone once dealt with, until undone', async () => {
  const ann = await people.add('Ann Doe'); await people.change(ann, { birthday: '2008-12-17' });
  await makeMoney(t.db, edits).budget({ category: 'Fun', amount: 10 });
  const [r] = await t.db.q("INSERT INTO core.raw (source, account, kind, ext_id, payload, hash) VALUES ('bank', 'b', 'tx', 't1', '{}', 'x') RETURNING id"); await t.db.q("INSERT INTO life.money_tx (raw_id, account_id, at, amount, currency, merchant, category, source) VALUES ($1, 'a', '2026-12-02', -30, 'NZD', 'Cinema', 'Lifestyle', 'bank')", [r.id]);
  await t.db.q("INSERT INTO mine.insights (key, kind, title, person_id, weight) VALUES ('loop|1', 'promise', 'Send Ann the photos', $1, 2)", [ann]);
  assert.deepEqual((await titles()).sort(), ['Ann Doe turns 18', 'Fun is $20 over budget', 'Send Ann the photos']);
  const all = (await insights.list()).insights, undo = [];
  for (const x of all) undo.push((await insights.mark({ key: x.key, what: 'done' })).id);
  assert.deepEqual(await titles(), []);
  for (const id of undo) await edits.undo(id);
  assert.equal((await titles()).length, 3);
  await insights.mark({ key: all[0].key, what: 'snooze', until: '2999-01-01' });
  assert.equal((await titles()).length, 2);
  await assert.rejects(insights.mark({ key: 'nothing', what: 'done' }), /no longer there/);
});

test('what is not a person leaves the list, unless the owner says otherwise', async () => {
  const shop = (await t.db.q("INSERT INTO mine.people (auto_name) VALUES ('Shop') RETURNING id"))[0].id; await t.db.q("INSERT INTO life.person_stats (person_id, last_at) VALUES ($1, now())", [shop]);
  const names = async (show) => (await people.list({ show })).people.map((p) => p.name);
  assert.deepEqual(await names('talked'), ['Shop']);
  await t.db.q("INSERT INTO mine.about (person_id, verdict) VALUES ($1, 'business')", [shop]);
  assert.deepEqual([await names('talked'), await names('other'), await names('all')], [[], ['Shop'], ['Shop']]);
  await t.db.q('UPDATE life.person_stats SET calls = 2 WHERE person_id = $1', [shop]); assert.deepEqual(await names('talked'), ['Shop'], 'someone who gets called stays'); await t.db.q('UPDATE life.person_stats SET calls = 0 WHERE person_id = $1', [shop]);
  await people.real([shop], true);
  assert.deepEqual([await names('talked'), await names('other')], [['Shop'], []]);
  assert.equal((await people.get(shop)).about.by_me, true);
});

test('a promise read out of two chats shows once, and dealing with it deals with both', async () => {
  const add = (key, title) => t.db.q("INSERT INTO mine.insights (key, kind, title, weight) VALUES ($1, 'promise', $2, 2)", [key, title]);
  await add('loop|1', 'Block monthly planning sessions on the club calendar for the last Sunday'); await add('loop|2', 'Block monthly planning sessions on the club calendar for the last Sunday of each month'); await add('loop|3', 'Book the boat for the last Sunday of the month');
  const [first] = (await insights.list()).insights.filter((x) => x.also); assert.equal((await titles()).length, 2); assert.equal(first.also.length, 1);
  const { id } = await insights.mark({ key: first.key, what: 'done' });
  assert.deepEqual(await titles(), ['Book the boat for the last Sunday of the month']);
  await edits.undo(id); assert.equal((await titles()).length, 2);
});

test('money lent a week ago or more shows, with who and how much', async () => {
  const ann = await people.add('Ann Doe');
  await t.db.q("INSERT INTO mine.debts (person_id, amount, currency, note, day) VALUES ($1, 25, 'NZD', 'Dinner', '2026-12-01')", [ann]);
  assert.deepEqual(await titles(), ['Ann Doe owes you $25.00']);
});

test('late nights on the phone are said once a week, and one late night is not', async () => {
  const [r] = await t.db.q("INSERT INTO core.raw (source, account, kind, ext_id, payload, hash) VALUES ('screen-time', 'm', 'usage', 'u', '{}', 'x') RETURNING id"), use = (day, h, mins, app = 'Reels') => t.db.q("INSERT INTO life.app_usage (raw_id, app, at, end_at, seconds, device, method) VALUES ($1, $2, ($3::text || ' ' || $4::text || ':10')::timestamp AT TIME ZONE 'Pacific/Auckland', now(), $5, 'iPhone', 'phone')", [r.id, app, day, String(h).padStart(2, '0'), mins * 60]);
  await use('2026-12-14', 1, 50); await use('2026-12-13', 22, 200); assert.deepEqual(await titles(), []); for (const d of ['2026-12-10', '2026-12-11', '2026-12-12']) await use(d, 1, 40); const [x] = (await insights.list()).insights; assert.equal(x.title, 'On your phone after midnight 4 nights this week'); assert.equal(x.detail, 'About 43 minutes a night, mostly Reels');
});
