import crypto from 'node:crypto';
import { newToken, safeEqual, sha256 } from './crypto.js';

const MONTH = 30 * 86_400_000;

/** Three token kinds, each good for one job: ingest (send data), read (ask questions), admin (manage). */
export function makeAuth({ db, config }) {
  let fails = [];
  const sign = (exp) => crypto.createHmac('sha256', config.cookieKey).update(String(exp)).digest('hex');
  const cookie = () => { const exp = Date.now() + MONTH; return `life=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${MONTH / 1000}`; };
  return {
    login(password) {
      fails = fails.filter((t) => Date.now() - t < 60_000);
      if (fails.length >= 10) throw Object.assign(new Error('Too many attempts. Wait a minute.'), { status: 429 });
      if (!config.password || !safeEqual(password, config.password)) { fails.push(Date.now()); throw Object.assign(new Error('Wrong password.'), { status: 401 }); }
      return cookie();
    },
    /** A new cookie once the one in use is a day old, so only a month away from the app signs anybody out. */
    renewed(req) {
      const exp = Number(/(?:^|;\s*)life=(\d+)\./.exec(req.headers.cookie || '')?.[1]);
      return this.hasCookie(req) && exp - Date.now() < MONTH - 86_400_000 ? cookie() : null;
    },
    hasCookie(req) {
      const m = /(?:^|;\s*)life=(\d+)\.([0-9a-f]{64})/.exec(req.headers.cookie || '');
      return !!m && Number(m[1]) > Date.now() && safeEqual(m[2], sign(m[1]));
    },
    async token(req, kinds) {
      const t = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1];
      if (!t) return null;
      const [row] = await db.q("UPDATE core.tokens SET last_used = now() WHERE hash = $1 AND kind = ANY($2) RETURNING kind, name", [sha256(t), kinds]);
      return row || null;
    },
    async create(kind, name) {
      const t = newToken(kind);
      await db.q('INSERT INTO core.tokens (kind, name, hash) VALUES ($1, $2, $3)', [kind, name || kind, sha256(t)]);
      return t;
    },
  };
}
