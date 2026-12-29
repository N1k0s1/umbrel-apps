import { counts, known, route } from './app.js';
import { $, ago, api, appName, card, dateOf, dayText, drawing, el, face, fmt, guard, hm, page, plural, say, shortDate, shortDay, timeText } from './core.js';
import { eventDialog } from './events.js';
import { withWho } from './people.js';
import { tick } from './reminders.js';

export async function homePage() {
  const [h, mail] = await Promise.all([api('home'), api('replies')]); document.title = 'Life Store';
  const now = new Date(h.now), next = (n) => { const d = dateOf(h.today); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const called = (day) => (day === h.today ? 'Today' : day === next(-1) ? 'Yesterday' : shortDay(day)), quietSince = (day) => el('p', { className: 'soft', textContent: `Nothing has come in since ${shortDay(day)}.` });

  // Needs reply. Ones already read come first, because those are the ones that get forgotten.
  const waiting = el('ul'), all = el('a', { className: 'end', href: '/replies' });
  const drawMail = ({ threads }) => {
    all.textContent = threads.length > 5 ? `See all ${threads.length}` : 'Open list';
    const act = (label, cls, body, message, w) => el('button', { className: cls, textContent: label, onclick: guard(async () => { const { id } = await api('replies/mark', { ref: w.ref, ...body() }), again = async () => { drawMail(await api('replies')); counts(); }; await again(); say(message, guard(async () => { await api('undo', { id }); await again(); say('Undone.'); })); }) });
    const eight = () => { const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(8, 0, 0, 0); return t.toISOString(); };
    waiting.replaceChildren(...(threads.length ? [...threads].sort((a, b) => a.unread - b.unread).slice(0, 5).map((w) => el('li', { className: 'li' }, face(w.name), el('a', { className: 'g', href: w.person ? `/people/${w.person}` : '/replies' }, el('span', { className: 'cut' }, el('b', { textContent: w.name }), el('span', { className: 'small soft', textContent: `  ${ago(w.at)}${w.unread ? ', unread' : ''}` })), el('span', { className: 'cut', textContent: w.title || 'No subject' })),
      act('Tomorrow', 'hide-small', () => ({ what: 'snooze', until: eight() }), 'Back tomorrow at 8am.', w), act('Done', '', () => ({ what: 'done' }), 'Done. It comes back if they write again.', w))) : [el('li', { className: 'empty', textContent: 'All caught up. New ones appear here by themselves.' })]));
  };
  drawMail(mail);

  // The last seven days and the next seven. A phone starts three days back, and scrolls on. Pick one to see it.
  const strip = el('div', { className: 'week', role: 'group', 'aria-label': 'Day' }), plan = el('ul', { className: 'plan' }); let more = false;
  const drawPlan = (day) => {
    const on = h.events.filter((e) => e.from <= day && e.to >= day).sort((a, b) => b.all_day - a.all_day), due = h.reminders.filter((r) => (day === h.today ? r.day <= day : r.day === day)).sort((a, b) => (a.day < b.day) - (a.day > b.day) || (a.due < b.due ? -1 : 1)), max = more ? 99 : 3;
    const at = strip.scrollLeft; strip.replaceChildren(...Array.from({ length: 14 }, (_, i) => { const d = next(i - 7), busy = h.events.some((e) => e.from <= d && e.to >= d) || h.reminders.some((r) => r.day === d); return el('button', { className: [busy && 'has', d < h.today && 'gone', i < 4 && 'far', d === h.today && 'today'].filter(Boolean).join(' '), 'aria-pressed': String(d === day), 'aria-label': shortDay(d), onclick: () => { more = false; drawPlan(d); } }, fmt({ weekday: 'short' }).format(dateOf(d)), el('b', { textContent: dateOf(d).getDate() }), el('i')); })); strip.scrollLeft = at;
    const line = (when, title, cls = '', e) => el('li', { className: `li ${cls}` }, el('span', { className: 'when', textContent: when }), e ? el('span', { className: 'g' }, el('button', { className: 'mtitle', textContent: title || 'No title', onclick: guard(() => eventDialog(e.ref, async () => { h.events = (await api('home')).events; drawPlan(day); })) }), withWho(e.people)) : el('span', { className: 'g', textContent: title || 'No title' }));
    plan.replaceChildren(...on.slice(0, more ? 99 : 5).map((e) => line(e.all_day ? 'All day' : e.from < day ? 'Until ' + timeText(e.end_at) : timeText(e.at), e.title, e.all_day ? '' : new Date(e.end_at || e.at) < now ? 'past' : new Date(e.at) <= now ? 'now' : '', e)),
      ...(due.length ? [el('li', { className: 'sub small soft', textContent: 'Reminders' })] : []), ...due.slice(0, max).map((r) => { const row = line(r.day < h.today ? shortDate(r.day) : r.due.length > 10 ? timeText(r.due) : 'All day', r.title, r.day < h.today ? 'late' : ''); if (r.key) row.append(tick(r, async () => { h.reminders = (await api('home')).reminders; drawPlan(day); })); return row; }), ...(on.length > 5 && !more || due.length > max ? [el('li', { className: 'li' }, el('button', { className: 'plain', textContent: `Show ${Math.max(0, on.length - 5) + Math.max(0, due.length - max)} more`, onclick: () => { more = true; drawPlan(day); } }))] : []), ...(on.length + due.length ? [] : [el('li', { className: 'empty', textContent: day < h.today ? 'Nothing that day.' : 'Nothing planned.' })]));
  };
  drawPlan(h.today);

  const NAME = { sleep: 'Sleep', steps: 'Steps', screen: 'Screen', code: 'Coding' }, value = (k, v) => (k === 'steps' ? Math.round(v).toLocaleString() : hm(k === 'sleep' ? v * 60 : v)), round = (i) => 72 - i * 16, long = (i) => 2 * Math.PI * round(i);
  const rings = h.metrics.length ? [drawing(`<svg class="rings" viewBox="0 0 160 160" aria-hidden="true">${h.metrics.map((m, i) => `<circle class="t" cx="80" cy="80" r="${round(i)}"/><circle cx="80" cy="80" r="${round(i)}" transform="rotate(-90 80 80)" style="stroke:var(--${m.key})" stroke-dasharray="${long(i)}" stroke-dashoffset="${long(i)}" data-to="${long(i) * (1 - Math.min(1, m.value / m.usual))}"/>`).join('')}</svg>`),
    el('dl', { className: 'key' }, h.metrics.map((m) => { const row = el('div', {}, el('dt', {}, NAME[m.key], m.day !== h.today && el('small', { textContent: called(m.day) })), el('dd', {}, value(m.key, m.value), el('span', { className: 'soft', textContent: ` vs ${value(m.key, m.usual)}` }))); row.style.setProperty('--c', `var(--${m.key})`); return row; }))] : [el('p', { className: 'empty', textContent: 'Sleep, steps, screen time and coding show here once they sync.' })];

  const s = h.sleep, ticks = Array.from({ length: 61 }, (_, i) => { const a = Math.PI * (1 - i / 60), x = Math.cos(a), y = -Math.sin(a); return `<line x1="${110 + x * 84}" y1="${108 + y * 84}" x2="${110 + x * 103}" y2="${108 + y * 103}" stroke-width="2.600" stroke-linecap="round" style="stroke:var(--${s && !s.old && i / 60 <= s.hours / 10 ? 'sleep' : 'track'})"/>`; }).join('');
  const than = s?.usual ? Math.round((s.hours - s.usual) * 60) : null, mins = s ? Math.round(s.hours * 60) : 0;
  const sleep = !s ? el('p', { className: 'empty', textContent: 'No sleep recorded yet.' }) : s.old ? quietSince(s.day) : [el('div', { className: 'gauge' }, drawing(`<svg viewBox="0 0 220 116" aria-hidden="true">${ticks}</svg>`), el('div', { className: 'dots', role: 'img', 'aria-label': `${hm(mins)} asleep`, textContent: `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}` })),
    el('div', { className: 'two' }, s.start && el('span', {}, el('span', { className: 'soft', textContent: 'Asleep' }), timeText(s.start)), s.end && el('span', {}, el('span', { className: 'soft', textContent: 'Awake' }), timeText(s.end)), than !== null && el('span', {}, el('span', { className: 'soft', textContent: 'Than usual' }), Math.abs(than) < 5 ? 'The same' : `${hm(Math.abs(than))} ${than > 0 ? 'more' : 'less'}`))];

  const c = h.spending, cash = (n) => new Intl.NumberFormat(undefined, { style: 'currency', currency: c.currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(n);
  const spending = c ? [el('p', { className: 'small soft', style: 'margin:0' }, el('span', { className: 'num', style: 'color:var(--ink)', textContent: cash(c.week) }), `last 7 days, ${Math.abs(c.week - c.before) < 1 ? 'the same as' : `${cash(Math.abs(c.week - c.before))} ${c.week < c.before ? 'less' : 'more'} than`} the 7 before`),
    el('div', { className: 'bars' }, c.days.map(([d, v], i) => { const fill = el('span'); fill.style.height = `${v / Math.max(1, ...c.days.map((x) => x[1])) * 82}%`; const t = `${shortDay(d)}: ${d > c.upto ? 'nothing in yet' : cash(v)}`; return el('button', { type: 'button', className: i === 13 ? 'on' : '', 'data-tip': t, 'aria-label': t }, fill, fmt({ weekday: 'narrow' }).format(dateOf(d))); }))] : el('p', { className: 'empty', textContent: 'Spending shows here once a bank is connected.' });

  const born = h.birthdays.slice(0, 3).map((b) => el('p', { className: 'small soft', style: 'margin:0' }, el('a', { href: `/people/${b.id}`, textContent: b.name }), b.day === h.today ? ` ${b.turns ? `turns ${b.turns}` : 'has a birthday'} today` : ` ${b.turns ? `turns ${b.turns}` : 'has a birthday'} on ${shortDay(b.day)}`));
  const quiet = h.touch.length ? el('ul', {}, h.touch.map((p) => el('li', { className: 'li' }, face(p.name), el('a', { className: 'g', href: `/people/${p.id}` }, el('b', { className: 'cut', textContent: p.name }), el('span', { className: 'small soft cut', textContent: `${p.every ? 'Due. ' : ''}${p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : 'Never talked'}` }))))) : el('p', { className: 'empty', textContent: 'Nobody. You are in touch with everyone you usually talk to.' });

  const LOOK = { messages: ['Messages', 1, 'hot', (v) => plural(v, 'message')], steps: ['Steps', 2, 'steps', (v) => `${v.toLocaleString()} steps`], sleep: ['Sleep', 3, 'sleep', (v) => `${hm(v * 60)} asleep`], ...(c && { spending: ['Spending', 4, 'spend', (v) => `${cash(v)} spent`, (v) => `${cash(v)} spent`] }), commits: ['Commits', 5, 'code', (v) => plural(v, 'commit'), (v) => plural(v, 'commit')] }, year = el('div', { style: 'display:grid;gap:14px' });
  const drawYear = (k) => {
    const [, col, colour, words, sum] = LOOK[k], by = new Map(h.days.map((d) => [d[0], d[col]])), first = dateOf(next(-364)), off = (first.getDay() + 6) % 7, known = h.days.filter((d) => d[col]).map((d) => d[col]).sort((a, b) => a - b), low = known[Math.floor(known.length * 0.05)] || 0, high = known[Math.floor(known.length * 0.95)] || 1;
    let cells = '', months = '', last = -9;
    for (let i = 0; i < 365; i++) {
      const d = next(i - 364), v = by.get(d), x = Math.floor((i + off) / 7), a = v ? Math.max(0, Math.min(1, (v - low) / Math.max(1e-9, high - low))) : null;
      cells += `<rect x="${x * 15}" y="${18 + (i + off) % 7 * 15}" width="12.500" height="12.500" rx="3" style="fill:var(--${v ? colour : 'track'})" fill-opacity="${v ? (0.2 + a * 0.8).toFixed(2) : 0.6}" data-tip="${shortDay(d)}: ${v ? words(v) : 'nothing recorded'}"/>`;
      if (d.endsWith('-01') && x - last > 2) { months += `<text x="${x * 15}" y="10">${fmt({ month: 'short' }).format(dateOf(d))}</text>`; last = x; }
    }
    const rows = h.days.filter((d) => d[col] && d[0] !== h.today), best = rows.length && rows.reduce((a, b) => (b[col] > a[col] ? b : a)), least = rows.length && rows.reduce((a, b) => (b[col] < a[col] ? b : a));
    const box = el('div', { className: 'heat', role: 'img', 'aria-label': `${LOOK[k][0]} for each of the last 365 days` }, drawing(`<svg viewBox="0 0 795 122">${months}${cells}</svg>`));
    year.replaceChildren(el('div', { className: 'seg', role: 'group', 'aria-label': 'Show' }, Object.entries(LOOK).map(([x, [t]]) => el('button', { 'aria-pressed': String(x === k), textContent: t, onclick: () => { drawYear(x); year.querySelector('.heat').scrollLeft = 1e4; } }))), box, best ? el('div', { className: 'two' }, el('span', {}, el('span', { className: 'soft', textContent: 'Most' }), `${words(best[col])}, ${shortDay(best[0])}`), sum ? el('span', {}, el('span', { className: 'soft', textContent: 'In all' }), sum(h.days.reduce((n, d) => n + d[col], 0))) : el('span', {}, el('span', { className: 'soft', textContent: 'Least' }), `${words(least[col])}, ${shortDay(least[0])}`)) : '');
  };
  drawYear('messages');

  const m = h.screen, top = m?.apps[0]?.[1] || 1, use = !m ? el('p', { className: 'empty', textContent: 'Screen time shows here once the Mac agent is running.' }) : m.old ? quietSince(m.day) : el('div', { className: 'use' }, m.apps.map(([name, n]) => { const r = el('div', {}, name, el('b', { textContent: hm(n) }), el('i')); r.style.setProperty('--v', `${n / top * 100}%`); return r; }));
  const T = h.totals, numbers = [['Messages', T.messages.toLocaleString()], ['People talked to', T.people.toLocaleString()], ['Emails sent', T.sent.toLocaleString()], ['Steps', T.steps >= 1e6 ? `${(T.steps / 1e6).toFixed(1)}M` : T.steps.toLocaleString()], ['Average sleep', T.sleep ? hm(T.sleep * 60) : 'None yet'], ['Commits', T.commits.toLocaleString()]];

  requestAnimationFrame(() => requestAnimationFrame(() => { for (const x of page.querySelectorAll('[data-to]')) x.style.strokeDashoffset = x.dataset.to; const y = page.querySelector('.heat'); if (y) y.scrollLeft = 1e4; }));
  const hour = now.getHours(), scenes = el('div', { className: 'glass pick', role: 'group', 'aria-label': 'Background' }), drawScenes = () => scenes.replaceChildren(...[['auto', 'Auto'], ['day', 'Day'], ['dusk', 'Dusk'], ['night', 'Night']].map(([v, t]) => el('button', { textContent: t, 'aria-pressed': String(look.chosen() === v), onclick: () => { look.choose(v); drawScenes(); } }))); drawScenes();
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: hour < 5 || hour >= 17 ? 'Good evening.' : hour < 12 ? 'Good morning.' : 'Good afternoon.' }), el('p', { textContent: `${fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(now)}, ${timeText(now)}` })), scenes),
    el('div', { className: 'grid' }, card(0, 'c5', 'reply', 'Needs reply', all, waiting), card(1, 'c4', 'cal', 'Your week', null, strip, plan), card(2, 'c3', 'ring', 'Against a usual day', null, rings),
      card(3, 'c3', 'moon', 'Sleep', s && !s.old ? (s.day === h.today ? 'Last night' : called(s.day)) : null, sleep), card(4, 'c5', 'card', 'Spending', el('a', { className: 'end', href: '/money', textContent: c && c.upto < next(-1) ? `Bank is in up to ${dayText(dateOf(c.upto))}` : 'Open' }), spending), card(5, 'c4', 'wave', 'Keep in touch', el('a', { className: 'end', href: '/touch', textContent: h.touch_due ? `${h.touch_due} due` : 'Open' }), quiet, born.length ? el('div', { className: 'foot' }, born) : ''),
      card(6, 'c8', 'year', 'Your last 12 months', null, year), card(7, 'c4 full', 'screen', 'Screen time', m && !m.old ? `${hm(m.minutes)} ${called(m.day).toLowerCase()}` : null, use), card(8, 'c12', 'sum', 'The last 12 months in numbers', null, el('dl', { className: 'nums' }, numbers.map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))))))];
}

// Coming back to a tab left open since this morning should not show this morning.
export let left = 0; document.addEventListener('visibilitychange', () => { if (document.hidden) left = Date.now(); else if (location.pathname === '/' && !$('nav').hidden && Date.now() - left > 10 * 60_000) route(); });
