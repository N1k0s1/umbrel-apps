import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, admin, n = 0; before(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; admin = await app.auth.create('admin', 't'); }); after(async () => { await app.close(); await t.done(); });
const send = async (p, b) => { const r = await fetch(`${base}/api/${p}`, { ...(b && { method: 'POST', body: JSON.stringify(b) }), headers: { 'content-type': 'application/json', authorization: `Bearer ${admin}` } }); return { status: r.status, j: await r.json() }; }, get = async (p) => { const r = await send(p); assert.equal(r.status, 200, JSON.stringify(r.j)); return r.j; };
const event = (summary, at, more = {}) => ({ source: 'calendar', account: more.account || 'a', area: more.area || 'personal', kind: 'event', id: `e${++n}`, payload: { calendar: 'c', summary, start: { dateTime: at }, end: { dateTime: new Date(Date.parse(at) + 36e5).toISOString() }, ...more } });

test('flights become trips, from three places at once, and one booked for later is there too', async () => {
  assert.deepEqual((await get('trips')).trips, []);
  await t.store.putRecords([event('Flight to Wellington (JQ 251)', '2026-09-25T06:00:00+12:00', { location: 'Auckland AKL' }), event('Flight to Auckland (JQ 262)', '2026-09-27T17:45:00+13:00', { location: 'Wellington WLG' }), event('Harbour walk', '2026-09-26T10:00:00+12:00'), event('Harbour walk', '2026-09-26T10:00:00+12:00', { account: 'b' }), event('After it all', '2026-09-29T10:00:00+13:00'),
    { source: 'flights', account: 'import', kind: 'note', id: 'f1', payload: { title: 'Flight JST 251, AKL to WLG', at: '2026-09-24T18:02:00Z', end: '2026-09-24T19:04:00Z', text: 'x' } }, { source: 'flights', account: 'import', kind: 'note', id: 'f2', payload: { title: 'Flight NZ 101, AKL to SYD', at: '2026-05-01T20:00:00Z', text: 'x' } }, { source: 'flights', account: 'import', kind: 'note', id: 'f3', payload: { title: 'Flight NZ 6, MEL to AKL', at: '2026-05-09T20:00:00Z', text: 'x' } },
    { source: 'gmail', account: 'a', kind: 'email', id: 'm1', payload: { from: 'Jetstar <x@jetstar.com>', subject: 'Jetstar Flight Itinerary for (Booking ref# ABC123) JQ251', date: '2026-09-01T00:00:00Z', text: 'Booking reference\nABC123\nFlight number: JQ251\nA320\nDeparting: Auckland\nFri 25 Sep 2026\n6:00am / 06:00\nTerminal\nArriving: Wellington\nFri 25 Sep 2026\n7:05am / 07:05\n' } },
    ...['JQ227', 'JQ233'].map((no, i) => ({ source: 'gmail', account: 'a', kind: 'email', id: `ch${i}`, payload: { from: 'Jetstar <x@jetstar.com>', subject: `Jetstar Flight Itinerary for (Booking ref# CHG123) ${no}`, date: `2026-03-0${i + 1}T00:00:00Z`, text: `Booking reference\nCHG123\nFlight number: ${no}\nA320\nDeparting: Auckland\nThu 02 Apr 2026\n9:00am / ${10 + i}:00\nT\nArriving: Christchurch\nThu 02 Apr 2026\n9:00am / 12:00\n` } })),
    event('Flight to Los Angeles (NZ 2)', '2099-01-23T19:00:00+13:00', { location: 'Auckland AKL' }), event('Visa interview', new Date(Date.now() + 5 * 864e5).toISOString())]);
  const all = await get('trips'); assert.equal(all.home, 'Auckland'); assert.deepEqual(all.trips.map((x) => [x.name, x.start, x.end, x.nights, x.legs.length]), [['Los Angeles', '2099-01-23', null, null, 1], ['Wellington', '2026-09-25', '2026-09-27', 2, 2], ['Sydney', '2026-05-02', '2026-05-10', 8, 2], ['Christchurch', '2026-04-02', null, null, 1]].map((x) => x));
  assert.equal(all.trips.at(-1).legs[0].number, 'JQ233'); assert.deepEqual(all.papers.map((x) => x.title), ['Visa interview']); const w = await get('trip?id=2026-09-25'); assert.equal(w.legs[0].booking, 'ABC123'); assert.equal(w.legs[0].number, 'JQ251'); assert.deepEqual([w.legs[0].airline, w.legs[0].leaves, w.legs[0].lands, w.legs[0].from_code, w.legs[0].minutes], ['Jetstar', '2026-09-25T06:00', '2026-09-25T07:05', 'AKL', 65]); assert.deepEqual(w.events.map((e) => e.title), ['Harbour walk']); assert.equal(w.mail.length, 1); assert.equal(w.photos, 0);
  assert.equal((await send('trip?id=2020-01-01')).status, 404);
});

test('saved posts are found by their words or who made them, and a few come up by themselves', async () => {
  const post = (id, title, text) => ({ source: 'instagram', account: 'import', kind: 'activity', id, payload: { title, detail: text, at: "2026-01-02T00:00:00Z", url: `https://www.instagram.com/p/${id}/`, app: 'Instagram' } });
  await t.store.putRecords([post('p1', 'Saved a post by Boat Shop @boats', 'How to splice a rope'), post('p2', 'Saved a post by Baker @bread', 'Sourdough in a day'), post('p3', 'Liked a post by Boat Shop @boats', 'Another rope')]);
  assert.deepEqual((await get('saved?q=rope')).posts.map((x) => [x.who, x.text]), [['Boat Shop @boats', 'How to splice a rope']]); assert.equal((await get('saved?q=bread')).posts.length, 1); assert.equal((await get('saved?q=%25')).posts.length, 0); const some = await get('saved'); assert.equal(some.n, 2); assert.equal(some.posts.length, 2);
});

test('before an event there is a brief on who is coming', async () => {
  await t.store.putRecords([{ source: 'contacts', account: 'a', kind: 'contact', id: 'c1', payload: { name: 'Ann Lee', emails: ['ann@example.com'] } }, event('Catch up', '2026-11-20T10:00:00+13:00', { attendees: [{ email: 'ann@example.com' }] }), event('Coffee with Ann', '2026-12-01T10:00:00+13:00', { attendees: [{ email: 'ann@example.com' }] }), { source: 'gmail', account: 'a', kind: 'email', id: 'm9', payload: { from: 'Ann <ann@example.com>', to: 'me@example.com', subject: 'The plan', text: 'See attached', date: '2026-11-25T00:00:00Z' } }]); await app.people.match();
  const [{ raw_id }] = await t.db.q("SELECT raw_id FROM life.items WHERE title = 'Coffee with Ann'"), b = await get(`brief?ref=${raw_id}`); assert.deepEqual(b.people.map((p) => [p.name, p.met.title, p.last[0].title]), [['Ann Lee', 'Catch up', 'The plan']]); assert.equal((await send('brief?ref=99999')).status, 404);
});

test('a month of one part of life is written up from what is there', async () => {
  await ok_area(); await t.store.putRecords([event('Planning', '2026-10-05T10:00:00+13:00', { area: 'work' }), event('Not this one', '2026-10-06T10:00:00+13:00'), { source: 'granola', account: 'a', area: 'work', kind: 'meeting', id: 'g1', payload: { title: 'Budget chat', at: '2026-10-07T00:00:00Z', text: '# Budget chat\n\n### Notes\n- Talked\n\n### Next steps\n- Send Ann the sheet\n- [ ] Book the room\n\n### Other\n- no' } }, { source: 'github', account: 'a', kind: 'commit', id: 'k1', payload: { repo: 'me/boat', message: 'x', at: '2026-10-08T00:00:00Z', title: 'x' } }]);
  const r = await get('report?for=work&month=2026-10'); assert.match(r.text, /^# The Shop, October 2026\n/); assert.match(r.text, /- 7 Oct: Budget chat/); assert.match(r.text, /- Send Ann the sheet \(Budget chat\)\n- Book the room/); assert.match(r.text, /- 5 Oct: Planning/); assert.ok(!r.text.includes('Not this one')); assert.ok(!r.text.includes('- no'));
  for (const bad of ['report?for=nothing&month=2026-10', 'report?for=work&month=october', 'report']) assert.equal((await send(bad)).status, 400);
});
const ok_area = () => send('settings', { area_names: { work: 'The Shop' } });
