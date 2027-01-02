import { $, ago, api, ask, cancel, dateOf, el, fmt, guard, icon, isoDay, say, timeText, undoing } from './core.js';

/** Every alarm that will ring: the morning ones, which follow the lamp, and the owner's own. An iPhone sets them, and says here what it has. */
export async function alarmsPage() {
  const box = el('div'); let d;
  const dayWords = (day) => { const n = Math.round((dateOf(day) - dateOf(isoDay(new Date()))) / 864e5); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : fmt({ weekday: 'long' }).format(dateOf(day)); }, small = (text, cls = '') => el('span', { className: `small soft ${cls}`, textContent: text });
  const row = (pic, title, about, ...end) => el('div', { className: 'row' }, el('span', { className: 'dot' }, icon(pic)), el('span', { className: 'what' }, el('strong', { style: 'white-space:normal', textContent: title }), about && small(about)), ...end.filter(Boolean));
  function phone() {
    const p = d.phones[0]; if (!p) return el('p', { className: 'panel pad', textContent: 'No iPhone has set these yet. Open Alarms in the Sauron app on your iPhone and allow alarms. Apple only lets an app set them on the phone itself.' });
    return el('p', { className: 'panel pad' }, el('b', { textContent: p.behind ? `${p.name} is not up to date` : `${p.name} has all of these` }), small(p.behind ? ' Open Sauron on it to update its alarms.' : ` Checked ${ago(p.seen_at).toLowerCase()}.`), p.full_up && small(' It could not hold them all, so the later ones are added as the days go by.'));
  }
  function draw() {
    const morning = d.days.filter((x) => x.lamp || x.alarms.length || x.why !== 'usual');
    box.replaceChildren(...[d.problem && el('p', { className: 'panel pad', textContent: `${d.problem} The morning cannot be shown until it is back. Alarms already on your iPhone still ring.` }), phone(),
      d.own.length && el('h2', { textContent: 'Yours' }), d.own.length && el('div', { className: 'panel' }, d.own.map((a) => row('bell', `${fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(a.at))}, ${timeText(a.at)}`, a.title, el('button', { type: 'button', textContent: 'Remove', 'aria-label': `Remove ${a.title}`, onclick: guard(async () => { const { id } = await api('alarms/remove', { id: a.id }); await load(); say('Removed.', undoing(id, load)); }) })))),
      morning.length && el('h2', { textContent: 'Mornings' }), morning.length && el('div', { className: 'panel' }, morning.map((x) => row(x.why === 'off' ? 'moon' : 'sun', `${dayWords(x.day)}${x.why === 'off' ? ': off' : x.alarms.length ? `: ${x.alarms.map((a) => timeText(a)).join(', ')}` : ': no alarms'}`, [x.lamp && `Lamp at ${timeText(x.lamp)}`, x.why === 'once' && 'just this once', x.why === 'off' && 'just this once'].filter(Boolean).join(', '))))].filter(Boolean));
  }
  const load = async () => { d = await api('alarms'); draw(); };
  function change() {
    const s = d.settings; if (!s) throw new Error(d.problem || 'Name the morning in the Home Assistant connection first, in Settings.'); const num = (v, lo, hi) => el('input', { type: 'number', value: v, min: lo, max: hi, required: true }), wd = el('input', { type: 'time', value: s.weekdays, required: true }), we = el('input', { type: 'time', value: s.weekends, required: true }), after = num(s.after, 0, 60), every = num(s.every, 1, 15), count = num(s.count, 0, 10), on = el('input', { type: 'checkbox', checked: s.weekend_alarm });
    ask('Every morning', el('form', { onsubmit: guard(async () => { d = await api('alarms/settings', { weekdays: wd.value, weekends: we.value, after: Number(after.value), every: Number(every.value), count: Number(count.value), weekend_alarm: on.checked }); $('dialog').close(); draw(); say('Changed. Open Sauron on your iPhone to update its alarms.'); }) },
      el('div', { className: 'half' }, el('label', {}, 'Lamp on weekdays', wd), el('label', {}, 'Lamp at weekends', we)), el('div', { className: 'half' }, el('label', {}, 'Minutes from lamp to alarm', after), el('label', {}, 'Minutes between alarms', every)), el('label', {}, 'How many alarms', count), el('label', { className: 'ag-tick' }, on, 'Alarms at weekends too'), el('p', { className: 'small soft', textContent: 'For one day only, ask: "wake me at 7:30 tomorrow", or "no alarm on Sunday".' }), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Save' }))));
  }
  function add() {
    const t = new Date(Date.now() + 36e5); t.setMinutes(0, 0, 0); const day = el('input', { type: 'date', value: isoDay(t), required: true }), time = el('input', { type: 'time', value: `${String(t.getHours()).padStart(2, '0')}:00`, required: true }), title = el('input', { maxLength: 100, autocomplete: 'off', placeholder: 'Leave for the bus' });
    ask('Add an alarm', el('form', { onsubmit: guard(async () => { const { id } = await api('alarms/add', { at: new Date(`${day.value}T${time.value}`).toISOString(), title: title.value }); $('dialog').close(); await load(); say('Added. Your iPhone sets it when Sauron next opens there.', undoing(id, load)); }) }, el('div', { className: 'half' }, el('label', {}, 'Day', day), el('label', {}, 'Time', time)), el('label', {}, 'What for', title), el('div', { className: 'actions' }, cancel(), el('button', { className: 'main', textContent: 'Add' }))));
  }
  await load(); document.title = 'Alarms, Sauron';
  return [el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', { textContent: 'Alarms' }), el('p', { textContent: 'What will ring on your iPhone, even on silent. Alarms in the Clock app are not here, because Apple keeps those private.' })), d.set_up && el('button', { type: 'button', textContent: 'Change the morning', onclick: guard(change) }), el('button', { type: 'button', className: 'main', textContent: 'Add an alarm', onclick: guard(add) })), box];
}
