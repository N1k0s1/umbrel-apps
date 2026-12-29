import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readWhen } from '../src/ui/when.js';

// Wednesday 30 December 2026, 2:30 in the afternoon.
const NOW = new Date(2026, 11, 30, 14, 30), read = (t) => { const w = readWhen(t, NOW); return [w.title, w.day, w.time]; };
test('days and times in plain words', () => {
  for (const [text, ...want] of [
    ['call mum tomorrow 5pm', 'call mum', '2026-12-31', '17:00'], ['remind me to post the form on friday', 'post the form', '2027-01-01', null], ['pay rent at 9', 'pay rent', '2026-12-31', '09:00'], ['gym at 6', 'gym', '2026-12-30', '18:00'],
    ['dentist 4 March 10:30am', 'dentist', '2027-03-04', '10:30'], ['book flights in two weeks', 'book flights', '2027-01-13', null], ['stretch in 20 minutes', 'stretch', '2026-12-30', '14:50'], ['ring Leo tonight', 'ring Leo', '2026-12-30', '19:00'],
    ['buy 3 lamps', 'buy 3 lamps', null, null], ['email Ann by the 5th', 'email Ann', '2027-01-05', null], ['meet Bo next monday at 14:00', 'meet Bo', '2027-01-04', '14:00'], ['send photos 31 Feb', 'send photos 31 Feb', null, null], ['lunch with May', 'lunch with May', null, null],
  ]) assert.deepEqual(read(text), want, text);
});
