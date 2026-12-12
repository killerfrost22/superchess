const api = require('../engine.js')();
// random self-play positions, then time Hard preset
let seed = 12345; function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
const times = []; let worst = null;
for (let g = 0; g < 12; g++) {
  let st = api.newGame();
  const plies = 10 + Math.floor(rnd() * 40);
  for (let i = 0; i < plies; i++) {
    const acts = api.legalActions(st); if (!acts.length) break;
    // prefer normal moves to keep material on board
    const normal = acts.filter(a => a.t === 'move');
    const pool = rnd() < 0.8 && normal.length ? normal : acts;
    st = api.apply(st, pool[Math.floor(rnd() * pool.length)]);
    if (api.status(st).over) break;
  }
  if (api.status(st).over) continue;
  const t = Date.now(); const a = api.bestAction(st, {depth:4, timeMs:1500}); const ms = Date.now() - t;
  const info = api.searchInfo();
  times.push(ms);
  console.log(api.toFEN(st), 'pw', st.pw.w, st.pw.b, '->', api.notation(st, a), ms + 'ms depth', info.depth, 'nodes', info.nodes, 'score', info.score);
}
console.log('max', Math.max(...times), 'avg', times.reduce((a,b)=>a+b,0)/times.length);
