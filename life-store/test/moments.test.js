import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import { makeFind } from '../src/find.js';
import { makeMoments } from '../src/moments.js';
import { makePeople } from '../src/people.js';
import { setup } from './helper.js';

let t, people, moments, edits, ann, bo, cy, n = 0;
const ago = (d, h = 0) => new Date(Date.now() - d * 86_400_000 - h * 3_600_000).toISOString();
const card = (name, email) => ({ source: 'contacts', kind: 'contact', id: email, payload: { name, emails: [email] } });
const event = (summary, d, guests = [], id = `e${++n}`, account = 'a', cal = 'cal') => ({ source: 'calendar', account, kind: 'event', id: `${cal}/${id}`, payload: { calendar: cal, summary, location: 'The club', start: { dateTime: ago(d) }, end: { dateTime: ago(d, -1) }, attendees: guests.map((email) => ({ email })) } });
const mail = (from, d) => ({ source: 'gmail', kind: 'email', id: `m${++n}`, payload: { from, to: 'me@example.com', subject: 'Hi', text: 'Body', thread: `t${n}`, labels: [], date: ago(d) } });
const [A, B, C] = ['ann@example.com', 'bo@example.com', 'cy@example.com'];
beforeEach(async () => {
  t = await setup(); edits = makeEdits(t.db); people = makePeople(t.db, edits); moments = makeMoments(t.db, edits, people);
  await t.store.putRecords([card('Ann Doe', A), card('Bo Poe', B), card('Cy Roe', C)]); await people.match();
  [ann, bo, cy] = ['Ann Doe', 'Bo Poe', 'Cy Roe'].map((x) => x); const all = (await people.list({ show: 'all' })).people; [ann, bo, cy] = [ann, bo, cy].map((x) => all.find((p) => p.name === x).id);
});
afterEach(() => t.done());
const load = (...r) => t.store.putRecords(r.flat());
const names = (e) => e.people.map((p) => p.name).sort();

test('a person\'s story is meetings and moments, with messages and email only counted', async () => {
  await load(event('Regatta', 3, [A, B]), mail(A, 2), mail(A, 40));
  const s = await moments.story(ann);
  assert.deepEqual(s.entries.map((e) => [e.title, names(e)]), [['Regatta', ['Bo Poe']]]);
  assert.equal(s.months.reduce((x, m) => x + m.emails, 0), 2);
  assert.equal(s.latest.title, 'Hi');
  assert.equal(+new Date(s.met_at), +s.entries[0].at);
  assert.deepEqual(s.often.map((p) => [p.name, p.n]), [['Bo Poe', 1]]);
});

test('a meeting with notes and its calendar event are one entry', async () => {
  await load(event('Weekly sync', 3, [A]), { source: 'granola', kind: 'meeting', id: 'g1', payload: { title: 'Weekly sync', start: ago(3), at: ago(3), created_at: ago(3), attendees: [{ email: A }], people: [{ email: A }], summary: 'Notes' } });
  const s = await moments.story(ann);
  assert.equal(s.entries.length, 1);
});

test('someone can be added to an event they were not invited to, on every copy and repeat', async () => {
  await load(event('Dinner', 10, [A], 'din_20261201T000000Z'), event('Dinner', 3, [A], 'din_20261208T000000Z'), event('Dinner', 3, [A], 'din_20261208T000000Z', 'b', 'other'));
  const ref = (await moments.story(ann)).entries[0].ref, { id } = await moments.join({ ref, person: cy });
  assert.deepEqual(names(await moments.event(ref)), ['Ann Doe', 'Cy Roe']);
  const s = await moments.story(cy);
  assert.deepEqual(s.entries.map((e) => [e.title, e.count, names(e)]), [['Dinner', 2, ['Ann Doe']]]);
  await assert.rejects(moments.join({ ref, person: cy }), /already/);
  await assert.rejects(moments.join({ ref, person: ann }), /already/);
  await people.undo(id);
  assert.deepEqual((await moments.story(cy)).entries, []);
  await moments.join({ ref, person: cy });
  const guest = (await moments.event(ref)).people.find((p) => p.name === 'Cy Roe').guest;
  await moments.leave(guest);
  assert.deepEqual(names(await moments.event(ref)), ['Ann Doe']);
  // It survives the calendar being read again.
  await moments.join({ ref, person: cy }); await t.store.rebuild('calendar');
  assert.equal((await moments.story(cy)).entries.length, 1);
});

test('a moment of my own shows for everyone in it, and can be changed, removed and undone', async () => {
  const { key } = await moments.save({ title: 'Camping', day: '2026-07-04', place: 'Goat Island', body: 'It rained', people: [ann, bo] });
  const at = async (p) => (await moments.story(p)).moments.map((m) => [m.title, m.day, names(m)]);
  assert.deepEqual(await at(ann), [['Camping', '2026-07-04', ['Bo Poe']]]);
  const { id } = await moments.save({ id: key, title: 'Camping trip', people: [ann, cy] });
  assert.deepEqual(await at(bo), []);
  assert.deepEqual(await at(cy), [['Camping trip', '2026-07-04', ['Ann Doe']]]);
  await people.undo(id);
  assert.deepEqual(await at(bo), [['Camping', '2026-07-04', ['Ann Doe']]]);
  const gone = await moments.remove(key);
  assert.deepEqual(await at(ann), []);
  await people.undo(gone.id);
  assert.deepEqual(await at(ann), [['Camping', '2026-07-04', ['Bo Poe']]]);
  assert.deepEqual((await makeFind(t.db, people).search({ q: 'goat island' })).moments.map((m) => m.title), ['Camping']);
  assert.deepEqual((await t.db.reader.query('SELECT title, people FROM life.moments')).rows, [{ title: 'Camping', people: 'Ann Doe, Bo Poe' }]);
});

test('the events page lists what was shared with people, once, with my own moments among them', async () => {
  await load(event('Regatta', 3, [A, B], 'r1'), event('Regatta', 3, [A, B], 'r1', 'b', 'other'), event('Alone', 4), event('Bo - Free', 5, [B]), event('Next one', -4, [B]));
  await moments.save({ title: 'Lunch', day: ago(6).slice(0, 10), people: [cy] });
  const titles = async (o) => (await moments.list(o)).entries.map((e) => e.title);
  assert.deepEqual(await titles(), ['Regatta', 'Lunch']);
  assert.deepEqual(names((await moments.list()).entries[0]), ['Ann Doe', 'Bo Poe']);
  assert.deepEqual(await titles({ all: true }), ['Regatta', 'Alone', 'Lunch']);
  assert.deepEqual(await titles({ person: cy }), ['Lunch']);
  assert.deepEqual(await titles({ q: 'reg' }), ['Regatta']);
  assert.deepEqual(await titles({ when: 'coming' }), ['Next one']);
  assert.equal((await moments.list({ limit: 1 })).next, 1);
});

test('merging keeps events and moments', async () => {
  await load(event('Regatta', 3, [A]));
  const ref = (await moments.story(ann)).entries[0].ref; await moments.join({ ref, person: bo }); await moments.save({ title: 'Lunch', day: '2026-12-01', people: [bo] });
  await people.merge(cy, bo);
  const s = await moments.story(cy);
  assert.deepEqual([s.entries.map((e) => e.title), s.moments.map((m) => m.title)], [['Regatta'], ['Lunch']]);
});

test('nonsense is refused', async () => {
  await assert.rejects(moments.save({ title: ' ', day: '2026-01-01', people: [ann] }), /title/);
  await assert.rejects(moments.save({ title: 'x', day: '2026-02-31', people: [ann] }), /day/);
  await assert.rejects(moments.save({ title: 'x', day: '2026-01-01', people: [999] }), /Nobody/);
  await assert.rejects(moments.save({ title: 'x', day: '2026-01-01', people: [] }), /somebody/);
  await assert.rejects(moments.event(999), /no longer there/);
});
