// Underline: DOM wiring. Connects to LUNA, follows the focused session, shows the chosen vocal
// track's transcript and writes throws through logic.js. Every listener is kept so it can be
// released when the session or track changes.

const $ = (id) => document.getElementById(id);
const U = globalThis.Underline;
const STARS_KEY = 'com.tobaccoroadstudios.underline.stars';

let luna;
let session;
let track;
let transcript = { lines: [], words: [] };
let selected = new Set();
let anchor = null; // the word a shift-click extends from
let wordEls = [];
let nowIdx = -1;
let showAll = false;
let shown = []; // returns listed, in order: number keys throw to the first nine
let thrownOn = new Map(); // return id -> Set of word indices
let sessionReleases = [];
let trackReleases = [];
const release = (list) => { for (const u of list.splice(0)) u(); };

const notice = (text, err = false) => {
  $('notice').textContent = text ?? '';
  $('notice').classList.toggle('err', err);
};

// Stars are kept by return name in this browser, so they carry to every session of a template.
const loadStars = () => { try { return JSON.parse(localStorage.getItem(STARS_KEY)) ?? []; } catch { return []; } };
let stars = loadStars();
const saveStars = () => { try { localStorage.setItem(STARS_KEY, JSON.stringify(stars)); } catch {} };

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function barOf(tick) {
  try { return session.musical.timeline.barBeat(tick).bar; } catch { return undefined; }
}

// ---- rendering ---------------------------------------------------------------------------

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
        h.innerHTML = '<span class="mk"></span><span></span>';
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
  paintRemovable();
}

/** Show a return's remove button when some selected word is thrown there. */
function paintRemovable() {
  for (const row of document.querySelectorAll('.ret')) {
    const on = [...(thrownOn.get(row.dataset.bus) ?? [])].some((i) => selected.has(i));
    row.querySelector('.x').classList.toggle('on', on);
  }
}

/**
 * Underline each thrown word: one colour per return, LUNA's own unless another return with
 * throws has a colour close to it. A word's tooltip names every return it goes to.
 */
function paintThrows() {
  if (!track) return;
  const list = U.returns(session, track);
  thrownOn = new Map(list.map((r) => [r.id, U.thrownWords(U.sendTo(track, r.id), transcript.words)]));
  const colours = U.underlineColours(list.filter((r) => thrownOn.get(r.id).size));
  wordEls.forEach((el, i) => {
    const on = list.filter((r) => thrownOn.get(r.id).has(i));
    el.classList.toggle('thrown', on.length > 0);
    el.style.textDecorationColor = on.length ? colours.get(on[0].id) : '';
    el.title = on.length ? `Thrown to ${on.map((r) => r.name).join(', ')}` : '';
  });
  for (const row of document.querySelectorAll('.ret')) {
    const n = row.querySelector('.n');
    const count = thrownOn.get(row.dataset.bus)?.size ?? 0;
    n.textContent = count || '';
    n.style.textDecorationColor = colours.get(row.dataset.bus) ?? '';
    n.title = count ? `${plural(count, 'word')} thrown here` : '';
  }
  paintRemovable();
}

function returnRow(r, key) {
  const row = document.createElement('div');
  row.className = r.sent ? 'ret sent' : 'ret';
  row.dataset.bus = r.id;
  row.title = `Throw the selected words to ${r.name}${key ? ` (key ${key})` : ''}`;
  row.innerHTML = '<span class="key"></span><span class="sw"></span><span class="name"></span><span class="n"></span><button class="x" title="Take the selected words off this return">✕</button><button class="star">★</button>';
  row.querySelector('.key').textContent = key ?? '';
  if (r.color) row.querySelector('.sw').style.background = r.color;
  row.querySelector('.name').textContent = r.name;
  const star = row.querySelector('.star');
  const starred = stars.includes(r.name);
  star.classList.toggle('on', starred);
  star.title = starred ? 'Unstar' : 'Star: keep this return at the top, in every session';
  star.onclick = (e) => {
    e.stopPropagation();
    stars = starred ? stars.filter((s) => s !== r.name) : [...stars, r.name];
    saveStars();
    renderReturns();
  };
  row.querySelector('.x').onclick = (e) => {
    e.stopPropagation();
    removeThrows([r]);
  };
  row.onclick = () => applyThrow(r);
  row.onmouseenter = () => peek(r.id);
  row.onmouseleave = () => peek(null);
  return row;
}

/** While a return row is hovered, dim every word not thrown to it. */
function peek(busId) {
  const hits = busId ? thrownOn.get(busId) ?? new Set() : new Set();
  document.body.classList.toggle('peek', hits.size > 0);
  wordEls.forEach((el, i) => el.classList.toggle('hl', hits.has(i)));
}

function renderReturns() {
  const root = $('returns');
  root.innerHTML = '';
  const list = session ? U.returns(session, track) : [];
  shown = [];
  if (!list.length) {
    root.innerHTML = '<div class="empty">No return buses in this session.</div>';
    return;
  }
  if (!stars.length) {
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = 'Star (★ on hover) the returns you throw to. They stay at the top, numbered for keys 1–9, and the rest fold away.';
    root.appendChild(hint);
  }
  const { top, rest } = U.splitReturns(list, stars);
  shown = showAll ? [...top, ...rest] : top;
  top.forEach((r, k) => root.appendChild(returnRow(r, k < 9 ? k + 1 : undefined)));
  if (rest.length) {
    const more = document.createElement('button');
    more.id = 'more';
    more.textContent = showAll ? 'Fewer returns ▴' : `More returns (${rest.length}) ▾`;
    more.onclick = () => { showAll = !showAll; renderReturns(); };
    root.appendChild(more);
    if (showAll) rest.forEach((r) => root.appendChild(returnRow(r)));
  }
  paintSelection();
  paintThrows();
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

// ---- actions -----------------------------------------------------------------------------

function numberIn(id, fallback) {
  const raw = $(id).value.trim();
  const v = Number(raw);
  return raw !== '' && Number.isFinite(v) ? v : fallback;
}

const currentPhrases = () => U.phrases(transcript.words, selected, { holdMs: Math.max(0, numberIn('hold', U.HOLD_MS)) });

function barsOf(phrases) {
  const a = barOf(phrases[0].start);
  const b = barOf(phrases[phrases.length - 1].stop - 1);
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
  notice('');
  try {
    const res = await U.applyThrow(luna, session, track, r.id, phrases, level);
    const sendName = `send ${Number(res.send.id.replace('send_', '')) + 1}`;
    const parts = [`${plural(selected.size, 'word')} → ${r.name}`, barsOf(phrases), `${sendName} at ${level} dB`].filter(Boolean);
    const notes = [parts.join(' · ') + '.'];
    if (res.assigned) notes.push(`Routed ${sendName} to ${r.name}.`);
    if (res.modeChanged) notes.push(`${track.name.value} automation set to Read so the throw plays.`);
    notice(notes.join(' '));
    await watchSends();
    if (res.assigned) renderReturns();
  } catch (e) {
    notice(e.message, true);
  }
}

/** Take the selected words off `list` (returns), or off every return they are thrown to. */
async function removeThrows(list) {
  const phrases = currentPhrases();
  if (!phrases.length) return;
  const targets = (list ?? U.returns(session, track)).filter((r) => [...(thrownOn.get(r.id) ?? [])].some((i) => selected.has(i)));
  if (!targets.length) {
    notice('The selected words are not thrown anywhere.', true);
    return;
  }
  try {
    const done = await U.removeThrows(session, track, targets.map((r) => r.id), phrases);
    const names = targets.filter((r) => done.includes(r.id)).map((r) => r.name);
    notice(`${plural(selected.size, 'word')} off ${names.join(', ')}.`);
  } catch (e) {
    notice(e.message, true);
  }
}

function select(indices, { seek = true } = {}) {
  selected = new Set(indices);
  paintSelection();
  const first = Math.min(...selected);
  if (seek && Number.isFinite(first)) session.transport.seek(transcript.words[first].start).catch(() => {});
}

$('lyrics').addEventListener('click', (e) => {
  if (e.target.classList.contains('bar')) {
    session.transport.seek(Number(e.target.dataset.tick)).catch(() => {});
    return;
  }
  const i = Number(e.target.dataset?.i);
  if (!Number.isInteger(i)) {
    select([], { seek: false });
    return;
  }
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
  } else if (e.key === 'Escape') {
    $('find').value = '';
    $('find').dispatchEvent(new Event('input'));
  }
});
// Keys while no field has focus: 1-9 throw to the numbered returns, Delete takes the selected
// words off every return, Escape clears the selection. Anything else goes on to LUNA.
document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, select') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^[1-9]$/.test(e.key) && selected.size) {
    const r = shown[Number(e.key) - 1];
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
    await s.gain.automation.load();
    trackReleases.push(s.gain.automation.onChange(paintThrows));
    trackReleases.push(s.destinations.onChange(paintThrows));
  }
  paintThrows();
}

let rebuildQueued = false;
async function rebuildTranscript() {
  if (rebuildQueued) return;
  rebuildQueued = true;
  await new Promise((r) => setTimeout(r, 150));
  rebuildQueued = false;
  if (!track) return;
  $('status').textContent = 'placing words...';
  transcript = await U.transcript(session, track);
  selected = new Set([...selected].filter((i) => i < transcript.words.length));
  renderLyrics();
  $('status').textContent = `${session.name.value} · ${plural(transcript.words.length, 'word')}`;
}

async function bindTrack(t) {
  release(trackReleases);
  for (const s of track ? U.sendsOf(track) : []) delete s.__underlineWatched;
  track = t;
  selected = new Set();
  anchor = null;
  transcript = { lines: [], words: [] };
  if (!track) {
    renderLyrics();
    return;
  }
  const lane = session.playlistFor(track);
  if (lane) trackReleases.push(lane.clips.onChange(rebuildTranscript));
  trackReleases.push(track.automationMode.onChange(paintThrows));
  await watchSends();
  renderReturns();
  await rebuildTranscript();
}

async function fillTracks() {
  const tracks = await U.vocalTracks(session);
  const sel = $('track');
  const keepId = track?.id;
  sel.innerHTML = '';
  for (const t of tracks) sel.appendChild(new Option(t.name.value ?? t.id, t.id));
  const next = tracks.find((t) => t.id === keepId) ?? tracks[0];
  if (next) sel.value = next.id;
  if (next?.id !== keepId || !next) await bindTrack(next);
}

async function bindSession() {
  release(sessionReleases);
  release(trackReleases);
  track = undefined;
  session = luna.sessions.current();
  if (!session) {
    $('status').textContent = 'no session open';
    $('track').innerHTML = '';
    renderLyrics();
    renderReturns();
    return;
  }
  await session.ready();
  const quiet = (p) => Promise.resolve(p).catch(() => {});
  await Promise.all([session.lyrics.load(), session.buses.load?.(), session.markers.load?.(), session.musical.ready?.()].map(quiet));
  $('status').textContent = 'reading routing...';
  await U.loadRouting(session);
  $('status').textContent = session.name.value ?? session.uid;
  renderReturns();
  sessionReleases.push(session.buses.onChange(renderReturns));
  sessionReleases.push(session.markers.onChange(renderLyrics));
  sessionReleases.push(session.musical.timeline.onChange(renderLyrics));
  sessionReleases.push(session.lyrics.onChange(async () => { await fillTracks(); await rebuildTranscript(); }));
  sessionReleases.push(session.tracks.onChange(fillTracks));
  sessionReleases.push(session.transport.location.onChange(paintNow));
  await fillTracks();
}

async function connect() {
  for (;;) {
    try {
      // Inside LUNA the page URL carries ?port=; in a browser this falls back to LUNA on localhost.
      luna = await Luna.connect();
      break;
    } catch (e) {
      $('status').textContent = e instanceof Luna.NotRunning ? 'waiting for LUNA...' : e.message;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  // LUNA's undo, redo, play and record keys, for any key this page does not handle.
  Luna.bindShortcuts(luna);
  await luna.sessions.ready();
  luna.sessions.focused.onChange(bindSession);
  luna.sessions.items.onChange(bindSession);
  luna.status.onChange(() => {
    if (luna.status.value === 'disconnected') $('status').textContent = 'reconnecting...';
  });
  await bindSession();
}

connect();
