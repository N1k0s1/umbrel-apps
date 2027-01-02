import { unhurried } from '../util.js';

/** Pages the owner keeps going back to. They save the ones they want, and the ones they open most are offered. */
const SQL = `
CREATE TABLE mine.shortcuts (
  id bigserial PRIMARY KEY, title text NOT NULL, url text NOT NULL, area text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);`;

/** The same page however it was reached: no account number, search words or place on the page. */
const PLAIN = "regexp_replace(regexp_replace(url, '[?#].*$', ''), '/u/[0-9]+(?=/)', '')";
/** Not places anyone would save: ways through to somewhere else, sign-in pages, searches, and things on the home network. */
const SKIP = "://(localhost|127\\.|10\\.|192\\.168\\.|100\\.[0-9]+\\.|[^/]*\\.local[:/]|accounts\\.|auth\\.|login\\.|mail\\.)|google\\.[a-z.]+/(url|aclk|search|maps)|://maps\\.|/(login|signin|sign-in|logout|oauth|callback|search|basket|cart|checkout|notifications)(/|$)|calendar\\.google\\.com/calendar/.*/(week|day|month|eventedit)";

function make({ db, edits, people, need, bad }) {
  const address = (v) => { const s = String(v || '').trim(); let u; try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/:]+:\d+(\/|$)/.test(s) ? s : `https://${s}`); } catch { /* refused below */ } if (!s || !u || !/^https?:$/.test(u.protocol) || !u.hostname || s.length > 2000) throw bad('That address could not be read.'); return u; };
  const saved = () => db.q('SELECT id, title, url, area FROM mine.shortcuts WHERE deleted_at IS NULL ORDER BY id');
  const often = unhurried(() => db.q(`SELECT url, title, days FROM (SELECT ${PLAIN} AS url, (array_agg(title ORDER BY length(title) DESC) FILTER (WHERE title !~ '^[a-z0-9.-]+\\.[a-z]+$'))[1] AS title, count(DISTINCT life.local_day(at))::int AS days, count(*) AS n
        FROM life.items WHERE source = 'browsing' AND kind = 'page' AND at > now() - interval '30 days' AND url ~ '^https?://[^/]+/[^?#]{3,}' AND url !~* $1 GROUP BY 1) p
      WHERE days >= 5 AND title IS NOT NULL AND NOT EXISTS (SELECT 1 FROM mine.shortcuts s WHERE s.deleted_at IS NULL AND ${PLAIN.replaceAll('url', 's.url')} = p.url) ORDER BY days DESC, n DESC LIMIT 12`, [SKIP]), { ms: 60 * 60_000 });
  async function all() {
    const links = await saved(), suggested = await often(JSON.stringify(links.map((l) => l.url)));
    return { links, suggested, areas: await people.areaNames() };
  }
  async function save(b) {
    const values = {}; if (b.url !== undefined || !b.id) values.url = address(b.url).href;
    if (b.title !== undefined || !b.id) values.title = String(b.title || '').trim().slice(0, 200) || address(b.url).hostname.replace(/^www\./, '');
    if (b.area !== undefined) values.area = String(b.area || '').trim().slice(0, 40) || null;
    const { id, result } = await edits.edit(b.id ? 'Changed a link' : 'Added a link', async (w) => { if (!b.id) return w.insert('shortcuts', values); if (!(await w.q('SELECT 1 FROM mine.shortcuts WHERE id = $1 AND deleted_at IS NULL', [need(b.id)])).length) throw bad('That link is no longer there.', 404); await w.update('shortcuts', b.id, values); return b.id; });
    return { id, link: Number(result) };
  }
  return { api: {
    'GET /api/links': all, 'GET /api/links/saved': saved, 'POST /api/links/save': save,
    'POST /api/links/remove': async (b) => ({ id: (await edits.edit('Removed a link', async (w) => { if (!(await w.q('SELECT 1 FROM mine.shortcuts WHERE id = $1 AND deleted_at IS NULL', [need(b.id)])).length) throw bad('That link is no longer there.', 404); await w.remove('shortcuts', b.id); })).id }),
  } };
}
export default { name: 'links', pages: ['/links'], tables: ['shortcuts'], migrations: [SQL], make };
