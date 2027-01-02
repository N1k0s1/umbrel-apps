import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paidFor } from '../src/money.js';
import { unhurried } from '../src/util.js';

test('a slow answer is kept for a while, and a quick one never is', async () => {
  let t = 0, asked = 0; const slow = unhurried(async () => { t += 80; return ++asked; }, { ms: 1000, clock: () => t }), quick = unhurried(async () => { t += 5; return ++asked; }, { ms: 1000, clock: () => t });
  assert.deepEqual([await slow(), await slow()], [1, 1]); assert.equal(await slow('other'), 2); t += 2000; assert.equal(await slow('other'), 3);
  asked = 0; assert.deepEqual([await quick(), await quick()], [1, 2]);
});

test('a bank line says what was bought when the shop put it there', () => {
  for (const [line, shop, want] of [['SCOOT* 5 RIDES XKCD', 'Scoot', '5 rides'], ['SCOOT*2 RIDES XKCD', 'Scoot', '2 rides'], ['Scoot*Prime 7', 'Scoot', 'Prime'], ['SCOOT* RIDE XKCD', 'Scoot', 'Ride'], ['BIGAPP *EATS', 'Bigapp Eats', null], ['CARD 1234', 'Shop', null], ['SCOOT*HELP.EXAMPLE.COM', 'Scoot', null], ['SCOOT* 99281 XKCD', 'Scoot', null], [null, 'Shop', null]]) assert.equal(paidFor(line, shop), want, line);
});
