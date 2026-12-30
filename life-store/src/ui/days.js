import { go } from './app.js';
import { api, dateOf, dayFrom, el, fmt, guard, hm, shortDate, shortDay, timeText } from './core.js';

const few = (v) => (v < 10 ? Number(v.toFixed(1)) : Math.round(v)).toLocaleString();
const count = (one, many = one + 's') => (v) => `${few(v)} ${few(v) === '1' ? one : many}`, hours = (v) => hm(v * 60);
/** name, colour, words for an amount, words for a cap or an axis, what one day is called, and what the list under it is. */
const WHAT = {
  sleep: ['Sleep', 'sleep', hours, null, 'a night'], steps: ['Steps', 'steps', count('step'), null, 'a day'], screen: ['Mac screen time', 'screen', hours, null, 'a day', 'What you used most'], phone: ['Phone time', 'spend', hours, null, 'a day', 'What you used most'], code: ['Coding', 'code', hours, null, 'on days you coded'],
  messages: ['Messages', 'hot', count('message'), null, 'a day', 'Who with'], songs: ['Music', 'spend', count('song'), null, 'a day', 'Who you played most'], sent: ['Emails sent', 'screen', count('email'), null, 'a day'], commits: ['Commits', 'code', count('commit'), null, 'a day'],
};
const short = (what, v) => (['sleep', 'screen', 'phone', 'code'].includes(what) ? `${Math.floor(v + 1 / 120)}:${String(Math.round(v * 60) % 60).padStart(2, '0')}` : v >= 10_000 ? `${(v / 1000).toFixed(v % 1000 >= 50 ? 1 : 0)}k` : few(v));
/** Three or four lines at round numbers, with room above the tallest bar. */
function scale(top, isTime) { const raw = Math.max(top, isTime ? 1 : 3) * 1.08 / 3, p = 10 ** Math.floor(Math.log10(raw)), step = (isTime ? [0.5, 1, 2, 3, 4, 6, 8] : [1, 2, 2.5, 5, 10].map((x) => x * p)).find((x) => x >= raw) || 12, s = isTime ? step : Math.max(1, step), n = Math.max(1, Math.ceil(top * 1.08 / s)); return { max: s * n, lines: Array.from({ length: n + 1 }, (_, i) => i * s) }; }
const monthName = (m, long) => fmt({ month: long ? 'long' : 'short', ...(long && { year: 'numeric' }) }).format(dateOf(m + '-01'));

export async function daysPage() {
  const box = el('div'); let n = 0;
  const load = async () => {
    const q = new URLSearchParams(location.search), mine = ++n, what = WHAT[q.get('what')] ? q.get('what') : 'sleep', by = ['week', 'month', 'year'].includes(q.get('by')) ? q.get('by') : 'week';
    const d = await api('days?' + new URLSearchParams({ what, by, ...(q.get('to') && { to: q.get('to') }) })); if (mine === n) draw(d);
  };
  const to = (d, o) => { const next = { what: d.what, by: d.by, to: d.to, ...o }; history.pushState(null, '', '/days?' + new URLSearchParams({ what: next.what, ...(next.by !== 'week' && { by: next.by }), ...(next.to < d.today && { to: next.to }) })); return load(); };

  function draw(d) {
    const [name, colour, words, , each, listName] = WHAT[d.what], time = ['sleep', 'screen', 'phone', 'code'].includes(d.what), span = { week: 7, month: 30, year: 365 }[d.by], length = { week: 'week', month: '30 days', year: '12 months' }[d.by]; document.title = `${name}, Sauron`;
    const scroller = el('div', { className: 'dscroll' }, Object.entries(WHAT).map(([k, [t]]) => el('a', { href: '/days?' + new URLSearchParams({ what: k, ...(d.by !== 'week' && { by: d.by }), ...(d.to < d.today && { to: d.to }) }), 'aria-current': k === d.what ? 'page' : null, textContent: t }))), tabs = el('div', { className: 'glass pick sub daytabs', role: 'navigation', 'aria-label': 'What to look at' }, scroller);
    const edges = () => { scroller.classList.toggle('more-left', scroller.scrollLeft > 4); scroller.classList.toggle('more-right', scroller.scrollLeft < scroller.scrollWidth - scroller.clientWidth - 4); }; scroller.onscroll = edges;
    const seg = el('div', { className: 'glass pick', role: 'group', 'aria-label': 'How long' }, [['week', 'Week'], ['month', 'Month'], ['year', 'Year']].map(([k, t]) => el('button', { textContent: t, 'aria-pressed': String(k === d.by), onclick: guard(() => to(d, { by: k })) })));
    const range = d.by === 'year' ? `${monthName(d.from.slice(0, 7))}${d.from.slice(0, 4) === d.to.slice(0, 4) ? '' : ` ${d.from.slice(0, 4)}`} to ${monthName(d.to.slice(0, 7))} ${d.to.slice(0, 4)}` : d.to === d.today ? `Last ${span} days` : `${shortDate(d.from)} to ${shortDate(d.to)}`;
    const step = el('div', { className: 'glass pick monthpick' }, el('button', { textContent: '\u2039', 'aria-label': `Earlier ${length}`, disabled: !d.first || d.from <= d.first, onclick: guard(() => to(d, { to: dayFrom(d.from, -1) })) }), el('span', { className: 'mname', 'aria-live': 'polite', textContent: range }), el('button', { textContent: '\u203a', 'aria-label': `Later ${length}`, disabled: d.to >= d.today, onclick: guard(() => { const next = dayFrom(d.to, span); return to(d, { to: next > d.today ? d.today : next }); }) }));

    const bars = d.months ? d.months.map(([m, v]) => ({ v, label: monthName(m).slice(0, 3), full: `${monthName(m, true)}: ${v === null ? 'nothing recorded' : `${words(v)} ${each}`}`, open: () => { const last = dayFrom(`${dayFrom(m + '-28', 5).slice(0, 7)}-01`, -1); return to(d, { by: 'month', to: last > d.today ? d.today : last }); } }))
      : d.days.map(([day, v], i) => ({ v, now: day === d.today, label: d.by === 'week' ? fmt({ weekday: 'short' }).format(dateOf(day)) : (d.days.length - 1 - i) % 7 === 0 ? shortDate(day) : '', full: `${day === d.today ? 'Today' : shortDay(day)}: ${v === null ? 'nothing recorded' : words(v)}${day === d.today && v !== null && d.what !== 'sleep' ? ' so far' : ''}`, open: () => go(`/journal?day=${day}`) }));
    const known = bars.filter((b) => b.v !== null), none = !known.some((b) => b.v), { max, lines } = scale(Math.max(...known.map((b) => b.v), d.usual || 0, 0), time), up = (v) => `${v / max * 100}%`, tall = known.reduce((a, b) => (!a || b.v > a.v ? b : a), null);
    const plot = el('div', { className: `dplot by-${d.by}` }, el('div', { className: 'dlines', 'aria-hidden': 'true' }, lines.map((v) => { const l = el('i', {}, el('span', { textContent: !v ? '0' : time ? `${v}h` : max >= 10_000 ? `${v / 1000}k` : v.toLocaleString() })); l.style.bottom = up(v); return l; })),
      el('div', { className: 'dbars' }, bars.map((b) => { const fill = el('span', {}, b.v && (d.by !== 'month' || b === tall) ? el('em', { textContent: short(d.what, b.v) }) : ''); fill.style.height = b.v ? up(b.v) : '0'; return el('button', { type: 'button', className: [b.now && 'now', b.v === null && 'none'].filter(Boolean).join(' '), 'data-tip': b.full, 'aria-label': b.full, onclick: guard(b.open) }, fill); }),
        d.usual && d.by !== 'year' ? (() => { const u = el('div', { className: 'dusual', 'aria-hidden': 'true' }); u.style.bottom = up(d.usual); return u; })() : ''),
      el('div', { className: 'dlabels', 'aria-hidden': 'true' }, bars.map((b) => el('span', { textContent: b.label })))); plot.style.setProperty('--c', `var(--${colour})`); plot.style.setProperty('--n', bars.length);

    const whole = bars.length - (d.to === d.today && d.what !== 'sleep' ? 1 : 0);
    const gap = d.before !== null && d.average !== null ? d.average - d.before : null, same = gap !== null && Math.abs(gap) < Math.max(time ? 1 / 12 : 0.5, d.before * 0.02), compare = gap === null ? '' : same ? `About the same as the ${length} before.` : `${words(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'} than the ${length} before.`;
    // Times of night go round midnight, so they are averaged from noon.
    const clock = (list) => { const m = list.map((t) => { const x = new Date(t); return (x.getHours() * 60 + x.getMinutes() + 720) % 1440; }), a = m.reduce((s, x) => s + x, 0) / m.length; const x = new Date(2024, 0, 1, 12); x.setMinutes(Math.round(a)); return timeText(x); };
    const facts = [d.best && ['Most', words(d.best[1]), shortDay(d.best[0]), d.best[0]], d.least && d.recorded > 1 && ['Least', words(d.least[1]), shortDay(d.least[0]), d.least[0]], d.counts && d.total && ['In all', words(d.total)], d.nights?.length && ['Asleep by', clock(d.nights.map((x) => x.start)), 'on average'], d.nights?.length && ['Awake at', clock(d.nights.map((x) => x.end)), 'on average'], !d.counts && d.recorded && d.recorded < whole && !d.months && ['Recorded', `${d.recorded} of ${whole}`, d.what === 'sleep' ? 'nights' : 'days']].filter(Boolean);
    const main = el('section', { className: 'glass card dmain' }, none ? el('p', { className: 'empty', textContent: `No ${name.toLowerCase()} recorded in this ${length}.` }) : [el('div', { className: 'dtop' }, el('p', {}, el('span', { className: 'num', textContent: words(d.average ?? 0) }), el('span', { className: 'soft', textContent: `${each}. ${compare}` })), d.usual && d.by !== 'year' && el('p', { className: 'small soft dkey' }, el('i'), `Usual: ${words(d.usual)}`)), plot,
      el('dl', { className: 'nums dfacts' }, facts.map(([k, v, small, day]) => el('div', {}, el('dt', { textContent: k }), el('dd', {}, v, small && (day ? el('a', { href: `/journal?day=${day}`, className: 'small soft', textContent: small }) : el('span', { className: 'small soft', textContent: small }))))))]);

    // From six in the evening to noon, with one line for each night.
    const place = (t) => { const x = new Date(t); return Math.max(0, Math.min(100, ((x.getHours() * 60 + x.getMinutes() - 18 * 60 + 1440) % 1440) / (18 * 60) * 100)); };
    const nights = d.nights?.length && d.by === 'week' ? el('section', { className: 'glass card' }, el('h2', { textContent: 'When you slept' }), el('div', { className: 'nights' }, d.nights.toReversed().map((x) => { const bar = el('i'), a = place(x.start), b = place(x.end); bar.style.left = `${a}%`; bar.style.width = `${Math.max(1, b - a)}%`; return el('a', { href: `/journal?day=${x.day}` }, el('span', { textContent: shortDay(x.day) }), el('span', { className: 'night' }, bar), el('span', { className: 'soft', textContent: `${timeText(x.start)} to ${timeText(x.end)}` })); }))) : '';
    const top = d.most[0]?.value || 1, most = d.most.length ? el('section', { className: 'glass card' }, el('h2', { textContent: listName }), el('div', { className: 'use' }, d.most.map((x) => { const r = el(x.id ? 'a' : 'div', x.id ? { href: `/people/${x.id}?tab=message` } : {}, el('span', { className: 'cut', textContent: x.name }), el('b', { textContent: time ? hours(x.value) : x.value.toLocaleString() }), el('i')); r.style.setProperty('--v', `${x.value / top * 100}%`); r.style.setProperty('--c', `var(--${colour})`); return r; }))) : '';
    const list = none ? '' : el('details', { className: 'others dlist' }, el('summary', { textContent: d.months ? 'Every month' : 'Every day' }), el('table', {}, el('tbody', {}, bars.toReversed().map((b) => { const [a, ...rest] = b.full.split(': '); return el('tr', {}, el('th', { scope: 'row', textContent: a }), el('td', { textContent: rest.join(': ') })); }))));
    box.replaceChildren(tabs, el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: name })), el('div', { className: 'dctl' }, seg, step)), el('div', { className: 'dgrid' }, main, nights || most ? el('div', { className: 'dside' }, nights, most) : ''), list);
    // The first time, the page is not on screen yet, so there is nothing to measure until the next frame.
    requestAnimationFrame(() => { const on = tabs.querySelector('[aria-current]'); scroller.scrollLeft = on.offsetLeft - scroller.clientWidth / 2 + on.offsetWidth / 2; edges(); });
  }
  await load(); return [box];
}
