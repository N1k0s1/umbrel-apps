import { $, ago, api, ask, cancel, dateOf, el, face, faceOf, guard, loadFaces, plural, say, undoing } from './core.js';
import { peopleTabs } from './people.js';

const shot = (of, big) => el('span', { className: 'shot' + (big ? ' big' : '') }, el('img', { src: `/api/face?of=${of}`, alt: '', loading: big ? 'eager' : 'lazy', decoding: 'async' }));
export const seenIn = (g) => `${plural(g.photos, 'photo')}${g.last ? `, last ${ago(dateOf(g.last)).toLowerCase()}` : ''}`;

/* ---------- a picture chosen by hand ---------- */

const EDGE = 512, base64 = (blob) => new Promise((yes, no) => { const r = new FileReader(); r.onload = () => yes(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error('That picture could not be read.')); r.readAsDataURL(blob); });

/** Drag and zoom until the face fills the circle. Only the square around it is sent, never the whole picture. */
async function cropDialog(p, file, then) {
  let pic; try { pic = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('This browser cannot open that picture. Try a JPEG or PNG.'); }
  const c = el('canvas', { width: EDGE, height: EDGE, tabIndex: 0, role: 'img', 'aria-label': 'The picture. Drag it, or use the arrow keys, to centre the face.' }), zoom = el('input', { type: 'range', min: 1, max: 6, step: 0.02, value: 1, 'aria-label': 'Zoom' }), x = c.getContext('2d');
  const least = EDGE / Math.min(pic.width, pic.height), at = { x: pic.width / 2, y: pic.height / 2 };
  const draw = () => {
    const k = least * zoom.value, half = EDGE / 2 / k; at.x = Math.min(pic.width - half, Math.max(half, at.x)); at.y = Math.min(pic.height - half, Math.max(half, at.y));
    x.fillStyle = '#fff'; x.fillRect(0, 0, EDGE, EDGE); x.drawImage(pic, at.x - half, at.y - half, half * 2, half * 2, 0, 0, EDGE, EDGE);
  };
  const move = (dx, dy) => { const k = least * zoom.value; at.x -= dx / k; at.y -= dy / k; draw(); }; let from = null;
  c.onpointerdown = (ev) => { from = ev; c.setPointerCapture(ev.pointerId); }; c.onpointermove = (ev) => { if (!from) return; const s = EDGE / c.getBoundingClientRect().width; move((ev.clientX - from.clientX) * s, (ev.clientY - from.clientY) * s); from = ev; }; c.onpointerup = c.onpointercancel = () => { from = null; };
  c.onkeydown = (ev) => { const d = { ArrowLeft: [20, 0], ArrowRight: [-20, 0], ArrowUp: [0, 20], ArrowDown: [0, -20] }[ev.key]; if (d) { ev.preventDefault(); move(...d); } }; c.onwheel = (ev) => { ev.preventDefault(); zoom.value = Number(zoom.value) * (1 - Math.max(-0.3, Math.min(0.3, ev.deltaY / 400))); draw(); }; zoom.oninput = draw;
  const save = guard(async () => { const blob = await new Promise((r) => { c.toBlob(r, 'image/jpeg', 0.86); }); if (!blob) throw new Error('That picture could not be saved.'); const { id } = await api('faces/add', { person: p.id, data: await base64(blob) }); $('dialog').close(); await then(); say('Picture added.', undoing(id, then)); });
  ask('Centre the face', el('form', { onsubmit: save }, el('div', { className: 'cropper' }, c), el('label', { className: 'zoom' }, 'Zoom', zoom), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Save' })))); draw();
  $('dialog').addEventListener('close', () => pic.close?.(), { once: true });
}

/** Opened from someone's own page. A face picked here is the one to show, even if they have others. */
export async function pictureDialog(p, redraw) {
  const { groups } = await api('faces'), then = async () => { await loadFaces(); await redraw(); }, theirs = groups.filter((g) => g.person?.id === p.id), rest = groups.filter((g) => !g.person && !g.never), grid = el('div', { className: 'shots' }); let shown = 12;
  const pick = (g) => guard(async () => { const { id } = await api('faces/link', { group: g.id, person: p.id, main: true }); $('dialog').close(); await then(); say('Picture changed.', undoing(id, then)); });
  const one = (g) => el('button', { type: 'button', className: 'shotpick', 'aria-label': `Face in ${seenIn(g)}`, 'aria-pressed': String(faceOf(p.id) === g.of), onclick: pick(g) }, shot(g.of), el('span', { className: 'small soft', textContent: g.photos.toLocaleString() }));
  const draw = () => grid.replaceChildren(...[...theirs, ...rest].slice(0, shown).map(one), theirs.length + rest.length > shown ? el('button', { type: 'button', textContent: 'More', onclick: () => { shown += 24; draw(); } }) : ''); draw();
  const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true, onchange: guard(async () => { if (file.files[0]) await cropDialog(p, file.files[0], then); }) });
  ask(`Picture of ${p.name}`, theirs.length + rest.length ? [el('p', { className: 'soft', textContent: 'Faces from Umbrel Photos, most seen first. The number is how many photos they are in.' }), grid] : el('p', { className: 'soft', textContent: 'Choose a picture from this device.' }), file,
    el('div', { className: 'actions' }, faceOf(p.id) && el('button', { type: 'button', className: 'plain danger', textContent: 'Remove', onclick: guard(async () => { const { id } = await api('faces/remove', { person: p.id }); $('dialog').close(); await then(); say('Picture taken off.', undoing(id, then)); }) }), el('span', { className: 'grow' }), cancel(), el('button', { type: 'button', className: 'main', textContent: 'Choose a picture', onclick: () => file.click() })));
}

/* ---------- saying who everyone is ---------- */

/** Put off until the page is loaded again. */
const later = new Set();

export async function facesPage() {
  document.title = 'Faces, Sauron'; let [got] = await Promise.all([api('faces'), loadFaces()]), show = 'todo', on = null, all = 60;
  const box = el('div'), seg = el('div', { className: 'glass pick facepick', role: 'group', 'aria-label': 'Which faces' }), sort = () => ({ todo: got.groups.filter((g) => !g.person && !g.never), done: got.groups.filter((g) => g.person), never: got.groups.filter((g) => g.never) });
  const again = async () => { [got] = await Promise.all([api('faces'), loadFaces()]); draw(); };
  const act = (path, body, message) => async () => { const { id } = await api(path, body); on = null; await again(); say(message, undoing(id, again)); };

  function asking(list) {
    const wait = list.filter((g) => !later.has(g.id)), g = list.find((x) => x.id === on) || wait[0];
    if (!g) return el('div', { className: 'panel empty' }, el('p', { textContent: list.length ? `${plural(list.length, 'face')} put off for now.` : got.groups.length ? 'Everyone is matched.' : 'Nothing from Umbrel Photos yet. Faces show here once it has found the same person in three photos.' }), list.length ? el('button', { textContent: 'Go through them', onclick: () => { later.clear(); draw(); } }) : '');
    const q = el('input', { type: 'search', placeholder: 'Type a name', 'aria-label': 'Who is this?', autocomplete: 'off' }), out = el('div', { className: 'finds' }); let n = 0, timer;
    const is = (p) => guard(act('faces/link', { group: g.id, person: p.id }, `Matched to ${p.name}.`));
    /** With nothing typed: the people talked to most who have no face yet. */
    const find = guard(async () => {
      const m = ++n, text = q.value.trim(), { people } = await api(`people?show=${text ? 'all' : 'talked'}&sort=${text ? 'last' : 'most'}${text ? `&q=${encodeURIComponent(text)}` : ''}`); if (m !== n) return;
      out.replaceChildren(...people.filter((p) => text || !faceOf(p.id)).slice(0, 6).map((p) => el('button', { type: 'button', className: 'palrow', onclick: is(p) }, face(p.name, false, p.id), el('span', { className: 'cut', textContent: p.name }), el('span', { className: 'small soft', textContent: p.company || '' }))),
        text ? el('button', { type: 'button', className: 'palrow', onclick: guard(async () => { const { id } = await api('people/add', { name: text }); await act('faces/link', { group: g.id, person: id }, `Added ${text}.`)(); }) }, el('span', { className: 'dot', textContent: '+' }), el('span', { className: 'cut', textContent: `Add ${text} as someone new` })) : '');
    });
    q.oninput = () => { clearTimeout(timer); timer = setTimeout(find, 160); }; q.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); if (q.value.trim()) out.querySelector('button')?.click(); } };
    find(); if (matchMedia('(pointer: fine)').matches) requestAnimationFrame(() => q.focus({ preventScroll: true }));
    const next = wait.filter((x) => x !== g);
    return [el('section', { className: 'glass who' }, el('div', { className: 'whopic' }, shot(g.of, true), el('p', { className: 'small soft', textContent: `In ${seenIn(g)}` })),
      el('div', { className: 'whois' }, el('h2', { textContent: 'Who is this?' }), q, out, el('div', { className: 'actions' }, el('button', { type: 'button', className: 'plain', textContent: 'Never show', onclick: guard(act('faces/never', { group: g.id }, 'Left out.')) }), el('span', { className: 'grow' }), el('button', { type: 'button', textContent: 'Not now', onclick: () => { later.add(g.id); on = null; draw(); } })))),
      next.length ? el('div', { className: 'panel pad' }, el('h3', { textContent: 'Next' }), el('div', { className: 'shots' }, next.slice(0, all).map((x) => el('button', { type: 'button', className: 'shotpick', 'aria-label': `Face in ${seenIn(x)}`, onclick: () => { later.delete(x.id); on = x.id; draw(); box.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }, shot(x.of), el('span', { className: 'small soft', textContent: x.photos.toLocaleString() }))), next.length > all ? el('button', { textContent: 'More', onclick: () => { all += 120; draw(); } }) : '')) : ''];
  }

  const tile = (g, name, note, words, path) => el('div', { className: 'facetile' }, name ? el('a', { href: `/people/${g.person.id}` }, shot(g.of)) : shot(g.of), name && el('a', { className: 'cut', href: `/people/${g.person.id}`, textContent: name }), el('span', { className: 'small soft', textContent: note }), el('button', { type: 'button', className: 'plain', textContent: words, 'aria-label': name ? `${words}: ${name}` : words, onclick: guard(act(path, { group: g.id }, name ? 'Taken off.' : 'Back in the list.')) }));
  function draw() {
    const by = sort(), lost = by.done.filter((g) => g.lost);
    seg.hidden = !got.groups.length; seg.replaceChildren(...[['todo', 'To match'], ['done', 'Matched'], ['never', 'Left out']].map(([k, t]) => el('button', { type: 'button', 'aria-pressed': String(k === show), onclick: () => { show = k; draw(); } }, t, el('span', { className: 'soft', textContent: by[k].length.toLocaleString() }))));
    box.replaceChildren(...[show === 'todo' ? asking(by.todo) : !by[show].length ? el('div', { className: 'panel empty', textContent: show === 'done' ? 'Nobody matched yet.' : 'Nobody left out.' })
      : el('div', { className: 'panel pad' }, show === 'done' && lost.length ? el('p', { className: 'small soft', textContent: `Umbrel joined or split ${plural(lost.length, 'person', 'people')} here. The old picture stays. Match the new face when it comes up.` }) : '', el('div', { className: 'facetiles' }, by[show].map((g) => (show === 'done' ? tile(g, g.person.name, g.lost ? 'Changed in Umbrel' : plural(g.photos, 'photo'), 'Not them', 'faces/unlink') : tile(g, null, plural(g.photos, 'photo'), 'Bring back', 'faces/unlink')))))].flat().filter(Boolean));
  }
  draw(); return [peopleTabs('/faces'), el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Faces' }), el('p', { className: 'soft', textContent: `Say who someone is once, and their face shows everywhere. Found by Umbrel Photos${got.checked_at ? `, checked ${ago(got.checked_at).toLowerCase()}` : ''}.` }))), seg, box];
}
