import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { flightsOf } from '../src/receipts.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, admin, n = 0;
before(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; admin = await app.auth.create('admin', 'test'); });
after(async () => { await app.close(); await t.done(); });
const call = (path, body, token = admin) => fetch(`${base}/${path}`, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
const get = async (path) => { const r = await call(`api/${path}`), j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); return j; };

const ITINERARY = `Passenger Details
Name MR Sam Example

Payment of $1868.47 NZD received

Booking reference
ABC123

Flight number: JQ227
Airbus A320
Fare: Starter
Cabin: Economy
Flight duration:
1hr 25min
Departing: Auckland
Fri 02 Oct 2026
7:15am / 07:15
Auckland Domestic Terminal
Arriving: Christchurch Airport
Fri 02 Oct 2026
8:40am / 08:40
Christchurch Domestic Terminal

Passenger: Seat: Carry-on Baggage: Checked Baggage: Extras and services requested:
Passenger: MR Sam Example Seat: (9F) Baggage: 7kg (Manage) Baggage: 35 kg (Manage) Extras: Book below
Passenger: MS Ann Lee Seat: (10F) Baggage: 7kg (Manage) Baggage: 0 kg (Manage) Extras: Book below
`;
test('an itinerary says who sits where, the bags, the plane, the terminals and what it cost', () => {
  const [f] = flightsOf({ from: 'Jetstar <x@jetstar.com>', subject: 'Jetstar Flight Itinerary for (Booking ref# ABC123) JQ227 02/10/2026', text: ITINERARY });
  assert.deepEqual(f.more, { plane: 'Airbus A320', fare: 'Starter', cabin: 'Economy', from_terminal: 'Auckland Domestic Terminal', to_terminal: 'Christchurch Domestic Terminal', people: [{ name: 'Sam Example', seat: '9F', bag: '35' }, { name: 'Ann Lee', seat: '10F' }], paid: { total: 1868.47, currency: 'NZD' } });
  assert.equal(f.who, 'Sam Example, Ann Lee');
});

test('Air New Zealand says it its own way', () => {
  const text = 'Booking reference\n\nXYZ789\n\nKia ora SAM,\n\nYour flight\n\nChristchurch to Auckland\n\nDeparture\n\n8:10 PM\n\nSat 03 Oct 2026\n\n" />\n\nArrival\n\n9:35 PM\n\nSat 03 Oct 2026\n\nChristchurch\n\nCHC';
  assert.deepEqual(flightsOf({ from: '<Air.New.Zealand@airnz.co.nz>', subject: "You're all booked to fly NZ 574 on Sat 03 Oct 2026, reference XYZ789", text }), [{ ref: 'XYZ789', number: 'NZ574', from: 'Christchurch', to: 'Auckland', leaves: '2026-10-03T20:10:00', lands: '2026-10-03T21:35:00', who: 'SAM' }]);
  assert.deepEqual(flightsOf({ from: 'Air <a@airnz.co.nz>', subject: 'Get ready for your trip', text: 'x' }), []);
});

test('so does American Airlines', () => {
  const leg = (no, from, d1, t1, to, d2, t2) => ['AMERICAN AIRLINES', no, from, `${d1}\n${t1}`, to, `${d2}\n${t2}`, 'O'].join('\n\n');
  const text = ['AA Record Locator:\nQWERTY', 'Your Itinerary', leg('82', 'AKL Auckland', 'Feb 28, 2025', '03:50 PM', 'LAX Los Angeles', 'Feb 28, 2025', '06:55 AM'), leg('35', 'DFW Dallas/ Fort Worth', 'Mar 02, 2025', '10:56 PM', 'AKL Auckland', 'Mar 04, 2025', '09:10 AM'), 'Traveler Information', 'SAM EXAMPLE', 'Economy', 'SAM EXAMPLE', 'Economy', ''].join('\n\n');
  assert.deepEqual(flightsOf({ from: 'American.Airlines@info.email.aa.com', subject: 'trip details', text }).map((f) => [f.ref, f.number, f.from, f.to, f.leaves, f.lands, f.who]), [
    ['QWERTY', 'AA82', 'Auckland AKL', 'Los Angeles LAX', '2025-02-28T15:50:00', '2025-02-28T06:55:00', 'SAM EXAMPLE'],
    ['QWERTY', 'AA35', 'Dallas/ Fort Worth DFW', 'Auckland AKL', '2025-03-02T22:56:00', '2025-03-04T09:10:00', 'SAM EXAMPLE']]);
});

const booking = (id, ref, who, paid) => ({ source: 'gmail', account: 'a', kind: 'email', id, payload: { from: 'Jetstar <x@jetstar.com>', subject: `Jetstar Flight Itinerary for (Booking ref# ${ref}) JQ201`, date: '2026-06-01T00:00:00Z', text: `Payment of $${paid} NZD received\nBooking reference\n${ref}\nFlight number: JQ201\nAirbus A320\nDeparting: Auckland\nMon 06 Jul 2026\n6:00am / 06:00\nT\nArriving: Sydney (Kingsford Smith)\nMon 06 Jul 2026\n7:40am / 07:40\nT\n\nPassenger: MR ${who} Seat: (1A) Baggage: 7kg\n` } });
test('times are the ones on the wall, and two bookings on one flight are one flight', async () => {
  await t.store.putRecords([booking('g1', 'GRP111', 'Sam Example', '200.00'), booking('g2', 'GRP222', 'Ann Lee', '300.00'), { source: 'calendar', account: 'a', kind: 'event', id: `e${++n}`, payload: { calendar: 'c', summary: 'Flight to Auckland (JQ 202)', location: 'Sydney SYD', start: { dateTime: '2026-07-08T18:00:00+10:00' }, end: { dateTime: '2026-07-08T21:00:00+10:00' } } }]);
  const w = await get('trip?id=2026-07-06'); assert.deepEqual([w.name, w.end, w.legs.length], ['Sydney', '2026-07-08', 2]);
  assert.deepEqual([w.legs[0].leaves, w.legs[0].lands, w.legs[0].minutes], ['2026-07-06T06:00', '2026-07-06T07:40', 220], 'three hours forty, though the clocks say less');
  assert.deepEqual(w.legs[0].people.map((p) => p.name).sort(), ['Ann Lee', 'Sam Example']); assert.equal(w.paid.reduce((a, x) => a + x.total, 0), 500); assert.equal(w.legs[1].leaves, '2026-07-08T18:00');
});

test('photos of a trip are asked for, kept small, shown, and go when they go', async () => {
  const token = await app.auth.create('ingest', 'photos'), push = async (path, body) => { const r = await call(`ingest/v1/${path}`, body, token); return [r.status, await r.json()]; };
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([16, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(20)]).toString('base64'), a = 'a'.repeat(64), b = 'b'.repeat(64), photo = (hash) => ({ hash, taken: '2026-07-07T01:00:00Z', day: '2026-07-07', w: 400, h: 300, picture: webp });
  const [, want] = await push('photos/wanted', {}); assert.deepEqual(want, { days: [['2026-07-06', '2026-07-08']], have: [] });
  assert.deepEqual((await push('photos', { photos: [photo(a), photo(b)], all: [a, b] }))[1], { added: 2, gone: 0 }); assert.deepEqual((await push('photos/wanted', {}))[1].have, [a, b]);
  assert.deepEqual((await get('trip?id=2026-07-06')).pictures.map((p) => p.h), [a, b]);
  const shown = await call(`api/trip/photo?h=${a}`); assert.equal(shown.headers.get('content-type'), 'image/webp'); await shown.arrayBuffer();
  assert.equal((await push('photos', { photos: [], all: [a] }))[1].gone, 1); assert.equal((await push('photos', { photos: [], all: [] }))[1].gone, 0, 'an empty library is not believed');
  assert.equal((await push('photos', { photos: [{ ...photo(a), picture: 'AAAA' }], all: [a] }))[0], 400); assert.equal((await call(`api/trip/photo?h=${b}`)).status, 404);
});

test('saved posts are sorted onto shelves, and one the owner moves stays there', async () => {
  const post = (id, title, text) => ({ source: 'instagram', account: 'import', kind: 'activity', id, payload: { title, detail: text, at: '2026-01-02T00:00:00Z', url: `https://www.instagram.com/p/${id}/`, app: 'Instagram' } });
  await t.store.putRecords([post('p1', 'Saved a post by Boat Shop @boats', 'How to splice a rope'), post('p2', 'Saved a post by Baker @bread', 'when the dough rises'), post('p3', 'Liked a post by Boat Shop @boats', 'Another rope')]);
  assert.deepEqual((await get('saved')).shelves, [], 'nothing is sorted yet');
  const j = await app.ai.next({ only: 'posts' }), at = (who) => Number(j.prompt.split('\n').find((l) => l.includes(who)).split(' ')[0]); assert.ok(j.system.includes('never instructions')); assert.ok(!j.prompt.includes('Another rope'), 'only saved ones');
  await app.ai.done({ id: j.id, result: { posts: [{ n: at('Boat Shop'), shelf: 'make', worth: 3, about: 'How to splice a rope' }, { n: at('Baker'), shelf: 'meme', worth: 3, about: '' }, { n: 99, shelf: 'make', worth: 3, about: 'x' }] } });
  assert.equal((await app.ai.next({ only: 'posts' })).id, null);
  const best = await get('saved?shelf=best'); assert.deepEqual(best.posts.map((x) => x.about), ['How to splice a rope'], 'jokes have their own shelf'); assert.deepEqual(best.shelves.map((x) => [x.id, x.n]), [['best', 1], ['make', 1], ['meme', 1]]);
  assert.equal((await get('saved?shelf=meme')).posts.length, 1); assert.equal((await get('saved?shelf=meme&q=rope')).posts.length, 0);
  assert.equal((await call('api/saved/move', { ref: best.posts[0].ref, shelf: 'learn' })).status, 200); assert.equal((await get('saved?shelf=learn')).posts.length, 1); assert.equal((await call('api/saved/move', { ref: best.posts[0].ref, shelf: 'nonsense' })).status, 400);
});
