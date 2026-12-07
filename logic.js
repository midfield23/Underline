// Underline: logic that does not touch the DOM, so tests can exercise it against Luna.MockEngine.
//
// LUNA transcribes a vocal into lyric lines that belong to the recording (the audio source),
// each word timed in nanoseconds into that file (fact 152). Underline places every word on the
// timeline through the clips that play the file, then writes throws as send-level automation
// over the selected words: nothing is stored but LUNA's own automation, so undo, other
// clients and a reopened session all see the same throws.

const Underline = {
  /** dB below which a send counts as off. LUNA's floor is -144. */
  OFF_DB: -100,
  /** A word is underlined on a return when its send is this far above the lane's floor. */
  THROW_MIN_RISE_DB: 3,
  /** How long a throw stays open after each word, so the word's own decay reaches the effect. */
  HOLD_MS: 120,
  /** Upper bound for Early, ms. */
  EARLY_MAX_MS: 2000,
  /** A tick well past anything in a session, for a whole-lane write. */
  FAR_END: 100000 * Luna.TICKS_PER_BEAT,

  // ---- tracks and words ------------------------------------------------------------------

  /** The track's audio clips, in timeline order. Loads the playlist's clips once. */
  async clipsOf(session, track) {
    const lane = session.playlistFor(track);
    if (!lane) return [];
    await lane.clips.load();
    return lane.clips.items
      .filter((c) => c.sourceUid.value && (c.clipType?.value ?? 'audio') === 'audio')
      .sort((a, b) => (a.start.value ?? 0) - (b.start.value ?? 0));
  },

  /** Source uids that have transcribed lyrics. */
  transcribedSources(session) {
    return new Set(session.lyrics.items.filter((l) => l.transcribed).map((l) => l.sourceUid.value));
  },

  /** Visible audio tracks with at least one clip whose recording has transcribed lyrics. */
  async vocalTracks(session) {
    await session.lyrics.load();
    const sources = Underline.transcribedSources(session);
    const out = [];
    for (const t of session.visibleTracks) {
      const clips = await Underline.clipsOf(session, t);
      if (clips.some((c) => sources.has(c.sourceUid.value))) out.push(t);
    }
    return out;
  },

  /**
   * The timeline tick where `ns` (nanoseconds into the clip's source) plays, or undefined when
   * the clip does not play that part of the file. Inverts clip.sourceRangeAt, so it follows the
   * clip's trim and warp markers exactly as the SDK maps them.
   */
  async tickAt(clip, ns) {
    const lo0 = clip.start.value;
    const hi0 = clip.stop.value;
    const whole = await clip.sourceRangeAt(lo0, hi0);
    if (ns < whole.sourceStartNs || ns > whole.sourceStopNs) return undefined;
    let lo = lo0;
    let hi = hi0;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const { sourceStopNs } = await clip.sourceRangeAt(lo0, mid);
      if (sourceStopNs < ns) lo = mid;
      else hi = mid;
    }
    return hi;
  },

  /**
   * The track's transcript on the timeline: `{ lines, words }`. Each line is
   * `{ clipId, text, words }`; each word `{ index, word, start, stop, ns, line }` (start and stop
   * in ticks, `ns` the word's length in the recording), `index`
   * its place in `words`. A clip is a segment of its own (`clipId`), as two clips can play the
   * same file; words the clip does not play are left out.
   */
  async transcript(session, track) {
    await session.lyrics.load();
    const clips = await Underline.clipsOf(session, track);
    const lines = [];
    const words = [];
    for (const clip of clips) {
      const mine = session.lyrics.sorted.filter((l) => l.transcribed && l.sourceUid.value === clip.sourceUid.value);
      for (const l of mine) {
        const line = { clipId: clip.id, text: l.text.value ?? '', words: [] };
        for (const w of l.words.value ?? []) {
          const start = await Underline.tickAt(clip, l.location.value + w.offset);
          const stop = await Underline.tickAt(clip, l.location.value + w.offset + w.length);
          if (start === undefined || stop === undefined || stop <= start) continue;
          const word = { index: words.length, word: w.word, start, stop, ns: w.length, line: lines.length };
          line.words.push(word);
          words.push(word);
        }
        if (line.words.length) lines.push(line);
      }
    }
    return { lines, words };
  },

  // ---- selection ------------------------------------------------------------------------

  /**
   * Selected word indices grouped into runs of neighbours: `[{ start, stop, indices }]` in ticks.
   * Each run stays open `holdMs` past its last word, so the word's decay reaches the effect, but
   * never into the next word when that word is not selected: the next word stays dry.
   *
   * `earlyMs` then moves every run that much earlier, start and stop. LUNA plays a track ahead
   * of time to make up for plug-in latency on its path but applies send automation on time, so
   * a send written on the words opens after they have passed it; Early puts it back on them.
   */
  phrases(words, selected, { holdMs = 0, earlyMs = 0 } = {}) {
    const idx = [...selected].sort((a, b) => a - b);
    const out = [];
    for (const i of idx) {
      const w = words[i];
      if (!w) continue;
      const last = out[out.length - 1];
      if (last && last.indices[last.indices.length - 1] === i - 1) {
        last.indices.push(i);
        last.stop = w.stop;
      } else out.push({ start: w.start, stop: w.stop, indices: [i] });
    }
    if (holdMs > 0) {
      for (const p of out) {
        const w = words[p.indices[p.indices.length - 1]];
        // Ticks per ns where the word plays: follows the tempo and any warp around it.
        const rate = w.ns > 0 ? (w.stop - w.start) / w.ns : 0;
        let stop = w.stop + Math.round(holdMs * 1e6 * rate);
        const next = words[w.index + 1];
        if (next && next.start >= w.stop) stop = Math.min(stop, next.start);
        p.stop = Math.max(p.stop, stop);
      }
    }
    if (earlyMs > 0) {
      for (const p of out) {
        p.start = Math.max(0, p.start - Underline.msToTicks(earlyMs, words[p.indices[0]]));
        p.stop = Math.max(p.start + 1, p.stop - Underline.msToTicks(earlyMs, words[p.indices[p.indices.length - 1]]));
      }
    }
    return out;
  },

  /** `ms` as ticks where word `w` plays: follows the tempo and any warp around it. */
  msToTicks(ms, w) {
    const rate = w && w.ns > 0 ? (w.stop - w.start) / w.ns : 0;
    return Math.round(ms * 1e6 * rate);
  },

  /** Indices of the last (or first) word of every line. */
  lineEnds(transcript, which = 'last') {
    return transcript.lines.map((l) => (which === 'first' ? l.words[0] : l.words[l.words.length - 1]).index);
  },

  /** Indices of every word in each match of `query` (case and punctuation ignored). */
  find(words, query) {
    const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, '').trim();
    const q = norm(query).split(/\s+/).filter(Boolean);
    if (!q.length) return [];
    const hits = [];
    for (let i = 0; i + q.length <= words.length; i++) {
      if (q.every((t, k) => norm(words[i + k].word) === t)) for (let k = 0; k < q.length; k++) hits.push(i + k);
    }
    return hits;
  },

  // ---- returns and sends ----------------------------------------------------------------

  /**
   * Load every channel's outputs and where its main output goes, for {@link returns}.
   * Resolves to a release function for the watches it keeps.
   */
  async loadRouting(session) {
    const chs = session.channelsInOrder;
    await Promise.all(chs.map((ch) => ch.outputs.load().catch(() => {})));
    const mains = chs.map((ch) => ch.outputs.items.find((o) => o.id === 'main')).filter(Boolean);
    await Promise.all(mains.map((o) => o.loadDestinations().catch(() => {})));
  },

  /** Bus uids that some track's main output feeds: group and mix buses, not returns. */
  fedByTracks(session) {
    const fed = new Set();
    for (const t of session.tracks.items) {
      const main = t.outputs.items.find((o) => o.id === 'main');
      for (const d of main?.list() ?? []) fed.add(d.busUid);
    }
    return fed;
  },

  /**
   * Return buses a throw can go to: aux buses, not folders, that no track's main output feeds
   * (a bus fed by tracks is a group or mix bus). The ones `track` already sends to come first,
   * then the rest in LUNA's order. Call {@link loadRouting} first.
   */
  returns(session, track) {
    const fed = Underline.fedByTracks(session);
    const sentTo = new Set(track ? Underline.sendsOf(track).flatMap((s) => s.list().map((d) => d.busUid)) : []);
    const list = session.buses.items
      .filter((b) => b.busType.value === 'aux' && !b.isFolder && !fed.has(b.id))
      .map((b) => ({ id: b.id, name: b.name.value ?? b.id, color: Underline.colorCss(b.color?.value), sent: sentTo.has(b.id) }));
    return [...list.filter((r) => r.sent), ...list.filter((r) => !r.sent)];
  },

  /** LUNA's ARGB colour as CSS, or '' for none. */
  colorCss(argb) {
    if (typeof argb !== 'number' || argb >>> 24 === 0) return '';
    return `rgb(${(argb >>> 16) & 255}, ${(argb >>> 8) & 255}, ${argb & 255})`;
  },

  /** The track's send slots, send_0 first. Empty until `track.outputs.load()`. */
  sendsOf(track) {
    return track.outputs.items.filter((o) => o.isSend).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  },

  /** The send already routed to `busId`, if any. */
  sendTo(track, busId) {
    return Underline.sendsOf(track).find((s) => s.list().some((d) => d.busUid === busId));
  },

  /** An unrouted send slot to use for a new throw, one already at -inf first. */
  freeSend(track) {
    const free = Underline.sendsOf(track).filter((s) => !s.assigned);
    return free.find((s) => (s.gain.real.value ?? 0) <= Underline.OFF_DB) ?? free[0];
  },

  // ---- automation -----------------------------------------------------------------------

  /** The lane's value at `tick`, linear between breakpoints; `fallback` for an empty lane. */
  valueAt(breakpoints, tick, fallback) {
    if (!breakpoints.length) return fallback;
    const bps = [...breakpoints].sort((a, b) => a.tick - b.tick);
    if (tick <= bps[0].tick) return bps[0].value;
    for (let i = 1; i < bps.length; i++) {
      const a = bps[i - 1];
      const b = bps[i];
      if (tick <= b.tick) return b.tick === a.tick ? b.value : a.value + ((tick - a.tick) * (b.value - a.value)) / (b.tick - a.tick);
    }
    return bps[bps.length - 1].value;
  },

  /** The lane's lowest value: the level outside the throws. */
  floor(breakpoints, fallback) {
    return breakpoints.length ? Math.min(...breakpoints.map((b) => b.value)) : fallback;
  },

  /**
   * Which words are thrown on `send`: indices whose send level, mid-word, is at least
   * THROW_MIN_RISE_DB above the lane's floor. Read from LUNA's automation, not stored, at the
   * word's midpoint moved `earlyMs` earlier, where {@link phrases} wrote it.
   */
  thrownWords(send, words, { earlyMs = 0 } = {}) {
    if (!send) return new Set();
    const bps = send.gain.automation.breakpoints;
    if (!bps.length) return new Set();
    const floor = Underline.floor(bps, -144);
    const out = new Set();
    for (const w of words) {
      // Read where the throw for this word was written: `earlyMs` ahead of it (see phrases).
      const mid = Math.floor((w.start + w.stop) / 2) - Underline.msToTicks(earlyMs, w);
      const v = Underline.valueAt(bps, mid, floor);
      if (v - floor >= Underline.THROW_MIN_RISE_DB) out.add(w.index);
    }
    return out;
  },

  /**
   * Throw the phrases to `busId` at `levelDb`, as one undo step: route a free send to the
   * return when the track has none (at -inf, so nothing else changes), put the track's
   * automation in Read when it is Off so the throws play, and write the send level over each
   * phrase. LUNA anchors each phrase's edges at the level around it. Resolves to
   * `{ send, assigned, modeChanged }`.
   */
  async applyThrow(luna, session, track, busId, phrases, levelDb) {
    if (!phrases.length) throw new Error('Select some words first');
    await track.outputs.load();
    let send = Underline.sendTo(track, busId);
    const assigned = !send;
    if (!send) {
      send = Underline.freeSend(track);
      if (!send) throw new Error('Every send slot on this track is in use');
    }
    await send.gain.load?.();
    const modeChanged = (track.automationMode.value ?? 'off') === 'off';
    await session.transaction('Underline throw', async () => {
      if (assigned) {
        // send.assign() waits for LUNA to show the route, and a batch holds that back until
        // the commit, so post the command itself here.
        await luna.raw.post(`${session.path}/new_output_assignment`, {
          session_uid: session.uid, track_uid: track.id, output_type: send.id, bus_uid: busId,
        });
        if ((send.gain.real.value ?? 0) > Underline.OFF_DB) {
          await session.context.writeControlValues([{ control: send.gain, value: -144 }], { start: 0, stop: Underline.FAR_END });
        }
      }
      if (modeChanged) await track.setAutomationMode('read');
      for (const p of phrases) {
        await session.context.writeControlValues([{ control: send.gain, value: levelDb }], { start: p.start, stop: p.stop });
      }
    });
    return { send, assigned, modeChanged };
  },

  /**
   * Take the throws to each of `busIds` off the phrases: each send goes back to its floor there,
   * all in one undo step. Resolves to the bus ids that had a send.
   */
  async removeThrows(session, track, busIds, phrases) {
    await track.outputs.load();
    const sends = busIds.map((id) => [id, Underline.sendTo(track, id)]).filter(([, s]) => s);
    if (!sends.length || !phrases.length) return [];
    const floors = [];
    for (const [, send] of sends) {
      await send.gain.automation.load();
      floors.push(Underline.floor(send.gain.automation.breakpoints, send.gain.real.value ?? -144));
    }
    await session.transaction('Underline remove throw', async () => {
      for (const p of phrases) {
        await session.context.writeControlValues(sends.map(([, send], k) => ({ control: send.gain, value: floors[k] })), { start: p.start, stop: p.stop });
      }
    });
    return sends.map(([id]) => id);
  },

  /** {@link removeThrows} for one return; false when the track has no send to it. */
  async removeThrow(session, track, busId, phrases) {
    return (await Underline.removeThrows(session, track, [busId], phrases)).length > 0;
  },

  // ---- display --------------------------------------------------------------------------

  /** Colours for underlines when returns share (or nearly share) one. */
  PALETTE: ['#F7C449', '#5EC4E8', '#E86A5E', '#8BD46A', '#C98BE8', '#E8A25E', '#5EE8B8', '#E85EA8'],

  /**
   * One underline colour per return, `Map<id, css>`: the return's own LUNA colour, always, so an
   * underline matches its return's slot. A return with no colour gets the first palette colour
   * not already used. `list` is `[{ id, color }]` as {@link returns} gives it.
   */
  underlineColours(list) {
    const used = new Set(list.map((r) => r.color).filter(Boolean));
    const out = new Map();
    let k = 0;
    for (const r of list) {
      let c = r.color;
      if (!c) {
        c = Underline.PALETTE.find((p) => !used.has(p)) ?? Underline.PALETTE[k++ % Underline.PALETTE.length];
        used.add(c);
      }
      out.set(r.id, c);
    }
    return out;
  },

  // ---- slots ----------------------------------------------------------------------------

  /** How many return slots the panel has: one per LUNA send, keys 1-8. */
  SLOT_COUNT: 8,
  /** Session storage context for the slot layout; it travels with the session. */
  STORE: 'com.tobaccoroadstudios.underline',

  /** `ids` padded or cut to SLOT_COUNT, anything not a string as null. */
  normalSlots(ids) {
    return Array.from({ length: Underline.SLOT_COUNT }, (_, k) => (typeof ids?.[k] === 'string' ? ids[k] : null));
  },

  /**
   * The session's slot layout: `{ ids, stored }`, `ids` a bus id or null per slot. `stored` is
   * false when the session has none yet, so the caller can seed it.
   */
  async loadSlots(session) {
    const store = session.storage.context(Underline.STORE);
    await store.load();
    const v = store.value('slots', 'buses').value;
    return { ids: Underline.normalSlots(Array.isArray(v) ? v : []), stored: Array.isArray(v) };
  },

  /** Save the layout in the session, not as an undo step. */
  async saveSlots(session, ids) {
    const store = session.storage.context(Underline.STORE);
    const ids8 = Underline.normalSlots(ids);
    if (store.value('slots', 'buses').value === undefined) await store.add('slots', 'buses', ids8);
    else await store.set('slots', 'buses', ids8);
  },

  /** The session's Early setting in ms, or undefined when it has none. */
  async loadEarly(session) {
    const store = session.storage.context(Underline.STORE);
    await store.load();
    const v = store.value('settings', 'early_ms').value;
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  },

  /** Save the Early setting in the session, not as an undo step. */
  async saveEarly(session, ms) {
    const store = session.storage.context(Underline.STORE);
    const v = Math.max(0, Math.min(Underline.EARLY_MAX_MS, Math.round(Number(ms) || 0)));
    if (store.value('settings', 'early_ms').value === undefined) await store.add('settings', 'early_ms', v);
    else await store.set('settings', 'early_ms', v);
    return v;
  },

  /** Bus ids for a layout kept by name (from another session), null where no return matches. */
  slotsFromNames(list, names) {
    return Underline.normalSlots((names ?? []).map((n) => (n ? list.find((r) => r.name === n)?.id ?? null : null)));
  },

  /** The layout as names, to seed the next session; null for an empty or missing slot. */
  slotNames(list, ids) {
    return Underline.normalSlots(ids).map((id) => (id ? list.find((r) => r.id === id)?.name ?? null : null));
  },
};

globalThis.Underline = Underline;
