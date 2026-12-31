import { go } from './app.js';
import { $, ago, api, ask, cancel, dayText, drawing, el, guard, icon, marked, options, plural, say, toClipboard, undoing } from './core.js';
import { draftOf, forget, growing, keeper, newPen, settled, strays } from './journal.js';

/* ---------- Markdown. The words become a tree of [tag, props, ...inside], and only then page elements, so nothing in a note is ever read as HTML. ---------- */

const SAFE = /^(https?:\/\/\S+|mailto:\S+|\/(?![/\\])[^\s\\]*)$/i, LINK = /\[([^[\]]*)\]\(([^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?: +"[^"]*")?\)/y, BARE = /https?:\/\/[^\s<>]+/iy, LETTER = /[\p{L}\p{N}]/u;
const MARKS = [['***', 'strong', 'em'], ['**', 'strong'], ['__', 'strong'], ['~~', 'del'], ['*', 'em'], ['_', 'em']];

export function inline(s, deep = 0) {
  const out = []; let text = ''; const add = (node) => { if (text) out.push(text); text = ''; out.push(node); };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\\' && /[!-/:-@[-`{-~]/.test(s[i + 1] || '')) { text += s[i + 1]; i += 2; continue; }
    if (c === '`') { const run = s.slice(i).match(/^`+/)[0], end = s.indexOf(run, i + run.length); if (end > 0) { add(['code', {}, s.slice(i + run.length, end).replace(/^ (.+) $/, '$1')]); i = end + run.length; } else { text += run; i += run.length; } continue; }
    if (c === '[') { LINK.lastIndex = i; const m = LINK.exec(s); if (m && SAFE.test(m[2])) { add(['a', { href: m[2] }, ...(m[1] ? inline(m[1], 9) : [m[2]])]); i = LINK.lastIndex; continue; } }
    if ((c === 'h' || c === 'H') && deep < 9 && !LETTER.test(s[i - 1] || '')) { BARE.lastIndex = i; let m = BARE.exec(s)?.[0]; if (m) { m = m.replace(/[.,;:!?'"*]+$/, ''); while (m.endsWith(')') && m.split(')').length > m.split('(').length) m = m.slice(0, -1); add(['a', { href: m }, m]); i += m.length; continue; } }
    const mark = deep < 12 && '*_~'.includes(c) && MARKS.find(([d]) => s.startsWith(d, i)), next = mark && s[i + mark[0].length];
    if (mark && next && next !== c && !/\s/.test(next) && !(mark[0].length === 1 || c === '_' ? LETTER.test(s[i - 1] || '') : false)) {
      const d = mark[0], near = s.slice(i + d.length, i + d.length + 5000); let end = near.indexOf(d);
      while (end >= 0 && (/\s/.test(near[end - 1]) || (d.length === 1 && (near[end + 1] === c || near[end - 1] === c)) || (c === '_' && LETTER.test(near[end + d.length] || '')))) end = near.indexOf(d, end + (d.length === 1 && near[end + 1] === c ? 2 : 1));
      if (end > 0) { const inside = inline(near.slice(0, end), deep + 1); add(mark[2] ? [mark[1], {}, [mark[2], {}, ...inside]] : [mark[1], {}, ...inside]); i += d.length * 2 + end; continue; }
    }
    if ('*_~'.includes(c)) { const run = s.slice(i).match(/^(.)\1*/)[0]; text += run; i += run.length; continue; }
    text += c; i++;
  }
  if (text) out.push(text); return out;
}

const FENCE = /^\s*(```+|~~~+)/, HEAD = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/, RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/, ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:\s+(.*))?$/, QUOTE = /^ {0,3}>\s?/;
const starts = (s) => FENCE.test(s) || HEAD.test(s) || RULE.test(s) || QUOTE.test(s) || /^\s*([-*+]|\d{1,9}[.)])\s+\S/.test(s);
const indent = (s) => s.match(/^\s*/)[0].replaceAll('\t', '    ').length;

export const parse = (text) => blocks(String(text).split(/\r?\n/).map((s, n) => ({ s, n })));

function blocks(lines, deep = 0) {
  const out = [];
  for (let i = 0; i < lines.length;) {
    const { s } = lines[i]; let m;
    if (!s.trim()) { i++; continue; }
    if ((m = s.match(FENCE))) { const code = []; for (i++; i < lines.length && !(lines[i].s.trim().startsWith(m[1]) && !lines[i].s.trim().replace(/^(`+|~+)/, '')); i++) code.push(lines[i].s); i++; out.push(['pre', {}, ['code', {}, code.join('\n')]]); continue; }
    if ((m = s.match(HEAD))) { out.push([`h${Math.min(6, m[1].length + 1)}`, {}, ...inline(m[2])]); i++; continue; }
    if (RULE.test(s)) { out.push(['hr', {}]); i++; continue; }
    if (QUOTE.test(s) && deep < 12) { const inside = []; for (; i < lines.length && QUOTE.test(lines[i].s); i++) inside.push({ s: lines[i].s.replace(QUOTE, ''), n: lines[i].n }); out.push(['blockquote', {}, ...blocks(inside, deep + 1)]); continue; }
    if ((m = s.match(ITEM)) && deep < 12) {
      const at = indent(s), numbers = /\d/.test(m[2]), first = parseInt(m[2], 10), items = [];
      for (; i < lines.length; i++) {
        const l = lines[i], x = l.s.match(ITEM), here = indent(l.s);
        if (!l.s.trim()) { const next = lines.slice(i, i + 50).find((y) => y.s.trim()), z = next?.s.match(ITEM); if (next && (indent(next.s) > at || (z && /\d/.test(z[2]) === numbers && !RULE.test(next.s)))) { items.at(-1).in.push(l); continue; } break; }
        if (here <= at && x && /\d/.test(x[2]) === numbers && !RULE.test(l.s)) items.push({ s: x[3] || '', n: l.n, in: [] }); else if (here > at) items.at(-1).in.push({ s: l.s.replace(/^\s+/, (w) => w.replaceAll('\t', '    ').slice(Math.min(at + 2, here))), n: l.n }); else break;
      }
      out.push([numbers ? 'ol' : 'ul', numbers && first !== 1 ? { start: first } : {}, ...items.map((it) => { const t = it.s.match(/^\[([ xX])\](?:\s+|$)(.*)$/); return ['li', t ? { task: it.n, on: t[1] !== ' ' } : {}, ...inline(t ? t[2] : it.s), ...blocks(it.in, deep + 1)]; })]); continue;
    }
    const p = []; for (; i < lines.length && lines[i].s.trim() && (!p.length || !starts(lines[i].s)); i++) { if (p.length) p.push(['br', {}]); p.push(...inline(lines[i].s.trim())); }
    out.push(['p', {}, ...p]);
  }
  return out;
}

/** The note with the tick box on this line turned over. */
export const tickLine = (body, n) => body.split('\n').map((s, i) => (i === n ? s.replace(/^([\s>]*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])(?=\])/, (_, a, x) => a + (x === ' ' ? 'x' : ' ')) : s)).join('\n');
/** What Enter adds after a line: the next item of its list, '' to end the list, or null when it is not in one. */
export function carryOn(line) { const m = line.match(/^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\[[ xX]\]\s*)?(.*)$/); if (!m) return null; return m[5].trim() ? `\n${m[1]}${/\d/.test(m[2]) ? parseInt(m[2], 10) + 1 + m[2].at(-1) : m[2]}${m[3]}${m[4] ? '[ ] ' : ''}` : ''; }

const number = (v) => { const s = v.replace(/[$\u00a3\u20ac,\s]/g, ''); return s && Number.isFinite(+s) ? +s : null; };
/** Rows by one column, numbers as numbers and empty ones last. by is the column's id, with - in front for the other way round. */
export function sorted(rows, by) {
  if (!by) return rows; const down = by[0] === '-', id = down ? by.slice(1) : by, of = (r) => (r.cells[id] || '').trim();
  return [...rows].sort((x, y) => { const a = of(x), b = of(y); if (!a || !b) return !a - !b; const n = number(a), m = number(b), d = n !== null && m !== null ? n - m : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }); return down ? -d : d; });
}
/** A note or list as a Markdown file. */
export function asMarkdown(n) {
  const cell = (v) => String(v || '').replaceAll('|', '\\|').replace(/\s+/g, ' '), row = (cells) => `| ${cells.join(' | ')} |`;
  const body = n.kind === 'list' ? [row(n.columns.map((c) => cell(c.name))), row(n.columns.map(() => '---')), ...sorted(n.rows, n.sort).map((r) => row(n.columns.map((c) => cell(r.cells[c.id]))))].join('\n') : n.body.trim();
  return `${n.title ? `# ${n.title}\n\n` : ''}${body}\n`;
}

/* ---------- The page ---------- */

function build(node, tick) {
  if (typeof node === 'string') return node;
  const [tag, { task, on, ...props }, ...kids] = node, inside = kids.map((k) => build(k, tick));
  if (tag === 'a') return el('a', { ...props, ...(props.href[0] !== '/' ? { target: '_blank', rel: 'noopener noreferrer' } : props.href.startsWith('/settings') && { 'data-full': '' }) }, inside);
  if (task === undefined) return el(tag, props, inside);
  const name = (n) => (typeof n === 'string' ? n : ['ul', 'ol'].includes(n[0]) ? '' : n.slice(2).map(name).join('')); return el('li', { className: 'task' + (on ? ' done' : '') }, el('button', { type: 'button', className: 'tick', role: 'checkbox', 'aria-checked': String(on), 'aria-label': kids.map(name).join('').trim() || 'Tick box', disabled: !tick, onclick: () => tick(task) }), el('div', { className: 'g' }, inside));
}

const SHAPE = { folder: 'M3 6h6l2 2.500h10V19H3z', list: 'M4 6h16v12H4zM4 10h16M10 10v8', trash: 'M5 7h14M10 4h4M7 7l1 13h8l1-13', all: 'M5 4h14v11l-5 5H5zM14 20v-5h5' }, shape = (k) => drawing(`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${SHAPE[k]}"/></svg>`);
const noteAt = (id) => `/knowledge?note=${id}`, folderAt = (id) => (id ? `/knowledge?folder=${id}` : '/knowledge');
const fileOf = (n) => { const a = el('a', { href: URL.createObjectURL(new Blob([asMarkdown(n)], { type: 'text/markdown' })), download: `${(n.title || 'Note').replace(/[/\\:*?"<>|]+/g, ' ').trim().slice(0, 100) || 'Note'}.md` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };

export async function knowledgePage() {
  await settled();
  const p = new URLSearchParams(location.search), id = /^\d+$/.test(p.get('note') || '') && p.get('note'), fresh = p.has('new'), trash = p.get('folder') === 'deleted', ref = /^\d+$/.test(p.get('apple') || '') && p.get('apple'), theirs = !!ref || p.get('folder') === 'apple';
  const [k, n] = await Promise.all([api(`knowledge${trash ? '?show=deleted' : ''}`), id && api(`knowledge/note?id=${id}`)]);
  const at = theirs ? 'apple' : n ? (n.deleted_at ? 'deleted' : n.folder) : trash ? 'deleted' : Number(p.get('folder')) || null, folder = k.folders.find((f) => f.id === at);
  const places = () => el('nav', { className: 'places', 'aria-label': 'Folders' }, [[null, 'all', 'All notes', 0], ...(k.apple ? [['apple', 'all', 'Apple Notes', k.apple]] : []), ...k.folders.map((f) => [f.id, 'folder', f.name, f.notes]), ...(k.deleted ? [['deleted', 'trash', 'Recently deleted', k.deleted]] : [])].map(([f, i, name, count]) => el('a', { href: folderAt(f), 'aria-current': f === at ? 'page' : null }, shape(i), el('span', { className: 'cut', textContent: name }), count ? el('span', { className: 'small soft', textContent: count }) : '')), el('button', { type: 'button', className: 'plain', textContent: 'New folder', onclick: () => folderDialog() }));
  const drawer = el('button', { type: 'button', className: 'onscene drawerbtn', onclick: () => {
    const d = el('dialog', { className: 'drawer', 'aria-label': 'Folders', onclick: (ev) => { if (ev.target === d || ev.target.closest('button, a')) d.close(); }, onclose: () => d.remove() }, places(), el('button', { type: 'button', textContent: 'Close' })); $('page').append(d); d.showModal();
  } }, shape('folder'), 'Folders');
  const frame = (...kids) => el('div', { className: 'know' }, el('aside', { className: 'glass' }, places()), el('div', { className: 'kmain' }, kids));
  if (ref) return [el('h1', { className: 'unseen', textContent: 'Apple Note' }), frame(el('div', { className: 'kback' }, el('a', { className: 'button onscene', href: folderAt('apple'), textContent: '\u2039 Apple Notes' }), drawer), await appleView(ref))];
  if (n || fresh) {
    document.title = `${n?.title || (n ? 'Note' : 'New note')}, Sauron`;
    const back = el('div', { className: 'kback' }, el('a', { className: 'button onscene', href: folderAt(at), textContent: `\u2039 ${folder?.name || (at === 'deleted' ? 'Recently deleted' : 'All notes')}` }), drawer);
    return [el('h1', { className: 'unseen', textContent: n?.kind === 'list' ? 'List' : 'Note' }), frame(back, n?.kind === 'list' ? listView(n, k) : noteView(n || { id: null, kind: 'note', title: '', body: '', rev: '', folder: folder?.id ?? null, pinned: false }, k))];
  }

  const heading = theirs ? 'Apple Notes' : folder?.name || (trash ? 'Recently deleted' : 'Notes'); document.title = `${heading}, Sauron`;
  // What is in Apple Notes sits among the rest, newest first. One already copied in shows once, as the copy.
  const apples = async (text) => (k.apple && !trash && !folder ? (await api(`knowledge/apple?q=${encodeURIComponent(text)}`)).notes.filter((a) => theirs || !a.copied).map((a) => ({ ...a, apple: true, updated_at: a.at, start: a.start || '' })) : []), blend = (mine, others) => (theirs ? others : [...mine.filter((x) => x.pinned), ...[...mine.filter((x) => !x.pinned), ...others].sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0))]);
  const out = el('div'), q = el('input', { type: 'search', placeholder: 'Search notes and lists', 'aria-label': 'Search notes and lists' }), again = () => go(location.pathname + location.search, true); let asked = 0, wait;
  const row = (x) => el(trash ? 'div' : 'a', { className: 'row krow', ...(!trash && { href: x.apple ? `/knowledge?apple=${x.ref}` : noteAt(x.id) }) }, el('span', { className: 'dot' }, shape(x.kind === 'list' ? 'list' : 'all')),
    el('span', { className: 'what' }, el('strong', {}, trash ? el('a', { href: noteAt(x.id), textContent: x.title || 'No title' }) : x.title || 'No title', x.pinned && !trash ? el('span', { className: 'star', textContent: ' \u2605', 'aria-label': 'pinned' }) : ''), el('span', { className: 'small soft cut' }, x.snippet ? marked(x.snippet.replace(/[#`>|]+|\[[ xX]\]|(^|\s)[-+](?=\s)/g, ' ').replace(/\s+/g, ' ')) : x.kind === 'list' ? plural(x.rows, 'row') : plainStart(x))),
    trash ? el('button', { type: 'button', textContent: 'Put back', onclick: guard(async () => { const { id: change } = await api('knowledge/restore', { id: x.id }); await again(); say('Put back.', undoing(change, again)); }) }) : el('span', { className: 'right small soft', textContent: [x.apple && !theirs && 'Apple Notes', x.updated_at && dayText(x.updated_at)].filter(Boolean).join(', ') }));
  const draw = (notes, searching) => out.replaceChildren(el('div', { className: 'panel' }, notes.map(row), notes.length ? '' : el('div', { className: 'empty' }, el('p', { textContent: searching ? 'Nothing with those words.' : trash ? 'Nothing has been deleted.' : folder ? 'Nothing in this folder yet.' : 'Anything worth keeping can go here: how things work, plans, packing lists.' }), '')));
  const here = blend(k.notes.filter((x) => trash || !folder || x.folder === folder.id), await apples('')); draw(here);
  q.oninput = () => { clearTimeout(wait); const text = q.value.trim(), m = ++asked; if (!text) return draw(here); wait = setTimeout(guard(async () => { const [{ notes }, others] = await Promise.all([api(`knowledge?q=${encodeURIComponent(text)}`), apples(text)]); if (m === asked) draw(theirs ? others : [...notes, ...others], true); }), 180); };
  const left = el('div', { className: 'notes panel pad', hidden: true });
  strays('note:', '', (key, v) => { const { uid, ...value } = v.value; return api('knowledge/save', { ...(key === 'new' ? { uid } : { id: Number(key) }), ...value, rev: v.rev, pen: v.pen }); }).then((stuck) => { left.hidden = !stuck.length; left.replaceChildren(el('p', {}, 'Not saved yet: ', stuck.flatMap((key, i) => [i ? ', ' : '', el('a', { href: key === 'new' ? '/knowledge?new=1' : noteAt(key), textContent: draftOf(`note:${key}`)?.value.title || 'a note' })]), '. Open it to finish.')); });
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: heading }), el('p', { textContent: trash ? 'Nothing here is removed for good.' : theirs ? 'From Apple Notes on your Mac. Change them there. Locked ones are left out.' : 'Not for passwords. Your assistant can read everything here.' })),
    folder ? [el('button', { type: 'button', className: 'onscene', textContent: 'Rename', onclick: () => folderDialog(folder) }), el('button', { type: 'button', className: 'onscene', textContent: 'Remove', onclick: guard(async () => { const { id: change } = await api('knowledge/folder', { id: folder.id, remove: true }); await go('/knowledge'); say('Folder removed. What was in it is under All notes.', undoing(change, () => go(folderAt(folder.id)))); }) })] : ''),
  left, frame(el('div', { className: 'ktools' }, drawer, trash ? '' : theirs ? [q] : [q, folder && k.apple ? el('button', { type: 'button', className: 'onscene', textContent: 'Apple Note', 'aria-label': 'Copy in an Apple Note', onclick: () => appleDialog(folder.id) }) : '', el('button', { type: 'button', className: 'onscene', textContent: 'New list', onclick: () => listDialog(folder?.id ?? null) }), el('a', { className: 'button main', href: `/knowledge?new=1${folder ? `&folder=${folder.id}` : ''}`, textContent: 'New note' })]), out)];
}

/** One note from Apple Notes, to read. Making a copy is how it is changed here. */
async function appleView(ref) {
  const a = await api(`knowledge/apple/note?ref=${ref}`); document.title = `${a.title}, Sauron`;
  return el('div', { className: 'panel pad' }, el('h2', { className: 'atitle', textContent: a.title }), el('p', { className: 'small soft', textContent: ['Apple Notes', a.folder, a.at && dayText(a.at)].filter(Boolean).join(' \u00b7 ') }), el('div', { className: 'atext', textContent: a.body || 'Nothing but the title.' }),
    el('div', { className: 'actions' }, a.copied ? el('a', { className: 'button', href: noteAt(a.copied), textContent: 'Open your copy' }) : el('button', { type: 'button', textContent: 'Make a copy to change here', onclick: guard(async () => { const { key, id } = await api('knowledge/apple', { ref: a.ref, folder: null }); await go(noteAt(key)); say('Copied. The one in Apple Notes stays as it is.', undoing(id, () => go(`/knowledge?apple=${ref}`))); }) })));
}

/** The first words of a note without its Markdown, leaving out the line that stands in for a title. */
const plainStart = (x) => (x.start || '').replace(/^[\s#]+/, '').replace(x.title, '').replace(/[*_`#>|~]+|\[[ xX]\]|^\s*[-+]\s/gm, '').replace(/\]\([^)]*\)|\[/g, '').replace(/\s+/g, ' ').trim();

function folderDialog(f) {
  const name = el('input', { value: f?.name || '', required: true, maxLength: 80, autocomplete: 'off', placeholder: 'Sailing' });
  ask(f ? 'Rename folder' : 'New folder', el('form', { onsubmit: guard(async () => { const { key, id } = await api('knowledge/folder', { id: f?.id, name: name.value }), again = () => go(f ? folderAt(key) : '/knowledge'); await go(folderAt(key)); say(f ? 'Renamed.' : 'Folder added.', undoing(id, again)); }) }, el('label', {}, 'Name', name), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: f ? 'Save' : 'Add' })))); name.focus();
}

/** Names for columns, one box each, with an empty one always at the end. */
function columnBoxes(start) {
  const node = el('div', { className: 'colboxes' }), list = start.map((c) => ({ ...c }));
  const draw = () => node.replaceChildren(...[...list, {}].map((c, i) => { const last = i === list.length, box = el('input', { value: c.name || '', maxLength: 80, autocomplete: 'off', 'aria-label': last ? 'Another column' : `Column ${i + 1}`, placeholder: last ? 'Another column' : '' }); box.oninput = () => { if (last && box.value.trim()) { list.push({ name: box.value }); draw(); const b = node.querySelectorAll('input')[i]; b.focus(); b.setSelectionRange(b.value.length, b.value.length); } else if (!last) c.name = box.value; };
    return el('div', {}, box, last ? '' : [el('button', { type: 'button', className: 'x', textContent: '\u2191', 'aria-label': `Move ${c.name || 'this column'} earlier`, disabled: !i, onclick: () => { list.splice(i - 1, 0, ...list.splice(i, 1)); draw(); } }), el('button', { type: 'button', className: 'x', textContent: '\u00d7', 'aria-label': `Take out ${c.name || 'this column'}`, disabled: list.length < 2, onclick: () => { list.splice(i, 1); draw(); } })]); }));
  draw(); return { node, value: () => list.filter((c) => c.name?.trim()) };
}
function listDialog(folder) {
  const title = el('input', { required: true, maxLength: 300, autocomplete: 'off', placeholder: 'Packing for the trip' }), cols = columnBoxes([{ name: 'Item' }, { name: 'Notes' }]);
  ask('New list', el('form', { onsubmit: guard(async () => { const { key, id } = await api('knowledge/list', { title: title.value, columns: cols.value(), folder }); await go(noteAt(key)); say('List added.', undoing(id, () => go('/knowledge'))); }) }, el('label', {}, 'Name', title), el('div', { className: 'field' }, el('span', { className: 'flabel', textContent: 'Columns' }), cols.node), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Add' })))); title.focus();
}
function appleDialog(folder) {
  const q = el('input', { type: 'search', placeholder: 'Search Apple Notes', 'aria-label': 'Search Apple Notes' }), out = el('div', { className: 'panel' }, el('p', { className: 'empty', textContent: 'Looking' })); let n = 0, wait;
  const find = guard(async () => { const m = ++n, { notes } = await api(`knowledge/apple?q=${encodeURIComponent(q.value.trim())}`); if (m !== n) return; out.replaceChildren(...notes.map((a) => el('button', { type: 'button', className: 'row', onclick: guard(async () => { const { key, id } = await api('knowledge/apple', { ref: a.ref, folder }); await go(noteAt(key)); say('Copied in. The one in Apple Notes stays as it is.', undoing(id, () => go('/knowledge'))); }) }, el('span', { className: 'dot' }, shape('all')), el('span', { className: 'what' }, el('strong', { textContent: a.title }), el('span', { className: 'small soft cut', textContent: a.copied ? 'Copied in already' : (a.start || '').replace(a.title, '').trim() })), el('span', { className: 'small soft', textContent: a.at ? dayText(a.at) : '' }))), notes.length ? '' : el('p', { className: 'empty', textContent: 'No Apple Notes with those words.' })); });
  q.oninput = () => { clearTimeout(wait); wait = setTimeout(find, 180); }; ask('Copy in an Apple Note', q, out, el('div', { className: 'actions' }, cancel())); find(); q.focus();
}

/** What every note and list can do. n is kept up to date by the page it is on. */
function tools(n, k, ready) {
  const change = async (patch, text) => { await ready(); const { id } = await api('knowledge/change', { id: n.id, ...patch }); return say(text, undoing(id, () => go(noteAt(n.id)))); };
  const pin = el('button', { type: 'button', className: 'pin', 'aria-pressed': String(n.pinned), textContent: n.pinned ? '\u2605 Pinned' : '\u2606 Pin', onclick: guard(async () => { await change({ pinned: !n.pinned }, n.pinned ? 'Unpinned.' : 'Pinned to the top.'); n.pinned = !n.pinned; pin.textContent = n.pinned ? '\u2605 Pinned' : '\u2606 Pin'; pin.setAttribute('aria-pressed', String(n.pinned)); }) });
  const where = k.folders.length ? el('select', { 'aria-label': 'Folder', onchange: guard(async () => { const to = Number(where.value) || null; try { await change({ folder: to }, to ? `Moved to ${k.folders.find((f) => f.id === to).name}.` : 'Taken out of its folder.'); n.folder = to; } catch (e) { where.value = n.folder || ''; throw e; } }) }, options([['', 'No folder'], ...k.folders.map((f) => [f.id, f.name])], n.folder || '')) : '';
  return el('div', { className: 'ktool' }, pin, where, el('button', { type: 'button', textContent: 'Copy', onclick: guard(async () => { await toClipboard(asMarkdown(n)); say('Copied as Markdown.'); }) }), el('button', { type: 'button', textContent: 'Download', onclick: () => fileOf(n) }),
    el('button', { type: 'button', className: 'danger', textContent: 'Delete', onclick: guard(async () => { await ready(); const { id } = await api('knowledge/remove', { id: n.id }), back = folderAt(n.folder); await go(back); say('Deleted.', undoing(id, () => go(noteAt(n.id)))); }) }));
}
const putBack = (n) => el('div', { className: 'clash' }, el('p', { textContent: `Deleted ${ago(n.deleted_at).toLowerCase()}.` }), el('div', { className: 'under' }, el('button', { type: 'button', className: 'main', textContent: 'Put back', onclick: guard(async () => { const { id } = await api('knowledge/restore', { id: n.id }), again = () => go(noteAt(n.id), true); await again(); say('Put back.', undoing(id, again)); }) })));

function noteView(n, k) {
  const title = el('input', { className: 'ktitle', value: n.title, placeholder: 'Title', 'aria-label': 'Title', maxLength: 300, autocomplete: 'off' }), box = el('textarea', { className: 'words', value: n.body, 'aria-label': 'Note', spellcheck: true, placeholder: 'Write here. # starts a heading, - a list, and - [ ] a tick box.' }), read = el('div', { className: 'md' }), fit = growing(box), bar = el('div'), dead = !!n.deleted_at;
  let uid = newPen(), reading = !!n.body.trim();
  const words = () => { n.title = title.value.trim(); n.body = box.value; };
  const show = () => { read.replaceChildren(...(box.value.trim() ? parse(box.value).map((x) => build(x, dead ? null : (line) => { box.value = tickLine(box.value, line); typed(); show(); read.querySelectorAll('.tick')[[...box.value.split('\n').slice(0, line + 1).filter((s) => /^[\s>]*(?:[-*+]|\d{1,9}[.)])\s+\[[ xX]\]/.test(s))].length - 1]?.focus(); })) : [el('p', { className: 'soft', textContent: 'Nothing written yet.' })])); };
  const pick = el('div', { className: 'seg', role: 'group', 'aria-label': 'View' }), mode = (on, focus) => { reading = on; pick.replaceChildren(...[[true, 'Read'], [false, 'Write']].map(([v, t]) => el('button', { type: 'button', textContent: t, 'aria-pressed': String(v === on), onclick: () => mode(v, true) }))); read.hidden = !on; box.hidden = on; if (on) show(); else { fit(); if (focus) box.focus(); } };
  const draw = () => bar.replaceChildren(n.id && !dead ? tools(n, k, () => keep.flush()) : '');
  const keep = keeper({
    key: () => `note:${n.id || 'new'}`, rev: n.rev, read: () => ({ title: title.value, body: box.value, ...(!n.id && { uid, folder: n.folder }) }),
    write: (v) => { if (v.title !== undefined) title.value = v.title; if (v.uid) uid = v.uid; box.value = v.body; words(); if (reading) show(); else fit(); },
    send: async (v, rev, pen) => { const r = await api('knowledge/save', { ...(n.id ? { id: n.id } : { uid, folder: n.folder }), title: v.title, body: v.body, rev, pen }); if (!n.id && r.key) { forget('note:new'); n.id = r.key; if (title.isConnected) history.replaceState(null, '', noteAt(n.id)); draw(); } return r.made ? { ...r, id: null } : r; },
    fresh: () => api(`knowledge/note?id=${n.id}`),
  });
  const typed = () => { words(); keep.changed(); fit(); }; title.oninput = box.oninput = typed;
  title.onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); mode(false, true); } };
  box.onkeydown = (ev) => { if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing || box.selectionStart !== box.selectionEnd) return; const at = box.selectionStart, from = box.value.lastIndexOf('\n', at - 1) + 1, line = box.value.slice(from, at), more = carryOn(line); if (more === null) return; ev.preventDefault(); if (more) box.setRangeText(more, at, at, 'end'); else box.setRangeText('', from, at, 'end'); typed(); };
  title.readOnly = dead; mode(reading || dead); draw();
  const draft = !dead && draftOf(`note:${n.id || 'new'}`); if (draft?.value && (draft.value.body !== n.body || draft.value.title !== n.title)) { keep.resume(draft); mode(false); }
  if (!n.id) requestAnimationFrame(() => title.focus()); requestAnimationFrame(fit);
  return el('section', { className: 'panel knote' }, dead ? putBack(n) : '', el('div', { className: 'ktop' }, title, dead ? '' : pick), box, read, keep.strip, dead ? '' : el('div', { className: 'jfoot' }, bar, keep.node));
}

function listView(n, k) {
  const dead = !!n.deleted_at, title = el('input', { className: 'ktitle', value: n.title, 'aria-label': 'Name of the list', maxLength: 300, required: true, readOnly: dead }), table = el('table', { className: 'ktable' }), words = el('span'), back = el('button', { type: 'button', className: 'plain', textContent: 'Undo', hidden: true }), key = `list:${n.id}`;
  const again = async () => { Object.assign(n, await api(`knowledge/note?id=${n.id}`)); title.value = n.title; draw(); }, tell = (t, id) => { words.textContent = t; words.className = id === null ? 'late' : ''; if (id) { back.hidden = false; back.onclick = guard(async () => { await push(); await api('undo', { id }); back.hidden = true; await again(); tell('Undone.'); }); } };
  // Boxes that have been left but have not reached the server yet, by row. A copy stays in this browser.
  const waiting = new Map(Object.entries(draftOf(key)?.cells || {})); let going, timer;
  const store = () => { try { if (waiting.size) localStorage.setItem(`unsaved:${key}`, JSON.stringify({ cells: Object.fromEntries(waiting) })); else forget(key); } catch { /* the page still has them */ } };
  const push = () => going ||= (async () => {
    clearTimeout(timer);
    while (waiting.size) {
      const [row, cells] = waiting.entries().next().value;
      try { const { id } = await api('knowledge/row', { id: Number(row), cells }); if (waiting.get(row) === cells) waiting.delete(row); tell('Saved', id); } catch (e) {
        if (!(e instanceof TypeError)) { waiting.delete(row); store(); say(e.message); continue; }
        tell('Not saved yet. Your words are kept on this device.', null); if (table.isConnected) timer = setTimeout(push, 5000); break;
      } store();
    }
  })().finally(() => { going = null; });
  const cellBox = (c, value, props) => { const box = el('textarea', { rows: 1, value, 'aria-label': c.name, maxLength: 5000, readOnly: dead, ...props }), fit = growing(box); box.addEventListener('input', fit); requestAnimationFrame(fit); return box; };
  const line = (r) => el('tr', {}, n.columns.map((c) => { const box = cellBox(c, r.cells[c.id] || '', { onchange: () => { r.cells[c.id] = box.value.trim(); waiting.set(String(r.id), { ...waiting.get(String(r.id)), [c.id]: box.value }); store(); tell('Saving'); push(); }, onkeydown: (ev) => { if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return; ev.preventDefault(); const next = box.closest('tr').nextElementSibling || table.querySelector('tfoot tr'); next?.querySelectorAll('textarea')[n.columns.indexOf(c)]?.focus(); } }); return el('td', { 'data-label': c.name }, box); }),
    dead ? '' : el('td', { className: 'kx' }, el('button', { type: 'button', className: 'x', textContent: '\u00d7', 'aria-label': `Take out ${r.cells[n.columns[0].id] || 'this row'}`, onclick: guard(async () => { await push(); const { id } = await api('knowledge/row', { id: r.id, remove: true }); await again(); say('Row removed.', undoing(id, again)); }) })));
  function draw() {
    const down = n.sort?.[0] === '-', by = n.sort?.replace(/^-/, ''), add = {}, first = n.columns[0].id;
    const save = guard(async () => { const cells = Object.fromEntries(n.columns.map((c) => [c.id, add[c.id].value])); if (!Object.values(cells).some((v) => v.trim())) return add[first].focus(); const { key: id, id: change } = await api('knowledge/row', { list: n.id, cells }); n.rows.push({ id, cells }); draw(); tell('Added', change); table.querySelector('tfoot textarea').focus(); });
    table.replaceChildren(el('thead', {}, el('tr', {}, n.columns.map((c) => el('th', { scope: 'col', 'aria-sort': c.id === by ? (down ? 'descending' : 'ascending') : 'none' }, el('button', { type: 'button', disabled: dead, title: `Sort by ${c.name}`, onclick: guard(async () => { const sort = c.id !== by ? c.id : down ? null : `-${c.id}`; n.sort = sort; draw(); await api('knowledge/change', { id: n.id, sort }); }) }, c.name, el('span', { 'aria-hidden': 'true', textContent: c.id === by ? (down ? ' \u2193' : ' \u2191') : '' })))), dead ? '' : el('th', { className: 'kx' }))),
      el('tbody', {}, sorted(n.rows, n.sort).map(line)), dead ? '' : el('tfoot', {}, el('tr', {}, n.columns.map((c) => { add[c.id] = cellBox(c, '', { placeholder: c.id === first ? 'Add a row' : '', 'aria-label': `New row, ${c.name}`, onkeydown: (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); save(); } } }); return el('td', { 'data-label': c.name }, add[c.id]); }), el('td', { className: 'kx' }, el('button', { type: 'button', textContent: 'Add', 'aria-label': 'Add this row', onclick: save })))));
  }
  title.onchange = guard(async () => { const { id } = await api('knowledge/change', { id: n.id, title: title.value }); n.title = title.value.trim(); tell('Saved', id); });
  const columns = () => { const cols = columnBoxes(n.columns); ask('Columns', el('form', { onsubmit: guard(async () => { await push(); const { id } = await api('knowledge/change', { id: n.id, columns: cols.value() }); $('dialog').close(); await again(); say('Columns saved.', undoing(id, again)); }) }, el('p', { className: 'small soft', textContent: 'Taking a column out hides what is in it. Undo brings it back.' }), cols.node, el('div', { className: 'actions', style: 'margin-top:14px' }, cancel(), el('button', { className: 'main', textContent: 'Save' })))); };
  for (const r of n.rows) Object.assign(r.cells, waiting.get(String(r.id))); draw(); if (waiting.size && !dead) push();
  return el('section', { className: 'panel knote' }, dead ? putBack(n) : '', el('div', { className: 'ktop' }, title, dead ? '' : el('button', { type: 'button', textContent: 'Columns', onclick: columns })), el('div', { className: 'kscroll' }, table), dead ? '' : el('div', { className: 'jfoot' }, tools(n, k, push), el('div', { className: 'keep small soft' }, words, back)));
}
