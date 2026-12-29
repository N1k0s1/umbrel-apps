import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import days from '../src/features/days.js';
import { setup } from './helper.js';

let t, get;
const NOW = new Date('2026-12-30T02:00:00Z'); // Wednesday afternoon in Auckland
const bad = (m) => Object.assign(new Error(m), { status: 400 });
beforeEach(async () => { t = await setup(); get = (o) => days.make({ db: t.db, ask: null, bad }).get({ now: NOW, ...o }); });
afterEach(() => t.done());
const day = (d, o) => t.db.q(`INSERT INTO life.days (day, ${Object.keys(o).join(', ')}) VALUES ($1, ${Object.keys(o).map((_, i) => `$${i + 2}`).join(', ')})`, [d, ...Object.values(o)]);

test('a week of sleep, with gaps left out and the week before to compare', async () => {
  await day('2026-12-30', { sleep_hours: 8, sleep_start: '2026-12-29T11:00:00Z', sleep_end: '2026-12-29T19:00:00Z' });
  await day('2026-12-28', { sleep_hours: 6 }); await day('2026-12-27', { sleep_hours: 7 });
  for (const d of [17, 18, 19, 20]) await day(`2026-12-${d}`, { sleep_hours: 5 });
  const r = await get({ what: 'sleep' });
  assert.deepEqual([r.from, r.to, r.days.length], ['2026-12-24', '2026-12-30', 7]);
  assert.deepEqual(r.days.map((x) => x[1]), [null, null, null, 7, 6, null, 8]);
  assert.equal(r.average, 7, 'last night counts'); assert.equal(r.before, 5);
  assert.deepEqual(r.best, ['2026-12-30', 8]); assert.deepEqual(r.least, ['2026-12-28', 6]);
  assert.equal(r.recorded, 3); assert.equal(r.nights.length, 1);
});

test('today is shown but not averaged, and a day with no messages is a nought', async () => {
  await day('2026-12-30', { messages: 1 }); await day('2026-12-29', { messages: 40 }); await day('2026-12-20', { messages: 20 });
  const r = await get({ what: 'messages' });
  assert.deepEqual(r.days.map((x) => x[1]), [0, 0, 0, 0, 0, 40, 1]);
  assert.equal(r.average, 6.67); assert.equal(r.total, 41); assert.deepEqual(r.best, ['2026-12-29', 40]);
  await t.db.q("UPDATE life.days SET messages = 90 WHERE day = '2026-12-30'"); assert.deepEqual((await get({ what: 'messages' })).best, ['2026-12-30', 90], 'today can already be the most'); assert.equal(r.least, null);
  const old = await get({ what: 'messages', to: '2026-12-22' });
  assert.deepEqual(old.days.map((x) => x[1]), [null, null, null, null, 20, 0, 0], 'nothing is known from before the first one');
});

test('a year is twelve months, and the last step count of a stopped phone is not a whole day', async () => {
  await day('2026-01-10', { steps: 4000 }); await day('2026-01-11', { steps: 6000 });
  await day('2026-12-26', { steps: 9000 }); await day('2026-12-27', { steps: 900 });
  const [raw] = await t.db.q("INSERT INTO core.raw (source, account, kind, ext_id, payload, hash) VALUES ('health', 'h', 'sample', 's1', '{}', 'x') RETURNING id");
  await t.db.q("INSERT INTO life.health_samples (raw_id, source, metric, at, value) VALUES ($1, 'health', 'step_count', '2026-12-26T22:00:00Z', 900)", [raw.id]);
  const r = await get({ what: 'steps', by: 'year' });
  assert.equal(r.months.length, 12); assert.deepEqual(r.days, []);
  assert.deepEqual(r.months[0], ['2026-01', 5000, 2]); assert.deepEqual(r.months[11], ['2026-12', 9000, 1]);
});

test('what made up the number, and odd requests are refused', async () => {
  await day('2026-12-29', { screen_minutes: 90, top_apps: JSON.stringify({ Claudefordesktop: 60, Slack: 30 }) });
  await day('2026-12-28', { screen_minutes: 60, top_apps: JSON.stringify({ Claudefordesktop: 60 }) });
  const r = await get({ what: 'screen' });
  assert.deepEqual(r.most, [{ name: 'Claude', value: 2 }, { name: 'Slack', value: 0.5 }]); assert.equal(r.average, 1.25);
  await assert.rejects(get({ what: 'constructor' }), /no such page/);
  await assert.rejects(get({ by: 'decade' }), /week, month or year/);
  await assert.rejects(get({ to: '2026-02-31' }), /could not be read/);
  assert.equal((await get({ to: '2030-01-01' })).to, '2026-12-30', 'never past today');
  for (const what of ['code', 'sent', 'commits', 'songs', 'messages']) for (const by of ['week', 'month', 'year']) await get({ what, by });
});
