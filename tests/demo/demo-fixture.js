globalThis.LunaMockSetup = (engine) => {
  globalThis.mockEngine = engine;
  const S = 1e9;
  engine.addSession('demo', { tracks: ['LEAD VOX', 'GTR'], name: 'Paper Lanterns' });
  [['d14', '1/4', 0xff5fb3d6], ['d18', '1/8', 0xffe7a24a], ['plate', 'PLATE', 0xff9a86e0], ['hall', 'HALL', 0xff5fc79a], ['thick', 'THICKEN', 0xffd99ad6], ['slap', 'SLAP', 0xffe2636f]]
    .forEach(([id, name, color]) => engine.addBus('demo', id, { name, busType: 'aux', color }));
  engine.addSource('pkg_demo', 'take', { name: 'lead.wav', lengthNs: 80 * S });
  const lines = [
    'Paper lanterns on the water, drifting where the river bends',
    'Every promise that we made here, every letter that we sent',
    'Hold the light a little longer',
    'Let it echo, let it ring',
    'Call my name across the valley',
    'I will answer when you sing',
    'Somewhere past the harbour lights',
    'Where the quiet waters wait',
    'I will set the paper free',
    'And let the river find the way',
    'Paper lanterns, paper lanterns',
    'Burning slow against the night',
    'If the dark comes down around us',
    'We will carry our own light',
  ];
  let at = 1.0;
  for (const text of lines) {
    const ws = text.split(' ');
    let off = 0;
    const words = ws.map((w, i) => {
      const len = (i === ws.length - 1 ? 0.62 : 0.2 + Math.min(0.18, w.length * 0.025)) * S;
      const o = { word: w, offset: Math.round(off), length: Math.round(len) };
      off += len + 0.07 * S;
      return o;
    });
    engine.addLyric('demo', { location: Math.round(at * S), length: Math.round(off), text, sourceUid: 'take', words });
    at += off / S + 1.3;
  }
};
