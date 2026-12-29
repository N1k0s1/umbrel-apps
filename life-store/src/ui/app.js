const $ = (id) => document.getElementById(id);
/** Everything is placed as text, never as HTML, because much of it was written by other people. */
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v !== undefined && v !== null) { if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.flat(3).filter((k) => k !== null && k !== undefined && k !== false));
  return e;
};
const page = $('page');

async function api(path, body) {
  const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { signIn(); throw new Error('Sign in first.'); }
  if (!r.ok) throw new Error(j.error || 'That did not work.');
  return j;
}
let toastTimer;
function say(message, undo) {
  $('toast').replaceChildren(el('span', { textContent: message }), undo ? el('button', { textContent: 'Undo', onclick: undo }) : '');
  $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, undo ? 9000 : 5000);
}
const guard = (fn) => async (ev) => { ev?.preventDefault?.(); const b = ev?.submitter || ev?.currentTarget; if (b?.tagName === 'BUTTON') b.disabled = true; try { await fn(ev); } catch (e) { say(e.message); } finally { if (b?.tagName === 'BUTTON') b.disabled = false; } };

/* ---------- words ---------- */

const plural = (n, one, many = one + 's') => `${Number(n).toLocaleString()} ${n === 1 ? one : many}`;
const fmt = (o) => new Intl.DateTimeFormat(undefined, o);
const dayText = (d) => fmt({ day: 'numeric', month: 'short' }).format(new Date(d)), timeText = (d) => fmt({ hour: 'numeric', minute: '2-digit' }).format(new Date(d));
const fullDay = (d) => fmt({ weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(d));
const midnight = (d) => new Date(d).setHours(0, 0, 0, 0);
function ago(d) {
  if (!d) return 'Never';
  const n = Math.round((midnight(Date.now()) - midnight(d)) / 86_400_000);
  if (n <= 0) return 'Today'; if (n === 1) return 'Yesterday'; if (n < 14) return `${n} days ago`; if (n < 60) return `${Math.round(n / 7)} weeks ago`; if (n < 730) return `${Math.round(n / 30.4)} months ago`;
  return `${Math.round(n / 365.25)} years ago`;
}
function birthdayText(b) {
  const [, y, m, d] = b.match(/^(\d{4}|-)-(\d\d)-(\d\d)$/) || []; if (!m) return b;
  const text = fmt({ day: 'numeric', month: 'long' }).format(new Date(2024, m - 1, d)); if (y === '-') return text;
  const now = new Date(), age = now.getFullYear() - y - (now < new Date(now.getFullYear(), m - 1, d) ? 1 : 0); return `${text} ${y} (${age})`;
}
const APPS = { imessage: 'iMessage', whatsapp: 'WhatsApp', instagram: 'Instagram', linkedin: 'LinkedIn', slack: 'Slack', discord: 'Discord', gmail: 'Email', granola: 'Granola', calendar: 'Calendar', calls: 'Phone', messenger: 'Messenger', telegram: 'Telegram', 'personal-os': 'Personal OS' };
const appName = (s) => APPS[s] || String(s || '').replace(/^./, (c) => c.toUpperCase());
function addressText(key) { const [, kind, rest] = key.match(/^(\w+):(.*)$/s); return kind === 'chat' ? `${appName(rest.split(':')[0])} chat` : rest; }
function face(name, big) {
  const initials = String(name || '?').replace(/[^\p{L}\p{N}\s+]/gu, '').trim().split(/\s+/).filter(Boolean); let h = 0; for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) % 360;
  const f = el('span', { className: 'face' + (big ? ' big' : ''), textContent: ([...(initials[0] || '?')][0] + (initials.length > 1 ? [...initials.at(-1)][0] : '')).toUpperCase(), 'aria-hidden': 'true' }); f.style.setProperty('--h', h); return f;
}

/* ---------- moving around ---------- */

const go = (path, replace) => { history[replace ? 'replaceState' : 'pushState'](null, '', path); return route(); };
document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a'); if (!a || ev.defaultPrevented || ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || a.target || a.origin !== location.origin || 'full' in a.dataset || a.hash) return;
  ev.preventDefault(); go(a.pathname + a.search);
});
addEventListener('popstate', () => route());
let turn = 0;
async function route() {
  const mine = ++turn, path = location.pathname, person = path.match(/^\/people\/(\d+)$/);
  if ($('dialog').open) $('dialog').close();
  $('nav').hidden = false;
  for (const a of document.querySelectorAll('[data-nav]')) a.toggleAttribute('aria-current', path.startsWith('/' + a.dataset.nav) || (path === '/' && a.dataset.nav === 'home') || (a.dataset.nav === 'more' && ['/money', '/search'].includes(path)) || (a.dataset.nav === 'people' && ['/touch', '/matches', '/events'].includes(path)));
  try { const show = await (person ? personPage(person[1]) : path === '/matches' ? matchesPage() : path === '/replies' ? repliesPage() : path === '/search' ? searchPage() : path === '/reminders' ? remindersPage() : path === '/touch' ? touchPage() : path === '/events' ? eventsPage() : path === '/money' ? moneyPage() : path === '/more' ? morePage() : path === '/people' ? peoplePage() : homePage()); if (mine === turn) { page.replaceChildren(...show); page.focus({ preventScroll: true }); if (path !== '/people') scrollTo(0, 0); counts(); } } catch (e) { if (mine === turn && !$('nav').hidden) page.replaceChildren(el('div', { className: 'panel empty' }, el('p', { textContent: e.message }), el('a', { className: 'button', href: '/', textContent: 'Back to Home' }))); }
}
function signIn() {
  turn++; $('nav').hidden = true; const pw = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  page.replaceChildren(el('form', { className: 'glass pad', onsubmit: guard(async () => { await api('login', { password: pw.value }); await route(); }) }, el('h1', { textContent: 'Life Store' }), el('p', { className: 'soft', style: 'margin-top:10px', textContent: "The password is on the app's page in umbrelOS." }), el('label', {}, 'Password', pw), el('button', { className: 'main', textContent: 'Sign in' })));
  pw.focus();
}
const known = {}, setCount = (what, n) => { known[what] = n; for (const c of document.querySelectorAll(`#count-${what}, [data-count=${what}]`)) { c.hidden = !n; c.textContent = n; } };
const counts = () => api('counts').then((c) => { for (const k in c) setCount(k, c[k]); }, () => {});

/* ---------- people ---------- */

const peopleTabs = (on) => el('div', { className: 'glass pick sub', role: 'navigation', 'aria-label': 'People' }, [['/people', 'Everyone', 'Everyone'], ['/touch', 'Keep in touch', 'In touch'], ['/events', 'Events', 'Events'], ['/matches', 'Same person?', 'Same?', 'matches']].map(([href, t, short, count]) => el('a', { href, 'aria-current': href === on ? 'page' : null }, el('span', { className: 'long', textContent: t }), el('span', { className: 'short', textContent: short }), count && el('span', { className: 'count', 'data-count': count, hidden: !known[count], textContent: known[count] || '' }))));
const personRow = (p, props = {}) => el('a', { className: 'row', href: `/people/${p.id}`, ...props }, face(p.name),
  el('span', { className: 'what' }, el('strong', {}, p.name, starred(p)), el('span', { className: 'small soft' }, [p.company, ...(p.tags || [])].filter(Boolean).join(', '))),
  el('span', { className: 'right small soft' }, ago(p.last_at), el('br'), p.last_at ? appName(p.last_source) : ''));
const starred = (p) => p.favourite && el('span', { className: 'star', textContent: ' ★', 'aria-label': 'favourite' });
const icon = (name) => drawing(`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}"/></svg>`);
const options = (rows, value) => rows.map(([v, t]) => el('option', { value: v, textContent: t, selected: String(v) === String(value) }));
let areas = []; const areaName = (id) => areas.find((a) => a.id === id)?.name || id;

function ask(title, ...kids) { const d = $('dialog'); d.replaceChildren(el('h2', { textContent: title }), ...kids.flat(3).filter(Boolean)); if (!d.open) d.showModal(); return d; }
const cancel = (t = 'Cancel') => el('button', { type: 'button', textContent: t, onclick: () => $('dialog').close() });
function addSomebody() {
  const name = el('input', { required: true, autocomplete: 'off' });
  ask('Add somebody', el('form', { onsubmit: guard(async () => { const { id } = await api('people/add', { name: name.value }); await go(`/people/${id}`); }) }, el('label', {}, 'Name', name), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Add' })))); name.focus();
}
function choosePerson(title, not, then, extra) {
  const q = el('input', { type: 'search', placeholder: 'Search for a person', 'aria-label': 'Search for a person' }), out = el('div', { className: 'panel' }); let n = 0, wait;
  const find = guard(async () => { const m = ++n, { people } = await api('people?show=all&sort=last' + (q.value.trim() ? `&q=${encodeURIComponent(q.value.trim())}` : '')); if (m === n) out.replaceChildren(...people.filter((p) => p.id !== not).slice(0, 30).map((p) => el('button', { className: 'row', type: 'button', onclick: guard(() => then(p)) }, face(p.name), el('span', { className: 'what' }, el('strong', { textContent: p.name }), el('span', { className: 'small soft', textContent: p.company || '' })), el('span', { className: 'small soft', textContent: ago(p.last_at) })))); });
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(find, 180); }; ask(title, extra || '', q, out, el('div', { className: 'actions' }, cancel())); find(); q.focus();
}
/** People as chips, with a search to add more. changed(person, added) runs on each change, and can refuse by throwing. */
function whoPicker(start, changed = async () => {}) {
  const chosen = [...start], chips = el('div', { className: 'chips' }), q = el('input', { type: 'search', placeholder: 'Add somebody', 'aria-label': 'Add somebody', autocomplete: 'off' }), out = el('div', { className: 'panel found', hidden: true }); let n = 0, wait;
  const draw = () => chips.replaceChildren(...chosen.map((p) => el('span', { className: 'tag' }, el('a', { href: `/people/${p.id}`, textContent: p.name }), !p.fixed && el('button', { type: 'button', className: 'x', 'aria-label': `Take ${p.name} off`, textContent: '\u00d7', onclick: guard(async () => { await changed(p, false); chosen.splice(chosen.indexOf(p), 1); draw(); }) }))));
  const find = guard(async () => { const m = ++n, text = q.value.trim(); if (!text) { out.hidden = true; return; } const { people } = await api(`people?show=all&sort=last&q=${encodeURIComponent(text)}`); if (m !== n) return; out.hidden = false; out.replaceChildren(...people.filter((p) => !chosen.some((c) => c.id === p.id)).slice(0, 6).map((p) => el('button', { className: 'row', type: 'button', onclick: guard(async () => { const one = { id: p.id, name: p.name }; await changed(one, true); chosen.push(one); q.value = ''; out.hidden = true; draw(); q.focus(); }) }, face(p.name), el('span', { className: 'what' }, el('strong', { textContent: p.name }), el('span', { className: 'small soft', textContent: p.company || '' })), el('span', { className: 'small soft', textContent: ago(p.last_at) }))), people.length ? '' : el('p', { className: 'soft small', style: 'padding:10px 16px;margin:0', textContent: 'Nobody matches that.' })); });
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(find, 180); }; q.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); out.querySelector('button')?.click(); } };
  draw(); return { node: el('div', { className: 'who-pick' }, chips, q, out), chosen };
}
/** "With Ann, Bo and you", each one a link. */
const withWho = (people) => people?.length ? el('span', { className: 'small soft with' }, 'With ', people.slice(0, 12).flatMap((p, i) => [i ? ', ' : '', el('a', { href: `/people/${p.id}`, textContent: p.name })]), people.length > 12 ? ` and ${people.length - 12} more` : '', ' and you') : null;

/** The groups and parts of life several people can be put in at once. */
function groupPeople(ids, tags, then) {
  const name = el('input', { list: 'groups', required: true, autocomplete: 'off', placeholder: 'Sailing, rowing club, family' }), send = async (tag) => { const { id } = await api('people/group', { ids, tag }); $('dialog').close(); await then(); say(`Added to ${tag}.`, undoing(id, then)); };
  ask(ids.length > 1 ? `Add ${ids.length} people to a group` : 'Add to a group', el('form', { onsubmit: guard(() => send(name.value.trim())) }, el('datalist', { id: 'groups' }, tags.map((t) => el('option', { value: t.tag }))), el('label', {}, 'Group', name), tags.length ? el('div', { className: 'chips', style: 'margin-bottom:14px' }, tags.slice(0, 14).map((t) => el('button', { type: 'button', className: 'chip', textContent: t.tag, onclick: guard(() => send(t.tag)) }))) : '', el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Add' })))); name.focus();
}

/** Kept while moving between people, so Back returns to the same place in the same list. */
const view = { show: 'talked', sort: localStorage.sort || 'last', area: '', group: '', q: '', y: 0, shown: 80 };
async function peoplePage() {
  const wanted = new URLSearchParams(location.search); if ([...wanted].length) { Object.assign(view, { show: wanted.get('show') || 'talked', area: wanted.get('area') || '', q: wanted.get('q') || '', group: wanted.get('tag') ? `t:${wanted.get('tag')}` : wanted.get('company') ? `c:${wanted.get('company')}` : '', y: 0 }); history.replaceState(null, '', '/people'); }
  const table = el('div', { className: 'panel table' }), bar = el('div', { className: 'glass selbar', hidden: true }), picked = new Set(); let got, asked = 0, wait;
  const q = el('input', { type: 'search', placeholder: 'Search names, companies, addresses', 'aria-label': 'Search people', value: view.q });
  const show = el('select', { 'aria-label': 'Show' }, options([['talked', 'People I talk to'], ['favourites', 'Favourites'], ['all', 'Everybody'], ['hidden', 'Hidden']], view.show)), sort = el('select', { 'aria-label': 'Sort by' }, options([['last', 'Last talked'], ['most', 'Most in 90 days'], ['name', 'Name'], ['added', 'Newest']], view.sort)), area = el('select', { 'aria-label': 'Relationship' }), group = el('select', { 'aria-label': 'Group or company' });
  const row = (p) => { const box = el('input', { type: 'checkbox', checked: picked.has(p.id), 'aria-label': `Select ${p.name}`, onchange: () => { if (box.checked) picked.add(p.id); else picked.delete(p.id); drawBar(); } });
    return el('div', { className: 'prow' }, el('label', { className: 'tickbox' }, box), el('a', { className: 'pname', href: `/people/${p.id}` }, face(p.name), el('span', {}, el('strong', { className: 'cut' }, p.name, starred(p)), p.company && el('span', { className: 'small soft cut', textContent: p.company }))), el('span', { className: 'pgroups' }, p.areas.slice(0, 3).map((a) => el('span', { className: 'chip mini-chip' + (p.guessed ? ' guess' : ''), title: p.guessed ? 'A guess from the accounts you talk on' : '', textContent: areaName(a) })), p.tags.slice(0, 3).map((t) => el('span', { className: 'chip mini-chip group', textContent: t }))),
      el('span', { className: 'small soft cut pmail', textContent: p.email || '' }), el('span', { className: 'small soft cut pphone', textContent: p.phone || '' }), el('span', { className: 'small soft plast' }, ago(p.last_at), p.last_at ? el('span', { className: 'cut', textContent: appName(p.last_source) }) : '')); };
  const draw = () => {
    const rows = got.people.slice(0, view.shown), fav = view.show !== 'favourites' && !view.q ? rows.filter((p) => p.favourite) : [], rest = rows.filter((p) => !fav.includes(p)), part = (t, n) => el('h3', { className: 'thead' }, t, el('span', { className: 'soft', textContent: n.toLocaleString() }));
    table.replaceChildren(...(fav.length ? [part('Favourites', fav.length), ...fav.map(row)] : []), ...(rest.length ? [part(fav.length ? 'Everybody else' : 'People', got.people.length - fav.length), ...rest.map(row)] : []),
      got.people.length > view.shown ? el('p', { className: 'empty' }, el('button', { textContent: `Show more of ${got.people.length.toLocaleString()}`, onclick: () => { view.shown += 200; draw(); } })) : got.people.length ? '' : el('p', { className: 'empty', textContent: view.q || view.group || view.area ? 'Nobody matches that.' : view.show === 'talked' ? 'Nobody yet. People appear here once your contacts, messages or email have synced.' : 'Nobody here yet.' }));
  };
  const drawBar = () => {
    bar.hidden = !picked.size; const ids = [...picked], put = (a) => guard(async () => { const { id } = await api('people/group', { ids, area: a }); await load(); say(`Marked as ${areaName(a)}.`, undoing(id, load)); });
    bar.replaceChildren(el('b', { textContent: `${picked.size} selected` }), el('button', { className: 'main', textContent: 'Add to a group', onclick: () => groupPeople(ids, got.tags, load) }), ...areas.slice(0, 4).map((a) => el('button', { textContent: a.name, onclick: put(a.id) })), el('button', { className: 'plain', textContent: 'Clear', onclick: () => { picked.clear(); draw(); drawBar(); } }));
  };
  const load = async () => {
    const n = ++asked, [kind, what] = [view.group[0], view.group.slice(2)], r = await api('people?' + new URLSearchParams({ show: view.show, sort: view.sort, ...(view.q && { q: view.q }), ...(view.area && { area: view.area }), ...(kind === 't' && { tag: what }), ...(kind === 'c' && { company: what }) })); if (n !== asked) return;
    got = r; areas = r.areas; area.replaceChildren(...options([['', 'Any relationship'], ...areas.map((a) => [a.id, a.name])], view.area));
    group.replaceChildren(...options([['', 'Any group']], view.group), r.tags.length ? el('optgroup', { label: 'Groups' }, options(r.tags.map((t) => [`t:${t.tag}`, `${t.tag} (${t.n})`]), view.group)) : '', r.companies.length ? el('optgroup', { label: 'Companies' }, options(r.companies.map((c) => [`c:${c.company}`, `${c.company} (${c.n})`]), view.group)) : ''); if (view.group && group.value !== view.group) { group.append(el('option', { value: view.group, textContent: what, selected: true })); }
    draw(); drawBar();
  };
  const changed = guard(async () => { Object.assign(view, { show: show.value, sort: sort.value, area: area.value, group: group.value, q: q.value.trim(), shown: 80, y: 0 }); localStorage.sort = sort.value; await load(); });
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(changed, 180); }; for (const s of [show, sort, area, group]) s.onchange = changed;
  await load(); document.title = 'People, Life Store'; const y = view.y; requestAnimationFrame(() => scrollTo(0, y));
  return [peopleTabs('/people'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'People' })), el('button', { className: 'main', textContent: 'Add somebody', onclick: addSomebody })), el('div', { className: 'filters' }, q, show, area, group, sort), table, bar];
}
addEventListener('scroll', () => { if (location.pathname === '/people' && page.querySelector('.table')) view.y = scrollY; }, { passive: true });

/* ---------- events and moments ---------- */

const eventDay = (e) => e.day ? dateOf(e.day) : new Date(e.at);
/** One thing that happened. me is whose page it is on, so they are not listed again. */
function momentRow(e, again, { dated } = {}) {
  const own = e.kind === 'moment' || e.moment, d = eventDay(e), often = e.repeats ? `${e.repeats}${e.count > 1 ? `, ${e.count} so far` : ''}` : e.count > 1 ? `${e.count} times this month` : '';
  return el('li', { className: 'moment' }, dated && el('span', { className: 'mdate' }, el('b', { textContent: fmt({ day: 'numeric', month: 'short' }).format(d) }), el('span', { className: 'small soft', textContent: fmt({ weekday: 'short' }).format(d) })), el('span', { className: 'dot' + (own ? ' own' : '') }, icon(own ? 'spark' : e.kind === 'meeting' ? 'doc' : 'cal')),
    el('div', { className: 'g' }, el('button', { className: 'mtitle', textContent: e.title || 'No title', onclick: guard(() => (own ? momentDialog({ ...e, id: e.moment || e.id }, again) : eventDialog(e.ref, again))) }), el('span', { className: 'small soft' }, [!dated && fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(d), !own && !e.all_day && timeText(e.at), often, own && e.place].filter(Boolean).join(' \u00b7 ')), withWho(e.people)));
}
async function eventDialog(ref, again = async () => {}) {
  const e = await api(`event?ref=${ref}`), text = (e.body || '').trim();
  const who = whoPicker(e.people.map((p) => ({ ...p, fixed: !p.guest })), async (p, added) => { if (added) { await api('event/people', { ref, person: p.id }); p.guest = (await api(`event?ref=${ref}`)).people.find((x) => x.id === p.id)?.guest; } else await api('event/people', { remove: p.guest }); await again(); });
  ask(e.title || 'No title', el('p', { className: 'soft', textContent: `${fullDay(e.at)}${e.all_day ? '' : `, ${timeText(e.at)}${e.end_at ? ` to ${timeText(e.end_at)}` : ''}`}` }), text ? el('p', { className: 'body eventbody', textContent: text.length > 3000 ? text.slice(0, 3000) + '...' : text }) : '',
    e.kind === 'event' ? [el('h3', { textContent: 'Who was there' }), el('p', { className: 'small soft', textContent: 'People you add here show on their page too. For something that repeats, they are added to all of it.' }), who.node] : e.people.length ? el('p', {}, withWho(e.people)) : '',
    el('div', { className: 'actions', style: 'margin-top:18px' }, /^https:/.test(e.url || '') && el('a', { className: 'button', href: e.url, target: '_blank', rel: 'noopener noreferrer', textContent: `Open in ${appName(e.source)}` }), el('button', { type: 'button', textContent: 'Remind me', onclick: () => remind({ title: e.title || '', path: '/events' }, again) }), cancel('Close')));
}
/** Something the owner writes down: a trip, a birthday dinner, a first meeting. */
function momentDialog(m, again) {
  const f = { title: el('input', { value: m.title || '', required: true, maxLength: 300, autocomplete: 'off', placeholder: 'Dinner at the club' }), day: el('input', { type: 'date', required: true, value: m.day || isoDay(new Date()) }), place: el('input', { value: m.place || '', autocomplete: 'off' }), body: el('textarea', { value: m.body || '' }) }, who = whoPicker([...(m.with || []), ...(m.people || [])].filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i));
  ask(m.id ? 'Edit event' : 'Add an event', el('form', { onsubmit: guard(async () => { const { id } = await api('moment', { ...(m.id && { id: m.id }), title: f.title.value, day: f.day.value, place: f.place.value, body: f.body.value, people: who.chosen.map((p) => p.id) }); $('dialog').close(); await again(); say(m.id ? 'Saved.' : 'Added.', undoing(id, again)); }) },
    el('label', {}, 'What happened', f.title), el('div', { className: 'half' }, el('label', {}, 'Day', f.day), el('label', {}, 'Place', f.place)), el('div', { className: 'field' }, el('span', { className: 'flabel', textContent: 'Who was there' }), who.node), el('label', {}, 'Notes', f.body),
    el('div', { className: 'actions' }, m.id && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(async () => { const { id } = await api('moment', { remove: m.id }); $('dialog').close(); await again(); say('Removed.', undoing(id, again)); }) }), el('span', { className: 'grow' }), cancel(), el('button', { className: 'main', textContent: m.id ? 'Save' : 'Add' }))));
  if (!m.id) f.title.focus();
}
async function eventsPage() {
  const at = { when: 'past', person: null, all: false, q: '' }, box = el('div'), whenBox = el('div', { className: 'glass pick', role: 'group', 'aria-label': 'When' }), q = el('input', { type: 'search', placeholder: 'Search events', 'aria-label': 'Search events' }), whoBox = el('span'), all = el('input', { type: 'checkbox' }); let wait, asked = 0;
  const load = async () => {
    const n = ++asked; whenBox.replaceChildren(...[['past', 'Past'], ['coming', 'Coming up']].map(([k, t]) => el('button', { textContent: t, 'aria-pressed': String(k === at.when), onclick: guard(async () => { at.when = k; await load(); }) })));
    whoBox.replaceChildren(el('button', { className: 'button', textContent: at.person ? `With ${at.person.name} \u00d7` : 'With anyone', onclick: guard(async () => { if (at.person) { at.person = null; await load(); } else choosePerson('Events with', null, async (p) => { $('dialog').close(); at.person = p; await load(); }); }) }));
    const list = el('div'), more = el('p', { className: 'empty' }); let month = '', ul, offset = 0;
    const next = async () => { const r = await api('events?' + new URLSearchParams({ when: at.when, offset, ...(at.person && { person: at.person.id }), ...(at.q && { q: at.q }), ...(at.all && { all: 1 }) })); if (n !== asked) return;
      for (const e of r.entries) { if (e.month !== month) { month = e.month; ul = el('ul', { className: 'panel story' }); list.append(el('h2', { textContent: fmt({ month: 'long', year: 'numeric' }).format(dateOf(month + '-01')) }), ul); } ul.append(momentRow(e, load, { dated: true })); }
      offset = r.next; more.replaceChildren(r.next ? el('button', { textContent: 'Show more', onclick: guard(next) }) : ''); more.hidden = !r.next; if (!list.children.length) list.append(el('div', { className: 'panel empty', textContent: at.when === 'coming' ? 'Nothing coming up with anyone.' : 'Nothing here yet. Add an event, or tick the box to see your whole calendar.' })); };
    await next(); if (n === asked) box.replaceChildren(list, more);
  };
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(guard(async () => { at.q = q.value.trim(); await load(); }), 220); }; all.onchange = guard(async () => { at.all = all.checked; await load(); });
  await load(); document.title = 'Events, Life Store';
  return [peopleTabs('/events'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Events' }), el('p', { textContent: 'What you have done, and who with. Your calendar fills this in.' })), whenBox, el('button', { className: 'main', textContent: 'Add an event', onclick: () => momentDialog({}, load) })), el('div', { className: 'filters three' }, q, whoBox, el('label', { className: 'tickline' }, all, 'Include events with nobody in them')), box];
}

/* ---------- one person ---------- */

const TABS = [['overview', 'Overview'], ['email', 'Emails'], ['message', 'Messages'], ['call', 'Calls'], ['meeting', 'Meetings'], ['details', 'Manage']];
async function personPage(id) {
  let [p, list] = await Promise.all([api(`person?id=${id}`), api('areas')]), keep, todo, tags = []; areas = list; if (String(p.id) !== id) history.replaceState(null, '', `/people/${p.id}${location.search}`);
  id = p.id; document.title = `${p.name}, Life Store`;
  const head = el('div'), side = el('aside', { className: 'side', 'aria-label': 'About them' }), tabs = el('div', { className: 'utabs', role: 'tablist' }), body = el('div', { role: 'tabpanel' }); let tab = new URLSearchParams(location.search).get('tab') || 'overview';
  const extras = async () => { [keep, todo] = await Promise.all([api(`touch?person=${id}`), api(`reminders?person=${id}`)]); };
  const again = async () => { p = await api(`person?id=${id}`); await extras(); draw(); if (tab === 'overview') await story(); if (tab === 'details') details(); };
  /** Save, redraw, and offer to undo the change that was just made. */
  const save = async (path, data, message) => { await api(path, data); p = await api(`person?id=${id}`); await extras(); $('dialog').close(); draw(); if (tab === 'details') details(); const last = p.history.find((h) => !h.undone_at); say(message || 'Saved.', last && undoing(last.id, again)); };
  const change = (patch, message) => save('people/change', { id, patch }, message);
  /** A small box for one thing. Every Add and every value on the page opens one of these. */
  const one = (title, inputs, send, remove) => { ask(title, el('form', { onsubmit: guard(send) }, inputs, el('div', { className: 'actions' }, remove && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(remove) }), el('span', { className: 'grow' }), cancel(), el('button', { className: 'main', textContent: 'Save' })))); $('dialog').querySelector('input, textarea')?.focus(); };
  const line = (label, input) => el('label', {}, label, input), box = (value, props = {}) => el('input', { value: value || '', autocomplete: 'off', ...props });

  const EDIT = {
    name: () => { const i = box(p.name, { required: true }); one('Name', line('Name', i), () => change({ name: i.value })); },
    company: () => { const i = box(p.company); one('Company or school', line('Company or school', i), () => change({ company: i.value })); },
    birthday: () => { const [, y, md] = (p.birthday || '').match(/^(\d{4}|-)-(\d\d-\d\d)$/) || [], i = el('input', { type: 'date', value: md ? `${y === '-' ? 2000 : y}-${md}` : '' }), no = el('input', { type: 'checkbox', checked: y === '-' }); one('Birthday', [line('Birthday', i), el('label', { className: 'tickline' }, no, 'I do not know the year')], () => change({ birthday: !i.value ? '' : no.checked ? `--${i.value.slice(5)}` : i.value }), p.birthday && (() => change({ birthday: '' }))); },
    met: () => { const t = el('textarea', { value: p.met || '' }); one('How you met', line('How you met', t), () => change({ met: t.value })); },
    contact: () => { const i = box('', { placeholder: 'Email address or phone number', required: true }); one('Email or phone', line('Email address or phone number', i), () => save('people/address', { person: id, value: i.value })); },
    note: (n) => { const t = el('textarea', { value: n?.body || '', required: true, style: 'min-height:150px' }); one(n ? 'Note' : `A note about ${p.name}`, line('Note', t), () => save('people/note', n ? { id: n.id, body: t.value } : { person: id, body: t.value }), n && (() => save('people/note', { id: n.id, body: '' }, 'Note removed.'))); },
    field: (f) => { const l = box(f?.label, { required: true, placeholder: 'Boat, coffee order, allergy' }), v = box(f?.value, { required: true }); one(f ? f.label : 'Something else', [line('What it is', l), line('Value', v)], () => save('people/field', { person: id, id: f?.id, label: l.value, value: v.value }), f && (() => save('people/field', { person: id, id: f.id, label: f.label, value: '' }, 'Removed.'))); },
    relate: () => { const type = box('', { placeholder: 'Brother, coach, flatmate', list: 'ties' }); choosePerson(`Who does ${p.name} know?`, id, (o) => { if (!type.value.trim()) { type.focus(); throw new Error('Say how they are connected.'); } return save('people/relate', { person: id, other: o.id, type: type.value }); }, el('div', {}, el('datalist', { id: 'ties' }, ['Partner', 'Mum', 'Dad', 'Parent', 'Child', 'Brother', 'Sister', 'Friend', 'Flatmate', 'Colleague', 'Boss', 'Coach', 'Teacher'].map((x) => el('option', { value: x }))), line('How they are connected', type))); },
  };

  function draw() {
    const born = p.birthday?.match(/^(\d{4})-(\d\d)-(\d\d)$/), now = new Date(), age = born && now.getFullYear() - born[1] - (now < new Date(now.getFullYear(), born[2] - 1, born[3]) ? 1 : 0);
    const fact = (name, k, v) => v && el('span', { className: 'fact' }, icon(name), el('span', { className: 'soft', textContent: k }), el('b', {}, v)), mine = p.areas || [];
    const flip = (a) => guard(async () => { await api('people/change', { id, patch: { areas: mine.includes(a) ? mine.filter((x) => x !== a) : [...mine, a] } }); await again(); });
    head.replaceChildren(el('div', { className: 'phead' }, el('span', { className: 'pface' }, face(p.name, true), el('button', { className: 'fav' + (p.favourite ? ' on' : ''), 'aria-pressed': String(p.favourite), 'aria-label': 'Favourite', textContent: p.favourite ? '★' : '☆', onclick: guard(() => change({ favourite: !p.favourite }, p.favourite ? 'Taken off favourites.' : 'Added to favourites.')) })),
      el('div', { className: 'grow' }, el('h1', {}, el('button', { className: 'asis', title: 'Change the name', textContent: p.name, onclick: EDIT.name })), el('p', { className: 'soft', textContent: [p.company, age && `${age} years old`, p.is_me && 'This is you', p.hidden && 'Hidden from your list'].filter(Boolean).join(' \u00b7 ') }),
        el('div', { className: 'pfacts' }, fact('wave', 'Last talked', p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : 'Never'), fact('cal', 'Last met', told?.met_at ? ago(told.met_at) : null), fact('gift', 'Birthday', p.birthday && birthdayText(p.birthday)))),
      el('div', { className: 'pdo' }, el('button', { textContent: 'Remind me', onclick: () => remind({ person: p, path: `/people/${id}` }, again) }), el('button', { textContent: 'Copy for AI', onclick: () => copyForAi(p) }), el('button', { className: 'main', textContent: 'Add an event', onclick: () => momentDialog({ with: [{ id, name: p.name }] }, again) }))),
      el('div', { className: 'pgroup' }, areas.slice(0, 5).map((a) => el('button', { className: 'chip' + (mine.includes(a.id) ? p.guessed ? ' guess on' : ' on' : ''), 'aria-pressed': String(mine.includes(a.id)), title: p.guessed && mine.includes(a.id) ? 'A guess from the accounts you talk on. Press to keep it.' : '', textContent: a.name, onclick: p.guessed && mine.includes(a.id) ? guard(async () => { await api('people/change', { id, patch: { areas: mine } }); await again(); }) : flip(a.id) })), el('span', { className: 'bar' }), p.tags.map((t) => el('span', { className: 'chip group' }, el('a', { href: `/people?show=all&tag=${encodeURIComponent(t)}`, textContent: t }), el('button', { className: 'x', 'aria-label': `Take out of ${t}`, textContent: '\u00d7', onclick: guard(() => save('people/group', { ids: [id], tag: t, on: false }, `Out of ${t}.`)) }))), el('button', { className: 'chip add', textContent: '+ Group', onclick: guard(async () => { if (!tags.length) tags = (await api('people?show=favourites')).tags; groupPeople([id], tags, again); }) }),
        !p.hidden && !p.is_me && el('span', { className: 'rhythm' }, icon('again'), rhythmPicker(p, keep, keep.people[0]?.every, (every) => save('touch/set', { person: id, every }, every > 0 ? 'Saved. You will see them when it is time.' : 'Saved.')))));
    const n = { email: p.emails, message: p.messages, call: p.calls, meeting: 0 };
    tabs.replaceChildren(...TABS.filter(([k]) => !(k in n) || n[k]).map(([k, t]) => el('button', { role: 'tab', 'aria-selected': String(k === tab), onclick: guard(() => open(k)) }, t, n[k] ? el('span', { className: 'soft', textContent: n[k].toLocaleString() }) : '')));

    const card = (name, title, add, ...kids) => el('section', { className: 'glass scard' }, el('h2', {}, icon(name), title, add && el('button', { className: 'addbtn', textContent: 'Add', 'aria-label': `Add to ${title}`, onclick: guard(add) })), kids);
    const row = (k, v, edit) => el('button', { className: 'frow', onclick: edit }, el('span', { className: 'small soft', textContent: k }), el('span', { className: 'fv', textContent: v })), chip = (t, edit) => el('button', { className: 'chip add', textContent: `+ ${t}`, onclick: edit }), empty = (t) => el('p', { className: 'small soft none', textContent: t });
    const reach = p.identities.filter((i) => /^(email|phone):/.test(i.key)).slice(0, 5).map((i) => { const mailTo = i.key.startsWith('email:'), v = i.key.slice(6); return el('a', { className: 'frow', href: `${mailTo ? 'mailto' : 'tel'}:${v}`, 'data-full': '' }, el('span', { className: 'small soft', textContent: mailTo ? 'Email' : 'Phone' }), el('span', { className: 'fv', textContent: v })); });
    side.replaceChildren(
      card('user', 'About', null, p.birthday && row('Birthday', birthdayText(p.birthday), EDIT.birthday), p.company && row('Company or school', p.company, EDIT.company), p.met && row('How you met', p.met, EDIT.met), reach, p.fields.map((f) => row(f.label, f.value, () => EDIT.field(f))), el('div', { className: 'chips more' }, !p.birthday && chip('Birthday', EDIT.birthday), !p.company && chip('Company', EDIT.company), !p.met && chip('How you met', EDIT.met), chip('Email or phone', EDIT.contact), chip('Something else', () => EDIT.field()))),
      card('note', 'Notes', () => EDIT.note(), p.notes.length ? p.notes.slice(0, 6).map((x) => el('button', { className: 'frow noted', onclick: () => EDIT.note(x) }, el('span', { className: 'fv', textContent: x.body.length > 300 ? x.body.slice(0, 300) + '...' : x.body }), el('span', { className: 'small soft', textContent: dayText(x.created_at) }))) : empty('Anything worth remembering.')),
      card('users', 'People they know', EDIT.relate, p.relationships.length ? p.relationships.map((r) => el('div', { className: 'frow pal' }, face(r.name), el('a', { className: 'g', href: `/people/${r.other_id}` }, el('b', { className: 'cut', textContent: r.name }), el('span', { className: 'small soft', textContent: r.type })), el('button', { className: 'x', 'aria-label': `Remove ${r.name}`, textContent: '\u00d7', onclick: guard(() => save('people/relate', { remove: r.id }, 'Removed.')) }))) : empty('Family, flatmates, teammates.'), told?.often.length ? el('div', { className: 'often' }, el('span', { className: 'small soft', textContent: 'Often at the same events' }), el('div', { className: 'chips' }, told.often.map((o) => el('a', { className: 'chip', href: `/people/${o.id}`, textContent: o.name })))) : ''),
      card('bell', 'Reminders', () => remind({ person: p, path: `/people/${id}` }, again), todo.reminders.length ? el('ul', { className: 'todo' }, todo.reminders.map((r) => reminderRow(r, todo.today, again, true))) : empty('Nothing to remember.')));
  }

  /** What happened together, by month. Messages and email are one quiet line, because the tabs hold them. */
  let told, months = 12;
  async function story() {
    const [s, r] = await Promise.all([api(`story?id=${id}`), api(`replies?person=${id}`)]); told = s; draw(); if (tab !== 'overview') return;
    const by = new Map(), at = (m) => by.get(m) || by.set(m, { items: [] }).get(m), last = s.latest;
    for (const m of s.months) at(m.month).n = m; for (const e of s.entries) at(isoDay(new Date(e.at)).slice(0, 7)).items.push(e); const today = isoDay(new Date()), soon = [...s.coming, ...s.moments.filter((m) => m.day > today).map((m) => ({ ...m, kind: 'moment' }))]; for (const m of s.moments) if (m.day <= today) at(m.day.slice(0, 7)).items.push({ ...m, kind: 'moment' });
    const all = [...by].sort((a, b) => (a[0] < b[0] ? 1 : -1)), words = (n) => [n?.messages && plural(n.messages, 'message'), n?.emails && plural(n.emails, 'email'), n?.calls && plural(n.calls, 'call')].filter(Boolean).join(', ');
    const go = (n) => guard(() => open(n.messages ? 'message' : n.emails ? 'email' : 'call'));
    const list = el('div', { className: 'months' }), drawMonths = () => list.replaceChildren(...all.slice(0, months).map(([m, { n, items }]) => el('section', {}, el('div', { className: 'mhead' }, el('h3', { textContent: fmt({ month: 'long', year: 'numeric' }).format(dateOf(m + '-01')) }), n && el('button', { className: 'quietline', textContent: words(n), onclick: go(n) })), items.length ? el('ul', { className: 'story' }, items.sort((a, b) => eventDay(b) - eventDay(a)).map((e) => momentRow(e, again))) : '')), all.length > months ? el('p', { className: 'empty' }, el('button', { textContent: 'Show older', onclick: () => { months += 24; drawMonths(); } })) : '');
    drawMonths();
    body.replaceChildren(r.threads.length ? el('div', { className: 'waiting' }, el('h3', { className: 'month', textContent: 'Waiting for your reply' }), r.threads.map((w) => waitingRow(w, again))) : '',
      last ? el('button', { className: 'latest', onclick: guard(() => open(last.kind)) }, icon('wave'), el('span', { className: 'g' }, el('span', { className: 'small soft', textContent: `${last.mine ? 'You' : p.name}, ${ago(last.at).toLowerCase()} on ${appName(last.source)}` }), el('span', { className: 'cut', textContent: last.kind === 'email' ? last.title : (last.snippet || '').replace(/\s+/g, ' ') }))) : '',
      soon.length ? el('section', {}, el('div', { className: 'mhead' }, el('h3', { textContent: 'Coming up' })), el('ul', { className: 'story' }, soon.map((e) => momentRow(e, again)))) : '', all.length ? list : el('p', { className: 'empty', textContent: 'Nothing with them yet. Add an event, or an email address or phone number to connect their messages.' }));
  }

  const q = el('input', { type: 'search', placeholder: `Search everything with ${p.name}`, 'aria-label': `Search everything with ${p.name}` }); let asked = 0, wait;
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(guard(async () => { const text = q.value.trim(), n = ++asked; tabs.hidden = !!text; if (!text) return open(tab); const r = await api(`find?person=${id}&q=${encodeURIComponent(text)}`); if (n === asked) body.replaceChildren(...results(r)); }), 220); };
  async function open(k) { tab = k; draw(); history.replaceState(null, '', `/people/${id}${k === 'overview' ? '' : `?tab=${k}`}`); if (k === 'details') details(); else if (k === 'message') await chats(); else if (k === 'overview') await story(); else await feed(k); }
  /** The newest conversation in each app, ready to read. */
  async function chats() {
    const { entries } = await api(`timeline?id=${id}&kind=message&limit=100`), by = new Map(); for (const e of entries) if (!by.has(e.source)) by.set(e.source, e);
    if (!by.size) return body.replaceChildren(el('p', { className: 'empty', textContent: 'No messages with them.' }));
    const box = el('div'), pick = el('div', { className: 'seg', role: 'group', 'aria-label': 'App', style: 'margin-bottom:12px', hidden: by.size < 2 });
    const see = async (s) => { pick.replaceChildren(...[...by.keys()].map((k) => el('button', { 'aria-pressed': String(k === s), textContent: appName(k), onclick: guard(() => see(k)) }))); box.replaceChildren(); await showChat(by.get(s), box); requestAnimationFrame(() => box.querySelector('.chat').scrollTo(0, 1e6)); };
    await see([...by.keys()][0]); body.replaceChildren(pick, box);
  }
  async function feed(kind) {
    const list = el('div'), more = el('p', { className: 'empty' }); let month = '', panel, offset = 0;
    const next = async () => {
      const r = await api(`timeline?id=${id}&offset=${offset}&kind=${kind}`);
      for (const e of r.entries) { const m = fmt({ month: 'long', year: 'numeric' }).format(new Date(e.at)); if (m !== month) { month = m; panel = el('div', { className: 'panel' }); list.append(el('h3', { className: 'month', textContent: m }), panel); } panel.append(entry(e)); }
      offset = r.next; more.replaceChildren(r.next ? el('button', { textContent: 'Show older', onclick: guard(next) }) : ''); more.hidden = !r.next;
      if (!list.children.length) list.append(el('p', { className: 'empty', textContent: 'Nothing here.' }));
    };
    await next(); body.replaceChildren(list, more);
  }
  function details() {
    const line = (v, ...buttons) => el('div', {}, el('span', { className: 'v' }, v), el('span', { className: 'actions' }, buttons)), act = (t, fn) => el('button', { className: 'plain', textContent: t, onclick: guard(fn) });
    const lines = (rows, empty) => el('div', { className: 'panel lines' }, rows.length ? rows : el('div', { className: 'soft', textContent: empty }));
    const move = (i) => choosePerson(`Whose is ${addressText(i.key)}?`, id, (o) => save('people/address', { move: i.id, to: o.id }, `Moved to ${o.name}.`), el('div', { className: 'actions', style: 'justify-content:flex-start;margin-bottom:10px' }, el('button', { textContent: 'Someone new', onclick: guard(() => save('people/address', { move: i.id, to: 'new' }, 'Moved to a new person.')) }), el('button', { textContent: 'Nobody', onclick: guard(() => save('people/address', { move: i.id }, 'Taken off.')) })));
    body.replaceChildren(
      el('h2', { style: 'margin-top:0', textContent: 'Addresses and numbers' }), el('p', { className: 'small soft', textContent: 'These decide whose messages and emails show here. If one is wrong, move it.' }), lines(p.identities.map((i) => line([addressText(i.key), i.name && i.name !== p.name ? el('span', { className: 'soft', textContent: `  ${i.name}` }) : ''], act('Move', () => move(i)))), 'None yet.'),
      el('h2', { textContent: 'Your changes' }), lines(p.history.map((h) => line([h.label, el('div', { className: 'small soft', textContent: `${ago(h.at)}${h.undone_at ? ', undone' : ''}` })], h.undone_at ? '' : act('Undo', async () => { await api('undo', { id: h.id }); await again(); say('Undone.'); }))), 'You have not changed anything here.'),
      el('h2', { textContent: 'More' }), el('div', { className: 'actions', style: 'justify-content:flex-start' }, el('button', { textContent: 'Merge with someone', onclick: () => choosePerson(`Who else is ${p.name}?`, id, (o) => save('people/merge', { keep: id, other: o.id }, `Merged with ${o.name}.`), el('p', { className: 'soft', textContent: `Their history joins ${p.name}. You can undo it.` })) }), el('button', { textContent: p.hidden ? 'Show in my list' : 'Hide from my list', onclick: guard(() => change({ hidden: !p.hidden }, p.hidden ? 'Back in your list.' : 'Hidden.')) }), el('button', { textContent: p.is_me ? 'This is not me' : 'This is me', onclick: guard(() => change({ is_me: !p.is_me }, p.is_me ? 'Back in your list.' : 'Marked as you.')) })));
  }
  await extras(); if (tab === 'meeting') tab = 'overview'; await open(TABS.some(([k]) => k === tab) ? tab : 'overview'); if (!told) api(`story?id=${id}`).then((s) => { told ||= s; draw(); }, () => {});
  return [peopleTabs('/people'), el('section', { className: 'main-pane phero' }, head), el('div', { className: 'person' }, el('section', { className: 'main-pane' }, el('div', { className: 'ptools' }, tabs, q), body), side)];
}

/* ---------- entries, shared by every page ---------- */

/** The server marks matches with ** so nothing has to be placed as HTML. */
const marked = (text) => String(text).split('**').map((part, i) => (i % 2 ? el('mark', { textContent: part }) : part));
function entry(e) {
  const holds = ['email', 'message'].includes(e.kind), out = el('div', { className: 'open', hidden: true });
  const title = e.kind === 'message' ? e.count ? `${appName(e.source)}, ${plural(e.count, 'message')}` : e.title || appName(e.source)  : e.title, often = e.repeats && `${e.repeats}${e.count > 1 ? `, ${e.count} so far` : ''}`, first = e.kind === 'message' && e.mine ? 'You: ' : e.kind === 'email' && e.mine ? 'You wrote: ' : '';
  const b = el('button', { 'aria-expanded': 'false', onclick: guard(async () => { if (!out.hidden) { out.hidden = true; b.setAttribute('aria-expanded', 'false'); return; } if (!out.children.length) await (e.kind === 'email' ? showThread(e, out) : e.kind === 'message' ? showChat(e, out) : showItem(e, out)); out.hidden = false; b.setAttribute('aria-expanded', 'true'); out.querySelector('.chat')?.scrollTo(0, 1e6); }) },
    el('span', { className: 'small soft' }, dayText(e.at), el('br'), timeText(e.at)), el('span', {}, el('span', { className: 't' + (e.unread ? ' new' : ''), textContent: title }), often && el('span', { className: 'small soft', textContent: `  ${often}` }), holds || e.snippet ? el('span', { className: 's', textContent: null }, first, marked((e.snippet || '').replace(/\s+/g, ' '))) : ''), el('span', { className: 'right small soft', textContent: { email: e.mine ? 'Sent' : e.unread ? 'Unread' : 'Email', message: e.count ? '' : appName(e.source), call: 'Call', meeting: 'Meeting', event: 'Calendar' }[e.kind] ?? appName(e.kind) }));
  return el('div', { className: 'entry', 'data-kind': e.kind }, b, out);
}
async function showThread(e, out) {
  const mails = await api(`thread?ref=${e.ref}`);
  out.append(...mails.map((m) => { const text = (m.body || '').trim(), cut = text.search(/^\s*(On .{5,200}wrote:|-{2,}\s*(Original|Forwarded) message|From: .+\n(Sent|Date): )/ms), own = cut > 0 ? text.slice(0, cut).trim() : text; return el('div', { className: 'letter' }, el('div', { className: 'from' }, el('strong', { textContent: m.mine ? 'You' : (m.from || '').replace(/<.*/, '').replace(/"/g, '').trim() || m.from }), el('span', { className: 'small soft', textContent: `${fullDay(m.at)}, ${timeText(m.at)}` })), el('div', { className: 'body', textContent: own }), cut > 0 && el('details', {}, el('summary', { textContent: 'Earlier text' }), el('div', { className: 'body', textContent: text.slice(cut) })), m.attachments?.length ? el('p', { className: 'small soft', textContent: `Attached: ${m.attachments.join(', ')}` }) : ''); }),
    mails.at(-1).url && el('p', { style: 'margin-top:12px' }, el('a', { href: mails.at(-1).url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open in Gmail to reply' }), !e.waiting && el('button', { className: 'plain', textContent: 'Remind me', onclick: () => remindEmail(e) })));
}
async function showChat(e, out) {
  const box = el('div', { className: 'chat', tabIndex: 0, 'aria-label': 'Messages' }), up = el('p'); let first = null;
  const bubbles = (ms) => { let day; return ms.flatMap((m) => { const d = fullDay(m.at), head = d !== day ? el('div', { className: 'day', textContent: d }) : ''; day = d; return [head, el('div', { className: 'bubble' + (m.mine ? ' mine' : ''), title: timeText(m.at), textContent: m.body })]; }); };
  const load = async () => { const r = await api(`chat?ref=${e.ref}${first ? `&before=${encodeURIComponent(first)}` : ''}`), h = box.scrollHeight; box.prepend(...bubbles(r.messages)); box.scrollTop += box.scrollHeight - h; first = r.older; up.replaceChildren(first ? el('button', { className: 'plain', textContent: 'Show earlier messages', onclick: guard(load) }) : ''); };
  await load(); out.append(up, box);
}
function showItem(e, out) { out.append(el('p', { textContent: `${fullDay(e.at)}, ${timeText(e.at)}${e.end_at ? ` to ${timeText(e.end_at)}` : ''}` }), e.snippet ? el('p', { className: 'body soft', textContent: e.snippet }) : '', e.url ? el('a', { href: e.url, target: '_blank', rel: 'noopener noreferrer', textContent: `Open in ${appName(e.source)}` }) : ''); }


function results(r) {
  const names = (h) => h.people?.length ? el('div', { className: 'small', style: 'padding:0 16px 10px' }, h.people.slice(0, 4).map((p) => el('a', { className: 'tag', href: `/people/${p.id}`, textContent: p.name }))) : '';
  const part = (title, kids) => kids.length ? [el('h3', { className: 'month', textContent: title }), el('div', { className: 'panel', style: 'margin-bottom:22px' }, kids)] : [];
  const all = [...part('People', (r.people || []).map((p) => personRow(p))), ...part('Your events', (r.moments || []).map((m) => el('a', { className: 'row', href: '/events' }, el('span', { className: 'dot own' }, icon('spark')), el('span', { className: 'what' }, el('strong', { textContent: m.title }), el('span', { className: 'small soft', textContent: [m.people && `With ${m.people}`, m.place].filter(Boolean).join(' \u00b7 ') })), el('span', { className: 'small soft', textContent: shortDate(m.day) })))), ...part('Your notes', r.notes.map((n) => el('a', { className: 'row', href: `/people/${n.person}` }, face(n.name), el('span', { className: 'what' }, el('strong', { textContent: n.name }), el('span', { className: 'soft', textContent: n.value })), ''))), ...part(r.hits.length === 50 ? 'Best 50 matches' : plural(r.hits.length, 'match', 'matches'), r.hits.map((h) => el('div', { className: 'entry' }, ...entry(h).childNodes, names(h))))];
  return all.length ? all : [el('div', { className: 'panel empty', textContent: 'Nothing matches that. Try fewer or different words.' })];
}

async function searchPage() {
  const at = new URLSearchParams(location.search), q = el('input', { type: 'search', placeholder: 'Search everything', 'aria-label': 'Search everything', value: at.get('q') || '' }), out = el('div');
  const kind = el('select', { 'aria-label': 'Kind' }, [['', 'Everything'], ['message', 'Messages'], ['email', 'Emails'], ['meeting', 'Meetings'], ['event', 'Calendar'], ['note', 'Notes'], ['ai-chat', 'AI chats'], ['file', 'Files'], ['page', 'Browsing']].map(([v, t]) => el('option', { value: v, textContent: t, selected: v === (at.get('kind') || '') })));
  const copy = el('button', { textContent: 'Copy for AI', hidden: true, onclick: guard(async () => { const r = await api(`write?q=${encodeURIComponent(q.value.trim())}`); await toClipboard(r.text); say(`Copied ${plural(r.records, 'result')}.`); }) }); let n = 0, wait;
  const load = async () => { const text = q.value.trim(), mine = ++n; history.replaceState(null, '', '/search' + (text ? `?${new URLSearchParams({ q: text, ...(kind.value && { kind: kind.value }) })}` : '')); copy.hidden = !text; if (!text) return out.replaceChildren(el('div', { className: 'panel empty', textContent: 'Messages, emails, meetings, notes, files, browsing and AI chats, all at once. Put "quotes" around an exact phrase.' })); const r = await api(`find?q=${encodeURIComponent(text)}${kind.value ? `&kind=${kind.value}` : ''}`); if (mine === n) out.replaceChildren(...results(r)); };
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(guard(load), 350); }; kind.onchange = guard(load); await load(); document.title = 'Search, Life Store'; setTimeout(() => q.focus());
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Search' })), copy), el('div', { className: 'tools' }, q, kind), out];
}

/* ---------- copying for an assistant ---------- */

/** The clipboard API needs https, which this app does not have on a private network, so fall back to the old way. */
async function toClipboard(text) {
  if (navigator.clipboard && isSecureContext) return navigator.clipboard.writeText(text);
  const t = el('textarea', { value: text, readOnly: true, style: 'position:fixed;left:-9999px' }), home = $('dialog').open ? $('dialog') : document.body;
  home.append(t); t.focus(); t.select(); const ok = document.execCommand('copy'); t.remove(); if (!ok) throw new Error('The browser would not copy. Use Download instead.');
}
function copyForAi(p) {
  const days = el('select', {}, [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year'], ['0', 'Everything']].map(([v, t]) => el('option', { value: v, textContent: t, selected: v === '90' })));
  const parts = [['note', 'Notes and details'], ['message', 'Messages'], ['email', 'Emails'], ['meeting', 'Calls and meetings']].map(([v, t]) => { const i = el('input', { type: 'checkbox', value: v, checked: true }); return { i, row: el('label', {}, i, t) }; });
  const size = el('p', { className: 'small soft', textContent: 'Working out the size.' }), copy = el('button', { type: 'button', className: 'main', textContent: 'Copy' }), save = el('button', { type: 'button', textContent: 'Download' }); let text = '', n = 0;
  const load = guard(async () => { const mine = ++n, on = parts.filter((x) => x.i.checked).map((x) => x.i.value); copy.disabled = save.disabled = true; if (!on.length) { size.textContent = 'Choose at least one thing.'; return; } const r = await api(`write?person=${p.id}&days=${days.value}&parts=${on}`); if (mine !== n) return; text = r.text; size.textContent = `${plural(r.records, 'record')}, about ${plural(Math.max(1, Math.round(text.split(/\s+/).length / 100) * 100), 'word')}.${r.cut ? ' Too long for all of it, so the oldest is left out.' : ''}`; copy.disabled = save.disabled = false; });
  copy.onclick = guard(async () => { await toClipboard(text); $('dialog').close(); say('Copied. Paste it into your assistant.'); });
  save.onclick = () => { const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), download: `${p.name}.md` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  days.onchange = load; for (const x of parts) x.i.onchange = load;
  ask(`Copy ${p.name} for AI`, el('p', { className: 'soft', textContent: 'This holds private messages from other people. Only paste it somewhere you trust.' }), el('label', {}, 'How far back', days), el('div', { className: 'checks' }, parts.map((x) => x.row)), size, el('div', { className: 'actions' }, cancel(), save, copy)); load();
}

/* ---------- needs reply ---------- */

/** One waiting email. changed() runs after it is dealt with, and again if that is undone. */
function waitingRow(w, changed) {
  const base = entry({ ...w, kind: 'email', title: w.title, mine: false, waiting: true }), out = base.querySelector('.open'), button = base.querySelector('button'), later = (d) => { const t = new Date(); t.setDate(t.getDate() + d); t.setHours(8, 0, 0, 0); return t.toISOString(); };
  if (w.name) button.querySelector('.t').before(el('span', { className: 'small soft', textContent: w.name }), el('br'));
  const act = (label, path, body, message, cls = '') => el('button', { className: cls, textContent: label, onclick: guard(async () => { const { id } = await api(path, body); await changed(); counts(); say(message, guard(async () => { await api('undo', { id }); await changed(); counts(); say('Undone.'); })); }) });
  const bar = el('div', { className: 'under', style: 'padding:0 16px 14px' }, act('Done', 'replies/mark', { ref: w.ref, what: 'done' }, 'Done. It comes back if they write again.'), act('Tomorrow', 'replies/mark', { ref: w.ref, what: 'snooze', until: later(1) }, 'Back tomorrow at 8am.'), act('Next week', 'replies/mark', { ref: w.ref, what: 'snooze', until: later(7) }, 'Back in a week.'), el('button', { textContent: 'Remind me', onclick: () => remindEmail(w) }),
    w.url && el('a', { href: w.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Reply in Gmail' }), el('span', { style: 'flex:1' }), w.person && location.pathname !== `/people/${w.person}` && el('a', { className: 'small', href: `/people/${w.person}`, textContent: 'Their page' }), act('Never show this sender', 'replies/never', { ref: w.ref }, 'You will not see them here again.', 'plain small'));
  base.append(bar); out.after(bar); return base;
}
async function repliesPage() {
  const box = el('div'); let area = localStorage.area || '';
  const draw = async () => {
    const { threads, areas } = await api('replies'), show = threads.filter((x) => !area || x.area === area), title = (a) => a.replace(/^./, (c) => c.toUpperCase());
    const group = (name, rows) => rows.length ? [el('h2', { textContent: `${name} (${rows.length})` }), el('div', { className: 'panel' }, rows.map((w) => waitingRow(w, draw)))] : [];
    if (area && !areas.includes(area)) area = '';
    box.replaceChildren(areas.length > 1 ? el('div', { className: 'tabs', role: 'tablist' }, ['', ...areas].map((a) => el('button', { role: 'tab', 'aria-selected': String(a === area), textContent: a ? title(a) : 'All', onclick: guard(async () => { area = localStorage.area = a; await draw(); }) }))) : '', ...group('Read, not answered', show.filter((x) => !x.unread)), ...group('Not read yet', show.filter((x) => x.unread)), show.length ? '' : el('div', { className: 'panel empty', textContent: 'Nobody is waiting on you.' }));
  };
  await draw(); document.title = 'Needs reply, Life Store';
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Needs reply' }), el('p', { className: 'soft', textContent: 'The last 60 days of email from people you know, where they wrote last.' }))), box];
}

/* ---------- reminders ---------- */

const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayFrom = (day, n) => { const d = dateOf(day); d.setDate(d.getDate() + n); return isoDay(d); };
const dueText = (r, today) => (!r.due ? '' : (r.day === today ? 'Today' : r.day === dayFrom(today, 1) ? 'Tomorrow' : r.day === dayFrom(today, -1) ? 'Yesterday' : shortDay(r.day)) + (r.due.length > 10 ? `, ${timeText(r.due)}` : ''));
/** Apple Reminders gets the change from the Mac, so undo stops working for the few seconds it is on its way. */
const undoing = (id, again) => guard(async () => { await api('undo', { id }); await again(); counts(); say('Undone.'); });
const tick = (r, again) => el('button', { className: 'tick', role: 'checkbox', 'aria-checked': String(r.done), 'aria-label': r.title, onclick: guard(async () => { const { id } = await api('reminders/change', { key: r.key, patch: { done: !r.done } }); await again(); counts(); say(r.done ? 'Back on your list.' : 'Ticked off.', undoing(id, again)); }) });
function reminderRow(r, today, again, small) {
  const note = (r.note || '').split('\n').find((x) => x.trim() && !/^https?:\/\/\S+$/.test(x.trim())), when = r.done ? (r.done_at ? `Done ${ago(r.done_at).toLowerCase()}` : 'Done') : dueText(r, today);
  const about = [when && el('span', { className: !r.done && r.day && r.day < today ? 'late' : '', textContent: when }), !small && r.list, r.repeats && 'Repeats', r.waiting && 'Waiting for your Mac', r.source && `In ${appName(r.source)}`].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]));
  return el('li', {}, r.key ? tick(r, again) : el('span', { className: 'tick off', 'aria-hidden': 'true' }), el(r.key ? 'button' : 'div', { className: 'g', ...(r.key && { onclick: () => remind({ r }, again) }) }, el('span', { className: 'what', textContent: r.title }), note && !small && el('span', { className: 'small soft cut', textContent: note }), about.length ? el('span', { className: 'small soft' }, about) : ''),
    !small && r.person && el('a', { className: 'tag', href: `/people/${r.person.id}`, textContent: r.person.name }), !small && !r.person && r.page && r.page !== '/' && el('a', { className: 'tag', href: r.page, textContent: 'Open' }));
}
/** Makes a reminder, or changes one when given r. path is the page it leads back to. */
function remind({ r, title = '', person, path }, after) {
  const d = r?.due ? new Date(r.due.length === 10 ? dateOf(r.due) : r.due) : null, today = isoDay(new Date());
  const f = { title: el('input', { value: r?.title ?? title, required: true, maxLength: 500, autocomplete: 'off', placeholder: person ? `Call ${person.name}` : 'Post the form' }), day: el('input', { type: 'date', value: d ? isoDay(d) : '' }), time: el('input', { type: 'time', value: d && r.due.length > 10 ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '' }), note: el('textarea', { value: r?.note || '' }) };
  const evening = new Date().getHours() < 17, quick = [[evening ? 'This evening' : 'Tomorrow evening', dayFrom(today, evening ? 0 : 1), '18:00'], ['Tomorrow morning', dayFrom(today, 1), '09:00'], ['In a week', dayFrom(today, 7), '09:00'], ...(r?.due ? [['No date', '', '']] : [])];
  const due = () => { if (f.time.value && !f.day.value) f.day.value = isoDay(new Date()); return !f.day.value ? null : f.time.value ? new Date(`${f.day.value}T${f.time.value}`).toISOString() : f.day.value; };
  ask(r ? 'Edit reminder' : person ? `Remind me about ${person.name}` : 'New reminder', el('form', { onsubmit: guard(async () => {
    const want = { title: f.title.value.trim(), note: f.note.value.trim(), due: due() }; let id;
    if (r) {
      const same = r.due && want.due && r.due.length > 10 && want.due.length > 10 ? Math.floor(new Date(r.due) / 6e4) === Math.floor(new Date(want.due) / 6e4) : r.due === want.due, patch = { ...(want.title !== r.title && { title: want.title }), ...(want.note !== (r.note || '').trim() && { note: want.note }), ...(!same && { due: want.due }) };
      if (!Object.keys(patch).length) return $('dialog').close();
      ({ id } = await api('reminders/change', { key: r.key, patch }));
    } else ({ id } = await api('reminders/add', { ...want, person: person?.id, page: path && location.origin + path }));
    $('dialog').close(); const again = after || (async () => {}); await again(); counts(); say(r ? 'Saved.' : 'Reminder added. Your Mac passes it on to your phone.', undoing(id, again));
  }) }, el('label', {}, 'Reminder', f.title), el('div', { className: 'seg', style: 'margin-bottom:14px' }, quick.map(([t, day, time]) => el('button', { type: 'button', textContent: t, onclick: () => { f.day.value = day; f.time.value = time; } }))),
    el('div', { className: 'half' }, el('label', {}, 'Day', f.day), el('label', {}, 'Time', f.time)), el('label', {}, 'Note', f.note), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: r ? 'Save' : 'Add' }))));
  f.title.focus();
}
const remindEmail = (e) => { const id = e.person || location.pathname.match(/^\/people\/(\d+)$/)?.[1]; remind({ title: `Reply to ${e.name ? `${e.name}: ` : ''}${(e.title || 'email').replace(/^((re|fwd?)\s*:\s*)+/i, '')}`, person: id && { id: Number(id), name: e.name || page.querySelector('.phead h1')?.textContent || '' }, path: id ? `/people/${id}?tab=email` : '/replies' }); };

async function remindersPage() {
  const box = el('div'), pick = el('div', { className: 'glass pick', role: 'group', 'aria-label': 'Show' }); let show = 'open';
  const draw = async () => {
    const l = await api(`reminders?show=${show}`), week = dayFrom(l.today, 7), rows = l.reminders, waiting = rows.filter((r) => r.waiting).length, away = l.mac?.seen_at ? Date.now() - new Date(l.mac.seen_at) : Infinity;
    pick.replaceChildren(...[['open', 'To do'], ['done', 'Done']].map(([k, t]) => el('button', { textContent: t, 'aria-pressed': String(k === show), onclick: guard(async () => { show = k; await draw(); }) })));
    const group = (name, some, cls = '') => some.length ? [el('h2', { className: cls, textContent: `${name} (${some.length})` }), el('ul', { className: 'panel todo' }, some.map((r) => reminderRow(r, l.today, draw)))] : [];
    const why = { lost: 'was changed on your phone afterwards, so the phone\'s version was kept', failed: 'could not be saved to Apple Reminders' };
    const notes = [l.mac?.error && `Your Mac cannot reach Apple Reminders: ${l.mac.error}`, !l.mac && 'Apple Reminders is not connected yet. What you add here waits until it is.', l.mac && !l.mac.error && waiting && away > 5 * 6e4 && `${plural(waiting, 'change')} waiting for your Mac, last seen ${away < 5.4e6 ? plural(Math.round(away / 6e4), 'minute') : ago(l.mac.seen_at) === 'Today' ? plural(Math.round(away / 3.6e6), 'hour') : ''} ${ago(l.mac.seen_at) === 'Today' ? 'ago' : ago(l.mac.seen_at).toLowerCase()}. Your phone gets them once it is on.`, ...l.problems.map((x) => `"${x.title || 'A reminder'}" ${why[x.status]}${x.error ? `: ${x.error}` : '.'}`)].filter(Boolean);
    box.replaceChildren(notes.length ? el('div', { className: 'panel pad notes' }, notes.map((t) => el('p', { textContent: t }))) : '',
      ...(show === 'done' ? group('Done', rows) : [...group('Late', rows.filter((r) => r.day && r.day < l.today)), ...group('Today', rows.filter((r) => r.day === l.today)), ...group('Next 7 days', rows.filter((r) => r.day > l.today && r.day <= week)), ...group('Later', rows.filter((r) => r.day > week)), ...group('No date', rows.filter((r) => !r.day))]),
      rows.length ? '' : el('div', { className: 'panel empty', textContent: show === 'done' ? 'Nothing ticked off yet.' : 'Nothing to do.' }));
  };
  await draw(); document.title = 'Reminders, Life Store';
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Reminders' }), el('p', { textContent: 'The same list as Apple Reminders on your phone.' })), pick, el('button', { className: 'main', textContent: 'New reminder', onclick: () => remind({}, draw) })), box];
}

/* ---------- keep in touch ---------- */

function rhythmPicker(p, t, value, pick) {
  const s = el('select', { 'aria-label': `How often to keep in touch with ${p.name}` }, [['', 'Not decided'], ...t.rhythms.map((r) => [r.days, r.name]), ['never', 'Do not suggest']].map(([v, name]) => el('option', { value: v, textContent: name, selected: String(v) === String(value ?? '') })));
  if (pick) s.onchange = guard(() => pick(s.value === '' ? null : s.value === 'never' ? 'never' : Number(s.value))); return s;
}
async function touchPage() {
  const box = el('div'), filter = el('input', { type: 'search', placeholder: 'Filter people', 'aria-label': 'Filter people', oninput: () => drawBoard() }); let drawBoard;
  const draw = async () => {
    const t = await api('touch'), due = t.people.filter((p) => p.due), last = (p) => (p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : 'Never talked'), named = (n) => t.rhythms.find((r) => r.days === n)?.name;
    const act = async (path, body, message) => { const { id } = await api(path, body); await draw(); say(message, undoing(id, draw)); };
    const set = (p, every) => act('touch/set', { person: p.id, every }, every === null ? `${p.name} is off the board.` : every === 'never' ? `${p.name} will not be suggested.` : `${p.name}: ${named(every).toLowerCase()}.`);
    const later = () => { const d = new Date(); d.setDate(d.getDate() + 7); d.setHours(8, 0, 0, 0); return d.toISOString(); };
    const who = (p, text) => el('a', { className: 'g', href: `/people/${p.id}` }, el('b', { className: 'cut' }, p.name, p.favourite && el('span', { className: 'star', textContent: ' ★', 'aria-label': 'favourite' })), el('span', { className: 'small soft cut', textContent: text }));
    const row = (p, text, ...more) => el('li', { className: 'touchrow' }, face(p.name), who(p, text), el('div', { className: 'actions' }, more));
    const until = (p) => { const n = Math.round((new Date(p.snoozed_until > p.due_at ? p.snoozed_until : p.due_at) - Date.now()) / 864e5); return p.due ? 'Due' : n < 1 ? 'Next tomorrow' : n < 14 ? `Next in ${plural(n, 'day')}` : n < 60 ? `Next in ${Math.round(n / 7)} weeks` : `Next in ${Math.round(n / 30.4)} months`; };
    const why = { favourite: 'A favourite', quiet: 'You used to talk often', often: 'You talk often' }, match = (p) => p.name.toLowerCase().includes(filter.value.trim().toLowerCase());
    /** Drag a card, or use its menu. days is null for people nobody has decided about. */
    const column = ({ days, name }, some, note) => {
      const c = el('section', { className: 'panel col', 'aria-label': name }, el('h3', {}, name, el('span', { className: 'soft', textContent: some.length })), note && el('p', { className: 'small soft', textContent: note }), some.length ? some.map((p) => { const one = el('div', { className: 'mini', draggable: true }, face(p.name), who(p, last(p)), rhythmPicker(p, t, days ?? '', (every) => set(p, every)), el('span', { className: 'chip mini-chip' + (p.due ? ' on' : ''), textContent: days ? until(p) : why[p.why] })); one.ondragstart = (ev) => ev.dataTransfer.setData('text/plain', `touch:${p.id}`); return one; }) : el('p', { className: 'drop small soft', textContent: filter.value ? 'Nobody matches.' : days ? 'Nobody yet. Drag someone here to give them this rhythm.' : 'Everyone is decided.' }));
      c.ondragover = (ev) => { ev.preventDefault(); c.classList.add('over'); }; c.ondragleave = (ev) => { if (!c.contains(ev.relatedTarget)) c.classList.remove('over'); };
      c.ondrop = guard(async (ev) => { ev.preventDefault(); c.classList.remove('over'); const p = [...t.people, ...t.suggestions].find((x) => `touch:${x.id}` === ev.dataTransfer.getData('text/plain')); if (p && (t.people.includes(p) ? p.every : null) !== days) await set(p, days); }); return c;
    };
    const boardAt = box.querySelector('.board')?.scrollLeft || 0;
    drawBoard = () => { const b = el('div', { className: 'board' }, column({ days: null, name: 'Not decided yet' }, t.suggestions.filter(match), 'Suggested from who you talk to, or used to.'), t.rhythms.map((r) => column(r, t.people.filter((p) => p.every === r.days && match(p))))), old = box.querySelector('.board'); if (old) old.replaceWith(b); return b; };
    box.replaceChildren(...(due.length ? [el('h2', { textContent: `Due (${due.length})` }), el('ul', { className: 'panel', style: 'margin-bottom:22px' }, due.map((p) => row(p, `${named(p.every)}. ${last(p)}`, el('button', { textContent: 'Next week', onclick: guard(() => act('touch/snooze', { person: p.id, until: later() }, `${p.name} comes back in a week.`)) }), el('button', { textContent: 'Remind me', onclick: () => remind({ title: `Message ${p.name}`, person: p, path: `/people/${p.id}` }) }))))] : []), drawBoard());
    box.querySelector('.board').scrollLeft = boardAt;
  };
  await draw(); document.title = 'Keep in touch, Life Store';
  return [peopleTabs('/touch'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Keep in touch' }), el('p', { textContent: 'Drag people into a column to say how often. Real messages, calls and emails count by themselves.' })), el('div', { className: 'boardfilter' }, filter)), box];
}

/* ---------- home ---------- */

/** Drawings are made from our own numbers. Nothing anyone else wrote may go in here. */
const drawing = (markup) => { const t = document.createElement('template'); t.innerHTML = markup; return t.content.firstElementChild; };
const ICON = { reply: 'M10 8V4l-7 7 7 7v-4c5 0 8 1.500 11 5-1-7-5-11-11-11z', cal: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5', ring: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8z', moon: 'M20 14.500A8.500 8.500 0 019.500 4 8.500 8.500 0 1020 14.500z', card: 'M3 6h18v12H3zM3 10h18M7 15h3', wave: 'M4 5h16v11H9l-5 4z', year: 'M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4z', screen: 'M3 5h18v11H3zM9 20h6M12 16v4', sum: 'M5 20V11M12 20V4M19 20v-6', doc: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5', spark: 'M12 3l2.500 6.500L21 12l-6.500 2.500L12 21l-2.500-6.500L3 12l6.500-2.500z', user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c.5-4.500 3.500-7 8-7s7.500 2.500 8 7', users: 'M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM2.500 20c.5-4 3-6 6.500-6s6 2 6.500 6M16 4.500a3.500 3.500 0 010 6.300M18 14.500c2 .8 3.200 2.700 3.500 5.500', note: 'M5 4h14v11l-5 5H5zM14 20v-5h5M8 9h8M8 13h4', bell: 'M6 17V11a6 6 0 0112 0v6l2 1H4zM10 21h4', gift: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2 0-5-.5-5-2.500S10 2 12 7c2-5 5-4.500 5-2.500S14 7 12 7z', trend: 'M3 17l6-6 4 4 8-9M15 6h6v6', safe: 'M4 5h16v14H4zM12 15.500a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM12 8.500V7M7 19v2M17 19v2', coin: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v10M15 9.500c-.5-1-1.500-1.500-3-1.500-1.800 0-3 .8-3 2s1 1.700 3 2 3 .8 3 2-1.200 2-3 2c-1.500 0-2.500-.5-3-1.500', find: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5', set: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 9.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM8 19.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5z', again: 'M20 12a8 8 0 11-2.500-5.800M20 3v4h-4' };
const card = (n, size, icon, title, end, ...kids) => { const c = el('section', { className: `glass card ${size}` }, el('h2', {}, drawing(`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[icon]}"/></svg>`), title, end && (end.nodeType ? end : el('span', { className: 'end', textContent: end }))), kids); c.style.setProperty('--n', n); return c; };
const dateOf = (day) => { const [y, m, d] = day.split('-'); return new Date(y, m - 1, d); };
const hm = (minutes) => { const m = Math.round(minutes); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const shortDate = (day) => fmt({ day: 'numeric', month: 'short' }).format(dateOf(day));
const shortDay = (day) => fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(dateOf(day));

async function homePage() {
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
let left = 0; document.addEventListener('visibilitychange', () => { if (document.hidden) left = Date.now(); else if (location.pathname === '/' && !$('nav').hidden && Date.now() - left > 10 * 60_000) route(); });

/** Small labels on charts, by pointer or keyboard. */
function hint(ev) {
  const t = ev.target.closest?.('[data-tip]'), tip = $('tip'); tip.hidden = !t; if (!t) return; tip.textContent = t.dataset.tip;
  const r = (t.querySelector('span') || t).getBoundingClientRect(), half = tip.offsetWidth / 2 + 8; tip.style.left = `${Math.max(half, Math.min(innerWidth - half, r.left + r.width / 2))}px`; tip.style.top = `${Math.max(44, r.top)}px`;
}
document.addEventListener('pointerover', hint); document.addEventListener('focusin', hint); addEventListener('scroll', () => { $('tip').hidden = true; }, true);

/* ---------- money ---------- */

async function moneyPage() {
  const box = el('div', { className: 'money' }), title = el('h1', { textContent: 'Money' }), pick = el('div', { className: 'glass pick' }); let m, only = null, shown = 40;
  const cash = (n, c = m.currency, cents = true) => new Intl.NumberFormat(undefined, { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol', minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 }).format(n);
  const monthName = (x, long = true) => fmt({ month: long ? 'long' : 'narrow', ...(long && { year: 'numeric' }) }).format(dateOf(x + '-01')), shift = (x, n) => { const d = dateOf(x + '-01'); d.setMonth(d.getMonth() + n); return isoDay(d).slice(0, 7); };
  const load = async (month = m?.month) => { m = await api('money' + (month ? `?month=${month}` : '')); draw(); };
  const act = async (path, body, message) => { const { id } = await api(path, body); if ($('dialog').open) $('dialog').close(); await load(); say(message, undoing(id, load)); };

  function budgetFor(c) {
    const name = el('input', { value: c?.name || '', list: 'cats', required: true, readOnly: !!c, autocomplete: 'off', placeholder: 'Eating out' }), amount = el('input', { type: 'number', min: '1', step: 'any', inputMode: 'decimal', required: true, value: c?.budget ?? '' });
    ask(c ? `Budget for ${c.name}` : 'New budget', el('form', { onsubmit: guard(() => act('money/budget', { category: name.value, amount: amount.value }, 'Budget saved.')) }, el('datalist', { id: 'cats' }, m.names.map((x) => el('option', { value: x }))), !c && el('label', {}, 'Category', name), el('label', {}, `Each month (${m.currency})`, amount), c?.spent ? el('p', { className: 'small soft', textContent: `${cash(c.spent)} spent in ${monthName(m.month)}.` }) : '',
      el('div', { className: 'actions' }, c?.budget && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(() => act('money/budget', { category: c.name, amount: null }, 'Budget removed.')) }), el('span', { className: 'grow' }), cancel(), el('button', { className: 'main', textContent: 'Save' })))); (c ? amount : name).focus();
  }
  function payment(x) {
    const to = el('input', { value: x.category, list: 'cats', required: true, autocomplete: 'off' }), always = el('input', { type: 'checkbox', checked: x.filed !== 'one' });
    ask(x.who || 'Payment', el('p', { className: 'soft', textContent: `${cash(x.amount, x.currency)}, ${fullDay(x.at)}` }), el('form', { onsubmit: guard(() => act('money/file', { ref: x.ref, category: to.value, always: always.checked }, `Filed under ${to.value}.`)) }, el('datalist', { id: 'cats' }, m.names.map((c) => el('option', { value: c }))), el('label', {}, 'Category', to), el('div', { className: 'chips', style: 'margin:-4px 0 14px' }, m.names.slice(0, 12).map((c) => el('button', { type: 'button', className: 'chip', textContent: c, onclick: () => { to.value = c; } }))), el('label', { className: 'tickline' }, always, 'Do this for everything from here, from now on'),
      el('div', { className: 'actions' }, el('button', { type: 'button', className: 'plain', textContent: x.left_out ? 'Count it again' : 'Leave it out', onclick: guard(() => act('money/leave-out', { ref: x.ref, on: !x.left_out }, x.left_out ? 'Counted again.' : 'Left out of the totals.')) }), el('span', { className: 'grow' }), cancel(), el('button', { className: 'main', textContent: 'Save' }))));
  }

  const KIND = { stocks: ['Stocks', 'steps', 'trend'], savings: ['Savings', 'screen', 'safe'], everyday: ['Everyday', 'code', 'card'], wallets: ['Wallets', 'sleep', 'coin'], owed: ['Owed', 'spend', 'sum'] };
  function oneAccount(a) {
    ask(a.name, el('p', { className: 'soft', textContent: [a.institution, a.updated_at && `as of ${fullDay(a.updated_at)}`].filter(Boolean).join(', ') }), el('p', {}, el('span', { className: 'num', textContent: cash(a.balance, a.currency) })), el('h3', { textContent: 'What it is' }), el('div', { className: 'chips', style: 'margin-bottom:18px' }, Object.entries(KIND).map(([k, [t]]) => el('button', { className: 'chip' + (a.kind === k ? ' on' : ''), 'aria-pressed': String(a.kind === k), disabled: a.kind === k, textContent: t, onclick: guard(() => act('money/account', { account: a.id, kind: k }, `${a.name} is under ${t}.`)) }))),
      el('div', { className: 'actions' }, el('button', { textContent: a.counted ? 'Leave it out of everything' : 'Count it again', onclick: guard(() => act('money/account', { account: a.id, on: !a.counted }, a.counted ? `${a.name} is left out.` : `${a.name} counts again.`)) }), cancel('Close')));
  }
  /** What there is, by what it is for. Other currencies are shown but not added up, because there is no rate to use. */
  function have() {
    const mine = m.accounts.filter((a) => a.counted), here = (a) => a.currency === m.currency, sum = (l) => l.filter(here).reduce((n, a) => n + Number(a.balance || 0), 0), plus = Math.max(1, sum(mine.filter((a) => a.balance > 0))), kinds = Object.keys(KIND).map((k) => [k, mine.filter((a) => a.kind === k)]).filter(([, l]) => l.some((a) => Number(a.balance))), aside = m.accounts.filter((a) => !a.counted), empty = mine.filter((a) => !Number(a.balance) && kinds.some(([k]) => k === a.kind) === false);
    if (!m.accounts.length) return [el('div', { className: 'panel empty', textContent: 'Your accounts show here once a bank is connected in Settings.' })];
    const first = m.history[0], grown = first && m.history.length > 1 && m.total - first.total, split = el('div', { className: 'split', role: 'img', 'aria-label': kinds.map(([k, l]) => `${KIND[k][0]} ${cash(sum(l))}`).join(', ') }, kinds.filter(([, l]) => sum(l) > 0).map(([k, l]) => { const b = el('i', { 'data-tip': `${KIND[k][0]}: ${cash(sum(l))}` }); b.style.flexGrow = sum(l) / plus; b.style.background = `var(--${KIND[k][1]})`; return b; }));
    const spark = () => { const h = m.history.slice(-120), lo = Math.min(...h.map((x) => +x.total)), hi = Math.max(...h.map((x) => +x.total)), at = h.map((x, i) => `${(i / (h.length - 1) * 300).toFixed(1)},${(54 - (x.total - lo) / Math.max(1, hi - lo) * 48).toFixed(1)}`); return drawing(`<svg class="spark" viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true"><polyline points="${at.join(' ')}" vector-effect="non-scaling-stroke"/></svg>`); };
    return [el('section', { className: 'glass card c12 worth' }, el('div', { className: 'worthtop' }, el('div', {}, el('span', { className: 'soft', textContent: 'You have' }), el('span', { className: 'huge', textContent: cash(m.total) }), grown ? el('span', { className: 'small soft', textContent: `${cash(Math.abs(grown), m.currency, false)} ${grown < 0 ? 'less' : 'more'} than on ${shortDate(first.day)}` }) : ''), m.history.length > 6 ? spark() : ''), split),
      ...kinds.map(([k, l]) => { const [t, colour, i] = KIND[k], was = l.every((a) => a.month_ago !== null) ? sum(l) - l.reduce((n, a) => n + Number(a.month_ago), 0) : null, c = card(1, kinds.length === 1 ? 'c12' : kinds.length === 2 ? 'c6' : kinds.length === 4 ? 'c3' : 'c4', i, t, `${Math.round(sum(l) / plus * 100)}%`, el('p', { className: 'small soft', style: 'margin:0' }, el('span', { className: 'num', style: 'color:var(--ink)', textContent: cash(sum(l)) }), was ? `${was < 0 ? 'Down' : 'Up'} ${cash(Math.abs(was))} in a month` : plural(l.filter((a) => Number(a.balance)).length, 'account')), el('ul', { className: 'accounts' }, l.filter((a) => Number(a.balance)).sort((a, b) => b.balance - a.balance).map((a) => el('li', {}, el('button', { className: 'acc', onclick: () => oneAccount(a) }, el('span', { className: 'g' }, el('b', { className: 'cut', textContent: a.name }), el('span', { className: 'small soft cut', textContent: [a.institution, a.updated_at && new Date(a.updated_at) < Date.now() - 4 * 864e5 && `as of ${dayText(a.updated_at)}`].filter(Boolean).join(', ') })), el('b', { textContent: cash(a.balance, a.currency) })))))); c.classList.add('kind'); c.style.setProperty('--c', `var(--${colour})`); return c; }),
      aside.length || empty.length ? el('details', { className: 'c12 others' }, el('summary', { textContent: [aside.length && `${aside.length} left out`, empty.length && `${empty.length} empty`].filter(Boolean).join(', ') }), el('div', { className: 'chips' }, [...aside, ...empty].map((a) => el('button', { className: 'chip', onclick: () => oneAccount(a) }, a.name, el('span', { className: 'soft', textContent: cash(a.balance || 0, a.currency) }))))) : ''];
  }
  function draw() {
    const now = m.month === m.today.slice(0, 7), most = Math.max(1, ...m.months.map((x) => x.spent)), diff = m.spent - m.before, set = m.categories.filter((c) => c.budget), left = set.reduce((n, c) => n + c.budget - c.spent, 0), widest = Math.max(1, ...m.categories.map((c) => c.spent));
    pick.replaceChildren(el('button', { textContent: '\u2039', 'aria-label': 'Month before', onclick: guard(() => { only = null; return load(shift(m.month, -1)); }) }), el('span', { className: 'mname', textContent: monthName(m.month) }), el('button', { textContent: '\u203a', 'aria-label': 'Month after', disabled: now, onclick: guard(() => { only = null; return load(shift(m.month, 1)); }) }));
    const bars = el('div', { className: 'bars year' }, m.months.map((x) => { const f = el('span'), t = `${monthName(x.month)}: ${cash(x.spent, m.currency, false)}`; f.style.height = `${Math.max(0, x.spent) / most * 80}%`; return el('button', { type: 'button', className: x.month === m.month ? 'on' : '', 'data-tip': t, 'aria-label': t, onclick: guard(() => { only = null; return load(x.month); }) }, f, monthName(x.month, false)); }));
    const line = (c) => { const over = c.budget && c.spent > c.budget, bar = el('i', { className: over ? 'over' : '' }); bar.style.setProperty('--v', `${Math.max(0, Math.min(100, c.spent / (c.budget || widest) * 100))}%`);
      return el('div', { className: 'cat' + (only === c.name ? ' on' : '') }, el('button', { className: 'cname', 'aria-pressed': String(only === c.name), onclick: () => { only = only === c.name ? null : c.name; shown = 40; draw(); } }, el('b', { textContent: c.name }), el('span', { className: 'small soft', textContent: plural(c.n, 'payment') })), el('span', { className: 'camount' }, el('b', { textContent: cash(c.spent) }), el('span', { className: 'small ' + (over ? 'late' : 'soft'), textContent: c.budget ? over ? `${cash(c.spent - c.budget)} over ${cash(c.budget, m.currency, false)}` : `${cash(c.budget - c.spent)} left of ${cash(c.budget, m.currency, false)}` : '' })), el('button', { className: c.budget ? 'plain' : 'chip add', textContent: c.budget ? 'Change' : '+ Budget', onclick: () => budgetFor(c) }), bar); };
    const rows = m.tx.filter((x) => !only || (x.category === only && !x.left_out && !x.is_transfer)); let day; const list = el('div', { className: 'panel' }, rows.slice(0, shown).flatMap((x) => { const first = x.day !== day; day = x.day; const out = x.left_out || x.is_transfer;
      return [el('button', { className: 'tx' + (out ? ' out' : '') + (first ? '' : ' same'), onclick: () => payment(x) }, el('span', { className: 'small soft tday', textContent: x.day === m.today ? 'Today' : shortDay(x.day) }), el('span', { className: 'cut', textContent: x.who || 'Payment' }), el('span', { className: 'chip mini-chip', textContent: x.is_transfer ? 'Between accounts' : x.left_out ? 'Left out' : x.category }), el('b', { className: x.amount > 0 ? 'in' : '', textContent: `${x.amount > 0 ? '+' : ''}${cash(Math.abs(x.amount), x.currency)}` }))]; }), rows.length > shown ? el('p', { className: 'empty' }, el('button', { textContent: `Show all ${rows.length}`, onclick: () => { shown = 1e4; draw(); } })) : rows.length ? '' : el('p', { className: 'empty', textContent: 'No payments.' }));
    const HUES = ['spend', 'code', 'steps', 'screen', 'sleep'];
    const donut = () => { const top = m.categories.filter((c) => c.spent > 0), some = [...top.slice(0, 5).map((c, i) => [c.name, c.spent, `var(--${HUES[i]})`]), ...(top.length > 5 ? [['Everything else', top.slice(5).reduce((n, c) => n + c.spent, 0), 'var(--soft)']] : [])], all = some.reduce((n, c) => n + c[1], 0); if (!all) return el('p', { className: 'empty', textContent: 'Nothing spent yet.' }); const R = 2 * Math.PI * 58; let at = 0;
      const arcs = some.map(([, v, colour]) => { const part = v / all * R, x = `<circle cx="80" cy="80" r="58" style="stroke:${colour}" stroke-dasharray="${Math.max(1, part - 3).toFixed(2)} ${R.toFixed(2)}" stroke-dashoffset="${(-at).toFixed(2)}" transform="rotate(-90 80 80)"/>`; at += part; return x; }).join('');
      return el('div', { className: 'donut' }, drawing(`<svg viewBox="0 0 160 160" aria-hidden="true">${arcs}</svg>`), el('dl', { className: 'key' }, some.map(([name, v, colour]) => { const row = el('div', {}, el('dt', { className: 'cut', textContent: name }), el('dd', { textContent: `${Math.round(v / all * 100)}%` })); row.style.setProperty('--c', colour); return row; }))); };
    box.replaceChildren(el('div', { className: 'grid still' }, have()), el('div', { className: 'head spendhead' }, el('div', { className: 'grow' }, el('h2', { className: 'big', textContent: 'Spending' })), pick), el('div', { className: 'grid still' },
      card(0, 'c5', 'card', now ? 'Spent so far' : 'Spent', now && m.upto && m.upto < dayFrom(m.today, -2) ? `Bank is in up to ${shortDate(m.upto)}` : null, el('p', { className: 'small soft', style: 'margin:0' }, el('span', { className: 'num', style: 'color:var(--ink)', textContent: cash(m.spent) }), `${Math.abs(diff) < 1 ? 'The same as' : `${cash(Math.abs(diff), m.currency, false)} ${diff < 0 ? 'less' : 'more'} than`} ${now ? 'this point last month' : 'the month before'}`), bars),
      card(1, 'c3', 'sum', 'In and out', null, el('dl', { className: 'key plainkey' }, [['Came in', cash(m.earned)], ['Went out', cash(m.spent)], ['Difference', `${m.earned - m.spent < 0 ? '-' : ''}${cash(Math.abs(m.earned - m.spent))}`], ...(set.length ? [[left < 0 ? 'Over budget' : 'Left in budgets', cash(Math.abs(left))]] : []), ...m.other.map((o) => [`Also spent in ${o.currency}`, cash(o.spent, o.currency)])].map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', {}, el('b', { textContent: v })))))),
      card(2, 'c4', 'ring', 'Where it went', null, donut())),
      el('div', { className: 'mhead', style: 'margin-top:26px' }, el('h2', { className: 'loose', style: 'margin:0', textContent: 'By category' }), el('span', { className: 'grow' }), el('button', { className: 'onscene', textContent: 'New budget', onclick: () => budgetFor() })), el('div', { className: 'panel cats' }, m.categories.length ? m.categories.map(line) : el('p', { className: 'empty', textContent: 'Nothing spent this month.' })),
      el('h2', { textContent: only ? `${only} (${rows.length})` : `Payments (${rows.length})` }), list);
  }
  await load(); document.title = 'Money, Life Store';
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, title, el('p', { textContent: 'View only. Nothing here can move your money.' }))), box];
}
/** The pages that do not fit in the bar on a phone. */
function morePage() {
  document.title = 'More, Life Store';
  return [el('div', { className: 'head' }, el('h1', { textContent: 'More' })), el('div', { className: 'panel' }, [['/money', 'card', 'Money', 'Spending, budgets and accounts'], ['/search', 'find', 'Search', 'Everything, at once'], ['/touch', 'again', 'Keep in touch', 'Who is due, and how often'], ['/events', 'cal', 'Events', 'What you have done, and who with'], ['/settings', 'set', 'Settings', 'Sources, sign-ins and devices']].map(([href, i, t, about]) => el('a', { className: 'row', href, ...(href === '/settings' && { 'data-full': '' }) }, el('span', { className: 'dot' }, icon(i)), el('span', { className: 'what' }, el('strong', { textContent: t }), el('span', { className: 'small soft', textContent: about })), '')))];
}

/* ---------- same person? ---------- */

async function matchesPage() {
  const rows = await api('matches'); document.title = 'Same person?, Life Store';
  const side = (id, name, keys) => el('div', {}, el('a', { href: `/people/${id}`, textContent: name }), el('div', { className: 'small soft' }, (keys || []).slice(0, 5).map((k) => el('div', { textContent: addressText(k) }))));
  const list = el('div', {}, rows.slice(0, 50).map((m) => { const box = el('div', { className: 'panel pad', style: 'margin-bottom:12px' }), decide = (same) => guard(async () => { const { id } = await api('matches/decide', { id: m.id, same }); box.remove(); counts(); say(same ? 'Merged.' : 'Kept apart.', guard(async () => { await api('undo', { id }); await route(); say('Undone.'); })); if (!list.children.length) await route(); }); box.append(el('div', { className: 'pair' }, side(m.a_id, m.a_name, m.a_keys), side(m.b_id, m.b_name, m.b_keys)), el('div', { className: 'actions' }, el('button', { textContent: 'Different people', onclick: decide(false) }), el('button', { className: 'main', textContent: 'Same person', onclick: decide(true) }))); return box; }));
  return [peopleTabs('/matches'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Same person?' }), el('p', { className: 'soft', textContent: 'These have the same name but nothing else in common, so check before joining them. The people you talk to most come first.' }))), rows.length ? list : el('div', { className: 'panel empty', textContent: 'Nothing to check.' })];
}

route();
