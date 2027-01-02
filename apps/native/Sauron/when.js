/** Reads a day and a time out of plain words: "call mum tomorrow 5pm" gives {title: 'call mum', day: '2026-12-31', time: '17:00'}. day is null when there is none. */
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function readWhen(text, now = new Date()) {
  let s = ` ${text} `, day = null, time = null; const plus = (n) => { const d = new Date(now); d.setDate(d.getDate() + n); return d; }, take = (re, fn) => { const m = s.match(re); if (!m) return false; const r = fn(m); if (r === false) return false; s = s.replace(m[0], ' '); return true; };
  // Times first, so "5pm" is not left behind. A bare number is only a time after "at".
  take(/\s(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i, (m) => { const h = +m[1] % 12 + (/pm/i.test(m[3]) ? 12 : 0); if (+m[1] > 12 || +(m[2] || 0) > 59) return false; time = `${String(h).padStart(2, '0')}:${m[2] || '00'}`; })
    || take(/\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/, (m) => { time = `${m[1].padStart(2, '0')}:${m[2]}`; }) || take(/\sat\s+(\d{1,2})\b(?!\s*(?:st|nd|rd|th|\w*day))/i, (m) => { const h = +m[1]; if (h > 23) return false; time = `${String(h >= 1 && h <= 7 ? h + 12 : h).padStart(2, '0')}:00`; }) || take(/\s(?:at\s+)?(noon|midday)\b/i, () => { time = '12:00'; });
  take(/\s(?:this\s+|in the\s+)?(morning|afternoon|evening)\b/i, (m) => { time ||= { morning: '09:00', afternoon: '14:00', evening: '18:00' }[m[1].toLowerCase()]; }); let night = false; take(/\s(tonight)\b/i, () => { time ||= '19:00'; night = true; });
  take(/\s(?:on\s+)?(today|tomorrow|tmrw|tmr)\b/i, (m) => { day = plus(/^today/i.test(m[1]) ? 0 : 1); }) || take(/\sin\s+(\d{1,3}|an?|one|two|three)\s+(day|week|month|hour|minute|min)s?\b/i, (m) => {
    const n = { a: 1, an: 1, one: 1, two: 2, three: 3 }[m[1].toLowerCase()] ?? +m[1], u = m[2].toLowerCase(); if (/hour|min/.test(u)) { const d = new Date(+now + n * (u === 'hour' ? 36e5 : 6e4)); day = d; time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; } else if (u === 'month') { day = new Date(now); day.setMonth(day.getMonth() + n); } else day = plus(n * (u === 'week' ? 7 : 1)); })
    || take(/\s(next week)\b/i, () => { day = plus(7); }) || take(/\s(?:on\s+|by\s+)?(next\s+)?(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?\b/i, (m) => { const w = DAYS.findIndex((d) => d.startsWith(m[2].toLowerCase().slice(0, 3))); let n = (w - now.getDay() + 7) % 7 || 7; if (m[1] && n < 7 && w > now.getDay()) n += 7; day = plus(n); })
    || take(/\s(?:on\s+|by\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\b/i, (m) => { const k = MONTHS.indexOf(m[2].toLowerCase().slice(0, 3)), d = new Date(now.getFullYear(), k, +m[1]); if (d.getMonth() !== k) return false; if (iso(d) < iso(now)) d.setFullYear(d.getFullYear() + 1); day = d; })
    || take(/\s(?:on\s+|by\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)\b/i, (m) => { const d = new Date(now.getFullYear(), now.getMonth(), +m[1]); if (d.getDate() !== +m[1]) return false; if (iso(d) < iso(now)) d.setMonth(d.getMonth() + 1); day = d; });
  // A time on its own means the next time it comes round.
  if (!day && time) day = night || time > `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` ? plus(0) : plus(1);
  return { title: s.replace(/\s+/g, ' ').trim().replace(/^(remind me to|remember to|reminder:?)\s+/i, '').replace(/\s+(on|at|by)$/i, ''), day: day && iso(day), time };
}
