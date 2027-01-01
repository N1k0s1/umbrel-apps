import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { test } from 'node:test';
import { MIGRATIONS } from '../src/schema.js';

/**
 * A database remembers only how many of these it has had. One put in the middle, or changed, makes every database that is already running try the wrong one and stop.
 * released.txt has one line for each, in order. Add lines to its end for new ones, and never change what is there.
 */
test('what was released stays as it was, and anything new comes after it', () => {
  const now = MIGRATIONS.map((m) => crypto.createHash('sha256').update(m).digest('hex').slice(0, 16)), then = fs.readFileSync(new URL('released.txt', import.meta.url), 'utf8').trim().split('\n');
  then.forEach((h, i) => assert.equal(now[i], h, `number ${i + 1} is not the one that was released. New ones go at the end of the last feature in the list.`));
  assert.equal(now.length, then.length, `add to released.txt:\n${now.slice(then.length).join('\n')}`);
});
