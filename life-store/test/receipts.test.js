import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { flightsOf, receiptOf } from '../src/receipts.js';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

const read = (from, subject, text) => receiptOf({ from, subject, text, date: '2026-12-01T00:00:00Z' });
const short = (r) => r && [r.vendor, r.total, r.currency, (r.meta.items || []).map((i) => [i.name, i.n, ...(i.each ? [i.each] : [])]), r.meta.ref];

test('each shop is read in its own way of writing', () => {
  assert.deepEqual(short(read('"Amazon.com.au" <auto-confirm@amazon.com.au>', 'Ordered: "Brass Compass..."', 'Thanks for your order!\r\nOrder #\r\n249-1234567-7654321\r\n\r\n* Brass Compass, 60mm - with case\r\n  Quantity: 2\r\n  10.50 AUD\r\n\r\n* Tape\r\n  Quantity: 1\r\n  4.00 AUD\r\n\r\nTotal\r\n25.00 AUD\r\n')), ['Amazon', 25, 'AUD', [['Brass Compass, 60mm - with case', 2, 10.5], ['Tape', 1, 4]], '249-1234567-7654321']);
  assert.deepEqual(short(read('PB Tech <sales@pbtech.co.nz>', 'Order Confirmation for Order WO1', 'Order Number: WO1\n\n---\nDescription: Cable 2m\nPrice: $17.50\nQty: 1\nEstimated---\n\nSub Total: $24.50\nGST: $3.68\nTotal: $28.18\nPaid: $28.18')), ['PB Tech', 28.18, 'NZD', [['Cable 2m', 1, 17.5]], 'WO1']);
  assert.deepEqual(short(read('JB Hi-Fi <a@order.jbhifi.com.au>', 'Order #JB-1 confirmed', 'Order #JB-1 placed on 1 May\n\nSmall Printer (Open) x 1 $319.00\n\nSubtotal\n\n$319.00\n\nOrder total (inc GST)\n\n$330.99\n')), ['JB Hi-Fi', 330.99, 'AUD', [['Small Printer (Open)', 1, 319]], 'JB-1']);
  assert.equal(read('JB <a@order.jbhifi.co.nz>', 'Order #N1 confirmed', 'Order total (inc GST)\n\n$9.00\n').currency, 'NZD');
  const m = read('"McDonald\'s" <x@mcdonalds.com>', 'Here is your receipt', 'Restaurant Name:\n\nHarbour\n\nQty\nItem Detail\nItem Cost\n\n1\nBig Meal\nNZD 38.00\n\n1 Small Fries\n\n2\nLarge Fries\nNZD 5.80\n\nDiscount:\n-NZD 5.07\n\nTotal (including GST):\n\nNZD 45.63\n'); assert.deepEqual([...short(m), m.meta.shop, m.meta.type], ["McDonald's", 45.63, 'NZD', [['Big Meal', 1], ['Large Fries', 2]], undefined, 'Harbour', 'food']);
  assert.deepEqual(short(read('Apple <no_reply@email.apple.com>', 'Your receipt from Apple.', 'Tax Invoice\nOrder ID:\nMX1\n\nApple Account:\nme@example.com\n\nCloud Plan\nMonthly\n\n$6.49\n\nBilling and Payment\nNew Zealand\n\n$6.49')), ['Apple', 6.49, 'NZD', [['Cloud Plan', 1]], 'MX1']);
  assert.deepEqual(short(read('AliExpress <t@notice.aliexpress.com>', 'Order 8208: order confirmed', 'Your order 82082928864840 is confirmed.\n\nTrack order\n\nTiny Kit 3...\n\nBundle1\nx1\n\nOrder total\nUS $30.50\n\nYou may also like\nNZ$51.16')).slice(0, 3), ['AliExpress', 30.5, 'USD']);
  assert.deepEqual(short(read('Trade Me <mailer@site.trademe.co.nz>', 'Your bid was successful - reference # P25, Old Sail', "Congrats on winning\n\nPrice\n\n$11.50\n\nShipping\n\n$10.00 Courier\n\nTotal\n\n$21.50\n")), ['Trade Me', 21.5, 'NZD', [['Old Sail', 1]], 'P25']);
  assert.deepEqual(short(read('Small Shop <store@small.example>', 'Order #ET-5 confirmed', 'Thank you\r\n\r\nOrder summary\r\n-------------\r\n\r\nBlue Widget \u00d7 1\r\n\r\nStandard\r\n\r\n\u20ac368.48\r\n\r\nSubtotal\r\n\r\n\u20ac368.48\r\n\r\nTotal\r\n\r\n\u20ac409.37 EUR\r\n')), ['Small Shop', 409.37, 'EUR', [['Blue Widget', 1]], 'ET-5']);
  assert.deepEqual(short(read('PayPal <service@paypal.com>', 'Your PayPal receipt', 'You paid $38.98 USD to A WATCH SHOP\n\nYour Transaction ID:\n47Y1\n')).slice(0, 3), ['A WATCH SHOP', 38.98, 'USD']);
  assert.equal(read('Uber <noreply@uber.com>', 'Your order with Uber Eats', "Here's your receipt for Corner Shop (Queen Street).\n\nTotal $2,593.99").meta.shop, 'Corner Shop (Queen Street)');
});

test('adverts, free tickets, other shops, sent mail and half an email are not purchases', () => {
  for (const [f, s, t] of [['PB <a@edm.pbtech.co.nz>', 'Pre-order now', 'Total: $99.00'], ['H <a@humanitix.com>', 'Order confirmation for Run Club (Order: A1)', '1 ticket\nTotal\n\n$0.00\n'], ['x <a@amazon.com.au.evil.example>', 'Ordered: "x"', '\nTotal\n5.00 AUD'], ['PB <a@pbtech.co.nz>', 'Order Confirmation for Order W', 'cut short'], ['', 'Ordered: x', ''], ['x <a@y.example>', 'Order #1 confirmed', 'no summary here']]) assert.equal(read(f, s, t), null, s);
  assert.equal(receiptOf({ sent: true, from: 'PB <a@pbtech.co.nz>', subject: 'Order Confirmation', text: 'Total: $5.00' }), null);
});

const TRIP = { from: 'Jetstar <no-reply@jetstar.com>', subject: 'Jetstar Flight Itinerary for (Booking ref# ABC123) JQ1 25/09/2026', date: '2026-09-01T00:00:00Z', text: 'Booking reference\nABC123\n\nDate: Fri 25 Sep 2026\n6:00am / 06:00\nFlight number: JQ251\nAirbus A320\nDeparting: Auckland\nFri 25 Sep 2026\n6:00am / 06:00\nDomestic\nArriving: Wellington\nFri 25 Sep 2026\n7:05am / 07:05\nDomestic\n\nPassenger: MR Sam Example Seat: (11C) Baggage: 7kg\n\nFlight number: JQ262\nDeparting: Wellington\nSun 27 Sep 2026\n5:45pm / 17:45\nDomestic\nArriving: Auckland\nSun 27 Sep 2026\n6:50pm / 18:50\nDomestic\nPassenger: MR Sam Example Seat: (11D)' };
test('flights come out of an itinerary with times at the airport', () => {
  assert.deepEqual(flightsOf(TRIP).map(({ more, ...f }) => f), [{ ref: 'ABC123', number: 'JQ251', from: 'Auckland', to: 'Wellington', leaves: '2026-09-25T06:00:00', lands: '2026-09-25T07:05:00', who: 'Sam Example' }, { ref: 'ABC123', number: 'JQ262', from: 'Wellington', to: 'Auckland', leaves: '2026-09-27T17:45:00', lands: '2026-09-27T18:50:00', who: 'Sam Example' }]);
  assert.deepEqual(flightsOf({ ...TRIP, subject: 'Cheap flights' }), []);
});

let t, app; before(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); }); after(async () => { await app.close(); await t.done(); });
test('an order emailed twice shows once, and can be searched', async () => {
  const mail = (id, from, subject, text, date) => ({ source: 'gmail', account: 'a', kind: 'email', id, payload: { from, subject, text, date } });
  await t.store.putRecords([mail('1', 'Trade Me <m@trademe.co.nz>', "You've paid $21.50 with Ping. P253600", '\nPurchase\n\nOld Sail\n\nTotal\n\n$21.50\n', '2026-12-20T02:00:00Z'), mail('2', 'Trade Me <m@trademe.co.nz>', 'Your bid was successful - reference # P253600, Old Sail', '\nTotal\n\n$21.50\n', '2026-12-20T01:00:00Z'), mail('3', 'PB Tech <s@pbtech.co.nz>', 'Order Confirmation for Order W9', 'Description: Cable\nPrice: $5.00\nQty: 1\nTotal: $5.75', '2026-12-21T01:00:00Z'), { source: 'gmail', account: 'a', kind: 'email', id: '4', payload: TRIP }]);
  const base = `http://127.0.0.1:${await app.listen()}`, admin = await app.auth.create('admin', 't'), get = async (q = '') => (await fetch(`${base}/api/bought${q}`, { headers: { authorization: `Bearer ${admin}` } })).json();
  assert.deepEqual((await get()).receipts.map((r) => [r.vendor, r.total, r.items[0].name]), [['PB Tech', 5.75, 'Cable'], ['Trade Me', 21.5, 'Old Sail']]); assert.deepEqual((await get('?q=sail')).receipts.length, 1); assert.equal((await get('?type=food')).receipts.length, 0); assert.equal((await get('?type=things')).receipts.length, 2);
  assert.equal((await t.queries.sql('SELECT number, leaves FROM life.flights ORDER BY leaves')).rows.length, 2);
});
