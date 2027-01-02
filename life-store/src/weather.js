import { placeAt } from './geo.js';

/**
 * The weather where the owner is, from Open-Meteo (open-meteo.com, CC BY 4.0), which needs no account.
 * It is only told a place rounded to a tenth of a degree, about ten kilometres, and never who is asking or why.
 */
const KINDS = [[[0], 'sun', 'Clear'], [[1], 'sun', 'Mostly clear'], [[2], 'partly', 'Partly cloudy'], [[3], 'cloud', 'Cloudy'], [[45, 48], 'fog', 'Fog'], [[51, 53, 55, 56, 57], 'rain', 'Drizzle'], [[61, 66, 80], 'rain', 'Light rain'], [[63, 81], 'rain', 'Rain'], [[65, 67, 82], 'rain', 'Heavy rain'], [[71, 73, 75, 77, 85, 86], 'snow', 'Snow'], [[95, 96, 99], 'storm', 'Thunderstorms']];
const sky = (code) => { const k = KINDS.find(([codes]) => codes.includes(code)); return { kind: k?.[1] || 'cloud', words: k?.[2] || 'Cloudy' }; };
export const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
const HOURLY = 'temperature_2m,precipitation_probability,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m';
const FRESH = 30 * 60_000, STALE = 6 * 3600_000, SILENT = 'The weather service is not answering. Try again in a while.';

function parts(j) {
  const r = Math.round, d = j.daily, h = j.hourly, day = (i) => ({ day: d.time[i], ...sky(d.weather_code[i]), high: r(d.temperature_2m_max[i]), low: r(d.temperature_2m_min[i]), rain: d.precipitation_probability_max[i] ?? null, mm: d.precipitation_sum[i] ?? null, wind: r(d.wind_speed_10m_max[i]), gusts: r(d.wind_gusts_10m_max[i]), from: compass(d.wind_direction_10m_dominant[i]), uv: r(d.uv_index_max[i] ?? 0), sunrise: d.sunrise[i].slice(11, 16), sunset: d.sunset[i].slice(11, 16) });
  const hours = h.time.map((t, i) => ({ day: t.slice(0, 10), time: t.slice(11, 16), ...sky(h.weather_code[i]), temp: r(h.temperature_2m[i]), rain: h.precipitation_probability[i] ?? null, wind: r(h.wind_speed_10m[i]), gusts: r(h.wind_gusts_10m[i]), from: compass(h.wind_direction_10m[i]) }));
  const daytime = (date) => { const some = hours.filter((x) => x.day === date && +x.time.slice(0, 2) >= 6 && +x.time.slice(0, 2) < 21 && x.rain !== null).map((x) => x.rain); return some.length ? Math.max(...some) : null; }; // the chance for a whole day is often from the middle of the night
  return { daytime, days: d.time.map((_, i) => day(i)), hours: hours.filter((x) => +x.time.slice(0, 2) >= 6 && +x.time.slice(0, 2) % 3 === 0) };
}

export function tidyWeather(j, name) {
  const r = Math.round, c = j.current, { days, hours } = parts(j);
  return { place: name, now: { ...sky(c.weather_code), temp: r(c.temperature_2m), feels: r(c.apparent_temperature), wind: r(c.wind_speed_10m), gusts: r(c.wind_gusts_10m), from: compass(c.wind_direction_10m) }, today: days[0], tomorrow: days[1], hours: hours.filter((x) => x.day === days[0].day) };
}

export function makeWeather(db, { url, places }) {
  let had = null, asking = null;
  /** The newest photo that says where it was taken. */
  async function here(now) { const [p] = await db.q("SELECT (meta->>'lat')::float AS lat, (meta->>'lon')::float AS lon, life.local_day(at)::text AS day FROM life.items WHERE kind = 'photo' AND at <= $1 AND meta->>'lat' IS NOT NULL AND meta->>'lon' IS NOT NULL ORDER BY at DESC LIMIT 1", [now]); return p || null; }
  async function fetched(from, q) { const r = await fetch(`${from}?${new URLSearchParams(q)}`, { signal: AbortSignal.timeout(6000) }); if (!r.ok) throw new Error(`The weather said ${r.status}.`); return r.json(); }
  const question = (p, days) => ({ latitude: p.lat.toFixed(1), longitude: p.lon.toFixed(1), timezone: 'auto', forecast_days: String(days), wind_speed_unit: 'kn', current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m', hourly: HOURLY, daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,uv_index_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant' });
  async function ask(p, key, now) {
    had = { key, at: +now, answer: tidyWeather(await fetched(url, question(p, 2)), placeAt(p.lat, p.lon)) };
  }
  /** A place by name, such as "Portland, Oregon". Only the town's name is sent, and what follows the comma has to match, so it is never another town of that name. */
  async function named(words) {
    const [town, ...rest] = words.split(',').map((x) => x.trim()).filter(Boolean), flat = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    if (!town) throw new Error('Which place?');
    const { results = [] } = await fetched(places, { name: town, count: '50', language: 'en', format: 'json' }).catch(() => { throw new Error(SILENT); });
    const p = results.find((x) => rest.every((w) => [x.admin1, x.admin2, x.admin3, x.country, x.country_code].some((v) => flat(v) === flat(w)))); if (!p) throw new Error(`No place called ${words} was found. Try the nearest town, with the full name of its state or country.`);
    return { lat: p.latitude, lon: p.longitude, name: [...new Set([p.name, p.admin1, p.country].filter(Boolean))].join(', ') };
  }
  const asked = new Map(); // forecasts for the assistant, by place
  /** Ten days ahead, for the assistant. Unlike the page it has to be told when there is nothing, or it would say that Sauron has no weather. */
  async function forecast({ place } = {}, now = new Date()) {
    if (!url) throw new Error('The weather is switched off on this server.');
    const words = String(place ?? '').trim().slice(0, 100), key = words.toLowerCase() || 'here', had = asked.get(key); let p = null;
    if (!words) { p = await here(now); if (!p) throw new Error('Sauron does not know where they are, because no photo says where it was taken. Name a place.'); }
    const spot = p && `${p.lat.toFixed(1)},${p.lon.toFixed(1)}`; if (had && now - had.at < FRESH && had.spot === spot) return had.answer;
    p ||= await named(words);
    const { days, hours, daytime } = parts(await fetched(url, question(p, 10)).catch(() => { throw new Error(SILENT); })), plain = ({ kind, rain, ...x }) => ({ ...x, rain_chance: rain });
    const answer = { place: p.name || placeAt(p.lat, p.lon) || 'Where they are', ...(p.day && { place_from: `their newest photo with a place, ${p.day}` }), units: 'Celsius, knots, mm of rain, rain_chance in percent, and rain_chance_daytime is the most it gets to between 6am and 9pm. from is where the wind comes from. Times are local to the place.', days: days.map((d) => ({ ...plain(d), rain_chance_daytime: daytime(d.day) })), hours: hours.filter((x) => x.day <= days[Math.min(1, days.length - 1)].day).map(plain), source: 'Open-Meteo' };
    if (asked.size > 50) asked.clear(); asked.set(key, { at: +now, spot, answer }); return answer;
  }
  /** Null when there is no place or no answer: a page is never held up or broken by it. */
  async function weather(now = new Date()) {
    if (!url) return null;
    try {
      const p = await here(now); if (!p) return null; const key = `${p.lat.toFixed(1)},${p.lon.toFixed(1)}`;
      if (had?.key !== key || now - had.at > FRESH) { asking ||= ask(p, key, now).finally(() => { asking = null; }); await asking.catch((e) => console.error('weather:', e.message)); }
      return had?.key === key && now - had.at < STALE ? had.answer : null;
    } catch (e) { console.error('weather:', e.message); return null; }
  }
  return Object.assign(weather, { forecast });
}
