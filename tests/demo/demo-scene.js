(() => {
  if (!window.__go) {
    window.__go = 'running';
    (async () => {
      const B = Luna.TICKS_PER_BEAT, wait = (ms) => new Promise((r) => setTimeout(r, ms));
      while (!session || !document.querySelector('.slot')) await wait(100); await wait(500);
      await session.insertClip({ trackUid: 'LEAD VOX', sourceUid: 'take', startTick: 8 * B, stopTick: 8 * B + 160 * B, sourceStartNs: 0, sourceStopNs: 80e9, clipType: 'audio' });
      await wait(300); await rebind(); await wait(900);
      for (const [k, name] of [[0, '1/4'], [1, '1/8'], [2, 'PLATE'], [3, 'HALL'], [4, 'THICKEN'], [5, 'SLAP']]) {
        document.querySelectorAll('.slot')[k].querySelector('.main').click(); await wait(120);
        [...document.querySelectorAll('#picker-list [role=option]')].find((o) => o.textContent.trim().startsWith(name)).click(); await wait(200);
      }
      const e = document.getElementById('early'); e.value = '120'; e.dispatchEvent(new Event('change')); await wait(200);
      const W = transcript.words;
      const find = (line, word, nth = 0) => W.filter((w) => transcript.lines[w.line].text.startsWith(line) && w.word.replace(/[,.]/g, '') === word)[nth].index;
      const els = () => document.querySelectorAll('.w');
      const pick = async (a, b = a) => { els()[a].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); els()[b].dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })); await wait(60); };
      const key = async (n) => { document.dispatchEvent(new KeyboardEvent('keydown', { key: String(n), bubbles: true })); await wait(900); };
      await pick(find('Paper lanterns on', 'bends')); await key(4);
      await pick(find('Every promise', 'Every'), find('Every promise', 'promise')); await key(5);
      await pick(find('Hold the light', 'little'), find('Hold the light', 'longer')); await key(4);
      await pick(find('Let it echo', 'echo')); await key(1);
      await pick(find('Let it echo', 'let', 0), find('Let it echo', 'ring')); await key(2);
      await pick(find('Call my name', 'valley')); await key(1);
      await pick(find('Call my name', 'valley')); await key(3);
      await pick(find('I will answer', 'sing')); await key(3);
      await pick(find('I will set', 'free')); await key(2);
      await pick(find('Where the quiet', 'quiet'), find('Where the quiet', 'wait')); await key(4);
      await pick(find('Burning slow', 'night')); await key(4);
      await pick(find('If the dark', 'dark')); await key(6);
      await pick(find('We will carry', 'carry'), find('We will carry', 'light')); await wait(200);
      const v = els()[find('Call my name', 'valley')]; v.classList.add('xhover');
      window.__res = JSON.stringify({ words: W.length, thrown: document.querySelectorAll('.w.thrown').length, notice: document.getElementById('notice').textContent });
      window.__go = 'done';
    })().catch((e) => { window.__go = 'err ' + e.message + e.stack; });
  }
  return window.__go !== 'running';
})()
