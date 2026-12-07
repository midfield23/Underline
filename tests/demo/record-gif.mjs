// node tests/demo/record-gif.mjs <frames-dir>. Drives the Underline panel on the Paper Lanterns mock with real mouse input and writes
// one PNG per frame plus frames.txt (an ffmpeg concat list with durations).
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/\/$/, '');
const OUT = process.argv[2];
const W = 1100, H = 440, DPR = 2;
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(join(tmpdir(), 'ul-gif-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
let port;
for (let i = 0; i < 100 && !port; i++) { await sleep(100); const f = join(profile, 'DevToolsActivePort'); if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0]; }
const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const d = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (d.result?.exceptionDetails) throw new Error(d.result.exceptionDetails.exception?.description ?? 'eval failed'); return d.result?.result?.value; };

const CURSOR = `(() => { addEventListener('DOMContentLoaded', () => {
  const c = document.createElement('div'); c.id = '__cur';
  c.innerHTML = '<svg width="18" height="24" viewBox="0 0 18 24"><path d="M1 1 L1 19 L5.5 14.8 L8.6 22 L11.6 20.7 L8.6 13.7 L14.6 13.7 Z" fill="#fff" stroke="#000" stroke-width="1.2" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: 'fixed', left: '-40px', top: '-40px', zIndex: 99999, pointerEvents: 'none', transformOrigin: '1px 1px' });
  document.body.appendChild(c);
  const at = (e) => { c.style.left = (e.clientX - 1) + 'px'; c.style.top = (e.clientY - 1) + 'px'; };
  addEventListener('mousemove', at, true);
  addEventListener('mousedown', (e) => { at(e); c.style.transform = 'scale(0.85)'; }, true);
  addEventListener('mouseup', (e) => { at(e); c.style.transform = ''; }, true);
}); })();`;

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DPR, mobile: false });
await send('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(ROOT, 'tests/demo/demo-fixture.js'), 'utf8') });
await send('Page.addScriptToEvaluateOnNewDocument', { source: CURSOR });
await send('Page.navigate', { url: `file://${ROOT}/index.html?engine=mock` });

for (let i = 0; i < 200 && !(await ev("typeof Luna !== 'undefined' && document.readyState === 'complete'")); i++) await sleep(100);
// Set-up, not recorded: insert the take, load the six slots.
await ev(`(async () => {
  const B = Luna.TICKS_PER_BEAT, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 300 && (typeof session === 'undefined' || !session || !document.querySelector('.slot')); i++) await wait(100);
  await wait(500);
  await session.insertClip({ trackUid: 'LEAD VOX', sourceUid: 'take', startTick: 8 * B, stopTick: 8 * B + 160 * B, sourceStartNs: 0, sourceStopNs: 80e9, clipType: 'audio' });
  await wait(300); await rebind(); await wait(900);
  for (const [k, name] of [[0, '1/4'], [1, '1/8'], [2, 'PLATE'], [3, 'HALL'], [4, 'THICKEN'], [5, 'SLAP']]) {
    document.querySelectorAll('.slot')[k].querySelector('.main').click(); await wait(120);
    [...document.querySelectorAll('#picker-list [role=option]')].find((o) => o.textContent.trim().startsWith(name)).click(); await wait(200);
  }
  document.activeElement?.blur?.();
  return document.querySelectorAll('.w').length;
})()`);
await sleep(400);

let n = 0; const list = [];
const shot = async (ms) => {
  await ev('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  const d = await send('Page.captureScreenshot', { format: 'png' });
  const f = `f${String(n++).padStart(4, '0')}.png`;
  writeFileSync(join(OUT, f), Buffer.from(d.result.data, 'base64'));
  list.push([f, ms]);
};
let cx = W - 60, cy = H - 40, held = 0;
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: extra.button ?? (held ? 'left' : 'none'), buttons: held, clickCount: extra.clickCount ?? 0, modifiers: 0 });
const move = async (x, y, steps = 9) => {
  const x0 = cx, y0 = cy;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    cx = x0 + (x - x0) * e; cy = y0 + (y - y0) * e;
    await mouse('mouseMoved', cx, cy); await shot(40);
  }
};
const down = async () => { held = 1; await mouse('mousePressed', cx, cy, { button: 'left', clickCount: 1 }); };
const up = async () => { held = 0; await mouse('mouseReleased', cx, cy, { button: 'left', clickCount: 1 }); };
const click = async (hold = 500) => { await down(); await shot(90); await up(); await shot(hold); };
const box = (js) => ev(`(() => { const r = (${js}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, r: r.right, t: r.top }; })()`);
const word = (line, w, nth = 0) => box(`[...document.querySelectorAll('.w')][transcript.words.filter((x) => transcript.lines[x.line].text.startsWith(${JSON.stringify(line)}) && x.word.replace(/[,.]/g, '') === ${JSON.stringify(w)})[${nth}].index]`);
const slot = (k) => box(`document.querySelectorAll('.slot')[${k}]`);
const to = async (p, steps) => move(p.x, p.y + 2, steps);

await mouse('mouseMoved', cx, cy); await shot(1400);

// 1. One word to 1/4.
await to(await word('Paper lanterns on', 'bends')); await click(600);
await to(await slot(0), 11); await click(1300);

// 2. Drag a phrase to PLATE.
const a = await word('Hold the light', 'a'), b = await word('Hold the light', 'longer');
await move(a.l + 3, a.y + 2); await down(); await shot(120);
await move(b.x, b.y + 2, 10); await up(); await shot(600);
await to(await slot(2), 11); await click(1300);

// 3. Two throws on one word: valley to 1/4, then HALL.
await to(await word('Call my name', 'valley')); await click(450);
await to(await slot(0), 10); await click(800);
await to(await word('Call my name', 'valley')); await click(450);
await to(await slot(3), 10); await click(1600);

// 4. A line to 1/8.
const c = await word('Let it echo', 'Let'), d = await word('Let it echo', 'ring');
await move(c.l + 3, c.y + 2); await down(); await shot(120);
await move(d.x, d.y + 2, 10); await up(); await shot(600);
await to(await slot(1), 11); await click(1500);

// 5. Hover valley, take its throws off with the ✕.
await to(await word('Call my name', 'valley')); await shot(700);
const x = await box(`document.querySelectorAll('.w')[transcript.words.filter((x) => transcript.lines[x.line].text.startsWith('Call my name') && x.word === 'valley')[0].index].querySelector('.wx')`);
await move(x.x, x.y + 1, 6); await shot(500); await click(900);
await move(560, 380, 10); await click(2400);

writeFileSync(join(OUT, 'frames.txt'), list.map(([f, ms]) => `file '${f}'\nduration ${ms / 1000}`).join('\n') + `\nfile '${list.at(-1)[0]}'\n`);
console.log(JSON.stringify({ frames: list.length, seconds: list.reduce((s, [, ms]) => s + ms, 0) / 1000, thrown: await ev(`document.querySelectorAll('.w.thrown').length`), notice: await ev(`document.getElementById('notice')?.textContent`) }));
ws.close(); chrome.kill();
process.exit(0);
