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
  for (const a of document.querySelectorAll('[data-nav]')) a.toggleAttribute('aria-current', path.startsWith('/' + a.dataset.nav) || (path === '/' && a.dataset.nav === 'home') || (a.dataset.nav === 'people' && ['/touch', '/matches'].includes(path)));
  try { const show = await (person ? personPage(person[1]) : path === '/matches' ? matchesPage() : path === '/replies' ? repliesPage() : path === '/search' ? searchPage() : path === '/reminders' ? remindersPage() : path === '/touch' ? touchPage() : path === '/people' ? peoplePage() : homePage()); if (mine === turn) { page.replaceChildren(...show); page.focus({ preventScroll: true }); scrollTo(0, 0); pane?.settle(); counts(); } } catch (e) { if (mine === turn && !$('nav').hidden) page.replaceChildren(el('div', { className: 'panel empty' }, el('p', { textContent: e.message }), el('a', { className: 'button', href: '/', textContent: 'Back to Home' }))); }
}
function signIn() {
  turn++; $('nav').hidden = true; const pw = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  page.replaceChildren(el('form', { className: 'glass pad', onsubmit: guard(async () => { await api('login', { password: pw.value }); await route(); }) }, el('h1', { textContent: 'Life Store' }), el('p', { className: 'soft', style: 'margin-top:10px', textContent: "The password is on the app's page in umbrelOS." }), el('label', {}, 'Password', pw), el('button', { className: 'main', textContent: 'Sign in' })));
  pw.focus();
}
const known = {}, setCount = (what, n) => { known[what] = n; for (const c of document.querySelectorAll(`#count-${what}, [data-count=${what}]`)) { c.hidden = !n; c.textContent = n; } };
const counts = () => api('counts').then((c) => { for (const k in c) setCount(k, c[k]); }, () => {});

/* ---------- people ---------- */

const peopleTabs = (on) => el('div', { className: 'glass pick sub', role: 'navigation', 'aria-label': 'People' }, [['/people', 'Everyone'], ['/touch', 'Keep in touch'], ['/matches', 'Same person?', 'matches', 'Same?']].map(([href, t, count, short]) => el('a', { href, 'aria-current': href === on ? 'page' : null }, el('span', { className: short ? 'long' : '', textContent: t }), short && el('span', { className: 'short', textContent: short }), count && el('span', { className: 'count', 'data-count': count, hidden: !known[count], textContent: known[count] || '' }))));

const personRow = (p, props = {}) => el('a', { className: 'row', href: `/people/${p.id}`, ...props }, face(p.name),
  el('span', { className: 'what' }, el('strong', {}, p.name, p.favourite && el('span', { className: 'star', textContent: ' ★', 'aria-label': 'favourite' })), el('span', { className: 'small soft' }, [p.company, ...(p.tags || []).map((t) => '#' + t)].filter(Boolean).join('  '))),
  el('span', { className: 'right small soft' }, ago(p.last_at), el('br'), p.last_at ? appName(p.last_source) : ''));

/** The list stays as it is, search and all, while moving between people. */
let pane;
function listPane() {
  if (pane) { pane.load().catch(() => {}); return pane; }
  const list = el('div', { className: 'list' }), q = el('input', { type: 'search', placeholder: 'Search people', 'aria-label': 'Search names, companies and addresses' });
  const choose = (label, value, options) => el('select', { 'aria-label': label }, options.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === value })));
  const show = choose('Show', 'talked', [['talked', 'I talk to'], ['favourites', 'Favourites'], ['all', 'Everyone'], ['hidden', 'Hidden']]), tag = choose('Tag', '', [['', 'Any tag']]);
  const sort = choose('Sort by', localStorage.sort || 'last', [['last', 'Last talked'], ['most', 'Most in 90 days'], ['name', 'Name'], ['added', 'Newest']]);
  let shown = 60, asked = 0, y = 0, people = [], loaded = false;
  const here = () => location.pathname.match(/^\/people\/(\d+)$/)?.[1];
  const draw = () => {
    list.replaceChildren(...people.slice(0, shown).map((p) => el('a', { href: `/people/${p.id}`, 'aria-current': String(p.id) === here() ? 'true' : null }, face(p.name), el('span', { className: 'g' }, el('strong', { className: 'cut' }, p.name, p.favourite && el('span', { className: 'star', textContent: ' ★', 'aria-label': 'favourite' })), el('span', { className: 'small soft cut', textContent: p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : p.company || 'Never talked' })))),
      people.length > shown ? el('p', { className: 'empty' }, el('button', { textContent: `Show more of ${people.length.toLocaleString()}`, onclick: () => { shown += 200; draw(); } })) : people.length || !loaded ? '' : el('p', { className: 'empty', textContent: q.value ? 'Nobody matches that.' : show.value === 'talked' ? 'Nobody yet. People appear here once your contacts, messages or email have synced.' : 'Nobody here yet.' }));
    list.scrollTop = y;
  };
  const load = async () => {
    const n = ++asked, got = await api('people?' + new URLSearchParams({ show: show.value, sort: sort.value, ...(q.value.trim() && { q: q.value.trim() }), ...(tag.value && { tag: tag.value }) })); if (n !== asked) return;
    people = got.people; loaded = true; const had = tag.value; tag.replaceChildren(el('option', { value: '', textContent: 'Any tag' }), ...got.tags.map((t) => el('option', { value: t.tag, textContent: `${t.tag} (${t.n})`, selected: t.tag === had }))); tag.hidden = !got.tags.length && !had; draw();
  };
  const changed = guard(async () => { localStorage.sort = sort.value; shown = 60; y = 0; await load(); });
  let wait; q.oninput = () => { clearTimeout(wait); wait = setTimeout(changed, 180); }; for (const s of [show, sort, tag]) s.onchange = changed;
  list.onscroll = () => { y = list.scrollTop; };
  pane = el('section', { className: 'glass side0', 'aria-label': 'People' }, el('div', { className: 'bar' }, el('h1', { textContent: 'People' }), el('button', { textContent: 'Add', 'aria-label': 'Add somebody', onclick: addSomebody })), q, el('div', { className: 'bar' }, show, sort), tag, list);
  if (location.pathname !== '/people') load().catch(() => {}); // peoplePage waits for its own
  return Object.assign(pane, { load, first: () => people[0], settle: () => { if (pane.isConnected) draw(); }, filter: (p) => { q.value = p.get('q') || ''; show.value = p.get('show') || 'talked'; const v = p.get('tag') || ''; if (v && ![...tag.options].some((o) => o.value === v)) tag.append(el('option', { value: v, textContent: v })); tag.value = v; shown = 60; y = 0; } });
}
async function peoplePage() {
  const list = listPane(), wanted = new URLSearchParams(location.search); if ([...wanted].length) list.filter(wanted);
  await list.load(); document.title = 'People, Life Store';
  // With room beside the list, open whoever is at the top of it.
  if (!matchMedia('(max-width: 760px)').matches && list.first()) return personPage(String(list.first().id));
  return [peopleTabs('/people'), el('div', { className: 'people' }, list)];
}

function ask(title, ...kids) { const d = $('dialog'); d.replaceChildren(el('h2', { textContent: title }), ...kids); if (!d.open) d.showModal(); return d; }
const cancel = () => el('button', { type: 'button', textContent: 'Cancel', onclick: () => $('dialog').close() });
function addSomebody() {
  const name = el('input', { required: true, autocomplete: 'off' });
  ask('Add somebody', el('form', { onsubmit: guard(async () => { const { id } = await api('people/add', { name: name.value }); await go(`/people/${id}`); }) }, el('label', {}, 'Name', name), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Add' })))); name.focus();
}
function choosePerson(title, not, then, extra) {
  const q = el('input', { type: 'search', placeholder: 'Search for a person', 'aria-label': 'Search for a person' }), out = el('div', { className: 'panel' }); let n = 0, wait;
  const find = guard(async () => { const m = ++n, { people } = await api('people?show=all&sort=last' + (q.value.trim() ? `&q=${encodeURIComponent(q.value.trim())}` : '')); if (m === n) out.replaceChildren(...people.filter((p) => p.id !== not).slice(0, 30).map((p) => el('button', { className: 'row', type: 'button', onclick: guard(() => then(p)) }, face(p.name), el('span', { className: 'what' }, el('strong', { textContent: p.name }), el('span', { className: 'small soft', textContent: p.company || '' })), el('span', { className: 'small soft', textContent: ago(p.last_at) })))); });
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(find, 180); }; ask(title, extra || '', q, out, el('div', { className: 'actions' }, cancel())); find(); q.focus();
}

/* ---------- one person ---------- */

const TABS = [['overview', 'Overview'], ['email', 'Emails'], ['message', 'Messages'], ['call', 'Calls'], ['meeting', 'Meetings'], ['details', 'Details']];
async function personPage(id) {
  let p = await api(`person?id=${id}`), keep, todo; if (String(p.id) !== id) history.replaceState(null, '', `/people/${p.id}${location.search}`);
  id = p.id; document.title = `${p.name}, Life Store`;
  const head = el('div'), side = el('aside', { className: 'glass side', 'aria-label': 'About them' }), tabs = el('div', { className: 'tabs', role: 'tablist' }), body = el('div', { role: 'tabpanel' }); let tab = new URLSearchParams(location.search).get('tab') || 'overview';
  const extras = async () => { [keep, todo] = await Promise.all([api(`touch?person=${id}`), api(`reminders?person=${id}`)]); };
  await extras();
  /** Save, redraw, and offer to undo the change that was just made. */
  const save = async (path, data, message) => { await api(path, data); p = await api(`person?id=${id}`); await extras(); $('dialog').close(); drawHead(); if (tab === 'details') details(); const last = p.history.find((h) => !h.undone_at); say(message || 'Saved.', last && guard(async () => { await api('undo', { id: last.id }); p = await api(`person?id=${id}`); await extras(); drawHead(); await open(tab); say('Undone.'); })); };
  const change = (patch, message) => save('people/change', { id, patch }, message);

  function drawHead() {
    const fact = (k, v) => v && el('div', {}, el('dt', { textContent: k }), el('dd', {}, v));
    const touch = p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : 'Never';
    head.replaceChildren(el('a', { className: 'button back', href: '/people', textContent: 'All people' }), el('div', { className: 'top' }, face(p.name), el('div', { className: 'grow' }, el('h1', { textContent: p.name }), el('span', { className: 'small soft', textContent: `Last in touch: ${touch}` })), el('button', { className: 'about', textContent: 'About', onclick: () => side.scrollIntoView({ behavior: 'smooth' }) })));
    side.replaceChildren(el('div', { className: 'who' }, face(p.name, true), el('h2', { textContent: p.name }), el('span', { className: 'soft', textContent: p.company || (p.last_at ? touch : '') })), (p.hidden || p.is_me) ? el('p', { className: 'soft small', textContent: p.is_me ? 'This is you, so it is left out of your list.' : 'Hidden from your list.' }) : '',
      el('div', { className: 'actions' }, el('button', { 'aria-pressed': String(p.favourite), 'aria-label': 'Favourite', className: p.favourite ? 'star' : '', textContent: p.favourite ? '★' : '☆', onclick: guard(() => change({ favourite: !p.favourite }, p.favourite ? 'Taken off favourites.' : 'Added to favourites.')) }), el('button', { className: 'main', textContent: 'Copy for AI', onclick: () => copyForAi(p) }), el('button', { textContent: 'Remind me', onclick: () => remind({ person: p, path: `/people/${id}` }, async () => { await extras(); drawHead(); }) }), el('button', { textContent: 'Edit', onclick: editPerson })),
      el('dl', { className: 'facts' }, !p.hidden && !p.is_me && fact('Keep in touch', rhythmPicker(p, keep, keep.people[0]?.every, (every) => save('touch/set', { person: id, every }, every > 0 ? 'Saved. You will see them when it is time.' : 'Saved.'))),
        todo.reminders.length ? fact('Reminders', el('ul', { className: 'todo' }, todo.reminders.map((r) => reminderRow(r, todo.today, async () => { await extras(); drawHead(); }, true)))) : null, fact('Birthday', p.birthday && birthdayText(p.birthday)), fact('How you met', p.met), p.notes.slice(0, 2).map((x) => fact('Note', x.body.length > 240 ? x.body.slice(0, 240) + '...' : x.body)), p.relationships.slice(0, 4).map((x) => fact(x.type, el('a', { href: `/people/${x.other_id}`, textContent: x.name }))),
        fact('Tags', p.tags.length ? p.tags.map((t) => el('a', { className: 'tag', href: `/people?show=all&tag=${encodeURIComponent(t)}`, textContent: t })) : null), fact('Last 90 days', p.recent ? plural(p.recent, 'message, call or email', 'messages, calls and emails') : null)));
    const n = { email: p.emails, message: p.messages, call: p.calls, meeting: p.meetings };
    tabs.replaceChildren(...TABS.filter(([k]) => !(k in n) || n[k]).map(([k, t]) => el('button', { role: 'tab', 'aria-selected': String(k === tab), textContent: t + (n[k] ? ` ${n[k].toLocaleString()}` : ''), onclick: guard(() => open(k)) })));
  }
  function editPerson() {
    const f = { name: el('input', { value: p.name, autocomplete: 'off' }), company: el('input', { value: p.company || '', autocomplete: 'off' }), birthday: el('input', { value: p.birthday || '', placeholder: '2008-03-04, or --03-04 without a year', autocomplete: 'off' }), tags: el('input', { value: p.tags.join(', '), placeholder: 'sailing, school', autocomplete: 'off' }), met: el('textarea', { value: p.met || '' }) };
    const was = Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value]));
    ask(`Edit ${p.name}`, el('form', { onsubmit: guard(async () => { const patch = Object.fromEntries(Object.entries(f).filter(([k, i]) => i.value !== was[k]).map(([k, i]) => [k, i.value])); if (Object.keys(patch).length) await change(patch); else $('dialog').close(); }) },
      el('label', {}, 'Name', f.name), el('label', {}, 'Company or school', f.company), el('label', {}, 'Birthday', f.birthday), el('label', {}, 'Tags, with commas between', f.tags), el('label', {}, 'How you met', f.met), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Save' }))));
  }

  const q = el('input', { type: 'search', placeholder: `Search everything with ${p.name}`, 'aria-label': `Search everything with ${p.name}` }); let asked = 0, wait;
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(guard(async () => { const text = q.value.trim(), n = ++asked; tabs.hidden = !!text; if (!text) return open(tab); const r = await api(`find?person=${id}&q=${encodeURIComponent(text)}`); if (n === asked) body.replaceChildren(...results(r)); }), 220); };
  async function open(k) { tab = k; drawHead(); history.replaceState(null, '', `/people/${id}${k === 'overview' ? '' : `?tab=${k}`}`); if (k === 'details') details(); else if (k === 'message') await chats(); else await feed(k === 'overview' ? '' : k); }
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
      const r = await api(`timeline?id=${id}&offset=${offset}${kind ? `&kind=${kind}` : ''}`);
      if (r.coming.length) list.append(el('h3', { className: 'month', textContent: 'Coming up' }), el('div', { className: 'panel' }, r.coming.map((e) => entry(e))));
      for (const e of r.entries) { const m = fmt({ month: 'long', year: 'numeric' }).format(new Date(e.at)); if (m !== month) { month = m; panel = el('div', { className: 'panel' }); list.append(el('h3', { className: 'month', textContent: m }), panel); } panel.append(entry(e)); }
      offset = r.next; more.replaceChildren(r.next ? el('button', { textContent: 'Show older', onclick: guard(next) }) : ''); more.hidden = !r.next;
      if (!list.children.length) list.append(el('div', { className: 'panel empty', textContent: 'Nothing with them yet. Add an email address or phone number in Details to connect their messages.' }));
    };
    await next();
    const waiting = kind ? [] : (await api(`replies?person=${id}`)).threads;
    body.replaceChildren(waiting.length ? el('div', { className: 'waiting' }, el('h3', { className: 'month', textContent: 'Waiting for your reply' }), waiting.map((w) => waitingRow(w, () => open(tab)))) : '', list, more);
    // Start with the last conversation already open.
    if (!kind && !waiting.length) requestAnimationFrame(() => list.querySelector('.panel .entry[data-kind=message]:first-child > button')?.click());
  }
  function details() {
    const line = (v, ...buttons) => el('div', {}, el('span', { className: 'v' }, v), el('span', { className: 'actions' }, buttons)), act = (t, fn) => el('button', { className: 'plain', textContent: t, onclick: guard(fn) });
    const lines = (rows, empty) => el('div', { className: 'panel lines' }, rows.length ? rows : el('div', { className: 'soft', textContent: empty }));
    const note = el('textarea', { placeholder: 'Write a note', 'aria-label': 'New note' }), address = el('input', { placeholder: 'Email address or phone number', 'aria-label': 'New address or number' }), label = el('input', { placeholder: 'Name, such as Boat', 'aria-label': 'Detail name' }), value = el('input', { placeholder: 'Value', 'aria-label': 'Detail value' });
    const form = (send, ...kids) => el('form', { className: 'addline', onsubmit: guard(send) }, kids, el('button', { textContent: 'Add' }));
    const editNote = (n) => { const t = el('textarea', { value: n.body }); ask('Edit note', el('form', { onsubmit: guard(() => save('people/note', { id: n.id, body: t.value })) }, el('label', {}, 'Note', t), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Save' })))); };
    const move = (i) => choosePerson(`Whose is ${addressText(i.key)}?`, id, (o) => save('people/address', { move: i.id, to: o.id }, `Moved to ${o.name}.`), el('div', { className: 'actions', style: 'justify-content:flex-start;margin-bottom:10px' }, el('button', { textContent: 'Someone new', onclick: guard(() => save('people/address', { move: i.id, to: 'new' }, 'Moved to a new person.')) }), el('button', { textContent: 'Nobody', onclick: guard(() => save('people/address', { move: i.id }, 'Taken off.')) })));
    const relate = () => { const type = el('input', { placeholder: 'Brother, coach, flatmate', required: true }); choosePerson(`Who is connected to ${p.name}?`, id, (o) => { if (!type.value.trim()) { type.focus(); throw new Error('Say how they are connected.'); } return save('people/relate', { person: id, other: o.id, type: type.value }); }, el('label', {}, 'How they are connected', type)); };
    body.replaceChildren(
      el('h2', { style: 'margin-top:0', textContent: 'Notes' }), lines(p.notes.map((n) => line([n.body, el('div', { className: 'small soft', textContent: fullDay(n.created_at) })], act('Edit', () => editNote(n)), act('Remove', () => save('people/note', { id: n.id, body: '' }, 'Note removed.')))), 'No notes yet.'), form(() => save('people/note', { person: id, body: note.value }), note),
      p.met ? [el('h2', { textContent: 'How you met' }), el('p', { className: 'body', textContent: p.met })] : '',
      el('h2', { textContent: 'Addresses and numbers' }), el('p', { className: 'small soft', textContent: 'These decide whose messages and emails show here. If one is wrong, move it.' }), lines(p.identities.map((i) => line([addressText(i.key), i.name && i.name !== p.name ? el('span', { className: 'soft', textContent: `  ${i.name}` }) : ''], act('Move', () => move(i)))), 'None yet.'), form(() => save('people/address', { person: id, value: address.value }), address),
      el('h2', { textContent: 'Your own details' }), lines(p.fields.map((f) => line([el('span', { className: 'soft', textContent: `${f.label}  ` }), f.value], act('Remove', () => save('people/field', { person: id, id: f.id, label: f.label, value: '' }, 'Removed.')))), 'Anything you want to remember that has no place above.'), form(() => save('people/field', { person: id, label: label.value, value: value.value }), label, value),
      el('h2', { textContent: 'Relationships' }), lines(p.relationships.map((r) => line([el('a', { href: `/people/${r.other_id}`, textContent: r.name }), el('span', { className: 'soft', textContent: `  ${r.type}` })], act('Remove', () => save('people/relate', { remove: r.id }, 'Removed.')))), 'None yet.'), el('p', { style: 'margin-top:10px' }, el('button', { textContent: 'Add a relationship', onclick: relate })),
      el('h2', { textContent: 'Your changes' }), lines(p.history.map((h) => line([h.label, el('div', { className: 'small soft', textContent: `${ago(h.at)}${h.undone_at ? ', undone' : ''}` })], h.undone_at ? '' : act('Undo', async () => { await api('undo', { id: h.id }); p = await api(`person?id=${id}`); drawHead(); details(); say('Undone.'); }))), 'You have not changed anything here.'),
      el('h2', { textContent: 'More' }), el('div', { className: 'actions', style: 'justify-content:flex-start' }, el('button', { textContent: 'Merge with someone', onclick: () => choosePerson(`Who else is ${p.name}?`, id, (o) => save('people/merge', { keep: id, other: o.id }, `Merged with ${o.name}.`), el('p', { className: 'soft', textContent: `Their history joins ${p.name}. You can undo it.` })) }), el('button', { textContent: p.hidden ? 'Show in my list' : 'Hide from my list', onclick: guard(() => change({ hidden: !p.hidden }, p.hidden ? 'Back in your list.' : 'Hidden.')) }), el('button', { textContent: p.is_me ? 'This is not me' : 'This is me', onclick: guard(() => change({ is_me: !p.is_me }, p.is_me ? 'Back in your list.' : 'Marked as you.')) })));
  }
  await open(TABS.some(([k]) => k === tab) ? tab : 'overview');
  return [peopleTabs('/people'), el('div', { className: 'people one' }, listPane(), el('section', { className: 'main-pane' }, head, el('div', { className: 'find' }, q), tabs, body), side)];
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
  const all = [...part('People', (r.people || []).map((p) => personRow(p))), ...part('Your notes', r.notes.map((n) => el('a', { className: 'row', href: `/people/${n.person}?tab=details` }, face(n.name), el('span', { className: 'what' }, el('strong', { textContent: n.name }), el('span', { className: 'soft', textContent: n.value })), ''))), ...part(r.hits.length === 50 ? 'Best 50 matches' : plural(r.hits.length, 'match', 'matches'), r.hits.map((h) => el('div', { className: 'entry' }, ...entry(h).childNodes, names(h))))];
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
const remindEmail = (e) => { const id = e.person || location.pathname.match(/^\/people\/(\d+)$/)?.[1]; remind({ title: `Reply to ${e.name ? `${e.name}: ` : ''}${(e.title || 'email').replace(/^((re|fwd?)\s*:\s*)+/i, '')}`, person: id && { id: Number(id), name: e.name || page.querySelector('.who h2')?.textContent || '' }, path: id ? `/people/${id}?tab=email` : '/replies' }); };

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
  const box = el('div');
  const draw = async () => {
    const t = await api('touch'), due = t.people.filter((p) => p.due), last = (p) => (p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : 'Never talked'), named = (n) => t.rhythms.find((r) => r.days === n)?.name;
    const act = async (path, body, message) => { const { id } = await api(path, body); await draw(); say(message, undoing(id, draw)); };
    const set = (p, every) => act('touch/set', { person: p.id, every }, every === null ? `${p.name} is off the board.` : every === 'never' ? `${p.name} will not be suggested.` : `${p.name}: ${named(every).toLowerCase()}.`);
    const later = () => { const d = new Date(); d.setDate(d.getDate() + 7); d.setHours(8, 0, 0, 0); return d.toISOString(); };
    const who = (p, text) => el('a', { className: 'g', href: `/people/${p.id}` }, el('b', { className: 'cut' }, p.name, p.favourite && el('span', { className: 'star', textContent: ' ★', 'aria-label': 'favourite' })), el('span', { className: 'small soft cut', textContent: text }));
    const row = (p, text, ...more) => el('li', { className: 'touchrow' }, face(p.name), who(p, text), el('div', { className: 'actions' }, more));
    const column = ({ days, name }) => {
      const some = t.people.filter((p) => p.every === days), c = el('section', { className: 'panel col' + (some.length ? '' : ' none') }, el('h3', {}, name, el('span', { className: 'soft', textContent: some.length || '' })), some.map((p) => { const one = el('div', { className: 'mini', draggable: true }, who(p, last(p)), p.due && el('span', { className: 'count', textContent: 'Due' }), rhythmPicker(p, t, p.every, (every) => set(p, every))); one.ondragstart = (ev) => ev.dataTransfer.setData('text/plain', `touch:${p.id}`); return one; }));
      c.ondragover = (ev) => { ev.preventDefault(); c.classList.add('over'); }; c.ondragleave = (ev) => { if (!c.contains(ev.relatedTarget)) c.classList.remove('over'); };
      c.ondrop = guard(async (ev) => { c.classList.remove('over'); const p = t.people.find((x) => `touch:${x.id}` === ev.dataTransfer.getData('text/plain')); if (p && p.every !== days) await set(p, days); }); return c;
    };
    const why = { favourite: 'A favourite', quiet: 'You used to talk often', often: 'You talk often' };
    box.replaceChildren(...(due.length ? [el('h2', { textContent: `Due (${due.length})` }), el('ul', { className: 'panel' }, due.map((p) => row(p, `${named(p.every)}. ${last(p)}`, el('button', { textContent: 'Next week', onclick: guard(() => act('touch/snooze', { person: p.id, until: later() }, `${p.name} comes back in a week.`)) }), el('button', { textContent: 'Remind me', onclick: () => remind({ title: `Message ${p.name}`, person: p, path: `/people/${p.id}` }) }))))] : []),
      ...(t.people.length ? [el('h2', { textContent: 'Your board' }), el('div', { className: 'board' }, t.rhythms.map(column))] : []),
      ...(t.suggestions.length ? [el('h2', { textContent: 'Suggestions' }), el('ul', { className: 'panel' }, t.suggestions.map((p) => { const s = rhythmPicker(p, { rhythms: t.rhythms }, p.every); s.querySelector('[value=""]').remove(); s.querySelector('[value=never]').remove(); return row(p, `${why[p.why]}. ${last(p)}`, s, el('button', { className: 'main', textContent: 'Add', onclick: guard(() => set(p, Number(s.value))) }), el('button', { className: 'plain', textContent: 'Not them', onclick: guard(() => set(p, 'never')) })); }))] : []),
      t.people.length + t.suggestions.length ? '' : el('div', { className: 'panel empty', textContent: 'Nobody yet. Open a person and choose how often to keep in touch.' }));
  };
  await draw(); document.title = 'Keep in touch, Life Store';
  return [peopleTabs('/touch'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Keep in touch' }), el('p', { textContent: 'Choose how often. Real messages, calls and emails count by themselves.' }))), box];
}

/* ---------- home ---------- */

/** Drawings are made from our own numbers. Nothing anyone else wrote may go in here. */
const drawing = (markup) => { const t = document.createElement('template'); t.innerHTML = markup; return t.content.firstElementChild; };
const ICON = { reply: 'M10 8V4l-7 7 7 7v-4c5 0 8 1.500 11 5-1-7-5-11-11-11z', cal: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5', ring: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8z', moon: 'M20 14.500A8.500 8.500 0 019.500 4 8.500 8.500 0 1020 14.500z', card: 'M3 6h18v12H3zM3 10h18M7 15h3', wave: 'M4 5h16v11H9l-5 4z', year: 'M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4z', screen: 'M3 5h18v11H3zM9 20h6M12 16v4', sum: 'M5 20V11M12 20V4M19 20v-6' };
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
    const line = (when, title, cls = '', url) => el('li', { className: `li ${cls}` }, el('span', { className: 'when', textContent: when }), el(url ? 'a' : 'span', { className: 'g', textContent: title || 'No title', ...(url && { href: url, target: '_blank', rel: 'noopener noreferrer' }) }));
    plan.replaceChildren(...on.slice(0, more ? 99 : 5).map((e) => line(e.all_day ? 'All day' : e.from < day ? 'Until ' + timeText(e.end_at) : timeText(e.at), e.title, e.all_day ? '' : new Date(e.end_at || e.at) < now ? 'past' : new Date(e.at) <= now ? 'now' : '', /^https:/.test(e.url || '') ? e.url : null)),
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
      card(3, 'c3', 'moon', 'Sleep', s && !s.old ? (s.day === h.today ? 'Last night' : called(s.day)) : null, sleep), card(4, 'c5', 'card', 'Spending', c && c.upto < next(-1) ? `Bank is in up to ${dayText(dateOf(c.upto))}` : 'Two weeks', spending), card(5, 'c4', 'wave', 'Keep in touch', el('a', { className: 'end', href: '/touch', textContent: h.touch_due ? `${h.touch_due} due` : 'Open' }), quiet, born.length ? el('div', { className: 'foot' }, born) : ''),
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

/* ---------- same person? ---------- */

async function matchesPage() {
  const rows = await api('matches'); document.title = 'Same person?, Life Store';
  const side = (id, name, keys) => el('div', {}, el('a', { href: `/people/${id}`, textContent: name }), el('div', { className: 'small soft' }, (keys || []).slice(0, 5).map((k) => el('div', { textContent: addressText(k) }))));
  const list = el('div', {}, rows.slice(0, 50).map((m) => { const box = el('div', { className: 'panel pad', style: 'margin-bottom:12px' }), decide = (same) => guard(async () => { const { id } = await api('matches/decide', { id: m.id, same }); box.remove(); counts(); say(same ? 'Merged.' : 'Kept apart.', guard(async () => { await api('undo', { id }); await route(); say('Undone.'); })); if (!list.children.length) await route(); }); box.append(el('div', { className: 'pair' }, side(m.a_id, m.a_name, m.a_keys), side(m.b_id, m.b_name, m.b_keys)), el('div', { className: 'actions' }, el('button', { textContent: 'Different people', onclick: decide(false) }), el('button', { className: 'main', textContent: 'Same person', onclick: decide(true) }))); return box; }));
  return [peopleTabs('/matches'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Same person?' }), el('p', { className: 'soft', textContent: 'These have the same name but nothing else in common, so check before joining them. The people you talk to most come first.' }))), rows.length ? list : el('div', { className: 'panel empty', textContent: 'Nothing to check.' })];
}

route();
