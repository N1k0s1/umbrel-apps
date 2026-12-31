import crypto from 'node:crypto';
import pg from 'pg';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { makeStore } from '../src/store.js';
import { makeQueries } from '../src/query.js';

/** A fresh database per test file. TEST_DATABASE_URL must point at a server where databases can be created. */
export async function setup(extra = {}) {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) throw new Error('Set TEST_DATABASE_URL');
  const name = `life_test_${crypto.randomBytes(5).toString('hex')}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(base); url.pathname = '/' + name;
  const config = loadConfig({ APP_SEED: 'test-seed-that-is-long-enough', APP_PASSWORD: 'setup-password', DATABASE_URL: url.href, READER_ROLE: `${name}_reader`, LIFE_TZ: 'Pacific/Auckland', SCHEDULER: 'off', WEATHER_URL: '', PORT: '0', ...extra });
  const db = await openDb(config);
  const store = makeStore(db);
  return {
    config, db, store, queries: makeQueries(db),
    async done() { await db.close(); await admin.query(`DROP DATABASE ${name} WITH (FORCE)`); await admin.query(`DROP ROLE ${name}_reader`); await admin.end(); },
  };
}
