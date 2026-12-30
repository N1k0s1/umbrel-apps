/**
 * One message when something stops: a source, or another job with a status page, such as a backup.
 * It is posted as {title, message} to an address the owner gives, such as a Home Assistant webhook that makes a push.
 * The message holds names and dates only. Errors can quote private things, so they stay in Settings.
 */
const SQL = `CREATE TABLE core.alerts (key text PRIMARY KEY, first_at timestamptz NOT NULL, last_at timestamptz NOT NULL, sent_at timestamptz);`;

const HOUR = 3_600_000, TEN = 10 * 60_000, TWICE = 9 * 60_000, OVER = HOUR;
const upper = (s) => s.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const web = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };

export async function pushTo(url, body) { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }); await r.arrayBuffer(); if (!r.ok) throw new Error(`it said ${r.status}`); }

function make({ db, enc, dec, bad }) {
  const saved = async () => { const [r] = await db.q("SELECT value FROM core.settings WHERE key = 'alerts'"); return r ? dec(r.value) : { url: '', watch: [] }; };
  const day = async (at) => { const [r] = await db.q("SELECT to_char(life.local_day($1), 'FMDD Mon') AS d", [new Date(at)]); return r.d; };

  async function sources(now) {
    // A source counts as stopped after a day and a half, so a laptop closed overnight or for a day is not news.
    const rows = await db.q(`SELECT f.source, f.account, f.last_ok, f.notice, f.failures >= 3 AND (f.last_ok IS NULL OR f.last_ok < $1::timestamptz - interval '6 hours') AS failing,
        f.last_ok < $1::timestamptz - make_interval(mins => greatest(f.every_min * 4, 2160)) AS stopped
      FROM core.feeds f WHERE f.live AND NOT EXISTS (SELECT 1 FROM core.connections c WHERE c.source = f.source AND c.label = f.account AND NOT c.enabled) ORDER BY f.source, f.account`, [now]);
    const out = [], down = rows.filter((r) => r.failing || r.stopped), of = (r) => `${upper(r.source)}${r.account ? ` (${r.account})` : ''}`;
    const groups = Map.groupBy(down.filter((r) => r.stopped && r.account), (r) => r.account);
    for (const [account, all] of groups) if (all.length >= 3) {
      const names = all.map((r) => r.source.replace(/-/g, ' '));
      out.push({ key: `device|${account}`, text: `${account} has sent nothing since ${await day(Math.max(...all.map((r) => +r.last_ok)))} (${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''})` });
    }
    for (const r of down) if (!(r.stopped && groups.get(r.account)?.length >= 3)) out.push({ key: `source|${r.source}|${r.account}`, text: r.failing ? `${of(r)} keeps failing` : `${of(r)} has sent nothing since ${await day(r.last_ok)}` });
    for (const r of rows) for (const n of (r.notice || '').split('; ').filter(Boolean)) out.push({ key: `notice|${r.source}|${r.account}|${n}`, text: `${of(r)}: ${n}` });
    return out;
  }

  async function watched(now, watch) {
    const found = await Promise.all(watch.map(async ({ name, url, hours }) => {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(15_000) }), text = await r.text(), ran = Date.parse(r.headers.get('last-modified'));
        if (!r.ok) throw new Error(r.status);
        if (/^\s*FAILED/i.test(text)) return { key: `watch|${name}|failed`, text: `${name} failed` };
        return ran && now - ran > hours * HOUR ? { key: `watch|${name}|late`, text: `${name} has not run since ${await day(ran)}` } : null;
      } catch { return { key: `watch|${name}|gone`, text: `${name} is not answering` }; }
    }));
    return found.filter(Boolean);
  }
  const problems = async (now, s) => [...await sources(now), ...await watched(now, s.watch)];
  const post = (url, message) => pushTo(url, { title: 'Sauron', message });

  /** Runs every ten minutes. A problem has to be there twice in a row, and is over once it has been gone for an hour. */
  async function check(now = new Date()) {
    const s = await saved(); if (!s.url) return;
    const all = await problems(now, s), keys = all.map((p) => p.key);
    await db.q('DELETE FROM core.alerts WHERE NOT key = ANY($1) AND (sent_at IS NULL OR last_at < $2)', [keys, new Date(now - OVER)]);
    for (const k of keys) await db.q('INSERT INTO core.alerts VALUES ($1, $2, $2) ON CONFLICT (key) DO UPDATE SET last_at = $2', [k, now]);
    const [{ hour }] = await db.q('SELECT extract(hour FROM $1::timestamptz AT TIME ZONE life.tz_at($1))::int AS hour', [now]);
    if (hour < 8 || hour >= 22) return;
    const due = new Set((await db.q('SELECT key FROM core.alerts WHERE sent_at IS NULL AND key = ANY($1) AND first_at <= $2', [keys, new Date(now - TWICE)])).map((r) => r.key)), fresh = all.filter((p) => due.has(p.key));
    if (!fresh.length) return;
    // Marked only once it has gone, so one that could not be sent is tried again next time.
    await post(s.url, [...fresh.slice(0, 5).map((p) => p.text), ...(fresh.length > 5 ? [`And ${fresh.length - 5} more, in Settings`] : [])].join('\n'));
    await db.q('UPDATE core.alerts SET sent_at = $2 WHERE key = ANY($1)', [[...due], now]);
  }
  let last = Date.now(); // a restart gets ten minutes to catch up first
  const safely = (now) => check(now).catch((e) => console.error('alerts:', e.message));

  return {
    often: () => { if (Date.now() - last < TEN) return Promise.resolve(); last = Date.now(); return safely(); }, expose: { alerts: { check: safely } },
    api: {
      'GET /api/alerts': async () => { const s = await saved(); return { on: !!s.url, watch: s.watch.map(({ name, hours }) => ({ name, hours })), problems: s.url ? (await problems(new Date(), s)).map((p) => p.text) : [] }; },
      'POST /api/alerts': async (b) => {
        const old = await saved(), url = b.url === undefined ? old.url : String(b.url).trim(); if (url && !web(url)) throw bad('The address must start with http:// or https://.');
        const watch = b.watch === undefined ? old.watch : b.watch.map((w) => ({ name: String(w.name || '').trim().slice(0, 60), url: String(w.url || '').trim(), hours: Math.min(Math.max(Number(w.hours) || 26, 1), 1000) })).filter((w) => w.name && w.url).slice(0, 10);
        if (watch.some((w) => !web(w.url))) throw bad('Each status page must start with http:// or https://.');
        await db.q("INSERT INTO core.settings VALUES ('alerts', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(enc({ url, watch }))]);
        return { ok: true };
      },
      'POST /api/alerts/test': async () => {
        const s = await saved(); if (!s.url) throw bad('Save an address first.');
        await post(s.url, 'This is a test. You will get one of these when something stops.').catch((e) => { throw bad(`The address did not accept it: ${e.message}`, 502); });
        return { ok: true };
      },
    },
  };
}

export default { name: 'alerts', migrations: [SQL], make };
