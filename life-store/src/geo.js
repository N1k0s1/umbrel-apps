import fs from 'node:fs';
import zlib from 'node:zlib';

/**
 * What a point on the map is called, worked out here so that nobody else is told where the owner has been.
 * The names are from GeoNames (geonames.org, CC BY 4.0): towns of a thousand people or more everywhere, and suburbs in New Zealand and Australia.
 */
let map;
function load() {
  const lines = zlib.gunzipSync(fs.readFileSync(new URL('./places.tsv.gz', import.meta.url))).toString('utf8').split('\n'), n = lines.length, lat = new Float32Array(n), lon = new Float32Array(n), size = new Float32Array(n), cells = new Map();
  for (let i = 0; i < n; i++) { const [, a, b, , k] = lines[i].split('\t'); lat[i] = a; lon[i] = b; size[i] = Number(k) || 0; const c = `${Math.floor(lat[i] * 4)},${Math.floor(lon[i] * 4)}`; (cells.get(c) || cells.set(c, []).get(c)).push(i); }
  return { lines, lat, lon, size, cells };
}
const RAD = Math.PI / 180, apart = (a, b, c, d) => { const x = (d - b) * RAD * Math.cos((a + c) / 2 * RAD), y = (c - a) * RAD; return 6371 * Math.hypot(x, y); };

/** "Grey Lynn, Auckland", or just "Taupo", or null out at sea. Names further than 12 km away are not used. */
export function placeAt(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  map ||= load(); const { lines, lat: a, lon: o, size, cells } = map, y = Math.floor(lat * 4), x = Math.floor(lon * 4); let near = -1, best = 12, city = -1, weight = 0;
  for (let i = y - 1; i <= y + 1; i++) for (let j = x - 1; j <= x + 1; j++) for (const k of cells.get(`${i},${j}`) || []) {
    const d = apart(lat, lon, a[k], o[k]); if (d < best) { best = d; near = k; }
    const w = size[k] >= 12 && d < 35 ? size[k] / (d + 4) : 0; if (w > weight) { weight = w; city = k; } // the big place this one belongs to
  }
  if (near < 0) return null; const name = (k) => lines[k].slice(0, lines[k].indexOf('\t'));
  return city >= 0 && name(city) !== name(near) ? `${name(near)}, ${name(city)}` : name(near);
}
