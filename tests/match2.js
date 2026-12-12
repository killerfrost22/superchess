const api = require('../engine.js')();
const P = { easy:{depth:1,timeMs:300,noise:150}, med:{depth:2,timeMs:700,noise:25}, hard:{depth:4,timeMs:1500,noise:0} };
for (let g = 1; g <= 4; g++) {
  let st = api.newGame(); const log = [];
  let res;
  for (let i = 0; i < 400; i++) {
    const s = api.status(st); if (s.over) { res = s; break; }
    const p = Object.assign({ seed: g * 1000 + i }, P[st.turn === 'w' ? 'med' : 'hard']);
    const a = api.bestAction(st, p);
    log.push(api.notation(st, a) + '{' + api.searchInfo().score + '}');
    st = api.apply(st, a);
  }
  if (res && res.reason === 'fifty') {
    console.log('game', g, 'plies', st.ply, api.toFEN(st), JSON.stringify(st.pw));
    console.log(log.slice(-60).join(' '));
  }
}
