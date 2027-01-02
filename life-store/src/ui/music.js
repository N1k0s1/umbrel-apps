import { api, el, guard, icon } from './core.js';

/** The player: what is on a speaker, with its picture and its buttons. Every player on the page shares one look at the server, and it stops when none is left. */
const watching = new Set(); let timer = null, turn = 0, known = null, looking = null;
const LOOK = 4, clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const look = () => looking ||= (async () => { try { const r = await api('music'), at = Date.now(); known = new Map(r.speakers.map((k) => [k.on, { ...k, seen: at }])); for (const w of watching) w.draw(known); } catch { /* the next look may work */ } finally { looking = null; } })();
function tick() {
  for (const w of watching) { if (w.box.isConnected) w.been = true; else if (w.been || Date.now() - w.born > 15_000) watching.delete(w); }
  if (!watching.size) { clearInterval(timer); timer = null; return; }
  if (document.hidden) { turn = LOOK - 1; return; } if (++turn % LOOK === 0) look(); else for (const w of watching) w.pass();
}
const fill = (range) => range.style.setProperty('--at', `${(100 * (range.value - range.min)) / (range.max - range.min || 1)}%`);

function card(name) {
  let k = null, held = false, hold = 0;
  const art = el('img', { className: 'npart', alt: '', hidden: true }), behind = el('img', { className: 'npback', alt: '', 'aria-hidden': 'true', hidden: true }), blank = el('span', { className: 'npart npblank' }, icon('music'));
  const title = el('strong', { className: 'nptitle' }), by = el('span', { className: 'npby' }), gone = el('span', { className: 'small' }), whole = el('span', { className: 'small' });
  const send = async (what, to) => { hold = Date.now() + 900; await api('music/do', { on: name, do: what, to }); setTimeout(look, 900); };
  const key = (pic, label, fn, cls = '') => el('button', { type: 'button', className: cls, 'aria-label': label, title: label, onclick: guard(fn) }, icon(pic));
  const main = key('pause', 'Pause', async () => { const to = k.state === 'playing' ? 'pause' : 'play'; k = { ...k, at: where(), seen: Date.now(), state: to === 'play' ? 'playing' : 'paused' }; set(); await send(to); }, 'npmain'), back = key('back', 'Previous song', () => send('back')), next = key('next', 'Next song', () => send('next'));
  const seek = el('input', { type: 'range', min: 0, step: 1, 'aria-label': 'Place in the song', oninput: () => { held = true; fill(seek); gone.textContent = clock(seek.value); }, onchange: guard(async () => { held = false; k = { ...k, at: Number(seek.value), seen: Date.now() }; await send('seek', k.at); }) });
  const sound = el('input', { type: 'range', min: 0, max: 100, step: 1, 'aria-label': 'Volume', oninput: () => { held = true; fill(sound); }, onchange: guard(async () => { held = false; k = { ...k, volume: Number(sound.value) }; await send('volume', k.volume); }) });
  const mute = key('loud', 'Mute', async () => { k = { ...k, muted: !k.muted }; set(); await send('mute', k.muted); });
  const time = el('div', { className: 'nptime' }, gone, seek, whole), loud = el('div', { className: 'nploud' }, mute, sound);
  const box = el('section', { className: 'np', 'aria-label': `Playing on ${name}` }, behind, art, blank, el('div', { className: 'npwords' }, el('span', { className: 'npon small' }, icon('loud'), name), title, by), time, el('div', { className: 'npkeys' }, el('div', { className: 'npgo' }, back, main, next), loud));
  const where = () => Math.min(k.length ?? Infinity, (k.at ?? 0) + (k.state === 'playing' ? (Date.now() - k.seen) / 1000 : 0));
  const swap = (b, pic, label) => { if (b.title === label) return; b.replaceChildren(icon(pic)); b.title = label; b.setAttribute('aria-label', label); };
  for (const i of [art, behind]) i.onload = () => { i.hidden = false; if (i === art) blank.hidden = true; }; art.onerror = () => { art.hidden = behind.hidden = true; blank.hidden = false; };
  function pass() {
    if (!k || held) return; const timed = k.length > 0 && k.at !== null; time.hidden = !timed; if (!timed) return;
    seek.max = k.length; seek.value = where(); seek.disabled = !k.can.seek; fill(seek); gone.textContent = clock(where()); whole.textContent = clock(k.length); seek.setAttribute('aria-valuetext', `${clock(where())} of ${clock(k.length)}`);
  }
  function set() {
    title.textContent = k.title || 'Music'; by.textContent = [k.by, k.album !== k.title && k.album].filter(Boolean).join(' \u00b7 '); const src = k.art ? `/api/${k.art}` : '';
    if (art.dataset.of !== src) { art.dataset.of = src; if (src) art.src = behind.src = src; else art.onerror(); }
    swap(main, k.state === 'playing' ? 'pause' : 'play', k.state === 'playing' ? 'Pause' : 'Play'); swap(mute, k.muted ? 'mute' : 'loud', k.muted ? 'Unmute' : 'Mute'); back.disabled = !k.can.back; next.disabled = !k.can.next; loud.hidden = !k.can.volume || k.volume === null;
    if (!held) { sound.value = k.volume ?? 0; fill(sound); } box.classList.toggle('still', k.state !== 'playing'); pass();
  }
  // Just after a tap, Home Assistant can still say how it was before.
  return { box, pass, draw(v) { if (held || (k && Date.now() < hold)) return; k = v; set(); } };
}

/** When the look that is under way is done, so a page can scroll once the players have their size. */
export const settled = async () => { await looking; };

/** Players for these speakers. With nothing on any of them, rest is there instead. */
export function player(names, rest) {
  const box = el('div', { className: 'players' }, rest), cards = new Map();
  const w = { box, born: Date.now(), been: false, pass() { for (const c of cards.values()) if (c.box.isConnected) c.pass(); }, draw(all) {
    const on = names.filter((n) => ['playing', 'paused'].includes(all.get(n)?.state)); for (const n of on) { if (!cards.has(n)) cards.set(n, card(n)); cards.get(n).draw(all.get(n)); }
    const want = on.length ? on.map((n) => cards.get(n).box) : [rest]; if (want.length !== box.children.length || want.some((e, i) => box.children[i] !== e)) box.replaceChildren(...want);
  } };
  watching.add(w); timer ||= setInterval(tick, 1000); look(); return box;
}
