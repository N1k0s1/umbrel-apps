import { api, ago, dateOf, dayFrom, el, face, fmt, guard, hm, icon, isoDay, marked, plural, say, shortDay, timeText } from './core.js';
import { eventDialog, momentDialog } from './events.js';

const DRAFT = 'unsaved:', stored = (key) => { try { return JSON.parse(localStorage.getItem(DRAFT + key)); } catch { return null; } };
export const newPen = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
let live;

/**
 * Saves by itself a moment after typing stops. Until the server has the words, a copy stays in this browser, and it keeps trying.
 * read() gives {body, ...}, write(value) shows one, send(value, rev, pen) saves it, and fresh() asks the server for what it has.
 */
export function keeper({ key, rev, read, write, send, fresh, pen = newPen() }) {
  const words = el('span'), back = el('button', { type: 'button', className: 'plain', textContent: 'Undo', hidden: true }), strip = el('div', { className: 'clash', role: 'status', hidden: true }), node = el('div', { className: 'keep small soft' }, words, back);
  let timer, first = 0, dirty = false, held = false, tries = 0, last = null, going = null;
  const tell = (text, wrong) => { words.textContent = text; words.className = wrong ? 'late' : ''; words.setAttribute('role', wrong ? 'status' : 'none'); };
  const keep = () => { try { localStorage.setItem(DRAFT + key(), JSON.stringify({ rev, pen, value: read() })); } catch { /* full or switched off: the page still has it */ } }, drop = () => forget(key());
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(run, ms); };
  const changed = () => { dirty = true; keep(); first ||= Date.now(); if (!held) { tell(tries ? words.textContent : 'Saving', tries); later(Date.now() - first > 8000 ? 0 : 900); } };
  const swap = (value) => { write(value); changed(); };

  /** It was changed somewhere else too. When one has all of the other there is nothing to ask. */
  function settle(r) {
    const ours = read().body, theirs = r.body; rev = r.rev;
    if (ours.includes(theirs)) { dirty = true; return; }
    if (theirs.includes(ours)) { write(r); drop(); tell('Saved'); return; }
    held = true; tell('');
    const done = (fn) => () => { held = false; strip.hidden = true; fn(); };
    strip.replaceChildren(el('p', { textContent: 'This was also changed somewhere else.' }), el('div', { className: 'under' }, el('button', { type: 'button', className: 'main', textContent: 'Keep both', onclick: done(() => swap({ ...read(), body: `${theirs}\n\n${read().body}` })) }), el('button', { type: 'button', textContent: 'Use the other one', onclick: done(() => { const had = read(); write(r); dirty = false; drop(); tell('Saved'); say('Using the other one.', () => swap(had)); }) })));
    strip.hidden = false;
  }
  function run() {
    clearTimeout(timer);
    return going ||= (async () => {
      while (dirty && !held) {
        dirty = false; first = 0; let r;
        try { r = await send(read(), rev, pen); } catch (e) {
          dirty = true; tries++; tell(e instanceof TypeError ? 'Not saved yet. Your words are kept on this device.' : `Not saved yet. ${e.message}`, true);
          if (node.isConnected) later(Math.min(30_000, 1500 * 2 ** tries)); break;
        }
        tries = 0; if (r.clash) { settle(r); continue; }
        rev = r.rev; if (r.id) { last = r.id; back.hidden = false; }
        if (dirty) keep(); else { drop(); tell('Saved'); }
      }
    })().finally(() => { going = null; });
  }
  back.onclick = guard(async () => { await run(); const had = read(); await api('undo', { id: last }); last = null; back.hidden = true; const now = await fresh(); rev = now.rev; pen = newPen(); write(now); drop(); tell(''); say('Back to how it was before.', () => { say('Your words are back.'); swap(had); }); });
  return live = { node, strip, changed, flush: () => (dirty ? run() : going || Promise.resolve()), resume: (d) => { rev = d.rev; pen = d.pen; write(d.value); changed(); } };
}
/** Words this browser has that the server may not. */
export const draftOf = stored;
export const forget = (key) => localStorage.removeItem(DRAFT + key);
/** Sends what never arrived from other pages, such as after a lost connection. Returns the ones that still need the owner. */
export async function strays(prefix, except, send) {
  const stuck = []; for (const key of Object.keys(localStorage).filter((k) => k.startsWith(DRAFT + prefix) && k !== DRAFT + except)) { const name = key.slice(DRAFT.length), v = stored(name); if (!v?.value) continue; const r = await send(name.slice(prefix.length), v).catch(() => null); if (r && !r.clash) forget(name); else stuck.push(name.slice(prefix.length)); }
  return stuck;
}
export const settled = () => live?.flush();
for (const on of ['online', 'pagehide', 'visibilitychange']) globalThis.addEventListener?.(on, () => { live?.flush(); });

/** Grows with what is in it, also in browsers that cannot do that by themselves. */
export function growing(box) {
  if (CSS.supports('field-sizing', 'content')) return () => {};
  return () => { const y = scrollY; box.style.height = 'auto'; box.style.height = `${box.scrollHeight + 2}px`; scrollTo(0, y); };
}

/** The name being typed after an @, if one is. taken is the names already chosen. */
export function tagging(before, taken) {
  const m = before.match(/(?:^|[\s(])@((?:[\p{L}\p{N}'\u2019.-]+(?: [\p{L}\p{N}'\u2019.-]*){0,2})?)$/u); if (!m || taken.some((as) => m[1].startsWith(as))) return null;
  return { from: m.index + m[0].indexOf('@'), q: m[1] };
}

/** Where a letter in the box is, by laying the same words out beside it. */
function placeOf(box, at) {
  const s = getComputedStyle(box), copy = el('div'), mark = el('span', { textContent: '\u200b' });
  for (const k of ['font', 'letterSpacing', 'padding', 'border', 'lineHeight', 'width', 'boxSizing']) copy.style[k] = s[k];
  Object.assign(copy.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', top: 0, left: 0 });
  copy.append(box.value.slice(0, at), mark); box.parentNode.append(copy); const out = { x: mark.offsetLeft, y: mark.offsetTop + mark.offsetHeight - box.scrollTop }; copy.remove(); return out;
}

/** Offers people while a name is typed after an @. */
function offer(box, tags, day, chosen) {
  const list = el('div', { className: 'panel names', id: 'names', role: 'listbox', 'aria-label': 'People', hidden: true }); let at, on = 0, found = [], n = 0, wait;
  box.setAttribute('aria-autocomplete', 'list'); box.setAttribute('aria-controls', 'names');
  const close = () => { n++; clearTimeout(wait); list.hidden = true; at = null; box.removeAttribute('aria-activedescendant'); };
  const point = (i) => { on = (i + found.length) % found.length; [...list.children].forEach((c, k) => c.setAttribute('aria-selected', String(k === on))); box.setAttribute('aria-activedescendant', `name-${on}`); };
  const pick = (p) => { const end = box.selectionStart, from = at.from; close(); box.focus(); box.setRangeText(`@${p.name} `, from, end, 'end'); tags.push({ id: p.id, as: p.name, name: p.name }); chosen(); };
  const look = () => {
    const now = box.selectionStart === box.selectionEnd && tagging(box.value.slice(0, box.selectionStart), tags.map((t) => t.as)); if (!now) return close();
    if (at && at.from === now.from && at.q === now.q) return; at = now; const mine = ++n; clearTimeout(wait);
    wait = setTimeout(async () => {
      const people = await api(`journal/people?day=${day()}&q=${encodeURIComponent(now.q)}`).catch(() => []); if (mine !== n) return; found = people; if (!found.length) { list.hidden = true; return; }
      list.replaceChildren(...found.map((p, i) => el('button', { type: 'button', id: `name-${i}`, role: 'option', tabIndex: -1, onpointerdown: (ev) => ev.preventDefault(), onclick: () => pick(p) }, face(p.name, false, p.id), el('span', { className: 'g' }, el('strong', { className: 'cut', textContent: p.name }), p.company && el('span', { className: 'small soft cut', textContent: p.company })))));
      list.hidden = false; const { x, y } = placeOf(box, now.from); list.style.top = `${y + 4}px`; list.style.left = `${Math.max(8, Math.min(x, box.offsetWidth - list.offsetWidth - 8))}px`; point(0);
    }, 120);
  };
  box.addEventListener('keydown', (ev) => {
    if (list.hidden || ev.isComposing) return;
    const act = { ArrowDown: () => point(on + 1), ArrowUp: () => point(on - 1), Enter: () => pick(found[on]), Tab: () => pick(found[on]), Escape: () => { list.hidden = true; } }[ev.key]; if (act) { ev.preventDefault(); act(); }
  });
  box.addEventListener('input', look); box.addEventListener('click', look); box.addEventListener('blur', close);
  return { list, close };
}

const money = (n, currency) => new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(n);
const link = (day) => `/journal?day=${day}`;
let step = null;

export async function journalPage() {
  await settled();
  const box = el('textarea', { className: 'words', 'aria-label': 'Journal entry', spellcheck: true }), fit = growing(box), tags = [], chips = el('div', { className: 'chips' }), pad = el('section', { className: 'panel jpad' }), foot = el('div', { className: 'jfoot' });
  const h1 = el('h1'), sub = el('p', { className: 'soft' }), facts = el('section', { className: 'glass jcard', 'aria-label': 'The day' }), past = el('section', { className: 'jpast' }), cal = el('section', { className: 'glass jcard jcal', id: 'jcal', 'aria-label': 'Calendar' }), left = el('div', { className: 'notes panel pad', hidden: true });
  const wanted = new URLSearchParams(location.search).get('day'); let day = /^\d{4}-\d\d-\d\d$/.test(wanted || '') ? wanted : null, today = isoDay(new Date()), shown, k, n = 0;

  const drawTags = () => { const some = tags.filter((t) => box.value.includes('@' + t.as)); chips.replaceChildren(...some.map((t) => (t.name === null ? el('span', { className: 'tag', textContent: t.as }) : el('a', { className: 'tag', href: `/people/${t.id}`, textContent: t.name || t.as })))); };
  const read = () => ({ body: box.value, people: tags.filter((t) => box.value.includes('@' + t.as)).map(({ id, as }) => ({ id, as })) });
  const write = (v) => { box.value = v.body; for (const p of v.people || []) if (!tags.some((t) => t.id === p.id && t.as === p.as)) tags.push(p); drawTags(); fit(); };
  // A list to follow, with who and what the day already had. Nothing is saved until something is typed.
  let wantOutline = new URLSearchParams(location.search).has('outline');
  async function follow() {
    const at = day, [{ outline }, f] = await Promise.all([api('daily'), api(`journal/facts?day=${at}`).catch(() => ({ events: [], people: [] }))]); if (at !== day || box.value.trim()) return;
    const met = f.people.filter((p) => p.name).slice(0, 4), had = f.events.slice(0, 5).map((e) => e.title); for (const p of met) if (!tags.some((t) => t.id === p.id)) tags.push({ id: p.id, as: p.name, name: p.name });
    const first = [had.length && `- On today: ${had.join(', ')}`, met.length && `- Talked to: ${met.map((p) => `@${p.name}`).join(', ')}`].filter(Boolean), lines = [...first, ...outline.map((x) => `- ${x}: `)];
    box.value = lines.join('\n'); guide.hidden = true; drawTags(); fit(); const to = lines.slice(0, first.length + 1).join('\n').length; box.focus(); box.setSelectionRange(to, to);
  }
  const guide = el('button', { type: 'button', textContent: 'Follow the outline', hidden: true, onclick: guard(follow) });
  const typed = () => { guide.hidden = !!box.value.trim(); k.changed(); drawTags(); fit(); mark(); };
  const names = offer(box, tags, () => day, typed); box.oninput = typed;

  // A dot goes on the calendar with the first word.
  const mark = () => cal.querySelector(`[data-day="${day}"]`)?.classList.toggle('has', !!box.value.trim());
  const to = (d) => (ev) => { if (ev?.metaKey || ev?.ctrlKey || ev?.shiftKey) return; ev?.preventDefault(); if (d > today || d === day) return; history.pushState(null, '', d === today ? '/journal' : link(d)); open(d); };
  const prev = el('button', { type: 'button', className: 'arrow', 'aria-label': 'The day before', textContent: '\u2039', onclick: () => to(dayFrom(day, -1))() }), next = el('button', { type: 'button', className: 'arrow', 'aria-label': 'The day after', textContent: '\u203a', onclick: () => to(dayFrom(day, 1))() }), now = el('button', { type: 'button', textContent: 'Today', onclick: () => to(today)() });
  const show = el('button', { type: 'button', className: 'calbtn glass', 'aria-expanded': 'false', 'aria-controls': 'jcal', 'aria-label': 'Calendar and search', onclick: () => { const on = cal.classList.toggle('shown'); show.setAttribute('aria-expanded', String(on)); } }, icon('cal'));

  function heading() {
    const d = dateOf(day), far = day.slice(0, 4) !== today.slice(0, 4); h1.textContent = fmt({ weekday: 'long', day: 'numeric', month: 'long', ...(far && { year: 'numeric' }) }).format(d); document.title = `${day === today ? 'Journal' : shortDay(day)}, Sauron`;
    sub.textContent = ago(d); next.disabled = day >= today; now.disabled = day === today; box.placeholder = `${day === today ? 'What happened today?' : 'What happened?'} Type @ to tag somebody.`;
  }
  async function open(d) {
    const mine = ++n, before = k; day = d || today; heading(); names.close(); cal.classList.remove('shown'); show.setAttribute('aria-expanded', 'false'); pad.setAttribute('aria-busy', 'true'); box.readOnly = true; facts.replaceChildren(el('p', { className: 'soft small', textContent: 'Looking at the day' })); past.replaceChildren(); if (d) calendar(day.slice(0, 7));
    await before?.flush(); if (mine !== n) return;
    let e, off; try { e = await api(`journal${d ? `?day=${d}` : ''}`); } catch (err) { if (mine !== n) return; if (!(err instanceof TypeError)) throw err; off = true; e = { body: '', people: [], rev: '', today, day }; }
    if (mine !== n) return; today = e.today; day = e.day; heading();
    const at = day; k = keeper({ key: () => `journal:${at}`, rev: e.rev, read, write, send: (v, rev, pen) => api('journal', { day: at, ...v, rev, pen }), fresh: () => api(`journal?day=${at}`) });
    // Prompts nobody answered are not worth reading again once the day is over.
    if (day !== today && /^- [^\n]{2,80}:[ \t]*$/m.test(e.body)) { const { outline } = await api('daily').catch(() => ({ outline: [] })); if (mine !== n) return; e.body = e.body.split('\n').filter((l) => !outline.some((x) => l.trim() === `- ${x}:`)).join('\n'); }
    tags.length = 0; write(e); const draft = draftOf(`journal:${day}`); if (draft?.value && draft.value.body !== e.body) k.resume(draft);
    foot.replaceChildren(chips, guide, k.node); guide.hidden = !!box.value.trim() || off; pad.replaceChildren(el('div', { className: 'jbox' }, box, names.list), k.strip, foot); pad.removeAttribute('aria-busy'); box.readOnly = false; fit();
    if (wantOutline && !off && !box.value.trim()) { wantOutline = false; follow().catch((e) => say(e.message)); }
    if (off) { facts.replaceChildren(el('p', { className: 'soft small', textContent: 'Sauron cannot be reached. You can still write, and it will be saved once it is back.' })); return; }
    if (!d || shown !== day.slice(0, 7)) calendar(day.slice(0, 7)); fill(mine);
  }
  const fill = async (mine = n) => {
    const at = day; await Promise.all([api(`journal/facts?day=${at}`).then((f) => { if (mine === n) facts.replaceChildren(...drawFacts(f, at === today, () => fill())); }, (e) => { if (mine === n) facts.replaceChildren(el('p', { className: 'soft small', textContent: e.message })); }), api(`journal/past?day=${at}`).then((p) => { if (mine === n) past.replaceChildren(...drawPast(p, to)); }, () => {})]);
  };

  const q = el('input', { type: 'search', placeholder: 'Search your journal', 'aria-label': 'Search your journal' }), hits = el('div', { className: 'hits' }), grid = el('div'); let asked = 0, wait;
  q.oninput = () => { clearTimeout(wait); const text = q.value.trim(), m = ++asked; if (!text) { hits.replaceChildren(); return; } wait = setTimeout(guard(async () => { const found = await api(`journal/find?q=${encodeURIComponent(text)}`); if (m !== asked) return; hits.replaceChildren(...found.map((x) => el('a', { className: 'hit', href: link(x.day), onclick: to(x.day) }, el('strong', { textContent: fmt({ day: 'numeric', month: 'short', year: 'numeric' }).format(dateOf(x.day)) }), el('span', { className: 'small soft' }, marked(x.snippet)))), found.length ? '' : el('p', { className: 'soft small', textContent: 'Nothing with those words.' })); }), 200); };
  cal.append(grid, q, hits);
  async function calendar(month) {
    shown = month; const draw = (days) => {
      const [y, m] = month.split('-').map(Number), lead = (new Date(y, m - 1, 1).getDay() + 6) % 7, size = new Date(y, m, 0).getDate(), other = (by) => isoDay(new Date(y, m - 1 + by, 1)).slice(0, 7), turn = (by, t, label) => el('button', { type: 'button', className: 'arrow', textContent: t, 'aria-label': label, disabled: by > 0 && month >= today.slice(0, 7), onclick: () => calendar(other(by)) });
      grid.replaceChildren(el('div', { className: 'calhead' }, turn(-1, '\u2039', 'The month before'), el('strong', { textContent: fmt({ month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1)) }), turn(1, '\u203a', 'The month after')),
        el('div', { className: 'cal' }, Array.from({ length: 7 }, (_, i) => el('span', { className: 'small soft', 'aria-hidden': 'true', textContent: fmt({ weekday: 'narrow' }).format(new Date(2024, 0, i + 1)) })), Array.from({ length: lead }, () => el('span')), Array.from({ length: size }, (_, i) => {
          const d = `${month}-${String(i + 1).padStart(2, '0')}`, has = days.includes(d); return d > today ? el('span', { className: 'soft off', textContent: i + 1 }) : el('a', { href: link(d), 'data-day': d, className: (has ? 'has' : '') + (d === today ? ' today' : ''), 'aria-current': d === day ? 'date' : null, 'aria-label': `${shortDay(d)}${has ? ', has an entry' : ''}`, textContent: i + 1, onclick: to(d) });
        })));
    };
    draw([]); const { days } = await api(`journal/month?month=${month}`).catch(() => ({ days: [] })); if (shown === month) { draw(days); if (month === day.slice(0, 7) && box.value.trim()) mark(); }
  }

  const catchUp = async () => {
    const stuck = (await strays('journal:', `journal:${day}`, (d, v) => api('journal', { day: d, ...v.value, rev: v.rev, pen: v.pen })));
    left.hidden = !stuck.length; left.replaceChildren(el('p', {}, 'Not saved yet: ', stuck.flatMap((d, i) => [i ? ', ' : '', el('a', { href: link(d), textContent: shortDay(d), onclick: to(d) })]), '. Open it to finish.'));
  };

  step = (by) => { if (by < 0 || day < today) to(dayFrom(day, by))(); };
  const all = el('div', { className: 'journal' }, pad, el('aside', { className: 'jside' }, cal, facts), past); let from = null;
  all.addEventListener('touchstart', (ev) => { const t = ev.touches[0]; from = ev.touches.length === 1 && t.clientX > 28 && t.clientX < innerWidth - 28 ? { x: t.clientX, y: t.clientY, at: Date.now() } : null; }, { passive: true });
  all.addEventListener('touchend', (ev) => { if (!from || box.selectionStart !== box.selectionEnd) return; const t = ev.changedTouches[0], x = t.clientX - from.x, y = Math.abs(t.clientY - from.y); if (Math.abs(x) > 70 && Math.abs(x) > y * 2.5 && Date.now() - from.at < 700) step(x > 0 ? -1 : 1); }, { passive: true });
  await open(day); catchUp();
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, h1, sub), el('div', { className: 'glass pick' }, prev, now, next), show), left, all];
}
globalThis.document?.addEventListener('keydown', (ev) => {
  if (location.pathname !== '/journal' || ev.defaultPrevented || ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey || document.querySelector('dialog[open]') || ev.target.closest?.('input, textarea, select')) return;
  if (ev.key === 'ArrowLeft') step?.(-1); else if (ev.key === 'ArrowRight') step?.(1);
});

function drawFacts(f, isToday, again) {
  const how = (p) => [p.calls && plural(p.calls, 'call'), p.messages && plural(p.messages, 'message'), p.emails && plural(p.emails, 'email')].filter(Boolean).join(', ');
  const talked = el('ul'), people = (max) => talked.replaceChildren(...f.people.slice(0, max).map((p) => el('li', {}, el('a', { className: 'jrow', href: `/people/${p.id}` }, face(p.name, false, p.id), el('span', { className: 'g' }, el('strong', { className: 'cut', textContent: p.name }), el('span', { className: 'small soft cut', textContent: how(p) }))))), f.people.length > max ? el('li', {}, el('button', { type: 'button', className: 'plain', textContent: `${f.people.length - max} more`, onclick: () => people(99) })) : ''); people(f.people.length > 6 ? 5 : 6);
  const event = (e) => el('li', {}, el('button', { type: 'button', className: 'jrow', onclick: guard(() => (e.kind === 'moment' ? momentDialog({ ...e, id: e.moment }, again) : eventDialog(e.ref, again))) }, el('span', { className: 'when small soft', textContent: e.all_day ? 'All day' : timeText(e.at) }), el('span', { className: 'g' }, el('strong', { textContent: e.title }), e.people.length ? el('span', { className: 'small soft cut', textContent: `With ${e.people.map((p) => p.name).join(', ')}` }) : '')));
  const facts = [f.sleep && ['moon', 'Slept', hm(f.sleep.hours * 60), f.sleep.start && f.sleep.end && `${timeText(f.sleep.start)} to ${timeText(f.sleep.end)}`], f.steps && ['trend', 'Walked', `${f.steps.toLocaleString()} steps`], f.exercise && ['spark', 'Exercised', hm(f.exercise)], f.coding && ['doc', 'Coded', hm(f.coding.minutes), f.coding.projects.join(', ')], f.screen && ['screen', 'On the Mac', hm(f.screen)],
    f.spent && ['coin', 'Spent', money(f.spent.total, f.spent.currency), f.spent.at.slice(0, 3).map((s) => s.who).join(', ')], f.songs && ['wave', 'Played', plural(f.songs.count, 'song'), f.songs.artists.slice(0, 3).join(', ')], f.places.length && ['ring', 'Places', f.places.slice(0, 5).join(', ')], f.photos && ['year', 'Took', plural(f.photos, 'photo')]].filter(Boolean);
  const none = !f.people.length && !f.events.length && !facts.length;
  return [el('h2', { textContent: isToday ? 'Today' : 'The day' }), none ? el('p', { className: 'soft', textContent: isToday ? 'Nothing has come in yet today.' : 'Nothing was collected for this day.' }) : '',
    f.events.length ? el('ul', { className: 'jpart' }, f.events.map(event)) : '', f.people.length ? el('div', { className: 'jpart' }, el('h3', { textContent: 'Talked to' }), talked) : '',
    facts.length ? el('dl', { className: 'jpart jfacts' }, facts.map(([i, name, value, more]) => el('div', {}, el('dt', {}, icon(i), name), el('dd', {}, value, more && el('span', { className: 'small soft', textContent: more }))))) : ''];
}

function drawPast(rows, to) {
  if (!rows.length) return [];
  return [el('h2', { className: 'loose', textContent: 'On this day' }), el('div', { className: 'panel' }, rows.map((r) => {
    const about = [r.people.length && `Talked to ${r.people.join(', ')}`, ...r.events, r.places.length && `At ${r.places.join(', ')}`, r.photos && plural(r.photos, 'photo')].filter(Boolean);
    return el('a', { className: 'jyear', href: link(r.day), onclick: to(r.day) }, el('span', { className: 'jy' }, el('strong', { textContent: r.day.slice(0, 4) }), el('span', { className: 'small soft', textContent: `${plural(r.years, 'year')} ago` })), el('span', { className: 'g' }, r.body.trim() && el('span', { className: 'jbody', textContent: r.body.trim() }), about.length ? el('span', { className: 'small soft jabout', textContent: about.join(' \u00b7 ') }) : ''));
  }))];
}
