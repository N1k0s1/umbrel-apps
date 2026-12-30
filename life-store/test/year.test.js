import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server.js';
import { setup } from './helper.js';

let t, app, base, admin; before(async () => { t = await setup(); app = await createApp(t.config, { db: t.db, connectors: {} }); base = `http://127.0.0.1:${await app.listen()}`; admin = await app.auth.create('admin', 't'); }); after(async () => { await app.close(); await t.done(); });
const send = async (p) => { const r = await fetch(`${base}/api/${p}`, { headers: { authorization: `Bearer ${admin}` } }); return { status: r.status, j: await r.json() }; };

test('a year is counted from what is there, and only from that year', async () => {
  const empty = (await send('year?y=2025')).j; assert.equal(empty.totals.photos, 0); assert.deepEqual([empty.people, empty.trips, empty.places], [[], [], []]);
  const say = (id, at, chat = 'Ann Lee') => ({ source: 'imessage', account: 'm', kind: 'message', id, payload: { chat, chat_id: '+64215550101', from: chat, text: 'hi', at } }), photo = (id, at, lat, lon) => ({ source: 'photos', account: 'm', kind: 'photo', id, payload: { at, lat, lon } });
  await t.store.putRecords([{ source: 'contacts', account: 'm', kind: 'contact', id: 'c', payload: { name: 'Ann Lee', phones: ['+64215550101'] } }, ...Array.from({ length: 25 }, (_, i) => say(`m${i}`, `2025-03-${String(i % 9 + 1).padStart(2, '0')}T00:0${i % 6}:00Z`)), say('late', '2025-12-31T12:00:00Z'), photo('p1', '2025-04-01T00:00:00Z', -36.8649, 174.737), photo('p2', '2025-04-02T00:00:00Z', -36.8641, 174.7372), photo('p3', '2024-04-02T00:00:00Z', 44.4759, -73.2121), photo('p4', '2025-05-02T00:00:00Z')]);
  await app.people.match(); await t.store.refreshDays(); const y = (await send('year?y=2025')).j;
  assert.equal(y.totals.messages, 25); assert.equal(y.totals.photos, 3); assert.deepEqual(y.people.map((p) => [p.name, p.n]), [['Ann Lee', 25]]); assert.deepEqual(y.fresh.map((p) => p.name), ['Ann Lee']); assert.deepEqual(y.places, [{ name: 'Grey Lynn, Auckland', n: 2 }]); assert.equal(y.busiest.unit, 'messages');
  const all = (await send('map')).j.spots, one = (await send('map?y=2025')).j.spots; assert.equal(all.length, 2); assert.equal(one[0].n, 2); assert.equal(one[0].name, 'Grey Lynn, Auckland');
  for (const bad of ['year', 'year?y=1', 'map?y=abc']) assert.equal((await send(bad)).status, 400);
});
