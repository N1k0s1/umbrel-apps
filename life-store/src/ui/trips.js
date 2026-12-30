import { go } from './app.js';
import { api, card, dateOf, dayText, el, face, fmt, guard, hm, icon, plural, say, shortDate, shortDay, timeText, toClipboard } from './core.js';
import { eventDialog } from './events.js';

const span = (t) => shortDay(t.start) + (t.end ? ` to ${shortDay(t.end)}` : ''), cash = (n, c) => new Intl.NumberFormat(undefined, { style: 'currency', currency: c || 'NZD', currencyDisplay: 'narrowSymbol' }).format(n), out = (url) => ({ ...(/^https?:\/\//i.test(url || '') && { href: url }), target: '_blank', rel: 'noopener noreferrer' });

export async function tripsPage() {
  const id = new URLSearchParams(location.search).get('id'); if (id) return tripPage(id);
  document.title = 'Trips, Sauron'; const d = await api('trips'), later = d.trips.filter((t) => (t.end || t.start) >= d.today).toReversed(), before = d.trips.filter((t) => (t.end || t.start) < d.today);
  const list = (all) => el('div', { className: 'panel' }, all.map((t) => el('a', { className: 'row', href: `/trips?id=${t.id}` }, el('span', { className: 'dot' }, icon('send')), el('span', {}, el('strong', { textContent: t.name }), el('span', { className: 'small soft', textContent: span(t) + (t.start > d.today ? `, in ${plural(Math.round((dateOf(t.start) - dateOf(d.today)) / 864e5), 'day')}` : '') })), el('span', { className: 'small soft', textContent: t.start.slice(0, 4) }))));
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Trips' }), el('p', { className: 'soft', textContent: 'Put together from your flights.' }))),
    d.trips.length ? '' : el('p', { className: 'panel empty', textContent: 'No flights found yet. They come from your calendar and airline emails.' }), ...(later.length ? [el('h2', { className: 'loose', textContent: 'Coming up' }), list(later)] : []),
    ...(d.papers.length ? [el('h2', { className: 'loose', textContent: 'Dates that decide it' }), el('ul', { className: 'panel plan pad' }, d.papers.map((x) => el('li', { className: 'li' }, el('span', { className: 'when', textContent: shortDate(x.day) }), el('span', { className: 'g', textContent: x.title }))))] : []), ...(before.length ? [el('h2', { className: 'loose', textContent: 'Before' }), list(before)] : [])];
}

async function tripPage(id) {
  const t = await api(`trip?id=${encodeURIComponent(id)}`); document.title = `${t.name}, Sauron`; let n = 0; const line = (when, what, more) => el('li', { className: 'li' }, when && el('span', { className: 'when', textContent: when }), el('span', { className: 'g' }, what), more), part = (i, title, rows) => (rows?.length ? [card(n++, '', i, title, null, el('ul', { className: 'plan' }, rows))] : []);
  const facts = [t.photos && ['Photos', t.photos.toLocaleString()], t.steps && ['Steps', t.steps.toLocaleString()], t.sleep && ['Sleep a night', hm(t.sleep * 60)], t.spent?.length && ['Spent', t.spent.map((s) => cash(s.total, s.currency)).join(', ')]].filter(Boolean);
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: t.name }), el('p', { className: 'soft', textContent: span(t) + (t.nights ? `, ${plural(t.nights, 'night')}` : '') })), el('a', { className: 'button', href: '/trips', textContent: 'All trips' })), el('div', { className: 'brief' },
    ...part('send', 'Flights', t.legs.map((l) => line(shortDate(l.day), [el('b', { textContent: `${l.from} to ${l.to}` }), el('span', { className: 'small soft cut', textContent: [l.number, timeText(l.at) + (l.end ? ` to ${timeText(l.end)}` : ''), l.booking && `booking ${l.booking}`].filter(Boolean).join(' \u00b7 ') })]))),
    ...part('sum', 'In numbers', facts.map(([k, v]) => line(null, k, el('b', { textContent: v })))), ...part('cal', 'What was on', t.events.map((e) => line(shortDate(e.day), el('button', { className: 'mtitle', textContent: e.title || 'No title', onclick: guard(() => eventDialog(e.ref, async () => {})) })))),
    ...part('users', 'Who with', t.people?.map((p) => el('li', { className: 'li' }, face(p.name, false, p.id), el('a', { className: 'g', href: `/people/${p.id}` }, el('b', { textContent: p.name }))))), ...part('card', 'Bought', t.bought?.map((b) => line(shortDate(b.day), b.vendor, el('b', { textContent: cash(b.total, b.currency) })))), ...part('reply', 'Bookings', t.mail.map((m) => line(null, m.title))),
    ...part('book', 'In your journal', t.journal.map((j) => line(shortDate(j.day), el('a', { href: `/journal?day=${j.day}`, textContent: j.body.slice(0, 300) })))))];
}

export async function savedPage() {
  document.title = 'Saved posts, Sauron'; const box = el('div'), q = el('input', { type: 'search', placeholder: 'Search what you saved', 'aria-label': 'Search what you saved' }), count = el('p', { className: 'soft small' }); let n = 0, wait;
  const show = async () => { const mine = ++n, words = q.value.trim(), d = await api(`saved?q=${encodeURIComponent(words)}`); if (mine !== n) return; count.textContent = words ? plural(d.posts.length, 'post') : `${d.n.toLocaleString()} saved. A few to come back to today:`; box.className = d.posts.length ? 'saved' : 'panel'; box.replaceChildren(...(d.posts.length ? d.posts.map((x) => el('a', { className: 'panel savedpost', ...out(x.url) }, el('strong', { className: 'cut', textContent: x.who }), el('span', { className: 'soft savedtext', textContent: x.text || 'No caption' }), el('span', { className: 'small soft', textContent: `Saved ${dayText(x.at)} ${new Date(x.at).getFullYear()}` }))) : [el('p', { className: 'empty', textContent: 'Nothing saved with those words.' })])); };
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(guard(show), 220); }; await show();
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Saved posts' }), el('p', { className: 'soft', textContent: 'What you saved on Instagram.' }))), q, count, box];
}

export async function reportPage() {
  document.title = 'Monthly report, Sauron'; const areas = await api('areas'), at = new URLSearchParams(location.search), kept = localStorage.report, box = el('textarea', { className: 'report', 'aria-label': 'Report', spellcheck: true }), seg = el('div', { className: 'seg', role: 'group', 'aria-label': 'Part of life' }), now = new Date(); now.setDate(now.getDate() - 10);
  let area = at.get('for') || (areas.some((a) => a.id === kept) ? kept : areas[0]?.id), month = at.get('month') || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`; const pick = el('input', { type: 'month', value: month, 'aria-label': 'Month', onchange: guard(() => { month = pick.value || month; return show(); }) });
  const show = async () => { localStorage.report = area; seg.replaceChildren(...areas.map((a) => el('button', { type: 'button', textContent: a.name, 'aria-pressed': String(a.id === area), onclick: guard(() => { area = a.id; return show(); }) }))); box.value = 'Writing it up'; box.value = (await api(`report?for=${encodeURIComponent(area)}&month=${month}`)).text; }; if (area) await show();
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Monthly report' }), el('p', { className: 'soft', textContent: `Written from your meetings, commits and coding time. Change anything, then copy it.` })), pick, el('button', { className: 'main', textContent: 'Copy', onclick: guard(async () => { await toClipboard(box.value); say('Copied.'); }) })), seg, el('div', { className: 'panel pad', style: 'margin-top:14px' }, box)];
}
