import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { makeEdits } from '../src/edits.js';
import { makePeople } from '../src/people.js';
import { makeReminders } from '../src/reminders.js';
import { setup } from './helper.js';

let t, people, edits, reminders;
beforeEach(async () => { t = await setup(); edits = makeEdits(t.db); people = makePeople(t.db, edits); reminders = makeReminders(t.db, edits, t.store); });
afterEach(() => t.done());

const MADE = '2026-12-01T00:00:00.000Z';
const on = (id, o = {}) => ({ id, title: `Do ${id}`, note: null, due: null, done: false, done_at: null, list: 'Reminders', repeats: false, created: MADE, modified: MADE, ...o });
/** What the Mac sends: everything it can see, and what became of the changes it was given. */
const mac = (all, results, device = 'mac') => reminders.sync({ device, reminders: all, results });
const titles = async (o) => (await reminders.list(o)).reminders.map((r) => r.title);
const only = async (o) => { const l = await reminders.list(o); assert.equal(l.reminders.length, 1); return l.reminders[0]; };

test('shows what the Mac sees, soonest first, with ticked ones apart', async () => {
  await mac([on('a'), on('b', { due: '2027-01-05' }), on('c', { due: '2027-01-02T04:00:00.000Z' }), on('d', { done: true, done_at: MADE })]);
  assert.deepEqual(await titles(), ['Do c', 'Do b', 'Do a']);
  assert.deepEqual(await titles({ show: 'done' }), ['Do d']);
  const l = await reminders.list();
  assert.deepEqual(l.lists, ['Reminders']);
  assert.equal(l.reminders[1].due, '2027-01-05');
  assert.ok(Date.now() - new Date(l.mac.seen_at) < 60_000);
});

test('one deleted on the phone goes away, one ticked and then cleared stays in the history', async () => {
  await mac([on('a'), on('b', { done: true, done_at: MADE })]);
  await mac([]);
  assert.deepEqual(await titles(), []);
  assert.deepEqual(await titles({ show: 'done' }), []);
  assert.deepEqual((await t.db.q("SELECT title FROM life.items WHERE kind = 'reminder'")).map((r) => r.title), ['Do b']);
  await mac([on('a')]);
  assert.deepEqual(await titles(), ['Do a']);
});

test('a sync that sends no list leaves everything where it is', async () => {
  await mac([on('a')]);
  await reminders.sync({ device: 'mac' });
  assert.deepEqual(await titles(), ['Do a']);
});

test('a new one shows at once, is made once, and keeps who it is about', async () => {
  const ann = await people.add('Ann Doe');
  await mac([]);
  const { id } = await reminders.add({ title: ' Call Ann ', due: '2027-01-02T17:00:00+13:00', person: ann, page: 'http://box.example:38591/people/1?x=1' });
  let r = await only();
  assert.deepEqual([r.title, r.waiting, r.due, r.list, r.person.name, r.page], ['Call Ann', true, '2027-01-02T04:00:00.000Z', 'Life Store', 'Ann Doe', '/people/1?x=1']);
  const { changes: [c] } = await mac([]);
  assert.equal(c.op, 'create');
  assert.equal(c.fields.note, 'http://box.example:38591/people/1?x=1');
  const { changes } = await mac([on('new', { title: 'Call Ann', list: 'Life Store' })], [{ id: c.id, status: 'done', reminder: 'new' }]);
  assert.deepEqual(changes, []);
  r = await only({ person: ann });
  assert.deepEqual([r.key, r.waiting, r.person.id, r.page], ['new', false, ann, '/people/1?x=1']);
  await assert.rejects(reminders.undo(id), /already in Apple Reminders/);
  await mac([]);
  assert.deepEqual((await mac([])).changes, []);
  assert.deepEqual(await titles(), []);
});

test('a change shows at once, goes to the Mac with what was there before, and is not sent again', async () => {
  await mac([on('a', { note: 'old' })]);
  await reminders.change('a', { title: 'Better', note: '', due: '2027-02-01' });
  assert.deepEqual((({ title, note, due, waiting }) => [title, note, due, waiting])(await only()), ['Better', null, '2027-02-01', true]);
  const { changes: [c] } = await mac([on('a', { note: 'old' })]);
  assert.deepEqual([c.op, c.reminder, c.fields, c.was], ['change', 'a', { title: 'Better', note: null, due: '2027-02-01' }, { title: 'Do a', note: 'old', due: null }]);
  assert.deepEqual((await mac([on('a', { title: 'Better', due: '2027-02-01' })], [{ id: c.id, status: 'done', reminder: 'a' }])).changes, []);
  assert.equal((await only()).waiting, false);
});

test('changes to the same reminder go one at a time, even before it exists', async () => {
  await reminders.add({ title: 'One' });
  const r = await only();
  await reminders.change(r.key, { title: 'Two' });
  await reminders.change(r.key, { done: true });
  assert.deepEqual(await titles({ show: 'done' }), ['Two']);
  const a = await mac([]);
  assert.deepEqual(a.changes.map((c) => c.op), ['create']);
  const b = await mac([on('x', { title: 'One' })], [{ id: a.changes[0].id, status: 'done', reminder: 'x' }]);
  assert.deepEqual(b.changes.map((c) => [c.reminder, c.fields]), [['x', { title: 'Two' }]]);
  const c = await mac([on('x', { title: 'Two' })], [{ id: b.changes[0].id, status: 'done', reminder: 'x' }]);
  assert.deepEqual(c.changes.map((x) => x.fields), [{ done: true }]);
  await reminders.change(r.key, { title: 'Three' }); // the name it had before it was made still works
});

test('undo takes back a waiting change, and sends the reverse of one that was made', async () => {
  await mac([on('a')]);
  const first = await reminders.change('a', { title: 'Better' });
  await reminders.undo(first.id);
  assert.deepEqual(await titles(), ['Do a']);
  assert.deepEqual((await mac([on('a')])).changes, []);

  const second = await reminders.change('a', { done: true });
  const { changes: [c] } = await mac([on('a')]);
  await assert.rejects(reminders.undo(second.id), /on its way/);
  await mac([on('a', { done: true, done_at: MADE })], [{ id: c.id, status: 'done', reminder: 'a' }]);
  await reminders.undo(second.id);
  assert.deepEqual((await mac([on('a', { done: true, done_at: MADE })])).changes.map((x) => x.fields), [{ done: false }]);
  await assert.rejects(reminders.undo(second.id), /already undone/);
});

test('undo will not walk over a later change on the phone', async () => {
  await mac([on('a')]);
  const { id } = await reminders.change('a', { title: 'Mine' });
  const { changes: [c] } = await mac([on('a')]);
  await mac([on('a', { title: 'Phone' })], [{ id: c.id, status: 'done', reminder: 'a' }]);
  await assert.rejects(reminders.undo(id), /changed since/);
});

test('one that lost to the phone, or could not be made, is said and kept', async () => {
  await mac([on('a')]);
  await reminders.change('a', { title: 'Mine' });
  await reminders.add({ title: 'Broken' });
  await reminders.change((await reminders.list()).reminders.find((r) => r.title === 'Broken').key, { done: true });
  const { changes } = await mac([on('a')]);
  const id = (op) => changes.find((c) => c.op === op).id;
  const next = await mac([on('a', { title: 'Phone' })], [{ id: id('change'), status: 'lost', reminder: 'a' }, { id: id('create'), status: 'failed', error: 'No list.' }]);
  assert.deepEqual(next.changes, []);
  const l = await reminders.list();
  assert.deepEqual(l.reminders.map((r) => r.title), ['Phone']);
  assert.deepEqual(l.problems.map((p) => [p.title, p.status]).sort(), [['Broken', 'failed'], ['Mine', 'lost']]);
});

test('two devices never both get the same change', async () => {
  await reminders.add({ title: 'Once' });
  assert.equal((await mac([])).changes.length, 1);
  assert.equal((await mac([], [], 'phone')).changes.length, 0);
  assert.equal((await mac([])).changes.length, 1); // the first one never answered, so it is asked again
  await t.db.q("UPDATE mine.outbox SET taken_at = now() - interval '1 hour'");
  assert.equal((await mac([], [], 'phone')).changes.length, 1);
});

test('a reminder follows its person through a merge', async () => {
  const a = await people.add('Ann Doe'), b = await people.add('Annie Doe');
  await reminders.add({ title: 'Call', person: b });
  await people.merge(a, b);
  assert.equal((await only({ person: a })).person.id, a);
});

test('nonsense is refused', async () => {
  await mac([on('a')]);
  await assert.rejects(reminders.add({ title: '  ' }), /needs a title/);
  await assert.rejects(reminders.add({ title: 'x', due: 'soon' }), /date/);
  await assert.rejects(reminders.add({ title: 'x', due: '2027-02-31' }), /date/);
  await assert.rejects(reminders.add({ title: 'x', due: '2027-02-01T10:00' }), /date/); // no time zone
  await assert.rejects(reminders.add({ title: 'x', page: 'javascript:alert(1)' }), /page/);
  await assert.rejects(reminders.add({ title: 'x', person: 999 }), /person/);
  await assert.rejects(reminders.change('a', {}), /Nothing/);
  await assert.rejects(reminders.change('a', { list: 'Other' }), /Nothing/);
  await assert.rejects(reminders.change('zzz', { done: true }), /no longer there/);
  await assert.rejects(reminders.sync({}), /device/);
});

test('when the Mac has no permission, the page can say so', async () => {
  await mac([on('a')]);
  await reminders.sync({ device: 'mac', error: 'macOS said no' });
  const l = await reminders.list();
  assert.equal(l.mac.error, 'macOS said no');
  assert.equal(l.reminders.length, 1);
});

test('each has its local day, and the count is what is due by today', async () => {
  await mac([on('a', { due: '2026-12-29' }), on('b', { due: '2026-12-30T10:30:00.000Z' }), on('c', { due: '2026-12-30T11:30:00.000Z' }), on('d')]);
  const l = await reminders.list({ now: new Date('2026-12-30T01:00:00Z') });
  assert.equal(l.today, '2026-12-30');
  assert.deepEqual(l.reminders.map((r) => r.day), ['2026-12-29', '2026-12-30', '2026-12-31', null]);
  await mac([on('a', { due: '2020-01-01' }), on('b', { due: '2190-01-01' })]);
  assert.equal(await reminders.due(), 1);
});
