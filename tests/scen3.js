const api = require('../engine.js')();
function mateIn1For(st) { // does side to move have a mating action?
  for (const a of api.legalActions(st)) if (api.status(api.apply(st, a)).reason === 'checkmate') return api.notation(st, a);
  return null;
}
function analyse(fen, pw) {
  const st = api.fromFEN(fen, pw);
  console.log(fen, JSON.stringify(pw), 'status', JSON.stringify(api.status(st)));
  for (const a of api.legalActions(st)) {
    const ch = api.apply(st, a);
    console.log('  ', api.notation(st, a).padEnd(16), 'opponent mate-in-1:', mateIn1For(ch));
  }
  for (const [k, p] of Object.entries({ easy:{depth:1,timeMs:300,noise:150,seed:1}, med:{depth:2,timeMs:700,noise:25,seed:1}, hard:{depth:4,timeMs:1500} })) {
    const a = api.bestAction(st, p); console.log('   bot', k, api.notation(st, a), JSON.stringify(api.searchInfo()));
  }
}
analyse('4k3/8/8/3q4/5n1B/8/PPP3PP/7K w - - 0 1', {w:2, b:0});
