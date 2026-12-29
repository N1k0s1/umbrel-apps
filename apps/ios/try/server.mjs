// A Life Store with made-up people in it, for the simulated iPhone to open. Needs TEST_DATABASE_URL, like the tests.
import { createApp } from '../../../life-store/src/server.js';
import { setup } from '../../../life-store/test/helper.js';

const t = await setup({ PORT: '18099' }), app = await createApp(t.config, { db: t.db, connectors: {} }), P = app.people;
const ago = (days, hour = 10) => { const d = new Date(Date.now() - days * 864e5); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
const people = [['Mia Tane', '+64215550101'], ['Leo Park', '+64215550102'], ['Ruby Ngata', '+64215550103'], ['Oscar Bell', '+64215550104']];
await t.store.putRecords(people.flatMap(([name, phone], i) => [
  { source: 'contacts', account: 'a', kind: 'contact', id: `c${i}`, payload: { name, phones: [phone], emails: [] } },
  ...[0, 1, 2].map((n) => ({ source: 'imessage', account: 'a', kind: 'message', id: `m${i}-${n}`, payload: { chat: name, chat_id: phone, from: n % 2 ? null : name, mine: n % 2 === 1, text: ['Are you sailing on Saturday?', 'Yes, see you there.', 'Bring the bag.'][n], at: ago(i * 3 + n) } })),
]));
await P.match(); await t.store.refreshDays();
console.log('ready on', await app.listen());
