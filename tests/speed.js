const api = require('../engine.js')();
function run(label, st, opts) {
  const t = Date.now(); const a = api.bestAction(st, opts); const ms = Date.now() - t;
  console.log(label, JSON.stringify(a), api.notation(st, a), ms + 'ms', JSON.stringify(api.searchInfo()));
}
const g = api.newGame();
run('start hard', g, {depth:4, timeMs:1500});
const kiwi = api.fromFEN('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -', {w:6,b:6});
run('kiwi hard', kiwi, {depth:4, timeMs:1500});
const mid = api.fromFEN('r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 8', {w:8,b:7});
run('mid hard', mid, {depth:4, timeMs:1500});
const mid2 = api.fromFEN('r2q1rk1/1b2bppp/p2ppn2/1p6/3NP3/1BN1B3/PPP1QPPP/R4RK1 w - - 0 12', {w:10,b:10});
run('mid2 hard', mid2, {depth:4, timeMs:1500});
run('mid2 med', mid2, {depth:2, timeMs:700, noise:25, seed:1});
run('mid2 easy', mid2, {depth:1, timeMs:300, noise:150, seed:1});
run('mid2 d6', mid2, {depth:6, timeMs:10000});
