// Underline's logic against Luna.MockEngine, with LUNA's batch behaviour (pushes held until the
// commit). No LUNA needed: `npm test`.
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna; // logic.js is a classic script that reads the Luna global
await import('../logic.js');
const U = globalThis.Underline;

const B = Luna.TICKS_PER_BEAT; // 0.5 s at the mock's 120 BPM
const S = 1_000_000_000;
const TOL = B / 500_000; // one microsecond: source times are whole nanoseconds (192 ticks each here)

/** A vocal clip at bar 3 playing 1 s..5 s of take.wav, with two transcribed lines. */
async function withVocal({ hold = true } = {}) {
  const engine = new Luna.MockEngine({ holdBatchPushes: hold });
  engine.addSession('abc', { tracks: ['Vocal', 'Guitar'], name: 'Demo' });
  engine.addBus('abc', 'delay', { name: '1/4', busType: 'aux' });
  engine.addBus('abc', 'hall', { name: 'HALL', busType: 'aux' });
  engine.addSource('pkg_abc', 'take', { name: 'take.wav', lengthNs: 12 * S });
  // Lines are timed in ns into the source; words in ns from the line's start.
  engine.addLyric('abc', { location: 1.5 * S, length: 1 * S, text: 'tonight we ride', sourceUid: 'take', words: [
    { word: 'Tonight', offset: 0, length: 0.4 * S }, { word: 'we', offset: 0.5 * S, length: 0.1 * S }, { word: 'ride,', offset: 0.7 * S, length: 0.3 * S },
  ] });
  engine.addLyric('abc', { location: 3 * S, length: 1 * S, text: 'right or wrong', sourceUid: 'take', words: [
    { word: 'right', offset: 0, length: 0.2 * S }, { word: 'or', offset: 0.3 * S, length: 0.1 * S }, { word: 'wrong', offset: 0.5 * S, length: 0.5 * S },
  ] });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  const vocal = session.tracks.byId('Vocal');
  const base = 8 * B; // bar 3
  const { id } = await session.insertClip({ trackUid: 'Vocal', sourceUid: 'take', startTick: base, stopTick: base + 8 * B, sourceStartNs: S, sourceStopNs: 5 * S, clipType: 'audio' });
  const lane = session.playlistFor(vocal);
  await lane.clips.load();
  await Luna.settle(() => lane.clips.byId(id)?.stop.value !== undefined, 'insert');
  return { engine, luna, session, vocal, clip: lane.clips.byId(id), base };
}

/** ns into the source -> tick, for a clip at `base` that starts 1 s into the file (2 beats per s). */
const tickOf = (base, ns) => base + ((ns - S) / S) * 2 * B;

describe('transcript', () => {
  it('finds the vocal track and places each word through its clip', async () => {
    const { luna, session, base } = await withVocal();
    expect((await U.vocalTracks(session)).map((t) => t.id)).toEqual(['Vocal']);
    const t = await U.transcript(session, session.tracks.byId('Vocal'));
    expect(t.lines.map((l) => l.text)).toEqual(['tonight we ride', 'right or wrong']);
    expect(t.words.map((w) => w.word)).toEqual(['Tonight', 'we', 'ride,', 'right', 'or', 'wrong']);
    const wrong = t.words[5];
    expect(Math.abs(wrong.start - tickOf(base, 3.5 * S))).toBeLessThanOrEqual(TOL);
    expect(Math.abs(wrong.stop - tickOf(base, 4 * S))).toBeLessThanOrEqual(TOL);
    expect(wrong.ns).toBe(0.5 * S);
    await luna.close();
  });

  it('keeps words where they are when the clip start is trimmed, and drops words it no longer plays', async () => {
    const { luna, session, vocal, clip, base } = await withVocal();
    const before = await U.transcript(session, vocal);
    await clip.trim(base + 4 * B, clip.stop.value); // now starts at 3 s into the file
    const after = await U.transcript(session, vocal);
    expect(after.words.map((w) => w.word)).toEqual(['right', 'or', 'wrong']);
    for (const w of after.words) {
      const was = before.words.find((b) => b.word === w.word);
      expect(Math.abs(w.start - was.start)).toBeLessThanOrEqual(TOL);
    }
    await luna.close();
  });

  it("follows the clip's warp markers", async () => {
    const { luna, session, vocal, clip, base } = await withVocal();
    // Pin 2 beats into the clip to 3.5 s of the file: the first 2 beats play 2.5 s of audio.
    await clip.warps.set({ start: 2 * B, sourceStart: 3.5 * S });
    await Luna.settle(() => clip.warps.markers.length === 1, 'warp');
    const t = await U.transcript(session, vocal);
    const wrong = t.words.find((w) => w.word === 'wrong'); // 3.5 s -> exactly the marker
    expect(Math.abs(wrong.start - (base + 2 * B))).toBeLessThanOrEqual(TOL);
    await luna.close();
  });
});

describe('selection', () => {
  const words = [0, 1, 2, 3, 4, 5].map((i) => ({ index: i, word: ['Tonight', 'we', 'ride,', 'right', 'or', 'wrong'][i], start: i * 10, stop: i * 10 + 8 }));
  it('groups neighbouring words into phrases', () => {
    expect(U.phrases(words, new Set([4, 0, 1, 5]))).toEqual([
      { start: 0, stop: 18, indices: [0, 1] },
      { start: 40, stop: 58, indices: [4, 5] },
    ]);
  });
  it('holds a phrase open past its last word, but not into an unselected next word', () => {
    // 8 ticks per word over 8 ms: 1 tick per ms. Words 2 and 3 have a 2-tick gap.
    const ws = [0, 1, 2, 3].map((i) => ({ index: i, word: 'w', start: i * 10, stop: i * 10 + 8, ns: 8e6 }));
    expect(U.phrases(ws, new Set([0]), { holdMs: 1 })).toEqual([{ start: 0, stop: 9, indices: [0] }]);
    expect(U.phrases(ws, new Set([0]), { holdMs: 50 })).toEqual([{ start: 0, stop: 10, indices: [0] }]);
    expect(U.phrases(ws, new Set([3]), { holdMs: 50 })).toEqual([{ start: 30, stop: 88, indices: [3] }]);
    expect(U.phrases(ws, new Set([0, 1]), { holdMs: 0 })).toEqual([{ start: 0, stop: 18, indices: [0, 1] }]);
  });
  it('moves a phrase earlier by Early, after the hold, never before 0', () => {
    // 1 tick per ms, as above.
    const ws = [0, 1, 2, 3].map((i) => ({ index: i, word: 'w', start: 100 + i * 10, stop: 100 + i * 10 + 8, ns: 8e6 }));
    expect(U.phrases(ws, new Set([1, 2]), { earlyMs: 30 })).toEqual([{ start: 80, stop: 98, indices: [1, 2] }]);
    // Hold is clamped at the next word first, then the whole run moves.
    expect(U.phrases(ws, new Set([0]), { holdMs: 50, earlyMs: 30 })).toEqual([{ start: 70, stop: 80, indices: [0] }]);
    expect(U.phrases(ws, new Set([0]), { earlyMs: 500 })[0].start).toBe(0);
  });
  it('picks line ends and searches words', () => {
    const t = { lines: [{ words: words.slice(0, 3) }, { words: words.slice(3) }] };
    expect(U.lineEnds(t)).toEqual([2, 5]);
    expect(U.lineEnds(t, 'first')).toEqual([0, 3]);
    expect(U.find(words, 'RIDE')).toEqual([2]);
    expect(U.find(words, 'or wrong')).toEqual([4, 5]);
  });
});

describe('throws', () => {
  it('lists aux returns, sent-to first', async () => {
    const { engine, luna, session, vocal } = await withVocal();
    await U.loadRouting(session);
    await U.sendsOf(vocal)[0].assign('hall');
    await engine.settled();
    expect(U.returns(session, vocal).map((r) => [r.name, r.sent])).toEqual([['HALL', true], ['1/4', false]]);
    await luna.close();
  });

  it('leaves out buses a track main output feeds (group and mix buses)', () => {
    // The mock routes every main output to the hardware output, so this is a stub session.
    const out = (id, buses) => ({ id, isSend: id.startsWith('send_'), list: () => buses.map((busUid) => ({ busUid })) });
    const bus = (id, name, extra = {}) => ({ id, name: { value: name }, busType: { value: 'aux' }, isFolder: false, color: { value: 0 }, ...extra });
    const session = {
      tracks: { items: [{ id: 'gtr', outputs: { items: [out('main', ['grp'])] } }] },
      buses: { items: [bus('grp', 'GTR GROUP'), bus('dly', '1/4'), bus('fold', 'FOLDER', { isFolder: true }), { ...bus('m', 'MAIN'), busType: { value: 'master' } }] },
    };
    expect(U.returns(session).map((r) => r.name)).toEqual(['1/4']);
  });

  it('routes a free send, switches Off to Read and writes the throw, as one undo step', async () => {
    const { engine, luna, session, vocal } = await withVocal();
    await vocal.outputs.load();
    expect(U.sendTo(vocal, 'delay')).toBeUndefined();
    const t = await U.transcript(session, vocal);
    const phrases = U.phrases(t.words, new Set([5]));
    engine.transactions.length = 0;
    const res = await U.applyThrow(luna, session, vocal, 'delay', phrases, 0);
    await engine.settled();
    await luna.settled();
    expect(engine.transactions).toEqual(['begin', 'commit']);
    expect(res.assigned).toBe(true);
    expect(U.sendTo(vocal, 'delay')?.id).toBe(res.send.id);
    expect(vocal.automationMode.value).toBe('read');
    await res.send.gain.automation.load();
    expect([...U.thrownWords(res.send, t.words)]).toEqual([5]);
    await luna.close();
  });

  it('reuses the send already routed to the return and leaves Read alone', async () => {
    const { engine, luna, session, vocal } = await withVocal();
    await vocal.outputs.load();
    const send = U.sendsOf(vocal)[2];
    await send.assign('hall');
    await vocal.setAutomationMode('read');
    await engine.settled();
    const t = await U.transcript(session, vocal);
    const res = await U.applyThrow(luna, session, vocal, 'hall', U.phrases(t.words, new Set([2])), -3);
    expect(res).toMatchObject({ assigned: false, modeChanged: false });
    expect(res.send.id).toBe(send.id);
    await luna.close();
  });

  it('removes a throw back to the lane floor', async () => {
    const { engine, luna, session, vocal } = await withVocal();
    const t = await U.transcript(session, vocal);
    const res = await U.applyThrow(luna, session, vocal, 'delay', U.phrases(t.words, new Set([2, 5])), 0);
    await engine.settled();
    await res.send.gain.automation.load();
    expect([...U.thrownWords(res.send, t.words)].sort()).toEqual([2, 5]);
    await U.removeThrow(session, vocal, 'delay', U.phrases(t.words, new Set([5])));
    await engine.settled();
    await luna.settled();
    await res.send.gain.automation.load();
    expect([...U.thrownWords(res.send, t.words)]).toEqual([2]);
    await luna.close();
  });

  it('throws, reads and removes with Early: underlines stay on the words', async () => {
    const { engine, luna, session, vocal } = await withVocal();
    const t = await U.transcript(session, vocal);
    const early = { holdMs: 120, earlyMs: 300 };
    const ph = U.phrases(t.words, new Set([1, 4]), early);
    expect(ph[0].start).toBeLessThan(t.words[1].start);
    const res = await U.applyThrow(luna, session, vocal, 'delay', ph, 0);
    await engine.settled();
    await res.send.gain.automation.load();
    expect([...U.thrownWords(res.send, t.words, early)].sort()).toEqual([1, 4]);
    await U.removeThrow(session, vocal, 'delay', U.phrases(t.words, new Set([4]), early));
    await engine.settled();
    await luna.settled();
    await res.send.gain.automation.load();
    expect([...U.thrownWords(res.send, t.words, early)]).toEqual([1]);
    await luna.close();
  });

  it('takes words off several returns in one undo step', async () => {
    const { engine, luna, session, vocal } = await withVocal();
    const t = await U.transcript(session, vocal);
    const both = U.phrases(t.words, new Set([5]));
    const d = await U.applyThrow(luna, session, vocal, 'delay', both, 0);
    const h = await U.applyThrow(luna, session, vocal, 'hall', both, 0);
    await engine.settled();
    engine.transactions.length = 0;
    expect(await U.removeThrows(session, vocal, ['delay', 'hall'], both)).toEqual(['delay', 'hall']);
    await engine.settled();
    await luna.settled();
    expect(engine.transactions).toEqual(['begin', 'commit']);
    for (const r of [d, h]) {
      await r.send.gain.automation.load();
      expect(U.thrownWords(r.send, t.words).size).toBe(0);
    }
    await luna.close();
  });

  it('reads a lane value between breakpoints', () => {
    const bps = [{ tick: 0, value: -144 }, { tick: 10, value: -144 }, { tick: 11, value: 0 }, { tick: 20, value: 0 }];
    expect(U.valueAt(bps, 15, -144)).toBe(0);
    expect(U.valueAt(bps, 5, 0)).toBe(-144);
    expect(U.valueAt([], 5, -20)).toBe(-20);
  });
});

describe('slots', () => {
  it('saves the layout in the session and reads it back', async () => {
    const { luna, session } = await withVocal();
    expect(await U.loadSlots(session)).toEqual({ ids: Array(8).fill(null), stored: false });
    await U.saveSlots(session, ['delay', null, 'hall']);
    expect((await U.loadSlots(session)).ids).toEqual(['delay', null, 'hall', null, null, null, null, null]);
    await U.saveSlots(session, [null, 'delay']);
    expect(await U.loadSlots(session)).toEqual({ ids: [null, 'delay', null, null, null, null, null, null], stored: true });
    await luna.close();
  });
});

describe('early', () => {
  it('saves Early in the session and reads it back, clamped', async () => {
    const { luna, session } = await withVocal();
    expect(await U.loadEarly(session)).toBeUndefined();
    expect(await U.saveEarly(session, 480)).toBe(480);
    expect(await U.loadEarly(session)).toBe(480);
    expect(await U.saveEarly(session, 99999)).toBe(U.EARLY_MAX_MS);
    expect(await U.saveEarly(session, -5)).toBe(0);
    expect(await U.loadEarly(session)).toBe(0);
    await luna.close();
  });
});

describe('display', () => {
  it("underlines in each return's own colour, near-identical or not", () => {
    const c = U.underlineColours([
      { id: 'a', color: 'rgb(133, 185, 204)' }, { id: 'b', color: 'rgb(199, 167, 204)' },
      { id: 'c', color: 'rgb(133, 185, 204)' }, { id: 'd', color: '' }, { id: 'e', color: '' },
    ]);
    expect(c.get('a')).toBe('rgb(133, 185, 204)');
    expect(c.get('b')).toBe('rgb(199, 167, 204)');
    expect(c.get('c')).toBe('rgb(133, 185, 204)');
    expect(c.get('d')).toBe(U.PALETTE[0]);
    expect(c.get('e')).toBe(U.PALETTE[1]);
  });

  it('seeds a layout by name and reads names back', () => {
    const list = [{ id: 'b1', name: '1/4' }, { id: 'b2', name: 'HALL' }, { id: 'b3', name: 'PLATE' }];
    const ids = U.slotsFromNames(list, ['HALL', null, 'GONE', '1/4']);
    expect(ids).toEqual(['b2', null, null, 'b1', null, null, null, null]);
    expect(U.slotNames(list, ids)).toEqual(['HALL', null, null, '1/4', null, null, null, null]);
  });
});
