import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server.js';
import { forPerson, search } from '../src/features/journal.js';
import { setup } from './helper.js';

let t, app, base, cookie, n = 0;
before(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; cookie = (await post('/api/login', { password: 'setup-password' })).headers.get('set-cookie').split(';')[0]; });
after(async () => { await app.close(); await t.done(); });
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const get = async (path, status = 200) => { const r = await fetch(`${base}/api/${path}`, { headers: { cookie } }); assert.equal(r.status, status, path); return r.json(); };
const send = async (path, body, status = 200) => { const r = await post('/api/' + path, body, { cookie }); const j = await r.json(); assert.equal(r.status, status, JSON.stringify(j)); return j; };
const read = (sql, v) => t.db.reader.query(sql, v).then((r) => r.rows);
const changes = async () => (await t.db.q('SELECT count(*) AS n FROM mine.history'))[0].n;
const older = () => t.db.q("UPDATE mine.history SET at = at - interval '11 minutes'");
const add = async (name) => (await send('people/add', { name })).id;
const put = (source, kind, payload) => ({ source, account: 'a', kind, id: `j${++n}`, payload });
const D = '2026-11-10';

test('a day with nothing written still answers, and needs signing in', async () => {
  assert.equal((await fetch(`${base}/api/journal?day=${D}`)).status, 401);
  const d = await get(`journal?day=${D}`);
  assert.deepEqual([d.day, d.body, d.people], [D, '', []]); assert.match(d.today, /^\d{4}-\d\d-\d\d$/);
  assert.equal((await get('journal')).day, d.today, 'no day means today');
  await get('journal?day=2026-02-31', 400); await get('journal?day=x', 400);
  assert.equal((await fetch(base + '/journal')).status, 200);
});

test('one sitting is one change, however many times it saved', async () => {
  const start = await changes(); let { rev } = await get(`journal?day=${D}`), first;
  for (const body of ['Sai', 'Sailed', 'Sailed all day.']) { const r = await send('journal', { day: D, body, rev, pen: 'p1' }); rev = r.rev; first ??= r.id; assert.equal(r.id, first); }
  assert.equal(await changes(), start + 1);
  assert.equal((await get(`journal?day=${D}`)).body, 'Sailed all day.');
  const same = await send('journal', { day: D, body: 'Sailed all day.', rev, pen: 'p1' }); assert.equal(same.id, null, 'nothing changed, so nothing to undo');
  await older();
  const a = await send('journal', { day: D, body: 'Sailed all day. Then', rev, pen: 'p1' }), b = await send('journal', { day: D, body: 'Sailed all day. Then slept.', rev: a.rev, pen: 'p1' });
  assert.notEqual(a.id, first); assert.equal(b.id, a.id); assert.equal(await changes(), start + 2);
  await send('undo', { id: a.id }); assert.equal((await get(`journal?day=${D}`)).body, 'Sailed all day.', 'back to before this sitting');
  await send('undo', { id: first }); assert.equal((await get(`journal?day=${D}`)).body, '');
  const again = await send('journal', { day: D, body: 'Second try', rev: (await get(`journal?day=${D}`)).rev, pen: 'p2' }); assert.equal((await get(`journal?day=${D}`)).body, 'Second try', 'a day that was undone can be written again');
  await send('undo', { id: again.id }); assert.equal((await get(`journal?day=${D}`)).body, '');
});

test('two places writing the same day never lose words', async () => {
  const day = '2026-11-11', { rev } = await get(`journal?day=${day}`), a = await send('journal', { day, body: 'From the laptop', rev, pen: 'laptop' });
  const b = await send('journal', { day, body: 'From the phone', rev, pen: 'phone' });
  assert.deepEqual([b.clash, b.body, b.rev], [true, 'From the laptop', a.rev]); assert.equal((await get(`journal?day=${day}`)).body, 'From the laptop');
  await send('journal', { day, body: 'From the laptop, more', rev, pen: 'laptop' });
  assert.equal((await get(`journal?day=${day}`)).body, 'From the laptop, more', 'an answer that never arrived does not look like somebody else');
  const both = await Promise.all(['one', 'two', 'three'].map((x) => send('journal', { day: '2026-11-12', body: x, rev, pen: x })));
  assert.equal(both.filter((x) => !x.clash).length, 1); assert.equal((await t.db.q("SELECT count(*) AS n FROM mine.journal WHERE day = '2026-11-12'"))[0].n, 1);
});

test('tagging someone puts the entry with them, also after a merge, and taking the name out takes it away', async () => {
  const ann = await add('Ann Doe'), bo = await add('Bo'), day = '2026-11-13'; let { rev } = await get(`journal?day=${day}`);
  const people = [{ id: ann, as: 'Ann Doe' }, { id: bo, as: 'Bo' }];
  let r = await send('journal', { day, body: 'Lunch with @Ann Doe. @Bob was there', rev, people, pen: 'p' });
  assert.deepEqual((await get(`journal?day=${day}`)).people.map((p) => [p.id, p.as, p.name]), [[ann, 'Ann Doe', 'Ann Doe']], 'Bob is not Bo');
  assert.deepEqual((await forPerson(t.db, ann)).map((e) => [e.day, e.body]), [[day, 'Lunch with @Ann Doe. @Bob was there']]);
  assert.deepEqual(await forPerson(t.db, bo), []);
  const anne = await add('Anne Doe'); await send('people/merge', { keep: anne, other: ann });
  assert.equal((await forPerson(t.db, anne)).length, 1); assert.deepEqual((await get(`journal?day=${day}`)).people.map((p) => [p.id, p.as, p.name]), [[anne, 'Ann Doe', 'Anne Doe']]);
  assert.deepEqual(await read('SELECT day, body, people FROM life.journal WHERE day = $1', [day]), [{ day, body: 'Lunch with @Ann Doe. @Bob was there', people: 'Anne Doe' }], 'the assistant can read it');
  rev = r.rev; r = await send('journal', { day, body: 'Lunch', rev, people, pen: 'p' });
  assert.deepEqual(await forPerson(t.db, anne), []);
  await send('journal', { day, body: 'Hi @Nobody', rev: r.rev, people: [{ id: 999999, as: 'Nobody' }], pen: 'p' }); assert.deepEqual((await get(`journal?day=${day}`)).people, []);
});

test('it is found by words, and marks its days, but not when emptied', async () => {
  const day = '2026-10-05'; const r = await send('journal', { day, body: 'The **harbour** was glassy and cold', rev: (await get(`journal?day=${day}`)).rev, pen: 'p' });
  for (const q of ['harbour', 'glass', 'cold harbour']) { const [hit] = await search(t.db, q); assert.equal(hit?.day, day, q); assert.match(hit.snippet, /\*\*/); }
  assert.equal((await search(t.db, 'harbour'))[0].snippet.split('**').length % 2, 1, 'marks come in pairs');
  assert.deepEqual([await search(t.db, ''), await search(t.db, 'zebra')], [[], []]); assert.equal((await get('journal/find?q=harbour')).length, 1);
  assert.deepEqual(await get('journal/month?month=2026-10'), { month: '2026-10', days: [day] }); await get('journal/month?month=2026-13', 400);
  await send('journal', { day, body: '  \n', rev: r.rev, pen: 'p' });
  assert.deepEqual((await get('journal/month?month=2026-10')).days, []); assert.deepEqual(await search(t.db, 'harbour'), []); assert.equal((await read('SELECT * FROM life.journal WHERE day = $1', [day])).length, 0);
});

test('days that have not happened, days that are not days and very long entries are refused', async () => {
  await send('journal', { day: '2199-01-01', body: 'x', rev: 'x' }, 400); await send('journal', { day: 'soon', body: 'x' }, 400);
  assert.match((await send('journal', { day: D, body: 'x'.repeat(200_001), rev: 'x' }, 400)).error, /too long/);
});

test('the day fills itself in from what was collected', async () => {
  const day = '2026-09-15', at = (time) => `${day}T${time}:00+12:00`, mia = await add('Mia Example');
  await send('people/address', { person: mia, value: '+64 21 555 0177' });
  const msg = (time, mine) => put('imessage', 'message', { chat: 'Mia Example', chat_id: '+64215550177', from: mine ? null : 'Mia Example', mine, text: 'hi', at: at(time) });
  const event = (summary, more = {}) => put('calendar', 'event', { calendar: 'c', summary, start: { dateTime: at('09:00') }, end: { dateTime: at('10:00') }, ...more });
  await t.store.putRecords([msg('08:00', true), msg('08:05', false), msg('23:30', false), put('imessage', 'message', { chat: 'Mia Example', chat_id: '+64215550177', mine: true, text: 'next day', at: '2026-09-16T00:10:00+12:00' }),
    put('calls', 'call', { who: '+64 21 555 0177', at: at('12:00'), seconds: 60, outgoing: true }),
    event('Dentist'), event('Dentist'), event('Free - Leo'), event('Not going', { attendees: [{ self: true, responseStatus: 'declined' }] }), event('Holiday', { start: { date: '2026-09-14' }, end: { date: '2026-09-16' } }),
    put('photos', 'photo', { at: at('13:00'), place: 'Lake Example' }), put('photos', 'photo', { at: at('13:01'), place: 'Lake Example' })]);
  await send('moment', { title: 'First sail', day, place: 'The bay', people: [mia] });
  await app.scheduler.refreshDays();
  await t.db.q('INSERT INTO life.days (day, sleep_hours, steps, coding_minutes) VALUES ($1, 7.5, 9000, 95) ON CONFLICT (day) DO UPDATE SET sleep_hours = 7.5, steps = 9000, coding_minutes = 95', [day]);
  const raw = async () => (await t.db.q("INSERT INTO core.raw (source, account, kind, ext_id, payload, hash) VALUES ('x', 'a', 'x', $1, '{}', 'x') RETURNING id", [`x${++n}`]))[0].id;
  for (const [who, amount, transfer] of [['Corner Cafe', -6.5, false], ['Corner Cafe', -4, false], ['Savings', -100, true], ['Wages', 50, false]]) await t.db.q("INSERT INTO life.money_tx (raw_id, account_id, at, amount, currency, merchant, is_transfer, source) VALUES ($1, 'a1', $2, $3, 'NZD', $4, $5, 'bank')", [await raw(), at('12:30'), amount, who, transfer]);
  for (const track of ['One', 'Two']) await t.db.q("INSERT INTO life.plays (raw_id, at, track, artist, source) VALUES ($1, $2, $3, 'The Example', 'music')", [await raw(), at('15:00'), track]);
  await t.db.q("INSERT INTO life.coding (raw_id, day, project, seconds, source) VALUES ($1, $2, 'boat-app', 5700, 'x')", [await raw(), day]);
  const f = await get(`journal/facts?day=${day}`);
  assert.deepEqual(f.people.map((p) => [p.name, p.messages, p.calls, p.emails]), [['Mia Example', 3, 1, 0]], 'by local midnight');
  assert.deepEqual(f.events.map((e) => [e.title, e.all_day]), [['Holiday', true], ['First sail', true], ['Dentist', false]]);
  assert.deepEqual([f.sleep.hours, f.steps, f.coding.minutes, f.coding.projects], [7.5, 9000, 95, ['boat-app']]);
  assert.deepEqual([f.spent.total, f.spent.currency, f.spent.at], [10.5, 'NZD', [{ who: 'Corner Cafe', amount: 10.5 }]]);
  assert.deepEqual([f.songs.count, f.songs.artists, f.photos, f.places], [2, ['The Example'], 2, ['Lake Example', 'The bay']]);
  const empty = await get('journal/facts?day=2001-01-01'); assert.deepEqual([empty.people, empty.events, empty.sleep, empty.steps, empty.spent, empty.songs, empty.coding, empty.places], [[], [], null, null, null, null, null, []]);
});

test('on this day looks at earlier years, from entries and from what was collected', async () => {
  await send('journal', { day: '2024-09-15', body: 'Rained. Stayed in.', rev: (await get('journal?day=2024-09-15')).rev, pen: 'p' });
  await t.store.putRecords([put('imessage', 'message', { chat: 'Mia Example', chat_id: '+64215550177', mine: true, text: 'hello', at: '2025-09-15T10:00:00+12:00' }), put('photos', 'photo', { at: '2025-09-15T11:00:00+12:00', place: 'The Zoo' })]);
  await app.scheduler.refreshDays();
  const past = await get('journal/past?day=2026-09-15');
  assert.deepEqual(past.map((p) => [p.day, p.years, p.body, p.people, p.photos, p.places]), [['2025-09-15', 1, '', ['Mia Example'], 1, ['The Zoo']], ['2024-09-15', 2, 'Rained. Stayed in.', [], 0, []]]);
  assert.deepEqual(await get('journal/past?day=2001-01-01'), []);
});

test('typing @ offers people, the ones from that day first', async () => {
  await add('Mike Other');
  assert.deepEqual((await get('journal/people?q=mi&day=2026-09-15')).map((p) => p.name), ['Mia Example', 'Mike Other']);
  assert.equal((await get('journal/people?q=&day=2026-09-15'))[0].name, 'Mia Example'); assert.equal((await get('journal/people?q=exam&day=2026-09-15'))[0].name, 'Mia Example', 'any word of the name'); assert.deepEqual(await get('journal/people?q=%25&day=2026-09-15'), []);
});

test('the page knows when a name is being typed', async () => {
  const { tagging } = await import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(new URL('../src/ui/journal.js', import.meta.url), 'utf8').replace(/^import .*$/gm, ''))}`);
  assert.deepEqual(tagging('Saw @Mi', []), { from: 4, q: 'Mi' }); assert.deepEqual(tagging('@', []), { from: 0, q: '' }); assert.deepEqual(tagging('(@Mia T', []), { from: 1, q: 'Mia T' });
  for (const s of ['me@example', 'Saw Mia', '@Mia\nand', '@ hello', '@Mia Tane went to the']) assert.equal(tagging(s, []), null, s);
  assert.equal(tagging('@Mia Tane w', ['Mia Tane']), null, 'already chosen');
});
