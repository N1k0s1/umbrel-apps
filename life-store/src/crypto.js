import crypto from 'node:crypto';

/** AES-256-GCM. Output is base64 of iv, tag and ciphertext. */
export function encrypt(key, value) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function decrypt(key, text) {
  if (!text) return {};
  const b = Buffer.from(text, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const newToken = (kind) => `life_${kind}_${crypto.randomBytes(24).toString('base64url')}`;
export function safeEqual(a, b) {
  const x = Buffer.from(sha256(String(a)));
  const y = Buffer.from(sha256(String(b)));
  return crypto.timingSafeEqual(x, y);
}
