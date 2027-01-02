import crypto from 'node:crypto';
import { prefixFor } from './keys.js';

const env = process.env;

/** Settings come from the environment that umbrelOS provides. Accounts and rules live in the database. */
export function loadConfig(e = env) {
  const seed = e.APP_SEED || '';
  if (seed.length < 16) throw new Error('APP_SEED must be set (umbrelOS provides it).');
  const derive = (label) => crypto.createHmac('sha256', seed).update(label).digest('hex');
  return {
    port: Number(e.PORT || 8080),
    databaseUrl: e.DATABASE_URL || 'postgres://life@db:5432/life',
    databasePassword: e.DATABASE_PASSWORD || undefined,
    password: e.APP_PASSWORD || '',
    encryptionKey: crypto.createHash('sha256').update(derive('encryption')).digest(),
    cookieKey: derive('cookie'),
    readerPassword: derive('reader'),
    readerRole: e.READER_ROLE || 'life_reader',
    timezone: e.LIFE_TZ || e.TZ || 'UTC',
    phonePrefix: e.PHONE_PREFIX || prefixFor(e.LIFE_TZ || e.TZ || ''), // for numbers saved without a country code
    scheduler: e.SCHEDULER !== 'off',
    weatherUrl: e.WEATHER_URL ?? 'https://api.open-meteo.com/v1/forecast',
    placesUrl: e.PLACES_URL ?? 'https://geocoding-api.open-meteo.com/v1/search',
  };
}
