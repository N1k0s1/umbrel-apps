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
const APPS = { imessage: 'iMessage', whatsapp: 'WhatsApp', instagram: 'Instagram', linkedin: 'LinkedIn', slack: 'Slack', discord: 'Discord', gmail: 'Email', granola: 'Granola', calendar: 'Calendar', calls: 'Phone', messenger: 'Messenger', telegram: 'Telegram' };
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
  for (const a of document.querySelectorAll('[data-nav]')) a.toggleAttribute('aria-current', path.startsWith('/' + a.dataset.nav) || (path === '/' && a.dataset.nav === 'people'));
  try { const show = await (person ? personPage(person[1]) : path === '/matches' ? matchesPage() : path === '/replies' ? repliesPage() : path === '/search' ? searchPage() : peoplePage()); if (mine === turn) { page.replaceChildren(...show); page.focus({ preventScroll: true }); scrollTo(0, 0); counts(); } } catch (e) { if (mine === turn && !$('nav').hidden) page.replaceChildren(el('div', { className: 'empty' }, el('p', { textContent: e.message }), el('a', { href: '/people', textContent: 'Back to people' }))); }
}
function signIn() {
  turn++; $('nav').hidden = true; const pw = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  page.replaceChildren(el('form', { onsubmit: guard(async () => { await api('login', { password: pw.value }); await route(); }) }, el('h1', { textContent: 'Life Store' }), el('p', { className: 'soft', textContent: "The password is on the app's page in umbrelOS." }), el('label', {}, 'Password', pw), el('button', { className: 'main', textContent: 'Sign in' })));
  pw.focus();
}
const setCount = (what, n) => { const c = $(`count-${what}`); c.hidden = !n; c.textContent = n; };
const counts = () => api('counts').then((c) => { for (const k in c) setCount(k, c[k]); }, () => {});

/* ---------- people ---------- */

const personRow = (p, props = {}) => el('a', { className: 'row', href: `/people/${p.id}`, ...props }, face(p.name),
  el('span', { className: 'what' }, el('strong', {}, p.name, p.favourite && el('span', { className: 'star', textContent: ' ★', 'aria-label': 'favourite' })), el('span', { className: 'small soft' }, [p.company, ...(p.tags || []).map((t) => '#' + t)].filter(Boolean).join('  '))),
  el('span', { className: 'right small soft' }, ago(p.last_at), el('br'), p.last_at ? appName(p.last_source) : ''));

async function peoplePage() {
  const saved = { sort: localStorage.sort || 'last', show: 'talked', ...Object.fromEntries(new URLSearchParams(location.search)) };
  const box = el('div'), q = el('input', { type: 'search', placeholder: 'Search names, companies, addresses', 'aria-label': 'Search people', value: saved.q || '' });
  const choose = (label, value, options) => el('select', { 'aria-label': label }, options.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === value })));
  const show = choose('Show', saved.show, [['talked', 'People I talk to'], ['favourites', 'Favourites'], ['all', 'Everyone'], ['hidden', 'Hidden']]);
  const sort = choose('Sort by', saved.sort, [['last', 'Last talked'], ['most', 'Most in 90 days'], ['name', 'Name'], ['added', 'Newest']]), tag = choose('Tag', saved.tag || '', [['', 'Any tag']]);
  let shown = 100, data, asked = 0;
  const draw = () => {
    const rows = data.people.slice(0, shown);
    box.replaceChildren(el('p', { className: 'small soft', textContent: plural(data.people.length, 'person', 'people') }),
      rows.length ? el('div', { className: 'panel' }, rows.map((p) => personRow(p))) : el('div', { className: 'panel empty', textContent: q.value ? 'Nobody matches that.' : show.value === 'talked' ? 'Nobody yet. People appear here once your contacts, messages or email have synced.' : 'Nobody here yet.' }),
      data.people.length > shown ? el('p', { className: 'empty' }, el('button', { textContent: 'Show more', onclick: () => { shown += 200; draw(); } })) : '');
  };
  const load = async () => {
    const n = ++asked, params = new URLSearchParams({ show: show.value, sort: sort.value, ...(q.value.trim() && { q: q.value.trim() }), ...(tag.value && { tag: tag.value }) });
    const got = await api('people?' + params); if (n !== asked) return; data = got; localStorage.sort = sort.value; shown = 100;
    const had = tag.value || saved.tag || ''; tag.replaceChildren(el('option', { value: '', textContent: 'Any tag' }), ...data.tags.map((t) => el('option', { value: t.tag, textContent: `${t.tag} (${t.n})`, selected: t.tag === had }))); draw();
  };
  const changed = guard(async () => { await load(); history.replaceState(null, '', '/people?' + new URLSearchParams({ show: show.value, ...(q.value && { q: q.value }), ...(tag.value && { tag: tag.value }) })); });
  let wait; q.oninput = () => { clearTimeout(wait); wait = setTimeout(changed, 180); }; for (const s of [show, sort, tag]) s.onchange = changed;
  if (saved.tag) tag.append(el('option', { value: saved.tag, textContent: saved.tag, selected: true }));
  await load(); document.title = 'People, Life Store';
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'People' })), el('button', { className: 'main', textContent: 'Add somebody', onclick: addSomebody })), el('div', { className: 'tools' }, q, show, sort, tag), box];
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
  let p = await api(`person?id=${id}`); if (String(p.id) !== id) history.replaceState(null, '', `/people/${p.id}${location.search}`);
  id = p.id; document.title = `${p.name}, Life Store`;
  const head = el('div'), tabs = el('div', { className: 'tabs', role: 'tablist' }), body = el('div', { role: 'tabpanel' }); let tab = new URLSearchParams(location.search).get('tab') || 'overview';
  /** Save, redraw, and offer to undo the change that was just made. */
  const save = async (path, data, message) => { await api(path, data); p = await api(`person?id=${id}`); $('dialog').close(); drawHead(); if (tab === 'details') details(); const last = p.history.find((h) => !h.undone_at); say(message || 'Saved.', last && guard(async () => { await api('undo', { id: last.id }); p = await api(`person?id=${id}`); drawHead(); await open(tab); say('Undone.'); })); };
  const change = (patch, message) => save('people/change', { id, patch }, message);

  function drawHead() {
    const fact = (k, v) => v && el('div', {}, el('dt', { textContent: k }), el('dd', {}, v));
    head.replaceChildren(el('div', { className: 'head' }, face(p.name, true), el('div', { className: 'grow' }, el('h1', { textContent: p.name }), p.company && el('p', { className: 'soft', textContent: p.company }),
      el('dl', { className: 'facts' }, fact('Last in touch', p.last_at ? `${ago(p.last_at)}, ${appName(p.last_source)}` : 'Never'), fact('Birthday', p.birthday && birthdayText(p.birthday)), fact('Last 90 days', p.recent ? p.recent.toLocaleString() : null), p.tags.length ? el('div', {}, p.tags.map((t) => el('a', { className: 'tag', href: `/people?show=all&tag=${encodeURIComponent(t)}`, textContent: t }))) : null), (p.hidden || p.is_me) && el('p', { className: 'soft', textContent: p.is_me ? 'This is you, so it is left out of your list.' : 'Hidden from your list.' })),
    el('div', { className: 'actions' }, el('button', { 'aria-pressed': String(p.favourite), 'aria-label': 'Favourite', className: p.favourite ? 'star' : '', textContent: p.favourite ? '★' : '☆', onclick: guard(() => change({ favourite: !p.favourite }, p.favourite ? 'Taken off favourites.' : 'Added to favourites.')) }), el('button', { textContent: 'Copy for AI', onclick: () => copyForAi(p) }), el('button', { className: 'main', textContent: 'Edit', onclick: editPerson }))));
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
  async function open(k) { tab = k; drawHead(); history.replaceState(null, '', `/people/${id}${k === 'overview' ? '' : `?tab=${k}`}`); if (k === 'details') details(); else await feed(k === 'overview' ? '' : k); }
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
    body.replaceChildren(waiting.length ? el('div', {}, el('h3', { className: 'month', textContent: 'Waiting for your reply' }), el('div', { className: 'panel', style: 'margin-bottom:22px' }, waiting.map((w) => waitingRow(w, () => open(tab))))) : '', list, more);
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
  return [head, el('div', { className: 'find' }, q), tabs, body];
}

/* ---------- entries, shared by every page ---------- */

/** The server marks matches with ** so nothing has to be placed as HTML. */
const marked = (text) => String(text).split('**').map((part, i) => (i % 2 ? el('mark', { textContent: part }) : part));
function entry(e) {
  const holds = ['email', 'message'].includes(e.kind), out = el('div', { className: 'open', hidden: true });
  const title = e.kind === 'message' ? e.count ? `${appName(e.source)}, ${plural(e.count, 'message')}` : e.title || appName(e.source)  : e.title, often = e.repeats && `${e.repeats}${e.count > 1 ? `, ${e.count} so far` : ''}`, first = e.kind === 'message' && e.mine ? 'You: ' : e.kind === 'email' && e.mine ? 'You wrote: ' : '';
  const b = el('button', { 'aria-expanded': 'false', onclick: guard(async () => { if (!out.hidden) { out.hidden = true; b.setAttribute('aria-expanded', 'false'); return; } if (!out.children.length) await (e.kind === 'email' ? showThread(e, out) : e.kind === 'message' ? showChat(e, out) : showItem(e, out)); out.hidden = false; b.setAttribute('aria-expanded', 'true'); out.querySelector('.chat')?.scrollTo(0, 1e6); }) },
    el('span', { className: 'small soft' }, dayText(e.at), el('br'), timeText(e.at)), el('span', {}, el('span', { className: 't' + (e.unread ? ' new' : ''), textContent: title }), often && el('span', { className: 'small soft', textContent: `  ${often}` }), holds || e.snippet ? el('span', { className: 's', textContent: null }, first, marked((e.snippet || '').replace(/\s+/g, ' '))) : ''), el('span', { className: 'right small soft', textContent: { email: e.mine ? 'Sent' : e.unread ? 'Unread' : 'Email', message: e.count ? '' : appName(e.source), call: 'Call', meeting: 'Meeting', event: 'Calendar' }[e.kind] ?? appName(e.kind) }));
  return el('div', { className: 'entry' }, b, out);
}
async function showThread(e, out) {
  const mails = await api(`thread?ref=${e.ref}`);
  out.append(...mails.map((m) => { const text = (m.body || '').trim(), cut = text.search(/^\s*(On .{5,200}wrote:|-{2,}\s*(Original|Forwarded) message|From: .+\n(Sent|Date): )/ms), own = cut > 0 ? text.slice(0, cut).trim() : text; return el('div', { className: 'letter' }, el('div', { className: 'from' }, el('strong', { textContent: m.mine ? 'You' : (m.from || '').replace(/<.*/, '').replace(/"/g, '').trim() || m.from }), el('span', { className: 'small soft', textContent: `${fullDay(m.at)}, ${timeText(m.at)}` })), el('div', { className: 'body', textContent: own }), cut > 0 && el('details', {}, el('summary', { textContent: 'Earlier text' }), el('div', { className: 'body', textContent: text.slice(cut) })), m.attachments?.length ? el('p', { className: 'small soft', textContent: `Attached: ${m.attachments.join(', ')}` }) : ''); }),
    mails.at(-1).url && el('p', { style: 'margin-top:12px' }, el('a', { href: mails.at(-1).url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open in Gmail to reply' })));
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
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Search' })), copy), el('div', { className: 'tools', style: 'grid-template-columns:minmax(0,1fr) auto' }, q, kind), out];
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
  const base = entry({ ...w, kind: 'email', title: w.title, mine: false }), out = base.querySelector('.open'), button = base.querySelector('button'), later = (d) => { const t = new Date(); t.setDate(t.getDate() + d); t.setHours(8, 0, 0, 0); return t.toISOString(); };
  if (w.name) button.querySelector('.t').before(el('span', { className: 'small soft', textContent: w.name }), el('br'));
  const act = (label, path, body, message, cls = '') => el('button', { className: cls, textContent: label, onclick: guard(async () => { const { id } = await api(path, body); await changed(); counts(); say(message, guard(async () => { await api('undo', { id }); await changed(); counts(); say('Undone.'); })); }) });
  const bar = el('div', { className: 'under', style: 'padding:0 16px 14px' }, act('Done', 'replies/mark', { ref: w.ref, what: 'done' }, 'Done. It comes back if they write again.'), act('Tomorrow', 'replies/mark', { ref: w.ref, what: 'snooze', until: later(1) }, 'Back tomorrow at 8am.'), act('Next week', 'replies/mark', { ref: w.ref, what: 'snooze', until: later(7) }, 'Back in a week.'),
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

/* ---------- same person? ---------- */

async function matchesPage() {
  const rows = await api('matches'); document.title = 'Same person?, Life Store';
  const side = (id, name, keys) => el('div', {}, el('a', { href: `/people/${id}`, textContent: name }), el('div', { className: 'small soft' }, (keys || []).slice(0, 5).map((k) => el('div', { textContent: addressText(k) }))));
  const list = el('div', {}, rows.slice(0, 50).map((m) => { const box = el('div', { className: 'panel pad', style: 'margin-bottom:12px' }), decide = (same) => guard(async () => { const { id } = await api('matches/decide', { id: m.id, same }); box.remove(); counts(); say(same ? 'Merged.' : 'Kept apart.', guard(async () => { await api('undo', { id }); await route(); say('Undone.'); })); if (!list.children.length) await route(); }); box.append(el('div', { className: 'pair' }, side(m.a_id, m.a_name, m.a_keys), side(m.b_id, m.b_name, m.b_keys)), el('div', { className: 'actions' }, el('button', { textContent: 'Different people', onclick: decide(false) }), el('button', { className: 'main', textContent: 'Same person', onclick: decide(true) }))); return box; }));
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Same person?' }), el('p', { className: 'soft', textContent: 'These have the same name but nothing else in common, so check before joining them. The people you talk to most come first.' }))), rows.length ? list : el('div', { className: 'panel empty', textContent: 'Nothing to check.' })];
}

route();
