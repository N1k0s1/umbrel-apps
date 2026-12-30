import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeAt } from '../src/geo.js';
import { normalise } from '../src/normalise.js';

test('a point gets the name of where it is, and the city around it', () => {
  assert.equal(placeAt(-36.8649, 174.737), 'Grey Lynn, Auckland'); assert.match(placeAt(-38.6857, 176.0702), /Taup/); assert.equal(placeAt(-33.8915, 151.2767), 'Bondi Beach, Sydney'); assert.match(placeAt(44.4759, -73.2121), /^Burlington/);
  assert.equal(placeAt(-40, -150), null); for (const bad of [[0, 0], [NaN, 1], [200, 10]]) assert.equal(placeAt(...bad), null);
});
test('a photo is found by where it was taken', () => {
  const photo = (payload) => normalise({ id: 1, source: 'photos', account: 'a', area: 'personal', kind: 'photo', payload: { at: '2026-01-01T00:00:00Z', ...payload } })[0][1].body;
  assert.equal(photo({ lat: -36.8649, lon: 174.737 }), 'Grey Lynn, Auckland'); assert.equal(photo({ lat: -36.8649, lon: 174.737, place: 'The boat' }), 'The boat'); assert.equal(photo({}), null);
});
