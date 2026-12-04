// Underline: DOM wiring. Connects to LUNA, follows the focused session, shows the chosen vocal
// track's transcript and writes throws through logic.js. Every listener is kept so it can be
// released when the session or track changes.

const $ = (id) => document.getElementById(id);
const U = globalThis.Underline;

let luna;
let session;
let track;
let transcript = { lines: [], words: [] };
let selected = new Set();
let anchor = null; // the word a shift-click extends from
let wordEls = [];
let nowIdx = -1;
let sessionReleases = [];
let trackReleases = [];
const release = (list) => { for (const u of list.splice(0)) u(); };

const notice = (text) => { $('notice').textContent = text ?? ''; };

// ---- rendering ---------------------------------------------------------------------------

function renderLyrics() {
  const root = $('lyrics');
  root.innerHTML = '';
  wordEls = [];
  nowIdx = -1;
  if (!track) {
    root.innerHTML = '<div class="empty">No track with transcribed lyrics. In LUNA, select a vocal clip and choose Transcribe Lyrics, then come back here.</div>';
    return;
  }
  if (!transcript.words.length) {
    root.innerHTML = '<div class="empty">This track\'s clips play no transcribed words.</div>';
    return;
  }
  let clipId = null;
  for (const line of transcript.lines) {
    if (clipId !== null && line.clipId !== clipId) root.appendChild(Object.assign(document.createElement('div'), { className: 'divider' }));
    clipId = line.clipId;
    const el = document.createElement('div');
    el.className = 'line';
    for (const w of line.words) {
      const span = document.createElement('span');
      span.className = 'w';
      span.textContent = w.word;
      span.dataset.i = w.index;
      wordEls[w.index] = span;
      el.appendChild(span);
      el.appendChild(document.createTextNode(' '));
    }
    root.appendChild(el);
  }
  paintSelection();
  paintThrows();
}

function paintSelection() {
  wordEls.forEach((el, i) => el.classList.toggle('sel', selected.has(i)));
  for (const b of document.querySelectorAll('.ret .throw')) b.disabled = selected.size === 0;
}

/** Underline each thrown word in its return's colour (the first return, when several). */
function paintThrows() {
  if (!track) return;
  const colours = new Map();
  const counts = new Map();
  for (const r of U.returns(session, track)) {
    const thrown = U.thrownWords(U.sendTo(track, r.id), transcript.words);
    counts.set(r.id, thrown.size);
    for (const i of thrown) if (!colours.has(i)) colours.set(i, r.color || '#F7C449');
  }
  wordEls.forEach((el, i) => {
    el.classList.toggle('thrown', colours.has(i));
    el.style.textDecorationColor = colours.get(i) ?? '';
  });
  for (const row of document.querySelectorAll('.ret')) row.querySelector('.n').textContent = counts.get(row.dataset.bus) || '';
}

function renderReturns() {
  const root = $('returns');
  root.innerHTML = '';
  const list = session ? U.returns(session, track) : [];
  if (!list.length) {
    root.innerHTML = '<div class="empty">No return buses in this session.</div>';
    return;
  }
  for (const r of list) {
    const row = document.createElement('div');
    row.className = r.sent ? 'ret sent' : 'ret';
    row.dataset.bus = r.id;
    row.innerHTML = '<span class="sw"></span><span class="name"></span><span class="n" title="Words thrown here"></span><button class="throw">Throw</button><button class="remove" title="Take the selected words off this return">Remove</button>';
    if (r.color) row.querySelector('.sw').style.background = r.color;
    row.querySelector('.name').textContent = r.name;
    row.querySelector('.throw').onclick = () => applyThrow(r);
    row.querySelector('.remove').onclick = () => removeThrow(r);
    root.appendChild(row);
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
}

// ---- actions -----------------------------------------------------------------------------

/** The hold setting in ms, the default when the field is empty or not a number. */
function holdMs() {
  const raw = $('hold').value.trim();
  const v = Number(raw);
  return raw !== '' && Number.isFinite(v) && v >= 0 ? v : U.HOLD_MS;
}

async function applyThrow(r) {
  const phrases = U.phrases(transcript.words, selected, { holdMs: holdMs() });
  if (!phrases.length) return;
  const level = Number($('level').value);
  notice('');
  try {
    const res = await U.applyThrow(luna, session, track, r.id, phrases, Number.isFinite(level) ? level : 0);
    const notes = [];
    if (res.assigned) notes.push(`Routed ${res.send.id.replace('send_', 'send ')} to ${r.name}.`);
    if (res.modeChanged) notes.push(`${track.name.value} automation set to Read so the throw plays.`);
    notice(notes.join(' '));
    await watchSends();
    if (res.assigned) renderReturns();
  } catch (e) {
    notice(e.message);
  }
}

async function removeThrow(r) {
  const phrases = U.phrases(transcript.words, selected, { holdMs: holdMs() });
  if (!phrases.length) return;
  try {
    if (!(await U.removeThrow(session, track, r.id, phrases))) notice(`${track.name.value} has no send to ${r.name}.`);
  } catch (e) {
    notice(e.message);
  }
}

function select(indices, { seek = true } = {}) {
  selected = new Set(indices);
  paintSelection();
  const first = Math.min(...selected);
  if (seek && Number.isFinite(first)) session.transport.seek(transcript.words[first].start).catch(() => {});
}

$('lyrics').addEventListener('click', (e) => {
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
  wordEls.forEach((el, i) => el.style.outline = hits.has(i) ? '1px solid #F7C449' : '');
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
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.activeElement === document.body) {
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
  $('status').textContent = `${session.name.value} · ${transcript.words.length} words`;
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
  await Promise.all([session.lyrics.load(), session.buses.load?.()]);
  $('status').textContent = 'reading routing...';
  await U.loadRouting(session);
  $('status').textContent = session.name.value ?? session.uid;
  renderReturns();
  sessionReleases.push(session.buses.onChange(renderReturns));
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
