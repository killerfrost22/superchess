const api = require('../engine.js')();
let st = api.newGame(); const out = [];
for (let i = 0; i < 160; i++) {
  const s = api.status(st); if (s.over) { out.push('[' + s.result + ' ' + s.reason + ']'); break; }
  const a = api.bestAction(st, { depth: 4, timeMs: 1500 });
  const info = api.searchInfo();
  out.push((st.turn === 'w' ? (Math.floor(st.ply / 2) + 1) + '. ' : '') + api.notation(st, a) + '{' + st.pw[st.turn] + ',' + info.score + '}');
  st = api.apply(st, a);
}
console.log(out.join(' '));
