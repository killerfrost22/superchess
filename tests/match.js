const api = require('../engine.js')();
const P = { easy:{depth:1,timeMs:300,noise:150}, med:{depth:2,timeMs:700,noise:25}, hard:{depth:4,timeMs:1500,noise:0} };
function game(wName, bName, seed) {
  let st = api.newGame(); const used = {}; let maxMs = 0;
  for (let i = 0; i < 400; i++) {
    const s = api.status(st); if (s.over) return { res: s.result, why: s.reason, plies: i, used, maxMs };
    const p = Object.assign({ seed: seed * 1000 + i }, P[st.turn === 'w' ? wName : bName]);
    const t0 = Date.now(); const a = api.bestAction(st, p); maxMs = Math.max(maxMs, Date.now() - t0);
    if (!api.isLegal(st, a)) throw new Error('illegal');
    if (a.t !== 'move') used[a.t] = (used[a.t] || 0) + 1;
    st = api.apply(st, a);
  }
  return { res: '*', why: 'limit', plies: 400, used, maxMs };
}
for (const [w, b] of [['hard','easy'],['easy','hard'],['hard','med'],['med','hard'],['med','easy']]) {
  const tally = {}; const allUsed = {}; let maxMs = 0;
  for (let g = 0; g < 4; g++) {
    const r = game(w, b, g + 1);
    tally[r.res + ' ' + r.why] = (tally[r.res + ' ' + r.why] || 0) + 1;
    for (const k in r.used) allUsed[k] = (allUsed[k] || 0) + r.used[k];
    maxMs = Math.max(maxMs, r.maxMs);
  }
  console.log(w, 'vs', b, JSON.stringify(tally), 'powers', JSON.stringify(allUsed), 'max move ms', maxMs);
}
