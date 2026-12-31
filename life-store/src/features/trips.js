import { placeAt } from '../geo.js';

/**
 * Trips, put together from flights that are already here: calendar entries Google makes from bookings, airline emails, and a flight log.
 * A trip starts when a flight leaves the city most trips start from, and ends when one lands there again. Everything else on the page is what happened in between.
 */
const CITY = { AUS: 'Austin', LAS: 'Las Vegas', PHX: 'Phoenix', MIA: 'Miami', SAN: 'San Diego', PDX: 'Portland', PHL: 'Philadelphia', DTW: 'Detroit', MSP: 'Minneapolis', CLT: 'Charlotte', AKL: 'Auckland', WLG: 'Wellington', CHC: 'Christchurch', ZQN: 'Queenstown', DUD: 'Dunedin', NSN: 'Nelson', TRG: 'Tauranga', NPE: 'Napier', SYD: 'Sydney', MEL: 'Melbourne', BNE: 'Brisbane', OOL: 'Gold Coast', PER: 'Perth', ADL: 'Adelaide', CBR: 'Canberra', CNS: 'Cairns', HBA: 'Hobart', NAN: 'Nadi', RAR: 'Rarotonga', SIN: 'Singapore', HKG: 'Hong Kong', NRT: 'Tokyo', HND: 'Tokyo', ICN: 'Seoul', PVG: 'Shanghai', DXB: 'Dubai', DOH: 'Doha', LHR: 'London', LGW: 'London', CDG: 'Paris', AMS: 'Amsterdam', FRA: 'Frankfurt', LAX: 'Los Angeles', SFO: 'San Francisco', SEA: 'Seattle', DEN: 'Denver', ORD: 'Chicago', DFW: 'Dallas', IAH: 'Houston', ATL: 'Atlanta', JFK: 'New York', EWR: 'New York', LGA: 'New York', BOS: 'Boston', BTV: 'Burlington', IAD: 'Washington', DCA: 'Washington', YVR: 'Vancouver', YYZ: 'Toronto', YUL: 'Montreal', HNL: 'Honolulu' };
const city = (s) => { const t = String(s || '').replace(/\s*\([^)]*\)\s*$/, '').trim(), code = t.match(/\b([A-Z]{3})$/)?.[1]; return CITY[t] || CITY[code] || t.replace(/\s+[A-Z]{3}$/, '').replace(/\s+-\s+.*$/, '').replace(/\s+(international|domestic)?\s*(airport|terminal)$/i, '').trim() || code; };
/** The clock at each place, so times are the ones on the wall there. */
const ZONE = Object.fromEntries(Object.entries({ 'Pacific/Auckland': 'Auckland Wellington Christchurch Queenstown Dunedin Nelson Tauranga Napier', 'Australia/Sydney': 'Sydney Melbourne Canberra Hobart', 'Australia/Brisbane': 'Brisbane Cairns|Gold Coast', 'Australia/Perth': 'Perth', 'Australia/Adelaide': 'Adelaide', 'Pacific/Fiji': 'Nadi', 'Pacific/Rarotonga': 'Rarotonga', 'Asia/Singapore': 'Singapore', 'Asia/Hong_Kong': '|Hong Kong', 'Asia/Tokyo': 'Tokyo', 'Asia/Seoul': 'Seoul', 'Asia/Shanghai': 'Shanghai', 'Asia/Dubai': 'Dubai', 'Asia/Qatar': 'Doha', 'Europe/London': 'London', 'Europe/Paris': 'Paris', 'Europe/Amsterdam': 'Amsterdam', 'Europe/Berlin': 'Frankfurt', 'America/Los_Angeles': 'Seattle Portland|Los Angeles|San Francisco|San Diego|Las Vegas', 'America/Phoenix': 'Phoenix', 'America/Denver': 'Denver', 'America/Chicago': 'Chicago Dallas Houston Austin Minneapolis', 'America/New_York': 'Boston Burlington Washington Atlanta Miami Philadelphia Detroit Charlotte|New York', 'America/Vancouver': 'Vancouver', 'America/Toronto': 'Toronto Montreal', 'Pacific/Honolulu': 'Honolulu' }).flatMap(([z, names]) => names.split('|').flatMap((part, i) => (i ? [part] : part.split(' '))).filter(Boolean).map((c) => [c, z])));
const CODES = Object.entries(CITY).reduce((m, [code, c]) => m.set(c, m.has(c) ? null : code), new Map()), codeOf = (c, s) => String(s || '').match(/\b([A-Z]{3})\b(?!.*\b[A-Z]{3}\b)/)?.[1] || CODES.get(c) || null;
/** Airlines go by two letters on a ticket and three in a flight log. */
const TWO = { JST: 'JQ', ANZ: 'NZ', AAL: 'AA', QFA: 'QF', UAL: 'UA', DAL: 'DL', SWA: 'WN', ASA: 'AS', JBU: 'B6', BAW: 'BA', SIA: 'SQ', UAE: 'EK', VOZ: 'VA', HAL: 'HA', FJI: 'FJ', ACA: 'AC' }, AIRLINE = { JQ: 'Jetstar', NZ: 'Air New Zealand', AA: 'American Airlines', QF: 'Qantas', UA: 'United', DL: 'Delta', WN: 'Southwest', AS: 'Alaska', B6: 'JetBlue', BA: 'British Airways', SQ: 'Singapore Airlines', EK: 'Emirates', VA: 'Virgin Australia', HA: 'Hawaiian', FJ: 'Fiji Airways', AC: 'Air Canada' };
const flightNo = (a, n) => `${TWO[a] || a}${n}`;
const wall = (at, zone) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
/** The moment a clock at a place shows a time. */
const moment = (local, zone) => { const want = Date.parse(`${local.slice(0, 16)}:00Z`); let at = want; for (let i = 0; i < 2; i++) at += want - Date.parse(`${wall(at, zone)}:00Z`); return at; };
const add = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** Papers and bookings that decide when someone can go, in the words people use for them. */
const PAPERS = "\\m(visa|passport|embassy|consulate|insurance|lease|esta|i-94|boarding|check.?out|move (in|out))\\M";

/** Flights as one list, each once. The same flight is often in all three places, under one airline code or another, and nobody flies the same way twice in a day. */
export function legsOf({ events, logs, mails, zone = 'UTC' }) {
  const clock = (c) => ZONE[c] || zone, timed = (l) => { const a = wall(l.at, clock(l.from)), b = l.end ? wall(l.end, clock(l.to)) : null; return { ...l, day: a.slice(0, 10), leaves: a, lands: b }; };
  const all = [
    ...mails.map((f) => { const from = city(f.from), to = city(f.to), leaves = f.leaves.slice(0, 16), lands = f.lands?.slice(0, 16) || null; return { from, to, from_code: codeOf(from, f.from), to_code: codeOf(to, f.to), number: f.number || null, at: moment(leaves, clock(from)), end: lands ? moment(lands, clock(to)) : null, day: leaves.slice(0, 10), leaves, lands, ref: f.raw_id, booking: f.ref, who: f.who, ...(f.more || {}), rank: 0 }; }), // an itinerary has the times on the wall, and the most in it
    ...events.map((e) => { const m = e.title.match(/^Flight to (.+?) \(([A-Z0-9]{2,3})\s?(\d{1,4})\)/), line = String(e.body || '').split('\n')[0]; return m && timed({ to: city(m[1]), from: city(line), from_code: codeOf(city(line), line), to_code: codeOf(city(m[1])), number: flightNo(m[2], m[3]), at: +e.at, end: e.end_at ? +e.end_at : null, ref: e.ref, rank: 1 }); }),
    ...logs.map((e) => { const m = e.title.match(/^Flight ([A-Z0-9]{2,3})\s?(\d{1,4}), (.+?) to (.+)$/), l = m && timed({ from: city(m[3]), to: city(m[4]), from_code: codeOf(city(m[3]), m[3]), to_code: codeOf(city(m[4]), m[4]), number: flightNo(m[1], m[2]), at: +e.at, end: e.end_at ? +e.end_at : null, ref: e.ref, plane: String(e.body || '').split('\n')[1]?.match(/^[A-Z][\w -]{2,40}$/)?.[0], rank: 2 }); return l && { ...l, flew: { leaves: l.leaves, lands: l.lands } }; }),
  ].filter((x) => x && x.from && x.to && x.from !== x.to).sort((a, b) => a.rank - b.rank), one = new Map();
  for (const l of all) {
    const key = `${l.from}|${l.to}|${l.day}`, had = one.get(key); if (!had) { one.set(key, l); continue; }
    for (const k of ['booking', 'who', 'end', 'lands', 'number', 'plane', 'flew', 'from_code', 'to_code', 'fare', 'cabin', 'from_terminal', 'to_terminal']) had[k] ||= l[k];
    // Two bookings for one flight, such as a group: everybody on either, and what each cost.
    if (l.people) had.people = [...(had.people || []), ...l.people.filter((p) => !had.people?.some((x) => x.name === p.name))]; if (l.paid && l.booking !== had.booking) had.also = [...(had.also || []), { booking: l.booking, paid: l.paid }];
  }
  return [...one.values()].sort((a, b) => a.at - b.at);
}

export function tripsOf(legs, home) {
  const out = []; let on = null; const close = () => { if (on) out.push(on); on = null; };
  for (const l of legs) {
    if (on && (l.at - on.legs.at(-1).at > 60 * 864e5 || (l.from === home && on.legs.at(-1).to !== home))) close(); // the way back was by road, or never came in
    if (!on && l.to === home) continue; // the way there is not known
    (on ||= { legs: [] }).legs.push(l); if (l.to === home) close();
  }
  close();
  return out.map(({ legs: ls }) => { const back = ls.at(-1).to === home, places = [...new Set(ls.map((l) => l.to).filter((c) => c !== home))], start = ls[0].day, end = back ? (ls.at(-1).lands || ls.at(-1).day).slice(0, 10) : null; return { id: start, name: places.join(', '), places, start, end, nights: end ? Math.round((Date.parse(end) - Date.parse(start)) / 864e5) : null, legs: ls.map(({ rank, also, ...l }) => ({ ...l, airline: AIRLINE[l.number?.slice(0, 2)] || null, minutes: l.end ? Math.round((l.end - l.at) / 60_000) : null, at: new Date(l.at), end: l.end && new Date(l.end) })), paid: [...new Map(ls.flatMap((l) => [l, ...(l.also || [])]).filter((x) => x.paid && x.booking).map((x) => [x.booking, { booking: x.booking, ...x.paid }])).values()] }; });
}

function make({ db, home, bad, ask }) {
  const FLIGHTS = "SELECT raw_id AS ref, title, body, at, end_at, life.local_day(at)::text AS day FROM life.items WHERE ";
  async function all() {
    const [events, logs, mails] = await Promise.all([db.q(`${FLIGHTS} kind = 'event' AND title LIKE 'Flight to %(%)' AND coalesce(meta->>'rsvp', '') <> 'declined'`), db.q(`${FLIGHTS} source = 'flights' AND title LIKE 'Flight %'`),
      // The newest itinerary for a booking is the one that counts.
      db.q("SELECT raw_id, ref, number, \"from\", \"to\", who, more, to_char(leaves, 'YYYY-MM-DD\"T\"HH24:MI') AS leaves, to_char(lands, 'YYYY-MM-DD\"T\"HH24:MI') AS lands FROM life.flights f WHERE f.raw_id = (SELECT g.raw_id FROM life.flights g JOIN life.items i ON i.raw_id = g.raw_id WHERE g.ref = f.ref ORDER BY i.at DESC, g.raw_id DESC LIMIT 1) ORDER BY raw_id DESC")]);
    const [{ zone }] = await db.q('SELECT life.tz_at(now()) AS zone');
    const legs = legsOf({ events, logs, mails, zone }), n = new Map(); for (const l of legs) n.set(l.from, (n.get(l.from) || 0) + 1);
    const base = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || null; return { home: base, trips: tripsOf(legs, base).reverse() };
  }

  /** What went on between two days. */
  async function between(from, to) {
    const span = "at >= $1::date - 1 AND at < $2::date + 2 AND life.local_day(at) BETWEEN $1 AND $2";
    const [photos, spent, bought, days, people, spots] = await Promise.all([
      db.q(`SELECT count(*)::int AS n FROM life.items WHERE kind = 'photo' AND ${span}`, [from, to]), db.q('SELECT round(-sum(amount), 2)::float AS total, currency FROM life.spending WHERE day BETWEEN $1 AND $2 AND counts AND amount < 0 GROUP BY 2 ORDER BY 1 DESC', [from, to]),
      db.q('SELECT raw_id AS ref, coalesce(shop, vendor) AS vendor, total::float AS total, currency, day::text AS day, items FROM life.bought WHERE day BETWEEN $1 AND $2 ORDER BY at', [from, to]), db.q('SELECT round(sum(steps))::int AS steps, round(avg(sleep_hours)::numeric, 2)::float AS sleep FROM life.days WHERE day BETWEEN $1 AND $2', [from, to]),
      db.q(`SELECT p.id, p.name, count(DISTINCT i.raw_id)::int AS n FROM life.person_items i JOIN life.people p ON p.id = i.person_id WHERE i.kind IN ('event','meeting','call') AND i.at >= $1::date - 1 AND i.at < $2::date + 2 AND life.local_day(i.at) BETWEEN $1 AND $2 GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT 10`, [from, to]),
      db.q(`SELECT round((meta->>'lat')::numeric, 2)::float AS lat, round((meta->>'lon')::numeric, 2)::float AS lon, count(*)::int AS n FROM life.items WHERE kind = 'photo' AND meta->>'lat' IS NOT NULL AND meta->>'lon' IS NOT NULL AND ${span} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 60`, [from, to])]);
    const seen = new Map(); for (const x of spots) { const name = placeAt(x.lat, x.lon); if (name) seen.set(name, (seen.get(name) || 0) + x.n); }
    return { photos: photos[0].n, spent, bought, steps: days[0].steps, sleep: days[0].sleep, people, places_seen: [...seen].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => ({ name, n })) };
  }
  async function one(id) {
    const { trips, home: base } = await all(), t = trips.find((x) => x.id === id); if (!t) throw bad('There is no such trip.', 404);
    const [{ today }] = await db.q('SELECT life.local_day(now())::text AS today'), last = t.end || add(t.start, 30), to = last < today ? last : today, refs = [...new Set(t.legs.map((l) => l.booking).filter(Boolean))];
    const [events, mail, more, journal, pictures] = await Promise.all([home.on(t.start, last), refs.length ? db.q("SELECT DISTINCT ON (title) raw_id AS ref, title, at FROM life.items WHERE kind = 'email' AND title ~ $1 ORDER BY title, at DESC LIMIT 12", [refs.join('|')]) : [], t.start <= today ? between(t.start, to) : null, db.q("SELECT day::text AS day, left(body, 400) AS body FROM mine.journal WHERE day BETWEEN $1 AND $2 AND deleted_at IS NULL AND body ~ '\\S' ORDER BY day", [t.start, last]),
      db.q('SELECT hash AS h, day::text AS day, video, w, h AS tall FROM core.trip_photos WHERE day BETWEEN $1 AND $2 ORDER BY taken_at, hash LIMIT 1000', [t.start, last])]);
    return { ...t, home: base, today, events: events.filter((e) => !/^Flight to /.test(e.title || '')), mail, journal, pictures, ...more };
  }
  /** Trips still to come, and the papers they wait on, for Home and the briefing. */
  async function coming() {
    const [{ today }] = await db.q('SELECT life.local_day(now())::text AS today');
    const papers = await db.q(`SELECT DISTINCT ON (lower(title), day) title, day, ref FROM (SELECT title, life.local_day(at)::text AS day, raw_id AS ref FROM life.items WHERE kind IN ('event','reminder') AND at >= now() - interval '1 day' AND at < now() + interval '400 days' AND title ~* $1) x ORDER BY lower(title), day`, [PAPERS]);
    const t = await all(); return { today, home: t.home, trips: t.trips, papers: papers.sort((a, b) => (a.day < b.day ? -1 : 1)).slice(0, 12) };
  }
  return { expose: { trips: { all } }, api: { 'GET /api/trips': coming, 'GET /api/trip': (_, url) => one(String(ask(url)('id') || '')) } };
}
export default { name: 'trips', pages: ['/trips'], css: true, make };
