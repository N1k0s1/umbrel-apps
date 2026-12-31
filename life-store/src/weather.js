import { placeAt } from './geo.js';

/**
 * The weather where the owner is, from Open-Meteo (open-meteo.com, CC BY 4.0), which needs no account.
 * It is only told a place rounded to a tenth of a degree, about ten kilometres, and never who is asking or why.
 */
const KINDS = [[[0], 'sun', 'Clear'], [[1], 'sun', 'Mostly clear'], [[2], 'partly', 'Partly cloudy'], [[3], 'cloud', 'Cloudy'], [[45, 48], 'fog', 'Fog'], [[51, 53, 55, 56, 57], 'rain', 'Drizzle'], [[61, 66, 80], 'rain', 'Light rain'], [[63, 81], 'rain', 'Rain'], [[65, 67, 82], 'rain', 'Heavy rain'], [[71, 73, 75, 77, 85, 86], 'snow', 'Snow'], [[95, 96, 99], 'storm', 'Thunderstorms']];
const sky = (code) => { const k = KINDS.find(([codes]) => codes.includes(code)); return { kind: k?.[1] || 'cloud', words: k?.[2] || 'Cloudy' }; };
export const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
const HOURLY = 'temperature_2m,precipitation_probability,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m';
const FRESH = 30 * 60_000, STALE = 6 * 3600_000;

export function tidyWeather(j, name) {
  const r = Math.round, d = j.daily, h = j.hourly, c = j.current, day = (i) => ({ day: d.time[i], ...sky(d.weather_code[i]), high: r(d.temperature_2m_max[i]), low: r(d.temperature_2m_min[i]), rain: d.precipitation_probability_max[i] ?? null, mm: d.precipitation_sum[i] ?? null, wind: r(d.wind_speed_10m_max[i]), gusts: r(d.wind_gusts_10m_max[i]), from: compass(d.wind_direction_10m_dominant[i]), uv: r(d.uv_index_max[i] ?? 0), sunrise: d.sunrise[i].slice(11, 16), sunset: d.sunset[i].slice(11, 16) });
  const hours = h.time.map((t, i) => ({ day: t.slice(0, 10), time: t.slice(11, 16), ...sky(h.weather_code[i]), temp: r(h.temperature_2m[i]), rain: h.precipitation_probability[i] ?? null, wind: r(h.wind_speed_10m[i]), gusts: r(h.wind_gusts_10m[i]), from: compass(h.wind_direction_10m[i]) }));
  return { place: name, now: { ...sky(c.weather_code), temp: r(c.temperature_2m), feels: r(c.apparent_temperature), wind: r(c.wind_speed_10m), gusts: r(c.wind_gusts_10m), from: compass(c.wind_direction_10m) }, today: day(0), tomorrow: day(1), hours: hours.filter((x) => x.day === d.time[0] && +x.time.slice(0, 2) >= 6 && +x.time.slice(0, 2) % 3 === 0) };
}

export function makeWeather(db, { url }) {
  let had = null, asking = null;
  /** The newest photo that says where it was taken. */
  async function here(now) { const [p] = await db.q("SELECT (meta->>'lat')::float AS lat, (meta->>'lon')::float AS lon FROM life.items WHERE kind = 'photo' AND at <= $1 AND meta->>'lat' IS NOT NULL AND meta->>'lon' IS NOT NULL ORDER BY at DESC LIMIT 1", [now]); return p || null; }
  async function ask(p, key, now) {
    const q = new URLSearchParams({ latitude: p.lat.toFixed(1), longitude: p.lon.toFixed(1), timezone: 'auto', forecast_days: '2', wind_speed_unit: 'kn', current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m', hourly: HOURLY, daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,uv_index_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant' });
    const r = await fetch(`${url}?${q}`, { signal: AbortSignal.timeout(6000) }); if (!r.ok) throw new Error(`The weather said ${r.status}.`);
    had = { key, at: +now, answer: tidyWeather(await r.json(), placeAt(p.lat, p.lon)) };
  }
  /** Null when there is no place or no answer: a page is never held up or broken by it. */
  return async function weather(now = new Date()) {
    if (!url) return null;
    try {
      const p = await here(now); if (!p) return null; const key = `${p.lat.toFixed(1)},${p.lon.toFixed(1)}`;
      if (had?.key !== key || now - had.at > FRESH) { asking ||= ask(p, key, now).finally(() => { asking = null; }); await asking.catch((e) => console.error('weather:', e.message)); }
      return had?.key === key && now - had.at < STALE ? had.answer : null;
    } catch (e) { console.error('weather:', e.message); return null; }
  };
}
