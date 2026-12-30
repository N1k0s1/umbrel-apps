import { CONNECTORS } from './connectors/index.js';
import { decrypt, encrypt } from './crypto.js';
import { AuthError } from './http.js';

const DAY = 86_400_000;

/** Runs each connection when it is due. One failing or slow source never holds up the others. */
export function makeScheduler({ db, store, people, money, config, connectors = CONNECTORS }) {
  const running = new Map();
  const dailies = [], often = [];
  let dirty = true, lastDays = 0, lastOften = Date.now(), daysBusy = false, timer, stopped = false;
  const markDirty = () => { dirty = true; };

  async function load(id) {
    const [c] = await db.q('SELECT c.*, l.secrets AS login_secrets FROM core.connections c LEFT JOIN core.logins l ON l.id = c.login_id WHERE c.id = $1', [id]);
    return c;
  }

  async function run(id) {
    if (running.has(id)) return running.get(id);
    const abort = new AbortController();
    const p = (async () => {
      const c = await load(id);
      const connector = c && connectors[c.source];
      if (!connector) return { ok: false, error: 'Unknown connection' };
      const [{ id: runId }] = await db.q('INSERT INTO core.runs (source, account) VALUES ($1, $2) RETURNING id', [c.source, c.label]);
      let received = 0, changed = 0, error = null, notice = null;
      const notices = [];
      const limit = setTimeout(() => abort.abort(new Error('Took longer than 3 hours, will continue next time')), 3 * 3_600_000);
      try {
        const own = decrypt(config.encryptionKey, c.secrets);
        const ctx = {
          label: c.label, area: c.area, config: c.config, state: c.state, signal: abort.signal,
          secrets: { ...decrypt(config.encryptionKey, c.login_secrets), ...own },
          async put(records) {
            abort.signal.throwIfAborted();
            if (!records.length) return;
            const r = await store.putRecords(records.map((x) => ({ source: c.source, account: c.label, area: c.area, ...x })));
            received += r.received; changed += r.changed;
            if (r.changed) markDirty();
            await db.q('UPDATE core.runs SET received = $2, changed = $3 WHERE id = $1', [runId, received, changed]);
          },
          /** Something is wrong that is not this connector's doing, such as a bank that stopped. The sync itself still counts as fine. */
          notice(text) { notices.push(text); },
          async saveState(state) { ctx.state = state; await db.q('UPDATE core.connections SET state = $2 WHERE id = $1', [id, JSON.stringify(state)]); },
          async saveSecrets(patch) {
            Object.assign(ctx.secrets, patch);
            const [table, key, base] = c.login_id ? ['logins', c.login_id, decrypt(config.encryptionKey, (await load(id)).login_secrets)] : ['connections', id, own];
            Object.assign(base, patch);
            await db.q(`UPDATE core.${table} SET secrets = $2 WHERE id = $1`, [key, encrypt(config.encryptionKey, base)]);
          },
        };
        await connector.sync(ctx);
        const ends = ctx.secrets.sign_in_expires_at;
        if (ends && ends - Date.now() < 7.5 * DAY) notice = `sign-in ends ${new Date(ends).toISOString().slice(0, 10)} and must be renewed`;
        notice = [notice, ...notices].filter(Boolean).join('; ') || null;
      } catch (e) {
        error = e?.message || String(e);
        if (!(e instanceof AuthError)) console.error(`${c.source} (${c.label}): ${error}`);
      } finally { clearTimeout(limit); }
      // Being stopped for an update is not a failure. It carries on from where it was after the restart.
      if (!stopped) await store.feedResult(c.source, c.label, { ok: !error, error, notice, everyMin: connector.every });
      await db.q('UPDATE core.runs SET finished_at = now(), ok = $2, detail = $3 WHERE id = $1', [runId, !error, error]);
      return { ok: !error, error, received, changed };
    })().finally(() => running.delete(id));
    p.abort = abort;
    running.set(id, p);
    return p;
  }

  async function due() {
    const rows = await db.q(`SELECT c.id, c.source, f.last_try, f.failures FROM core.connections c LEFT JOIN core.feeds f ON f.source = c.source AND f.account = c.label WHERE c.enabled ORDER BY f.last_try NULLS FIRST`);
    return rows.filter((r) => {
      const every = connectors[r.source]?.every;
      // Back off after repeated failures, up to six hours.
      return every && !running.has(r.id) && (!r.last_try || Date.now() - r.last_try > Math.min(every * 2 ** Math.min(r.failures, 6), Math.max(every, 360)) * 60_000);
    });
  }

  async function refreshDays() {
    if (daysBusy) return;
    daysBusy = true;
    const was = dirty;
    dirty = false;
    try { await store.refreshDays(); await people?.match(); await money?.keep(); for (const f of dailies) await f(); lastDays = Date.now(); } catch (e) { dirty = was; console.error('days:', e.message); } finally { daysBusy = false; }
  }

  async function tick() {
    try {
      for (const r of await due()) { if (running.size >= 3) break; run(r.id).catch((e) => console.error(`run ${r.id}:`, e.message)); }
      if (dirty && Date.now() - lastDays > 5 * 60_000) await refreshDays();
      if (often.length && Date.now() - lastOften > 10 * 60_000) { lastOften = Date.now(); for (const f of often) f().catch((e) => console.error('often:', e.message)); }
      if (Math.random() < 0.001) await db.q("DELETE FROM core.runs WHERE started_at < now() - interval '30 days'");
    } catch (e) { console.error('scheduler:', e.message); }
    if (!stopped) timer = setTimeout(tick, 20_000);
  }

  return {
    run, due, refreshDays, markDirty, daily: (f) => dailies.push(f), often: (f) => often.push(f), running: () => [...running.keys()],
    start: async () => { await db.q("UPDATE core.runs SET finished_at = now(), ok = false, detail = 'The app restarted' WHERE finished_at IS NULL"); store.fillLinks().then(markDirty, (e) => console.error('links:', e.message)); tick(); },
    stop: () => { stopped = true; clearTimeout(timer); for (const p of running.values()) p.abort.abort(new Error('Stopping')); return Promise.allSettled([...running.values()]); },
  };
}
