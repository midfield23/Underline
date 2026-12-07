// Underline: DOM wiring. Connects to LUNA, follows the focused session, shows the chosen vocal
// track's transcript and writes throws through logic.js. Every listener is kept so it can be
// released when the session or track changes.

const $ = (id) => document.getElementById(id);
const U = globalThis.Underline;
// The last slot layout by return name, to seed a session that has none yet.
const LAST_LAYOUT_KEY = 'com.tobaccoroadstudios.underline.last-slots';

let luna;
let session;
let track;
let transcript = { lines: [], words: [] };
let selected = new Set();
let anchor = null; // the word a shift-click extends from
let wordEls = [];
let nowIdx = -1;
let slotIds = U.normalSlots([]); // a bus id or null per slot
let thrownOn = new Map(); // return id -> Set of word indices
let sessionReleases = [];
let trackReleases = [];
const release = (list) => { for (const u of list.splice(0)) u(); };

const notice = (text, err = false) => {
  $('notice').textContent = text ?? '';
  $('notice').classList.toggle('err', err);
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const returnsNow = () => (session ? U.returns(session, track) : []);

function barOf(tick) {
  try { return session.musical.timeline.barBeat(tick).bar; } catch { return undefined; }
}

// ---- lyrics ------------------------------------------------------------------------------

function renderLyrics() {
  const root = $('lyrics');
  root.innerHTML = '';
  wordEls = [];
  nowIdx = -1;
  if (!track) {
    root.innerHTML = '<div class="empty">No track with transcribed lyrics. In LUNA, transcribe the lyrics of a vocal clip, then come back here.</div>';
    return;
  }
  if (!transcript.words.length) {
    root.innerHTML = '<div class="empty">This track\'s clips play no transcribed words.</div>';
    return;
  }
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  root.appendChild(sheet);
  // A section starts at each marker, and at each new clip.
  let sec = null;
  let marker;
  let clipId;
  for (const line of transcript.lines) {
    const m = session.markers.at(line.words[0].start);
    if (!sec || m !== marker || line.clipId !== clipId) {
      sec = document.createElement('div');
      sec.className = 'sec';
      if (m && m !== marker) {
        const h = document.createElement('h3');
        h.innerHTML = '<span class="chip"></span><span></span>';
        h.lastChild.textContent = m.name.value ?? '';
        const c = U.colorCss(m.color?.value);
        if (c) h.firstChild.style.background = c;
        sec.appendChild(h);
      }
      sheet.appendChild(sec);
      marker = m;
      clipId = line.clipId;
    }
    const el = document.createElement('div');
    el.className = 'line';
    const bar = document.createElement('span');
    bar.className = 'bar';
    bar.textContent = barOf(line.words[0].start) ?? '';
    bar.title = 'Play from here';
    bar.dataset.tick = line.words[0].start;
    el.appendChild(bar);
    const txt = document.createElement('span');
    txt.className = 'txt';
    for (const w of line.words) {
      const span = document.createElement('span');
      span.className = 'w';
      span.textContent = w.word;
      span.dataset.i = w.index;
      // Shown by CSS while an underlined word is hovered; a click on it is handled below.
      const x = document.createElement('span');
      x.className = 'wx';
      x.setAttribute('role', 'button');
      x.setAttribute('aria-label', `Remove the underline from ${w.word}`);
      span.appendChild(x);
      wordEls[w.index] = span;
      txt.appendChild(span);
      txt.appendChild(document.createTextNode(' '));
    }
    el.appendChild(txt);
    sec.appendChild(el);
  }
  paintSelection();
  paintThrows();
}

function paintSelection() {
  wordEls.forEach((el, i) => el.classList.toggle('sel', selected.has(i)));
}

/**
 * Underline each thrown word: a line per return, in the return's own LUNA colour (a palette
 * colour only for a return with none). A word's tooltip names every return it goes to, slotted or
 * not, so throws made before a return left its slot still show.
 */
const MAX_LINES = 3;
const LINE = 2; // px per underline
const GAP = 1; // px between underlines

/** Stacked underlines as box-shadow strips under the word: a line per colour, gaps in the page's colour. */
function underlineShadow(colours) {
  const gap = 'var(--luna-list-color-list-body)';
  const strips = [];
  colours.forEach((c, k) => {
    const top = k * (LINE + GAP);
    if (k) strips.push(`0 ${top}px 0 0 ${gap}`);
    strips.push(`0 ${top + LINE}px 0 0 ${c}`);
  });
  // A shadow listed first is drawn on top, so the strips go nearest first.
  return strips.join(', ') || 'none';
}

function paintThrows() {
  if (!track) return;
  const list = returnsNow();
  thrownOn = new Map(list.map((r) => [r.id, U.thrownWords(U.sendTo(track, r.id), transcript.words, { earlyMs: earlyMs() })]));
  const colours = U.underlineColours(list.filter((r) => thrownOn.get(r.id).size));
  wordEls.forEach((el, i) => {
    const on = list.filter((r) => thrownOn.get(r.id).has(i));
    el.classList.toggle('thrown', on.length > 0);
    el.style.setProperty('--ul', underlineShadow(on.slice(0, MAX_LINES).map((r) => colours.get(r.id))));
    if (on.length > MAX_LINES) el.dataset.more = `+${on.length - MAX_LINES}`;
    else delete el.dataset.more;
    el.title = on.length ? `Thrown to ${on.map((r) => r.name).join(', ')}` : '';
    const x = el.querySelector('.wx');
    if (x) x.title = on.length ? `Remove the underline: take “${transcript.words[i].word}” off ${on.map((r) => r.name).join(', ')}` : '';
  });
  for (const el of document.querySelectorAll('.slot[data-bus]')) {
    const n = el.querySelector('.n');
    const count = thrownOn.get(el.dataset.bus)?.size ?? 0;
    n.textContent = count || '';
    n.style.textDecorationColor = colours.get(el.dataset.bus) ?? '';
  }
}

function paintNow() {
  if (!transcript.words.length) return;
  const tick = session?.transport.location.value?.tick;
  const i = typeof tick === 'number' ? transcript.words.findIndex((w) => tick >= w.start && tick < w.stop) : -1;
  if (i === nowIdx) return;
  wordEls[nowIdx]?.classList.remove('now');
  wordEls[i]?.classList.add('now');
  nowIdx = i;
  // Follow the singer while LUNA plays.
  if (i >= 0 && session.transport.playing.value) wordEls[i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// ---- slots -------------------------------------------------------------------------------

function slotEl(k, r, id) {
  const key = k + 1;
  const el = document.createElement('div');
  el.className = 'slot';
  if (!id) {
    el.classList.add('empty-slot');
    el.innerHTML = '<button class="main" type="button"></button><span class="key"></span><span class="plus" aria-hidden="true">+</span>';
    el.querySelector('.key').textContent = key;
    const main = el.querySelector('.main');
    main.setAttribute('aria-label', `Slot ${key}: empty. Load a return`);
    main.title = 'Load a return into this slot';
    main.onclick = () => openPicker(k, main);
    return el;
  }
  el.dataset.bus = id;
  if (!r) el.classList.add('missing');
  if (r?.sent) el.classList.add('sent');
  el.innerHTML = '<button class="main" type="button"></button><span class="strip"></span><span class="key"></span><span class="name"></span><span class="n"></span>'
    + '<button class="opt" type="button" aria-haspopup="dialog" aria-expanded="false"></button>';
  el.querySelector('.key').textContent = key;
  el.querySelector('.name').textContent = r ? r.name : 'Missing';
  if (r?.color) el.querySelector('.strip').style.background = r.color;
  const main = el.querySelector('.main');
  const opt = el.querySelector('.opt');
  const name = r?.name ?? 'a missing return';
  main.setAttribute('aria-label', `Slot ${key}: ${name}. Throw the selected words${r?.sent ? '. The track already sends here' : ''}`);
  main.title = r ? `Throw the selected words to ${r.name} (key ${key})${r.sent ? '\n• the track already sends here' : ''}` : 'This return is no longer in the session. Load another.';
  main.onclick = () => (r ? applyThrow(r) : openPicker(k, main));
  el.oncontextmenu = (e) => { e.preventDefault(); openPicker(k, opt); };
  opt.setAttribute('aria-label', `Change the return in slot ${key}`);
  opt.title = 'Change or empty this slot';
  opt.onclick = () => openPicker(k, opt);
  el.onmouseenter = () => peek(id);
  el.onmouseleave = () => peek(null);
  return el;
}

function renderSlots() {
  const root = $('slots');
  root.innerHTML = '';
  const list = returnsNow();
  slotIds.forEach((id, k) => root.appendChild(slotEl(k, list.find((r) => r.id === id), id)));
  fitSlotNames();
  const loaded = slotIds.some(Boolean);
  $('hint').textContent = !session ? '' : !list.length
    ? 'This session has no return buses.'
    : loaded
      ? 'Click a slot, or press its number, to throw the selected words. ▾ or right-click changes a slot. To remove an underline, hover the word and click its ✕.'
      : 'Click a slot to load one of your returns into it.';
  paintSelection();
  paintThrows();
}

/**
 * Names wrap only between words. A single word too wide for its slot (PRESENCE) is drawn
 * smaller until it fits, down to 8 px, rather than broken mid-word; the tooltip has it whole.
 */
function fitSlotNames() {
  for (const el of document.querySelectorAll('#slots .name')) {
    el.style.fontSize = '';
    for (let px = 10; el.scrollWidth > el.clientWidth && px >= 8; px--) el.style.fontSize = `${px}px`;
  }
}
window.addEventListener('resize', fitSlotNames);

/** While a slot is hovered, dim every word not thrown to its return. */
function peek(busId) {
  const hits = busId ? thrownOn.get(busId) ?? new Set() : new Set();
  document.body.classList.toggle('peek', hits.size > 0);
  wordEls.forEach((el, i) => el.classList.toggle('hl', hits.has(i)));
}

/** Put `busId` (or nothing) in slot `k`. A return lives in one slot, so it leaves any other. */
async function setSlot(k, busId) {
  const next = slotIds.map((id, j) => (j !== k && busId && id === busId ? null : id));
  next[k] = busId;
  slotIds = U.normalSlots(next);
  renderSlots();
  try { localStorage.setItem(LAST_LAYOUT_KEY, JSON.stringify(U.slotNames(returnsNow(), slotIds))); } catch {}
  await saveLayout();
}

// Saves run one at a time, each writing the layout as it is then: two quick changes would
// otherwise both create the stored field, and LUNA keeps the first. While any is pending, the
// session's echo of an earlier save is not the latest layout, so it is not applied.
let saving = Promise.resolve();
let pendingSaves = 0;
function saveLayout() {
  const bound = session;
  pendingSaves += 1;
  saving = saving
    .then(() => (session === bound ? U.saveSlots(bound, slotIds) : undefined))
    .catch((e) => notice(`Could not save the slots in the session: ${e.message}`, true))
    .finally(() => { pendingSaves -= 1; });
  return saving;
}

async function loadSlotLayout() {
  let ids = U.normalSlots([]);
  let stored = false;
  try {
    ({ ids, stored } = await U.loadSlots(session));
  } catch (e) {
    notice(`Could not read the slots from the session: ${e.message}`, true);
    stored = true; // do not overwrite what we could not read
  }
  if (!stored) {
    let names = [];
    try { names = JSON.parse(localStorage.getItem(LAST_LAYOUT_KEY)) ?? []; } catch {}
    const seeded = U.slotsFromNames(returnsNow(), names);
    if (seeded.some(Boolean)) {
      slotIds = seeded;
      renderSlots();
      saveLayout();
      return;
    }
  }
  slotIds = ids;
  renderSlots();
}

// ---- the bus picker ----------------------------------------------------------------------

let picker = null; // { k, opener, items, active }

function openPicker(k, opener) {
  closePicker(false);
  picker = { k, opener, items: [], active: 0 };
  opener.setAttribute?.('aria-expanded', 'true');
  const box = $('picker');
  box.hidden = false;
  $('picker-find').value = '';
  $('picker-clear').disabled = !slotIds[k];
  fillPicker();
  // Below the slot, or above it when there is more room there, kept inside the window.
  const at = opener.closest('.slot').getBoundingClientRect();
  const below = innerHeight - at.bottom - 6;
  const above = at.top - 6;
  box.style.maxHeight = `${Math.max(120, Math.max(below, above))}px`;
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  box.style.left = `${Math.max(4, Math.min(at.left, innerWidth - w - 4))}px`;
  box.style.top = `${below >= h || below >= above ? at.bottom + 2 : Math.max(4, at.top - h - 2)}px`;
  $('picker-find').focus();
}

function fillPicker() {
  const list = $('picker-list');
  list.innerHTML = '';
  const q = $('picker-find').value.trim().toLowerCase();
  picker.items = returnsNow().filter((r) => !q || r.name.toLowerCase().includes(q));
  picker.active = Math.max(0, Math.min(picker.active, picker.items.length - 1));
  if (!picker.items.length) {
    list.innerHTML = '<div class="none">No return matches.</div>';
    $('picker-find').removeAttribute('aria-activedescendant');
    return;
  }
  picker.items.forEach((r, j) => {
    const o = document.createElement('div');
    o.setAttribute('role', 'option');
    o.id = `pick-${j}`;
    o.innerHTML = '<span class="chip"></span><span class="t"></span><span class="in"></span>';
    if (r.color) o.querySelector('.chip').style.background = r.color;
    o.querySelector('.t').textContent = r.name;
    const at = slotIds.indexOf(r.id);
    if (at === picker.k) o.classList.add('current');
    else if (at >= 0) o.querySelector('.in').textContent = `slot ${at + 1}`;
    o.onmousemove = () => { if (picker.active !== j) { picker.active = j; markActive(); } };
    o.onclick = () => pick(r);
    list.appendChild(o);
  });
  markActive();
}

function markActive() {
  const opts = $('picker-list').querySelectorAll('[role=option]');
  opts.forEach((o, j) => o.setAttribute('aria-selected', String(j === picker.active)));
  opts[picker.active]?.scrollIntoView({ block: 'nearest' });
  $('picker-find').setAttribute('aria-activedescendant', `pick-${picker.active}`);
}

function pick(r) {
  const k = picker.k;
  closePicker(true);
  setSlot(k, r?.id ?? null);
}

function closePicker(refocus) {
  if (!picker) return;
  const { opener } = picker;
  picker = null;
  $('picker').hidden = true;
  opener.setAttribute?.('aria-expanded', 'false');
  if (refocus && opener.isConnected) opener.focus();
}

$('picker-find').addEventListener('input', () => { picker.active = 0; fillPicker(); });
// Keys the picker handles; Escape is claimed only while it is open, inside it.
$('picker').addEventListener('keydown', (e) => {
  if (!picker) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const n = picker.items.length;
    if (n) picker.active = (picker.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    markActive();
  } else if (e.key === 'Home' || e.key === 'End') {
    if (e.target === $('picker-find')) return;
    picker.active = e.key === 'Home' ? 0 : picker.items.length - 1;
    markActive();
  } else if (e.key === 'Enter') {
    if (e.target.closest('.acts')) return;
    if (picker.items[picker.active]) pick(picker.items[picker.active]);
  } else if (e.key === 'Escape') {
    closePicker(true);
  } else return;
  e.preventDefault();
  e.stopPropagation();
});
$('picker-clear').onclick = () => pick(null);
document.addEventListener('pointerdown', (e) => {
  if (picker && !$('picker').contains(e.target) && e.target !== picker.opener) closePicker(false);
});

// ---- actions -----------------------------------------------------------------------------

function numberIn(id, fallback) {
  const raw = $(id).value.trim();
  const v = Number(raw);
  return raw !== '' && Number.isFinite(v) ? v : fallback;
}

const earlyMs = () => Math.max(0, Math.min(U.EARLY_MAX_MS, numberIn('early', 0)));
const timing = () => ({ holdMs: Math.max(0, numberIn('hold', U.HOLD_MS)), earlyMs: earlyMs() });
const currentPhrases = () => U.phrases(transcript.words, selected, timing());

/** The bars the phrases' words are on (not their throws, which Hold and Early move). */
function barsOf(phrases) {
  const first = transcript.words[phrases[0].indices[0]];
  const lastP = phrases[phrases.length - 1];
  const last = transcript.words[lastP.indices[lastP.indices.length - 1]];
  const a = barOf(first.start);
  const b = barOf(last.stop - 1);
  if (a === undefined) return '';
  return a === b ? `bar ${a}` : `bars ${a}–${b}`;
}

async function applyThrow(r) {
  const phrases = currentPhrases();
  if (!phrases.length) {
    notice('Select some words first.', true);
    return;
  }
  const level = numberIn('level', 0);
  notice(`Throwing ${plural(selected.size, 'word')} to ${r.name}…`);
  // LUNA can stop answering for a while on a large session: say so rather than wait silently.
  const slow = setTimeout(() => notice(`Still waiting for LUNA to take the throw to ${r.name}…`), 4000);
  try {
    const res = await U.applyThrow(luna, session, track, r.id, phrases, level);
    clearTimeout(slow);
    const sendName = `send ${Number(res.send.id.replace('send_', '')) + 1}`;
    const parts = [`${plural(selected.size, 'word')} → ${r.name}`, barsOf(phrases), `${sendName} at ${level} dB`].filter(Boolean);
    const notes = [parts.join(' · ') + '.'];
    if (res.assigned) notes.push(`Routed ${sendName} to ${r.name}.`);
    if (res.modeChanged) notes.push(`${track.name.value} automation set to Read so the throw plays.`);
    notice(notes.join(' '));
    await watchSends();
    if (res.assigned) renderSlots();
  } catch (e) {
    clearTimeout(slow);
    notice(`Throw to ${r.name} failed: ${e.message ?? e}`, true);
  }
}

/**
 * Read the send lanes to `busIds` (every send on the track when omitted) again and repaint.
 * Inside LUNA the panel is not sent a lane's changes when points are rewritten in place (a
 * remove, or undo and redo), so it reads them back itself.
 */
async function rereadLanes(busIds) {
  if (!track) return;
  const sends = busIds ? busIds.map((id) => U.sendTo(track, id)) : U.sendsOf(track);
  for (const s of sends) {
    const lane = s?.gain.automation;
    if (!lane) continue;
    await lane.reload();
    await Promise.all(lane.items.map((p) => p.reload()));
  }
  paintThrows();
}

// LUNA moves the session's undo uid on every edit, undo and redo; that is the one signal an
// undo of a throw or a remove sends this panel, so each move re-reads the track's send lanes.
let rereadTimer = null;
function rereadSoon() {
  clearTimeout(rereadTimer);
  rereadTimer = setTimeout(() => {
    rereadLanes().catch(() => {});
    recheckWarps().catch(() => {});
  }, 150);
}

/** Take `words` (indices; the selection by default) off every return they are thrown to. */
async function removeThrows(words = selected) {
  const idx = new Set(words);
  const phrases = U.phrases(transcript.words, idx, timing());
  if (!phrases.length) return;
  const targets = returnsNow().filter((r) => [...(thrownOn.get(r.id) ?? [])].some((i) => idx.has(i)));
  if (!targets.length) {
    notice(idx.size === 1 ? 'That word is not thrown anywhere.' : 'The selected words are not thrown anywhere.', true);
    return;
  }
  try {
    const done = await U.removeThrows(session, track, targets.map((r) => r.id), phrases);
    await rereadLanes(done);
    const names = targets.filter((r) => done.includes(r.id)).map((r) => r.name);
    const what = idx.size === 1 ? `“${transcript.words[[...idx][0]].word}”` : plural(idx.size, 'word');
    notice(`${what} off ${names.join(', ')}.`);
  } catch (e) {
    notice(`Remove failed: ${e.message ?? e}`, true);
  }
}

function select(indices, { seek = true } = {}) {
  selected = new Set(indices);
  paintSelection();
  const first = Math.min(...selected);
  if (seek && Number.isFinite(first)) session.transport.seek(transcript.words[first].start).catch(() => {});
}

// The press on a word's remove button is taken on mousedown, so nothing (a seek, LUNA taking
// focus) can come between it and the click.
//
// Words are picked on mouseup, not click. Inside LUNA the click after a press on a word arrives
// aimed at the whole line (or not at all), while the mouseup still names the word. A target can
// also be a text node there, which has no closest(), so targets go through elementOf() first,
// and the point under the mouse is the last resort.
const elementOf = (t) => (t && t.nodeType === 3 ? t.parentElement : t);
const wordAt = (e) =>
  elementOf(e.target)?.closest?.('.w') ?? document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.w') ?? null;
let pressed = null; // the word the mouse went down on
let picked = false; // the last mouseup chose a word (or removed one), so its click does nothing more
let removing = false; // the press was on a remove button: its mouseup selects nothing
let hovered = null; // the underlined word under the mouse, whose remove button shows
// A press on a word that may become a drag: the word it started on, the selection to add the
// range to (⌘-drag) or null, the word last reached, and whether the mouse has reached another.
let drag = null;

const range = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, k) => Math.min(a, b) + k);
const dragSelection = (d, to) => [...(d.base ?? []), ...range(d.from, to)];
/** The word under the point; while dragging, the event's own target is not trusted at all. */
const wordUnder = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#lyrics .w') ?? null;

/** End a drag: keep its range, anchored at the word it started on. True when there was one. */
function finishDrag() {
  const d = drag;
  drag = null;
  document.body.classList.remove('dragging');
  if (!d?.moved) return false;
  anchor = d.from;
  select(dragSelection(d, d.to), { seek: !d.base });
  return true;
}
document.addEventListener('mousemove', (e) => {
  if (!drag) return;
  // Released where no mouseup reached the page. Only trusted once a move has reported the
  // button held: LUNA's web view may report no buttons on every move.
  if (e.buttons & 1) drag.buttons = true;
  else if (drag.buttons) { finishDrag(); return; }
  const i = Number(wordUnder(e)?.dataset.i);
  if (!Number.isInteger(i) || i === drag.to) return;
  drag.to = i;
  drag.moved = true;
  document.body.classList.add('dragging');
  select(dragSelection(drag, i), { seek: false });
});
// Released outside the lyrics: the lyrics' own mouseup never runs.
document.addEventListener('mouseup', (e) => { if (e.button === 0 && drag) finishDrag(); });

// The remove button under the point, found by its box rather than the event's target. Any
// underlined word's button counts: the point being on it means the word is hovered, so it shows.
const removeAt = (e) => {
  const pad = 2;
  for (const x of document.querySelectorAll('#lyrics .w.thrown .wx')) {
    const r = x.getBoundingClientRect();
    if (e.clientX >= r.left - pad && e.clientX <= r.right + pad && e.clientY >= r.top - pad && e.clientY <= r.bottom + pad) return x;
  }
  return null;
};
$('lyrics').addEventListener('mouseover', (e) => {
  const w = wordAt(e);
  const next = w?.classList.contains('thrown') ? w : null;
  if (next === hovered) return;
  hovered?.classList.remove('xhover');
  hovered = next;
  hovered?.classList.add('xhover');
});
$('lyrics').addEventListener('mouseleave', () => {
  hovered?.classList.remove('xhover');
  hovered = null;
});
$('lyrics').addEventListener('mousedown', (e) => {
  removing = false;
  if (e.button !== 0) return;
  const x = removeAt(e);
  pressed = x ? null : wordAt(e);
  const i = Number(pressed?.dataset.i);
  drag = !x && !e.shiftKey && Number.isInteger(i)
    ? { from: i, to: i, base: e.metaKey || e.ctrlKey ? new Set(selected) : null, moved: false, buttons: false }
    : null;
  if (!x) return;
  e.preventDefault();
  e.stopPropagation();
  removing = true;
  removeThrows([Number(x.closest('.w').dataset.i)]);
});
$('lyrics').addEventListener('mouseup', (e) => {
  picked = false;
  if (e.button !== 0) return;
  if (removing) { removing = false; picked = true; return; }
  // A release on another word than the press is a drag, even if no move was seen on the way.
  if (drag && !drag.moved) {
    const j = Number((wordUnder(e) ?? wordAt(e))?.dataset.i);
    if (Number.isInteger(j) && j !== drag.from) { drag.to = j; drag.moved = true; }
  }
  if (finishDrag()) { pressed = null; picked = true; return; }
  // A press LUNA never delivered still removes, if it was released on the button.
  const x = removeAt(e);
  if (x) {
    picked = true;
    removeThrows([Number(x.closest('.w').dataset.i)]);
    return;
  }
  const word = wordAt(e) ?? (pressed && $('lyrics').contains(pressed) ? pressed : null);
  pressed = null;
  const i = Number(word?.dataset.i);
  if (!Number.isInteger(i)) return;
  picked = true;
  if (e.shiftKey && anchor !== null) {
    const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)];
    select(Array.from({ length: b - a + 1 }, (_, k) => a + k));
  } else if (e.metaKey || e.ctrlKey) {
    const next = new Set(selected);
    next.has(i) ? next.delete(i) : next.add(i);
    anchor = i;
    select(next, { seek: false });
  } else {
    anchor = i;
    select([i]);
  }
});
$('lyrics').addEventListener('click', (e) => {
  if (picked) { picked = false; return; }
  const t = elementOf(e.target);
  if (t?.closest?.('.wx') || removeAt(e)) return;
  const bar = t?.closest?.('.bar');
  if (bar) {
    session.transport.seek(Number(bar.dataset.tick)).catch(() => {});
    return;
  }
  select([], { seek: false });
});

// Early is saved with the session (latency belongs to its plug-ins) and changes where the
// underlines are read, so a change repaints them.
$('early').addEventListener('change', async () => {
  if (!session) return;
  const v = await U.saveEarly(session, earlyMs()).catch((e) => { notice(`Could not save Early: ${e.message ?? e}`, true); return null; });
  if (v !== null) $('early').value = String(v);
  paintThrows();
});

$('first').onclick = () => select(U.lineEnds(transcript, 'first'), { seek: false });
$('last').onclick = () => select(U.lineEnds(transcript, 'last'), { seek: false });
$('find').addEventListener('input', () => {
  const hits = new Set(U.find(transcript.words, $('find').value));
  wordEls.forEach((el, i) => el.classList.toggle('hit', hits.has(i)));
});
$('find').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    select(U.find(transcript.words, $('find').value), { seek: false });
    e.preventDefault();
  } else if (e.key === 'Escape' && $('find').value) {
    $('find').value = '';
    $('find').dispatchEvent(new Event('input'));
    e.preventDefault();
  }
});
// Keys while no field has focus: 1-8 throw to the slots, Delete takes the selected words off
// every return, Escape clears the selection. Anything else goes on to LUNA.
document.addEventListener('keydown', (e) => {
  if (picker || e.target.closest?.('input, select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^[1-8]$/.test(e.key) && selected.size) {
    const r = returnsNow().find((x) => x.id === slotIds[Number(e.key) - 1]);
    if (r) { applyThrow(r); e.preventDefault(); }
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size) {
    removeThrows();
    e.preventDefault();
  } else if (e.key === 'Escape' && selected.size) {
    select([], { seek: false });
    e.preventDefault();
  }
});
$('track').onchange = () => bindTrack(session.tracks.byId($('track').value));

// ---- binding -----------------------------------------------------------------------------

/** Follow every send's automation on the track, so underlines track undo and other clients. */
async function watchSends() {
  if (!track) return;
  await track.outputs.load();
  for (const s of U.sendsOf(track)) {
    if (s.__underlineWatched === track.id) continue;
    s.__underlineWatched = track.id;
    // The send's level, its lane and where it goes, following LUNA (undo, other clients).
    const w = s.watch({ recursive: true });
    trackReleases.push(w.release);
    await w.ready;
    await s.gain.automation.load();
    // onChange is membership only; a remove rewrites existing points' values in place.
    trackReleases.push(s.gain.automation.onAnyChange(paintThrows, { props: ['start', 'value'] }));
    trackReleases.push(s.destinations.onChange(paintThrows));
  }
  paintThrows();
}

// Warp markers decide where each word plays, so a warp edit re-places the words. Each clip's
// markers are followed, and also re-read whenever LUNA's undo uid moves (every warp edit is an
// undo step), as LUNA may not send this panel a marker's change.
let warpSig = '';
const warpSignature = (clips) =>
  clips.map((c) => `${c.id}:${c.warps.markers.map((m) => `${m.start}/${m.sourceStart}`).join(',')}`).join(';');

async function watchWarps() {
  if (!track) return;
  for (const c of await U.clipsOf(session, track)) {
    if (c.__underlineWarps === track.id) continue;
    c.__underlineWarps = track.id;
    await c.warps.load();
    trackReleases.push(c.warps.onAnyChange(rebuildTranscript, { props: ['start', 'sourceStart'] }));
  }
}

async function recheckWarps() {
  if (!track) return;
  const clips = await U.clipsOf(session, track);
  for (const c of clips) {
    await c.warps.reload();
    await Promise.all(c.warps.items.map((w) => w.reload()));
  }
  if (warpSignature(clips) !== warpSig) await rebuildTranscript();
}

let rebuildQueued = false;
async function rebuildTranscript() {
  if (rebuildQueued) return;
  rebuildQueued = true;
  await new Promise((r) => setTimeout(r, 150));
  rebuildQueued = false;
  if (!track) return;
  const bound = session;
  $('status').textContent = 'Placing words…';
  await watchWarps();
  const t = await U.transcript(session, track);
  if (session !== bound) return; // a session change while placing words
  transcript = t;
  warpSig = warpSignature(await U.clipsOf(session, track));
  selected = new Set([...selected].filter((i) => i < transcript.words.length));
  renderLyrics();
  $('status').textContent = `${session.name.value} · ${plural(transcript.words.length, 'word')}`;
}

async function bindTrack(t) {
  release(trackReleases);
  for (const s of track ? U.sendsOf(track) : []) delete s.__underlineWatched;
  for (const c of track ? await U.clipsOf(session, track) : []) delete c.__underlineWarps;
  track = t;
  selected = new Set();
  anchor = null;
  transcript = { lines: [], words: [] };
  if (!track) {
    renderLyrics();
    renderSlots();
    return;
  }
  const tw = track.watch(); // its props: automation mode, name, active playlist
  trackReleases.push(tw.release);
  await tw.ready;
  const lane = session.playlistFor(track);
  if (lane) {
    const lw = lane.watch({ recursive: true }); // its clips, so trims and moves re-place the words
    trackReleases.push(lw.release);
    await lw.ready;
    // Clips added, removed, moved or trimmed re-place the words.
    trackReleases.push(lane.clips.onAnyChange(rebuildTranscript, { props: ['start', 'stop', 'sourceStart', 'sourceStop', 'sourceUid', 'renderSourceUid'] }));
  }
  trackReleases.push(track.automationMode.onChange(paintThrows));
  await watchSends();
  renderSlots();
  await rebuildTranscript();
}

async function fillTracks() {
  const tracks = await U.vocalTracks(session);
  const sel = $('track');
  const keepId = track?.id;
  sel.innerHTML = '';
  for (const t of tracks) sel.appendChild(new Option(t.name.value ?? t.id, t.id));
  sel.disabled = !tracks.length;
  const next = tracks.find((t) => t.id === keepId) ?? tracks[0];
  if (next) sel.value = next.id;
  if (next?.id !== keepId || !next) await bindTrack(next);
}

async function bindSession() {
  closePicker(false);
  release(sessionReleases);
  release(trackReleases);
  track = undefined;
  slotIds = U.normalSlots([]);
  notice('');
  session = luna.sessions.current();
  if (!session) {
    $('status').textContent = 'No session open';
    $('track').innerHTML = '';
    renderLyrics();
    renderSlots();
    return;
  }
  const bound = session;
  // Watch only what Underline reads. session.ready() subscribes to the whole session tree,
  // meters included, which on a large template took ~15 s to load and then streamed levels
  // the page never uses (Margin hit the same). Each part below is small: the session's own
  // props (name, transport), membership of tracks, buses and playlists, and the lyrics,
  // markers and Underline's own storage in full. The bound track's sends and clips are
  // watched in bindTrack.
  const watches = [
    session.watch(),
    session.tracks.watch(),
    session.buses.watch(),
    session.playlists.watch(),
    session.lyrics.watch({ recursive: true }),
    session.markers.watch({ recursive: true }),
    session.storage.context(U.STORE).watch({ recursive: true }),
  ];
  sessionReleases.push(...watches.map((w) => w.release));
  const quiet = (p) => Promise.resolve(p).catch(() => {});
  await Promise.all(watches.map((w) => w.ready));
  await Promise.all([session.tracks.load(), session.buses.load(), session.playlists.load(), session.musical.ready()].map(quiet));
  if (session !== bound) return;
  $('status').textContent = 'Reading routing…';
  await U.loadRouting(session);
  if (session !== bound) return;
  $('status').textContent = session.name.value ?? session.uid;
  await loadSlotLayout();
  $('early').value = String((await U.loadEarly(session)) ?? 0);
  const storedEarly = session.storage.context(U.STORE).value('settings', 'early_ms');
  sessionReleases.push(storedEarly.onChange(() => {
    // Another client changed it, or this panel's own save came back.
    if (typeof storedEarly.value === 'number' && document.activeElement !== $('early')) {
      $('early').value = String(storedEarly.value);
      paintThrows();
    }
  }));
  const stored = session.storage.context(U.STORE).value('slots', 'buses');
  sessionReleases.push(stored.onChange(() => {
    // Another client, or a reopened session, changed the layout.
    if (!pendingSaves && Array.isArray(stored.value)) { slotIds = U.normalSlots(stored.value); renderSlots(); }
  }));
  sessionReleases.push(session.buses.onChange(renderSlots));
  sessionReleases.push(session.markers.onChange(renderLyrics));
  sessionReleases.push(session.musical.timeline.onChange(renderLyrics));
  sessionReleases.push(session.lyrics.onChange(async () => { await fillTracks(); await rebuildTranscript(); }));
  sessionReleases.push(session.tracks.onChange(fillTracks));
  sessionReleases.push(session.transport.location.onChange(paintNow));
  sessionReleases.push(session.undoUid.onChange(rereadSoon));
  await fillTracks();
}

// LUNA reports a session change through both sessions.focused and sessions.items, and a
// session opened from a template may not answer until it has finished loading. So rebinds run
// one at a time, and a failed one is retried while a session is open (as Margin does).
let binding = Promise.resolve();
let bindFailures = 0;
const BIND_RETRIES = 6;
function rebind() {
  binding = binding.then(bindSession).then(
    () => { bindFailures = 0; },
    (e) => {
      if (luna.sessions.current() && bindFailures < BIND_RETRIES) {
        bindFailures += 1;
        $('status').textContent = 'Opening session…';
        console.warn('rebind failed, retrying', e);
        setTimeout(rebind, 500 * bindFailures);
      } else {
        bindFailures = 0;
        $('status').textContent = e.message ?? String(e);
      }
    },
  );
  return binding;
}

async function connect() {
  for (;;) {
    try {
      // Inside LUNA the page URL carries ?port=; in a browser this falls back to LUNA on localhost.
      luna = await Luna.connect();
      break;
    } catch (e) {
      $('status').textContent = e instanceof Luna.NotRunning ? 'Waiting for LUNA…' : e.message;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  // LUNA's undo, redo, play and record keys, for any key this page does not handle.
  Luna.bindShortcuts(luna);
  await luna.sessions.ready();
  luna.sessions.focused.onChange(rebind);
  luna.sessions.items.onChange(rebind);
  luna.status.onChange(() => {
    if (luna.status.value === 'disconnected') $('status').textContent = 'Reconnecting…';
  });
  await rebind();
}

// An error nothing else caught shows in the notice line: inside LUNA there is no console to read.
window.addEventListener('unhandledrejection', (e) => notice(`Error: ${e.reason?.message ?? e.reason}`, true));
window.addEventListener('error', (e) => notice(`Error: ${e.message}`, true));

renderSlots();
connect();
