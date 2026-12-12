const api = require('../engine.js')();
const g = api.newGame();
let t = Date.now();
for (let d = 1; d <= 4; d++) { const n = api.perft(g, d, {powers:false}); console.log('start', d, n, Date.now()-t, 'ms'); }
const kiwi = api.fromFEN('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -');
t = Date.now();
for (let d = 1; d <= 3; d++) { const n = api.perft(kiwi, d, {powers:false}); console.log('kiwi', d, n, Date.now()-t, 'ms'); }
const p3 = api.fromFEN('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -');
for (let d = 1; d <= 5; d++) console.log('p3', d, api.perft(p3, d, {powers:false}));
const p4 = api.fromFEN('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1');
for (let d = 1; d <= 3; d++) console.log('p4', d, api.perft(p4, d, {powers:false}));
const p5 = api.fromFEN('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8');
for (let d = 1; d <= 3; d++) console.log('p5', d, api.perft(p5, d, {powers:false}));
