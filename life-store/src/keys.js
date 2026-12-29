/** One spelling for every address and number, so the same person can be recognised across sources. */
let prefix = '1';
/** Country calling code used for numbers written without one, such as 64 or 1. */
export const setPhonePrefix = (p) => { prefix = String(p).replace(/\D/g, '') || '1'; };
export const prefixFor = (tz) => [[/^Pacific\/(Auckland|Chatham)/, '64'], [/^Australia\//, '61'], [/^Europe\/London/, '44'], [/^Europe\/Dublin/, '353']].find(([re]) => re.test(tz))?.[1] || '1';

export function phoneKey(raw, country = prefix) {
  const s = String(raw ?? '').trim();
  let d = s.replace(/\D/g, '');
  if (d.length < 7 || /[a-z]{3}/i.test(s)) return null;
  if (!s.startsWith('+')) {
    if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = country + d.slice(1);
    else if (d.length < 10 || (country === '1' && d.length === 10)) d = country + d;
  }
  return d.length >= 8 && d.length <= 15 ? `phone:+${d}` : null;
}

const ADDRESS = /[^\s<>,;:"'()]+@[^\s<>,;:"'()]+\.[^\s<>,;:"'()]+/;
export const emailKey = (raw) => { const m = String(raw ?? '').match(ADDRESS); return m ? `email:${m[0].toLowerCase()}` : null; };

/** Every address in a From, To or Cc line, with the name written beside it. */
export function emailKeys(line) {
  return (String(line ?? '').match(/(?:"[^"]*"|[^,"])+/g) || []).map((part) => {
    const key = emailKey(part);
    const name = part.replace(/<[^>]*>/, '').replace(/"/g, '').trim();
    return key && { key, name: name && !name.includes('@') ? name : null };
  }).filter(Boolean);
}

/** The key for a one-to-one chat, or null for a group, a channel or a business sender. */
export function chatKey(source, id, title) {
  const s = String(id ?? '');
  // Discord puts the server's name first: "Our Server #general > a thread".
  if (!s || /^#|\s#\S/.test(String(title ?? '').slice(0, 300))) return null;
  if (source === 'imessage') return s.includes('@') ? emailKey(s) : /^\+?\d+$/.test(s) ? phoneKey(s) : null;
  if (source === 'whatsapp') return /@s\.whatsapp\.net$/.test(s) ? phoneKey('+' + s.replace(/[@:].*/, '')) : /@lid$/.test(s) ? `chat:whatsapp:${s}` : null;
  return `chat:${source}:${s}`;
}

/** Call logs only keep a name once the number is in the address book. */
export const whoKey = (who) => (who ? phoneKey(who) || `who:${String(who).trim().toLowerCase()}` : null);

const ROBOT = /^email:(?:[^@]*[._+-])?(?:no-?_?reply|do-?_?not-?_?reply|mailer-daemon|postmaster|notifications?|unsubscribe|unsub|bounces?)(?:[._+-][^@]*)?@/;
export const isRobot = (key) => ROBOT.test(key);

const words = (s) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
export const plainName = (s) => words(s).join(' ');
/** "Sam" and "Sam Smith" may be one person. "Ann Doe" and "Bob Doe" are not. */
export function sameName(a, b) {
  const [x, y] = [words(a), words(b)].sort((p, q) => p.length - q.length);
  return x.length > 0 && x.every((w) => y.includes(w));
}
