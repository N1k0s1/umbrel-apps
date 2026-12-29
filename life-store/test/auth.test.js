import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAuth } from '../src/auth.js';

test('using the app keeps you signed in, and an old cookie stays old', () => {
  const real = Date.now, auth = makeAuth({ db: null, config: { password: 'a-password', cookieKey: 'k' } }), req = (c) => ({ headers: { cookie: c.split(';')[0] } }), DAY = 86_400_000;
  try {
    const first = auth.login('a-password'), start = real(); let at = start; Date.now = () => at;
    assert.equal(auth.renewed(req(first)), null, 'not on every request');
    at = start + 20 * DAY; const second = auth.renewed(req(first)); assert.match(second, /Max-Age=2592000/);
    at = start + 45 * DAY; assert.equal(auth.hasCookie(req(second)), true); assert.equal(auth.hasCookie(req(first)), false); assert.equal(auth.renewed(req(first)), null, 'one that ran out is not brought back');
    assert.equal(auth.renewed(req(second.replace(/life=\d+/, `life=${at + 9 * DAY}`))), null, 'nor one somebody changed');
    assert.equal(auth.renewed({ headers: {} }), null);
  } finally { Date.now = real; }
});
