const PowerChess = require('../engine.js');
// worker-style reconstruction from source text only
const Rebuilt = new Function('return (' + PowerChess.toString() + ')')();
const api = Rebuilt();
console.log('rebuilt ok, perft3 =', api.perft(api.newGame(), 3, {powers:false}));
const presets = { easy:{depth:1,timeMs:300,noise:150,seed:1}, med:{depth:2,timeMs:700,noise:25,seed:1}, hard:{depth:4,timeMs:1500} };
function show(label, fen, pw) {
  const st = api.fromFEN(fen, pw);
  const acts = api.legalActions(st);
  console.log('\n' + label, fen, JSON.stringify(pw), 'legal:', acts.map(a => api.notation(st, a)).join(' '));
  for (const [k, p] of Object.entries(presets)) {
    const a = api.bestAction(st, p);
    console.log('  ', k, api.notation(st, a), JSON.stringify(api.searchInfo()));
  }
}
show('pierce-or-capture', '7k/8/8/Qb6/8/3B1n2/6PP/4r2K w - - 0 1', {w:3,b:3});
show('bishop-pin', '6k1/8/1b6/8/7p/6p1/5R2/3B2K1 w - - 0 1', {w:2,b:2});
show('convert-or-pin', '6k1/8/1b6/8/7p/2p3p1/1B3R2/6K1 w - - 0 1', {w:4,b:2});
