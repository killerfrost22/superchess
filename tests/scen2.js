const api = require('../engine.js')();
function rootScores(fen, pw, d) {
  const st = api.fromFEN(fen, pw);
  for (const a of api.legalActions(st)) {
    const ch = api.apply(st, a);
    const reply = api.bestAction(ch, {depth: d - 1, timeMs: 5000});
    const info = api.searchInfo();
    console.log(d, api.notation(st, a).padEnd(18), 'score', reply ? -info.score : '(none)', 'reply', reply ? api.notation(ch, reply) : '-');
  }
}
rootScores('6k1/8/1b6/8/7p/6p1/5R2/3B2K1 w - - 0 1', {w:2,b:2}, 2);
