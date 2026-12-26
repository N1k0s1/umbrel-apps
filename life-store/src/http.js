import { sleep } from './util.js';

export class AuthError extends Error {}

/** Fetch with retries for rate limits and server errors. A rejected login throws AuthError, which stops the run. */
export async function request(url, { method = 'GET', headers = {}, body, form, json, signal, as = 'json', tries = 6, allow = [] } = {}) {
  const h = { accept: 'application/json', 'user-agent': 'life-store/1.0', ...headers };
  if (json !== undefined) { body = JSON.stringify(json); h['content-type'] = 'application/json'; }
  if (form) { body = new URLSearchParams(form); h['content-type'] = 'application/x-www-form-urlencoded'; }
  for (let i = 1; ; i++) {
    let res;
    try {
      res = await fetch(url, { method, headers: h, body, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000) });
    } catch (e) {
      if (signal?.aborted || i >= tries) throw new Error(`${new URL(url).host}: ${e.cause?.code || e.message}`);
      await sleep(1000 * 2 ** i, signal);
      continue;
    }
    if (res.ok) return as === 'json' ? res.json() : as === 'text' ? res.text() : res;
    const text = (await res.text().catch(() => '')).slice(0, 300);
    if (allow.includes(res.status)) return null;
    const limited = res.status === 429 || (res.status === 403 && /rate.?limit|quota/i.test(text + (res.headers.get('x-ratelimit-remaining') === '0' ? 'rate limit' : '')));
    if ((limited || res.status >= 500) && i < tries) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || Math.min(60_000, 1000 * 2 ** i);
      if (wait > 300_000) throw new Error(`${new URL(url).host}: rate limited, will try again later`);
      await sleep(wait + Math.random() * 500, signal);
      continue;
    }
    const msg = `${new URL(url).host} said ${res.status}: ${text.replace(/\s+/g, ' ')}`;
    if (res.status === 401 || (res.status === 400 && /invalid_grant/.test(text))) throw new AuthError(`Sign-in expired or refused. ${msg}`);
    throw new Error(msg);
  }
}
