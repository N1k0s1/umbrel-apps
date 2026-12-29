import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server.js';
import { makeHome } from '../src/home.js';
import { makeEdits } from '../src/edits.js';
import { makeMoments } from '../src/moments.js';
import { makePeople } from '../src/people.js';
import { makeReminders } from '../src/reminders.js';
import { makeTouch } from '../src/touch.js';
import { setup } from './helper.js';

// Wednesday 30 December 2026, 7:42 pm in Auckland.
const NOW = new Date('2026-12-30T06:42:00Z');
let t, app, home, n = 0;
const event = (summary, start, end, more = {}) => ({ source: 'calendar', account: more.account || 'a', kind: 'event', id: `c/${++n}`, payload: { calendar: 'c', summary, start: start.length === 10 ? { date: start } : { dateTime: start }, end: end.length === 10 ? { date: end } : { dateTime: end }, ...more } });
const reminder = (title, due, done = false) => ({ source: 'reminders', account: 'mac', kind: 'reminder', id: `r${++n}`, payload: { title, due, done } });
const message = (chat, at, mine) => ({ source: 'imessage', account: 'mac', kind: 'message', id: `m${++n}`, payload: { chat, chat_id: '+64215550' + chat.length, from: mine ? null : chat, mine, text: 'hello', at } });
const day = (d, v) => t.db.q(`INSERT INTO life.days (day, ${Object.keys(v)}) VALUES ($1, ${Object.keys(v).map((_, i) => '$' + (i + 2))}) ON CONFLICT (day) DO UPDATE SET ${Object.keys(v).map((k, i) => `${k} = $${i + 2}`)}`, [d, ...Object.values(v)]);
const back = (d) => new Date(NOW - d * 864e5).toISOString().slice(0, 10);
const sample = (metric, at, value) => ({ source: 'apple-health', account: 'iphone', kind: 'sample', id: `h${++n}`, payload: { metric, date: at, qty: value, units: 'count', source: 'Watch' } });

before(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); home = makeHome(t.db, { reminders: makeReminders(t.db, makeEdits(t.db), t.store), touch: makeTouch(t.db, makeEdits(t.db)), moments: makeMoments(t.db, makeEdits(t.db), makePeople(t.db, makeEdits(t.db))) }); });
after(async () => { await app.scheduler.stop(); await t.done(); });

test('with nothing stored it still answers', async () => {
  const h = await home.get(NOW);
  assert.equal(h.today, '2026-12-30'); assert.equal(h.hour, 19);
  assert.deepEqual([h.events, h.reminders, h.touch, h.birthdays, h.metrics, h.days], [[], [], [], [], [], []]);
  assert.equal(h.sleep, null); assert.equal(h.spending, null); assert.equal(h.screen, null);
});

test('the week shows each event once, and not what other people have blocked out', async () => {
  await t.store.putRecords([
    event('Dentist', '2026-12-30T09:00:00+13:00', '2026-12-30T10:00:00+13:00'),
    event('Dentist', '2026-12-30T09:00:00+13:00', '2026-12-30T10:00:00+13:00', { account: 'b' }),
    event('Free - Leo', '2026-12-30T15:00:00+13:00', '2026-12-30T18:00:00+13:00'), event('Leo - Unavailable', '2026-12-30T08:00:00+13:00', '2026-12-30T09:00:00+13:00'), event('OOO \u2013 Mia', '2026-12-30', '2027-01-02'),
    event('Free lunch at the club', '2026-12-31T12:00:00+13:00', '2026-12-31T13:00:00+13:00'),
    event('Turned down', '2026-12-31T14:00:00+13:00', '2026-12-31T15:00:00+13:00', { attendees: [{ self: true, responseStatus: 'declined' }] }),
    event('Regatta', '2026-12-29', '2027-01-01'), event('Next month', '2027-01-20T09:00:00+13:00', '2027-01-20T10:00:00+13:00'),
  ]);
  const { events } = await home.get(NOW);
  assert.deepEqual(events.map((e) => [e.title, e.from, e.to, e.all_day]), [['Regatta', '2026-12-29', '2026-12-31', true], ['Dentist', '2026-12-30', '2026-12-30', false], ['Free lunch at the club', '2026-12-31', '2026-12-31', false]]);
});

test('reminders due this week or lately missed show, finished and old ones do not', async () => {
  await t.store.putRecords([reminder('Post the form', '2026-12-30T05:00:00Z'), reminder('Done already', '2026-12-30T05:00:00Z', true), reminder('Call the bank', '2026-12-20T05:00:00Z'), reminder('From winter', '2026-07-20T05:00:00Z'), reminder('No date', null)]);
  assert.deepEqual((await home.get(NOW)).reminders.map((r) => [r.title, r.day]), [['Call the bank', '2026-12-20'], ['Post the form', '2026-12-30']]);
});

test('each measure is compared with a usual day, and says which day it is from', async () => {
  for (let d = 1; d <= 20; d++) await day(back(d), { sleep_hours: 7, steps: 8000, messages: 10, emails_sent: 1, spent: d <= 7 ? 10 : 20 });
  await day(back(0), { steps: 5000, screen_minutes: 90, top_apps: { MobileSMS: 35, Claudefordesktop: 20, Claude: 10, Finder: 0 }, messages: 3 });
  await day(back(2), { sleep_hours: 6 });
  await t.db.q("UPDATE life.days SET sleep_hours = NULL WHERE day = $1", [back(1)]);
  await t.store.putRecords([sample('step_count', '2026-12-30 19:00:00 +1300', 5)]);
  const h = await home.get(NOW), by = Object.fromEntries(h.metrics.map((m) => [m.key, m]));
  assert.deepEqual([by.sleep.value, by.sleep.usual, by.sleep.day], [6, 7, back(2)]);
  assert.deepEqual([by.steps.value, by.steps.usual, by.steps.day], [5000, 8000, back(0)]);
  assert.equal(h.sleep.hours, 6);
  assert.deepEqual(h.screen.apps, [['Messages', 35], ['Claude', 30]]);
  assert.deepEqual([h.spending.week, h.spending.before], [60, 130], 'today counts, so six of the cheap days are in this week');
  assert.deepEqual(h.days.at(-1), [back(0), 3, 5000, null, 0, 0]); assert.equal(h.days.at(-2)[4], 10); assert.equal(h.totals.messages, 203);
});

test('a day the phone stopped halfway through is not shown as a real count', async () => {
  await t.db.q('DELETE FROM life.health_samples'); await t.store.putRecords([sample('step_count', '2026-12-28 09:00:00 +1300', 5)]);
  await t.db.q('UPDATE life.days SET steps = NULL WHERE day > $1', [back(2)]); await day(back(2), { steps: 127 });
  const m = (await home.get(NOW)).metrics.find((x) => x.key === 'steps');
  assert.deepEqual([m.value, m.day], [8000, back(3)]);
  await t.db.q('UPDATE life.days SET sleep_hours = NULL WHERE day > $1', [back(12)]);
  const h = await home.get(NOW);
  assert.deepEqual([h.sleep.day, h.sleep.old, h.metrics.some((x) => x.key === 'sleep')], [back(12), true, false], 'a source that stopped says so, and is not compared');
});

test('events from the last week stay, older ones do not', async () => {
  await t.store.putRecords([event('Last Friday', '2026-12-25T01:00:00Z', '2026-12-25T02:00:00Z'), event('Before that', '2026-12-22T01:00:00Z', '2026-12-22T02:00:00Z')]);
  assert.deepEqual((await home.get(NOW)).events.map((e) => e.title).filter((x) => /Last Friday|Before that/.test(x)), ['Last Friday']);
});

test('reminders from another app stay on Home, once, and cannot be ticked here', async () => {
  await t.store.putRecords([{ source: 'personal-os', account: 'os', kind: 'reminder', id: 'o1', payload: { title: 'Defer the offer', due: '2027-01-01T21:00:00.000Z' } }, { source: 'personal-os', account: 'os', kind: 'reminder', id: 'o2', payload: { title: 'post the form', due: '2026-12-30T05:00:00.000Z' } }]);
  assert.deepEqual((await home.get(NOW)).reminders.map((r) => [r.title, r.day, !!r.key]), [['Call the bank', '2026-12-20', true], ['Post the form', '2026-12-30', true], ['Defer the offer', '2027-01-02', false]]);
});

test('people gone quiet are ones there was a real back and forth with', async () => {
  const at = (d) => new Date(NOW - d * 864e5).toISOString();
  const lots = (name, d, both = true) => Array.from({ length: 50 }, (_, i) => message(name, at(d + i / 3), both ? i % 2 === 0 : false));
  await t.store.putRecords([...lots('Isla Fraser', 40), ...lots('Still Talking', 2), ...lots('Broadcast List Co', 45, false), ...lots('Years Ago Friend', 400)]);
  await app.people.match();
  assert.deepEqual((await home.get(NOW)).touch.map((p) => [p.name, p.every]), [['Isla Fraser', null]]);
  // Once there is a rhythm, whoever is due comes first.
  const touch = makeTouch(t.db, makeEdits(t.db)), id = (await app.people.list({ q: 'years ago' })).people[0].id;
  await touch.set(id, 365);
  const h = await home.get(NOW);
  assert.deepEqual([h.touch.map((p) => [p.name, p.every]), h.touch_due], [[['Years Ago Friend', 365], ['Isla Fraser', null]], 1]);
});

test('birthdays in the next two weeks show, across the new year and without a year', async () => {
  const make = async (name, birthday) => app.people.change(await app.people.add(name), { birthday });
  await make('Soon Sam', '2009-01-07'); await make('No Year Noa', '--01-02'); await make('Later Lee', '2009-03-07'); await make('Leap Lou', '2008-02-29');
  assert.deepEqual((await home.get(NOW)).birthdays.map((b) => [b.name, b.day, b.turns]), [['No Year Noa', '2027-01-02', null], ['Soon Sam', '2027-01-07', 18]]);
  assert.deepEqual((await home.get(new Date('2027-02-20T00:00:00Z'))).birthdays.map((b) => [b.name, b.day]), [['Leap Lou', '2027-03-01']]);
});
