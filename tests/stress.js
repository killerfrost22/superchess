const api = require('../engine.js')();
let seed = 777; function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
let worstHard = 0, worstDeep = 0, worstHardFen = '';
for (let g = 0; g < 40; g++) {
  let st = api.newGame();
  const plies = 6 + Math.floor(rnd() * 50);
  for (let i = 0; i < plies; i++) {
    const acts = api.legalActions(st); if (!acts.length) break;
    const normal = acts.filter(a => a.t === 'move' && !a.cap);
    const pool = rnd() < 0.85 && normal.length ? normal : acts;   // keep material on, build power up
    st = api.apply(st, pool[Math.floor(rnd() * pool.length)]);
    if (api.status(st).over) break;
  }
  if (api.status(st).over) continue;
  st.pw = { w: 10, b: 10 };
  let t0 = Date.now(); api.bestAction(st, { depth: 4, timeMs: 1500 }); const h = Date.now() - t0;
  if (h > worstHard) { worstHard = h; worstHardFen = api.toFEN(st); }
  t0 = Date.now(); api.bestAction(st, { depth: 12, timeMs: 1500 }); const d = Date.now() - t0;
  worstDeep = Math.max(worstDeep, d);
}
console.log('worst Hard (pw 10/10):', worstHard, 'ms', worstHardFen);
console.log('worst depth-12 with timeMs 1500:', worstDeep, 'ms');
