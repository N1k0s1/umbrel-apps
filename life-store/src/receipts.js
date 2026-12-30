import { num } from './util.js';

/**
 * What was bought, read out of the emails shops send. There is no other way to get it: a bank only says "PB TECH $84".
 * Each shop writes its own way, so each has a reader here. One that does not find a total gives nothing, and the email itself stays as it was.
 * meta.items is [{name, n, each?}], and meta.ref is the shop's own number for the order, so an order that is emailed twice can be shown once.
 */
const SIGNS = { 'NZ$': 'NZD', 'US$': 'USD', 'A$': 'AUD', 'AU$': 'AUD', 'CA$': 'CAD', '£': 'GBP', '€': 'EUR' };
const from = (sign) => { const s = String(sign || '').replace(/\s/g, '').toUpperCase(); return SIGNS[s] || (/^[A-Z]{3}$/.test(s) ? s : null); };
const tidy = (s, max = 200) => String(s || '').replace(/&nbsp;|\u00a0/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim().slice(0, max);
const all = (text, re, make) => [...text.matchAll(re)].map(make).filter((x) => x?.name).slice(0, 40);
const amount = (text, re) => num(text.match(re)?.[1]);

const SHOPS = [
  { vendor: 'Uber', host: /(^|\.)uber\.com$/, subject: /\b(trip|order|receipt)\b/i, read(t, p) {
    const m = t.match(/\bTotal\b[\s:]*((?:[A-Z]{2,3})?\s?[$£€]|[A-Z]{3})\s?([\d,]+\.\d{2})/i); if (!m) return null;
    const food = /eats|order/i.test(p.subject), shop = t.match(/receipt for ([^\n]{2,80}?)\.?\s*\n/i)?.[1];
    return { total: num(m[2]), currency: from(m[1]), meta: { type: food ? 'food' : 'trip', ...(food && shop && { shop: tidy(shop) }) } };
  } },
  { vendor: 'Amazon', host: /(^|\.)amazon\.(com|com\.au|co\.uk|ca|de|co\.jp)$/, subject: /^Ordered:/i, read(t) {
    const m = t.match(/\n\s*Total\s*\n\s*([\d,]+\.\d{2})\s*([A-Z]{3})/) || (() => { const x = t.match(/\n\s*Total\s*\n?\s*([A-Z]{0,3}\s?[$£€])\s?([\d,]+\.\d{2})/); return x && [x[0], x[2], from(x[1])]; })(); if (!m) return null;
    return { total: num(m[1]), currency: m[2] || null, meta: { ref: t.match(/\b\d{3}-\d{7}-\d{7}\b/)?.[0], items: all(t, /^\s*\* (.+)\n\s*Quantity: (\d+)(?:\n\s*([\d,]+\.\d{2}))?/gm, (x) => ({ name: tidy(x[1]), n: +x[2], each: num(x[3]) ?? undefined })) } };
  } },
  { vendor: 'PB Tech', host: /(^|\.)pbtech\.(co\.nz|com|com\.au)$/, subject: /^Order Confirmation/i, currency: 'NZD', read: (t) => ({
    total: amount(t, /^Total: \$([\d,]+\.\d{2})/m), meta: { ref: t.match(/Order Number: (\w+)/)?.[1], items: all(t, /Description: (.+)\nPrice: \$([\d,]+\.\d{2})\nQty: (\d+)/g, (x) => ({ name: tidy(x[1]), n: +x[3], each: num(x[2]) })) } }) },
  { vendor: 'JB Hi-Fi', host: /(^|\.)jbhifi\.(co\.nz|com\.au)$/, subject: /^Order #\S+ confirmed/i, currency: (host) => (host.endsWith('.nz') ? 'NZD' : 'AUD'), read: (t) => ({
    total: amount(t, /Order total[^\n]*\n\s*\$([\d,]+\.\d{2})/i), meta: { ref: t.match(/Order #(\S+)/)?.[1], items: all(t, /^(.+?) x (\d+) \$([\d,]+\.\d{2})\s*$/gm, (x) => ({ name: tidy(x[1]), n: +x[2], each: num(x[3]) })) } }) },
  { vendor: "McDonald's", host: /(^|\.)mcdonalds\.com$/, subject: /receipt/i, read(t) {
    const m = t.match(/Total \(including GST\):\s*\n\s*([A-Z]{3}) ([\d,]+\.\d{2})/); if (!m) return null; const inside = t.split(/Item Cost\s*\n/)[1]?.split(/\n\s*(?:Discount|Total \()/)[0] || '';
    return { total: num(m[2]), currency: m[1], meta: { type: 'food', shop: tidy(t.match(/Restaurant Name:\s*\n\s*(.+)/)?.[1]) || undefined, items: all(`\n${inside}\n`, /\n(\d+)\n([^\n]+)(?=\n)/g, (x) => ({ name: tidy(x[2]), n: +x[1] })) } };
  } },
  { vendor: 'Apple', host: /(^|\.)apple\.com$/, subject: /receipt from Apple/i, read(t) {
    const cents = [...t.matchAll(/((?:NZ|US|A)?\$|£|€)\s?([\d,]+\.\d{2})/g)]; if (!cents.length) return null; const land = t.match(/\b(New Zealand|Australia|United States|United Kingdom)\b/)?.[1], total = amount(t, /\bTOTAL\b[\s:]*(?:NZ|US|A)?[$£€]\s?([\d,]+\.\d{2})/i) ?? Math.max(...cents.map((c) => num(c[2])));
    const what = t.split(/Apple (?:Account|ID):?\s*\n?[^\n]*\n/)[1]?.split('\n').map((x) => tidy(x)).find((x) => x.length > 2 && !/^(document|order|date|billing|payment)/i.test(x));
    return { total, currency: from(cents[0][1]) || { 'New Zealand': 'NZD', Australia: 'AUD', 'United States': 'USD', 'United Kingdom': 'GBP' }[land] || null, meta: { ref: t.match(/Order ID:?\s*\n?\s*(\w+)/)?.[1], items: what ? [{ name: what, n: 1 }] : [] } };
  } },
  { vendor: 'AliExpress', host: /(^|\.)aliexpress\.com$/, subject: /order confirmed/i, read(t) {
    const m = t.match(/Order total\s*\n\s*((?:[A-Z]{1,3})?\s?[$£€])\s?([\d,]+\.\d{2})/i); if (!m) return null;
    return { total: num(m[2]), currency: from(m[1]), meta: { ref: t.match(/order (\d{10,})/i)?.[1], items: all(t.split(/Order total/i)[0], /\n([^\n]{4,})\n(?:\n?[^\n]*\n)?x(\d+)\b/g, (x) => ({ name: tidy(x[1]), n: +x[2] })) } };
  } },
  { vendor: 'Trade Me', host: /(^|\.)trademe\.co\.nz$/, subject: /^You've paid \$|^Your bid was successful|^You (?:bought|won)/i, currency: 'NZD', read(t, p) {
    const paid = /^You've paid/i.test(p.subject), won = p.subject.match(/reference # (\w+), (.+)$/i);
    const name = won?.[2] || t.match(/\n\s*Purchase\s*\n+\s*([^\n]+)/)?.[1];
    return { total: amount(t, /\n\s*Total\s*\n+\s*\$([\d,]+\.\d{2})/) ?? amount(p.subject, /paid \$([\d,]+\.\d{2})/), meta: { ref: (won?.[1] || p.subject.match(/\b(P\d{6,})\b/)?.[1]), paid, items: name ? [{ name: tidy(name), n: 1 }] : [] } };
  } },
  { vendor: 'Humanitix', host: /(^|\.)humanitix\.com$/, subject: /^Order confirmation/i, read(t, p) {
    const total = amount(t, /\n\s*Total[^\n]*\n+\s*[A-Z]{0,3}\$([\d,]+\.\d{2})/), name = p.subject.match(/confirmation for (.+?) \(Order/i)?.[1];
    return { total, currency: /New Zealand|NZ[SD]T/.test(t) ? 'NZD' : null, meta: { type: 'tickets', ref: p.subject.match(/Order: (\w+)/)?.[1], items: name ? [{ name: tidy(name), n: amount(t, /(\d+) tickets?\b/) || 1 }] : [] } };
  } },
  { vendor: 'PayPal', host: /(^|\.)paypal\.com$/, subject: /receipt/i, read(t) {
    const m = t.match(/You paid \$?([\d,]+\.\d{2}) ([A-Z]{3}) to ([^\n]+)/); if (!m) return null;
    return { vendor: tidy(m[3], 80), total: num(m[1]), currency: m[2], meta: { by: 'PayPal', ref: t.match(/Transaction ID:?\s*\n?\s*(\w+)/i)?.[1], items: all(t.split(/Unit price/i)[1] || '', /\n([^\n$]{3,})\n\s*\$[\d,.]+ [A-Z]{3}\n(\d+)\n/g, (x) => ({ name: tidy(x[1]), n: +x[2] })) } };
  } },
  // Thousands of small shops run on Shopify, and all send this same letter.
  { vendor: null, host: /./, subject: /^Order #\S+ confirmed$/i, read(t, p) {
    const inside = t.split(/\nOrder summary/i)[1]; if (!inside) return null; const m = inside.match(/\n\s*Total\s*\n+\s*([A-Z]{0,3}[$£€])\s?([\d,]+\.\d{2})(?:\s([A-Z]{3}))?/); if (!m) return null;
    const name = String(p.from || '').replace(/<.*$/, '').replace(/["']/g, '').trim() || String(p.from).split('@')[1]?.split('.')[0];
    return { vendor: tidy(name, 80), total: num(m[2]), currency: m[3] || from(m[1]), meta: { ref: p.subject.match(/#(\S+)/)[1], items: all(inside.split(/\n\s*Subtotal/i)[0], /\n([^\n]{2,}?) [×x] (\d+)\s*(?=\n)/g, (x) => ({ name: tidy(x[1]), n: +x[2] })) } };
  } },
];

/** {vendor, total, currency, meta} when the email is a receipt that could be read, or null. Something free is not a purchase. */
export function receiptOf(p) {
  if (p.sent) return null; const host = String(p.from || '').match(/@([a-z0-9.-]+)/i)?.[1]?.toLowerCase(), subject = String(p.subject || '').trim(); if (!host || !subject) return null;
  const shop = SHOPS.find((s) => s.host.test(host) && s.subject.test(subject)); if (!shop) return null;
  const r = shop.read(String(p.text || '').replace(/\r/g, ''), { ...p, subject }); if (!r || !(r.total > 0)) return null;
  const meta = Object.fromEntries(Object.entries(r.meta || {}).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length)));
  return { vendor: r.vendor || shop.vendor, total: r.total, currency: r.currency || (typeof shop.currency === 'function' ? shop.currency(host) : shop.currency) || null, meta };
}

/* ---------- flights ---------- */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/**
 * Flights in a Jetstar itinerary: [{ref, number, from, to, leaves, lands, who}]. Times are at the airport, with no zone, because that is how they are written.
 */
export function flightsOf(p) {
  if (p.sent || !/Flight Itinerary/i.test(p.subject || '')) return []; const t = String(p.text || '').replace(/\r/g, ''), ref = (t.match(/Booking reference\s*\n?\s*([A-Z0-9]{6})\b/) || String(p.subject).match(/ref#?\s*([A-Z0-9]{6})/i))?.[1]; if (!ref) return [];
  const who = [...new Set([...t.matchAll(/Passenger: (?:(?:MR|MRS|MS|MISS|MSTR|DR) )?([^\n]+?) Seat:/g)].map((m) => tidy(m[1], 80)))];
  const when = (s) => { const m = s?.match(/(\d{1,2}) ([A-Z][a-z]{2})[a-z]* (\d{4})\s*\n[^\n]*?(\d{2}):(\d{2})\s*(?:\n|$)/), k = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1; return k < 0 ? null : `${m[3]}-${String(k + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4]}:${m[5]}:00`; };
  return [...t.matchAll(/Flight number: ([A-Z0-9]{2}\d{1,4})\b([\s\S]*?)Departing: ([^\n]+)\n([\s\S]*?)Arriving: ([^\n]+)\n([^\n]*\n[^\n]*)/g)].map((m) => ({ ref, number: m[1], from: tidy(m[3], 60), to: tidy(m[5], 60), leaves: when(m[4]), lands: when(m[6] + '\n'), who: who.join(', ') || null })).filter((f) => f.leaves);
}
