import pg from 'pg';
import { setPhonePrefix } from './keys.js';
import { MIGRATIONS } from './schema.js';
import { setZones, sleep } from './util.js';

pg.types.setTypeParser(1082, (v) => v); // dates stay as YYYY-MM-DD
pg.types.setTypeParser(1700, Number); // numeric
pg.types.setTypeParser(20, Number); // bigint

export async function openDb(config) {
  // Built by hand: pg lets a connection string without a password overwrite one passed beside it.
  const url = new URL(config.databaseUrl);
  const where = { host: url.searchParams.get('host') || url.hostname, port: Number(url.port || 5432), database: url.pathname.slice(1) };
  const pool = new pg.Pool({ ...where, user: decodeURIComponent(url.username), password: config.databasePassword || decodeURIComponent(url.password), max: 8 });
  pool.on('error', (e) => console.error('database:', e.message));
  for (let i = 0; ; i++) {
    try { await pool.query('SELECT 1'); break; } catch (e) { if (i >= 60 || e.code === '28P01') throw e; if (i % 10 === 0) console.log(`waiting for the database: ${e.message}`); await sleep(2000); }
  }
  await migrate(pool, config);
  setPhonePrefix(config.phonePrefix);
  setZones((await pool.query('SELECT from_ts, tz FROM core.timezones')).rows);
  const reader = new pg.Pool({ ...where, user: config.readerRole, password: config.readerPassword, max: 4 });
  reader.on('error', (e) => console.error('reader:', e.message));
  return { pool, reader, q: (t, v) => pool.query(t, v).then((r) => r.rows), close: () => Promise.all([pool.end(), reader.end()]) };
}

async function migrate(pool, config) {
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(727001)');
    await c.query('CREATE TABLE IF NOT EXISTS public.life_version (version int NOT NULL)');
    const have = (await c.query('SELECT coalesce(max(version), 0) AS v FROM public.life_version')).rows[0].v;
    for (let v = have; v < MIGRATIONS.length; v++) {
      await c.query('BEGIN');
      await c.query(MIGRATIONS[v]);
      await c.query('INSERT INTO public.life_version VALUES ($1)', [v + 1]);
      await c.query('COMMIT');
    }
    await c.query("INSERT INTO core.timezones VALUES ('1970-01-01Z', $1) ON CONFLICT DO NOTHING", [config.timezone]);

    const role = pg.escapeIdentifier(config.readerRole);
    if (!(await c.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [config.readerRole])).rowCount) await c.query(`CREATE ROLE ${role} LOGIN`);
    await c.query(`ALTER ROLE ${role} NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 8 PASSWORD ${pg.escapeLiteral(config.readerPassword)}`);
    await c.query(`ALTER ROLE ${role} SET default_transaction_read_only = on`);
    await c.query(`ALTER ROLE ${role} SET statement_timeout = '15s'`);
    await c.query(`ALTER ROLE ${role} SET search_path = life, public`);
    await c.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await c.query(`REVOKE TEMPORARY ON DATABASE ${pg.escapeIdentifier(c.database)} FROM PUBLIC`);
    await c.query(`GRANT USAGE ON SCHEMA life TO ${role}`);
    await c.query(`GRANT SELECT ON ALL TABLES IN SCHEMA life TO ${role}`);
    await c.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA life TO ${role}`);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    c.release();
  }
}
