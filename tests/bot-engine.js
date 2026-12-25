// Bot quality and speed check for engine.js (SPEC §2 bot presets).
//  1. 10 games Hard vs Easy, alternating colours, capped at 150 plies. Hard should win most.
//  2. How often each power is chosen by each preset, and a sample of the positions where Hard used one.
//  3. 20 Hard-preset searches on middlegame positions: max and median ms (must stay under timeMs 1500).
//  5. The bot plans without knowing which piece a Revive will bring back (SPEC §2).
//  6. Power draft (MODES.md D): Hard vs Easy with random draft sets for both sides (legal, within timeMs, Hard ahead), and
//     the worst-case branching positions with every draft power.
//  7. King of the hill (MODES.md I): Hard vs Easy, alone and with Surge, Blink or a shuffled start (legal, within timeMs,
//     Hard ahead).
//  8. Three-check (MODES.md J): Hard vs Easy, alone and with Surge, every draft power or a shuffled start (legal, within
//     timeMs, Hard ahead).
//  9. Atomic (MODES.md K): Hard vs Easy, alone and with Surge, every draft power or a shuffled start (legal, within
//     timeMs, Hard ahead).
// Every bot action is checked with isLegal. Each bot side uses its own engine instance, like the UI worker.
// Usage: node tests/bot-engine.js [games=10]   (exits non-zero on an illegal action, a slow search or a losing Hard score)
'use strict';
const path = require('path');
const PowerChess = require(process.env.ENGINE_PATH || path.join(__dirname, '..', 'engine.js'));
const ref = PowerChess();

const PRESET = {
  easy: { depth: 1, timeMs: 300, noise: 150 },
  medium: { depth: 2, timeMs: 700, noise: 25 },
  hard: { depth: 5, timeMs: 1500, noise: 10 }
};
const GAMES = +(process.argv[2] || 10);
const CAPPLY = 150;
let problems = [];

function material(st) {
  const V = { P: 1, N: 3, B: 3, R: 5, Q: 9 };
  let w = 0, b = 0;
  for (const c of st.b) { if (V[c]) w += V[c]; else if (V[c.toUpperCase()]) b += V[c.toUpperCase()]; }
  return w - b;
}

function playGame(whiteName, blackName, seed, powerLog, opts, cap) {
  const bots = { w: PowerChess(), b: PowerChess() };
  const names = { w: whiteName, b: blackName };
  let st = ref.newGame(opts);
  const CAP = cap || CAPPLY;
  const used = { w: {}, b: {} };
  let maxMs = 0;
  for (let ply = 0; ply < CAP; ply++) {
    const s = ref.status(st);
    if (s.over) return { result: s.result, reason: s.reason, plies: ply, used, maxMs, st };
    const side = st.turn;
    const opts = Object.assign({ seed: seed * 1000 + ply }, PRESET[names[side]]);
    const t0 = Date.now();
    const a = bots[side].bestAction(st, opts);
    const ms = Date.now() - t0;
    maxMs = Math.max(maxMs, ms);
    if (!a || !ref.isLegal(st, a)) { problems.push('illegal bot action ' + JSON.stringify(a) + ' in ' + ref.encode(st)); return { result: '*', reason: 'illegal', plies: ply, used, maxMs, st }; }
    if (ms > PRESET[names[side]].timeMs + 150) problems.push(names[side] + ' took ' + ms + 'ms (> timeMs) in ' + ref.encode(st));
    if (a.t !== 'move') {
      used[side][a.t] = (used[side][a.t] || 0) + 1;
      if (names[side] === 'hard' && powerLog.length < 12) powerLog.push('ply ' + ply + ' ' + side + ': ' + ref.notation(st, a));
    }
    st = ref.apply(st, a);
  }
  return { result: '*', reason: 'cap', plies: CAP, used, maxMs, st };
}

/* ---------- 1 + 2: Hard vs Easy ---------- */
const t0 = Date.now();
let hardPts = 0, easyPts = 0, unfinished = 0;
const hardUsed = {}, easyUsed = {};
const powerLog = [];
let hardMax = 0;
console.log('Hard vs Easy, ' + GAMES + ' games, cap ' + CAPPLY + ' plies');
for (let g = 0; g < GAMES; g++) {
  const hardIsWhite = g % 2 === 0;
  const r = playGame(hardIsWhite ? 'hard' : 'easy', hardIsWhite ? 'easy' : 'hard', g + 1, powerLog);
  const hs = hardIsWhite ? 'w' : 'b', es = hardIsWhite ? 'b' : 'w';
  for (const k in r.used[hs]) hardUsed[k] = (hardUsed[k] || 0) + r.used[hs][k];
  for (const k in r.used[es]) easyUsed[k] = (easyUsed[k] || 0) + r.used[es][k];
  hardMax = Math.max(hardMax, r.maxMs);
  let outcome;
  if (r.result === '1/2-1/2') { hardPts += 0.5; easyPts += 0.5; outcome = 'draw'; }
  else if (r.result === '1-0' || r.result === '0-1') {
    const hardWon = (r.result === '1-0') === hardIsWhite;
    if (hardWon) hardPts++; else easyPts++;
    outcome = hardWon ? 'Hard wins' : 'Easy wins';
  } else { unfinished++; outcome = 'unfinished (material ' + (hardIsWhite ? 1 : -1) * material(r.st) + ' for Hard)'; }
  console.log('  game ' + (g + 1) + ': Hard ' + (hardIsWhite ? 'White' : 'Black') + ' -> ' + outcome + ' (' + r.result + ' ' + r.reason + ', ' + r.plies + ' plies, slowest move ' + r.maxMs + 'ms)');
}
console.log('Score: Hard ' + hardPts + ' - Easy ' + easyPts + (unfinished ? ' (' + unfinished + ' unfinished at the cap)' : '') + ', ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
console.log('Powers used by Hard: ' + JSON.stringify(hardUsed) + '   by Easy: ' + JSON.stringify(easyUsed));
console.log('Some Hard power uses: \n    ' + powerLog.join('\n    '));
if (hardPts <= GAMES / 2) problems.push('Hard did not win most games vs Easy (' + hardPts + '/' + GAMES + ')');

/* ---------- 3: Hard search timing on middlegame positions ---------- */
// middlegame positions: Medium self-play for 18-36 plies from the start (powers accumulate), plus fixed FENs at high power
const positions = [];
for (let i = 0; positions.length < 14; i++) {
  const e = PowerChess();
  let st = ref.newGame();
  const n = 18 + (i * 7) % 19;
  for (let p = 0; p < n && !ref.status(st).over; p++) st = ref.apply(st, e.bestAction(st, Object.assign({ seed: i * 97 + p }, PRESET.medium)));
  if (!ref.status(st).over) positions.push(['selfplay-' + i + ' (ply ' + st.ply + ', pw ' + st.pw.w + '/' + st.pw.b + ')', st]);
}
const fens = [
  ['kiwipete 10/10', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 10, 10],
  ['qgd 8/7', 'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 8', 8, 7],
  ['sicilian 10/10', 'r2q1rk1/1b2bppp/p2ppn2/1p6/3NP3/1BN1B3/PPP1QPPP/R4RK1 w - - 0 12', 10, 10],
  ['open 6/9', 'r1b2rk1/pp3ppp/2n1pq2/3p4/3P4/2PBPN2/P4PPP/R2QK2R b KQ - 2 11', 6, 9],
  ['italian 10/10', 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5', 10, 10],
  ['ruy 10/10 black', 'r1bqkb1r/1ppp1ppp/p1n2n2/4p3/B3P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 3 5', 10, 10]
];
for (const [name, fen, w, b] of fens) positions.push([name, ref.fromFEN(fen, { w, b })]);
const times = [];
console.log('\nHard preset search times (' + positions.length + ' middlegame positions, fresh engine each):');
for (const [name, st] of positions) {
  const e = PowerChess();
  const t = Date.now();
  const a = e.bestAction(st, PRESET.hard);
  const ms = Date.now() - t;
  times.push(ms);
  const info = e.searchInfo ? e.searchInfo() : null;
  if (!ref.isLegal(st, a)) problems.push('Hard returned an illegal action in ' + name);
  console.log('  ' + name.padEnd(34) + String(ms).padStart(5) + 'ms  depth ' + (info ? info.depth : '?') + '  ' + ref.notation(st, a));
}
times.sort((x, y) => x - y);
const median = (times[9] + times[10]) / 2;
console.log('Hard timing: median ' + median + 'ms, max ' + times[times.length - 1] + 'ms (limit 1500ms); slowest Hard move in games ' + hardMax + 'ms');
if (times[times.length - 1] > 1650) problems.push('a Hard search exceeded timeMs: ' + times[times.length - 1] + 'ms');

/* ---------- 4: worst-case branching (not counted in the median above) ---------- */
// Huge action lists at full power (up to ~200 actions per node, most of them Leaps). The search must still
// respect timeMs and return a legal action.
const stress = [
  ['8 knights each 10/10', 'n1n1k1n1/1n1n1n1n/n1n1n1n1/8/8/N1N1N1N1/1N1N1N1N/N1N1K1N1 w - - 0 30'],
  ['heavy pieces 10/10', 'qqq1k1qq/rrnnbbnn/8/8/8/8/RRNNBBNN/QQQ1K1QQ w - - 0 30'],
  ['queen storm 10/10', 'q3k2q/1q4q1/8/3QQ3/3qq3/8/1Q4Q1/Q3K2Q w - - 0 30']
];
// Hard's budget scaled to this machine (1500 ms is 2.2 times what depth 4 of "8 knights" takes on an M4), so the check
// below means the same on a laptop and on a CI runner.
const knights = ref.fromFEN(stress[0][1], { w: 10, b: 10 }), t4 = Date.now();
PowerChess().bestAction(knights, { depth: 4, timeMs: 60000 });
const budget = Math.round((Date.now() - t4) * 2.2);
console.log('\nHard preset on worst-case branching positions (budget ' + budget + 'ms):');
for (const [name, fen] of stress) {
  const st = ref.fromFEN(fen, { w: 10, b: 10 });
  const e = PowerChess();
  const t = Date.now();
  const a = e.bestAction(st, { ...PRESET.hard, timeMs: budget });
  const ms = Date.now() - t;
  const ok = ref.isLegal(st, a);
  console.log('  ' + name.padEnd(24) + String(ms).padStart(5) + 'ms  ' + ref.legalActions(st).length + ' actions  depth ' + e.searchInfo().depth + '  ' + ref.notation(st, a) + (ok ? '' : '  ILLEGAL'));
  if (!ok) problems.push('Hard returned an illegal action in ' + name);
  if (ms > budget + 150) problems.push('Hard exceeded timeMs on ' + name + ': ' + ms + 'ms');
  // depth 5 can't finish here: Hard keeps its depth-4 move instead of searching on until the limit
  else if (ms >= budget) problems.push('Hard ran into its time limit on ' + name + ' (' + ms + 'ms) instead of stopping after the last depth that could finish');
}
{
  // a tiny time budget still returns a legal action
  const st = ref.fromFEN(stress[1][1], { w: 10, b: 10 });
  for (const tms of [1, 5]) {
    const t = Date.now(), a = PowerChess().bestAction(st, { depth: 4, timeMs: tms }), ms = Date.now() - t;
    if (!ref.isLegal(st, a) || ms > 60) problems.push('timeMs ' + tms + ': ' + ms + 'ms, legal ' + ref.isLegal(st, a));
  }
}

/* ---------- 5: the bot can't foresee what a Revive brings back ---------- */
{
  // The draw depends on the ply, and nothing else in these positions does. So the same position at different plies must
  // get the same action, whatever its Revive would bring back; only the piece in a chosen Revive may differ.
  let tested = 0, revives = 0;
  for (let i = 0; tested < 12; i++) {
    const e = PowerChess();
    let st = ref.newGame();
    for (let p = 0; !ref.status(st).over; p++) {
      const plies = [0, 2, 4, 6, 8, 10].map((d) => Object.assign({}, st, { ply: st.ply + d }));
      const drawn = plies.map((s) => { const r = ref.legalActions(s).find((x) => x.t === 'revive'); return r && r.piece; });
      if (new Set(drawn).size > 1) {
        const picks = plies.map((s) => PowerChess().bestAction(s, { depth: 3, timeMs: 60000, noise: 0 }));
        const plans = new Set(picks.map((a) => JSON.stringify(Object.assign({}, a, { piece: undefined }))));
        if (plans.size > 1) problems.push('the bot\'s action depends on what a Revive would bring back (' + drawn.join('') + '): ' + picks.map((a) => ref.notation(st, a)).join(' | '));
        picks.forEach((a, k) => { if (a.t === 'revive') { revives++; if (a.piece !== drawn[k]) problems.push('bestAction names a ' + a.piece + ' for a Revive that brings back a ' + drawn[k]); } });
        tested++;
        break;
      }
      st = ref.apply(st, e.bestAction(st, Object.assign({ seed: i * 131 + p }, PRESET.medium)));
    }
  }
  console.log('\nRevive draw hidden from the search: ' + tested + ' positions at 6 plies each, ' + revives + ' Revives chosen');
  if (!revives) problems.push('the Revive check never saw the bot choose a Revive');
}

/* ---------- 6: power draft ---------- */
{
  const SETS = [['BBBBBB', 'BBBBBB'], ['BABABA', 'ABABAB'], ['AABBAA', 'BBAABB'], ['ABBBBA', 'BAAAAB']];
  const t6 = Date.now(), used = {}, log = [];
  let hard = 0, easy = 0, slowest = 0;
  for (let g = 0; g < SETS.length; g++) {
    const hardIsWhite = g % 2 === 0, [w, b] = SETS[g];
    const r = playGame(hardIsWhite ? 'hard' : 'easy', hardIsWhite ? 'easy' : 'hard', 100 + g, log, { pw: { w, b } }, 80);
    for (const s of ['w', 'b']) for (const k in r.used[s]) used[k] = (used[k] || 0) + r.used[s][k];
    slowest = Math.max(slowest, r.maxMs);
    const hs = hardIsWhite ? '1-0' : '0-1';
    if (r.result === hs) hard++;
    else if (r.result === '1/2-1/2') { hard += 0.5; easy += 0.5; }
    else if (r.result !== '*') easy++;
    else if ((hardIsWhite ? 1 : -1) * material(r.st) > 0) hard += 0.5;   // unfinished at the cap: ahead in material
    console.log('  draft ' + w + '/' + b + ': Hard ' + (hardIsWhite ? 'White' : 'Black') + ' -> ' + r.result + ' ' + r.reason + ' after ' + r.plies + ' plies, material ' + (hardIsWhite ? 1 : -1) * material(r.st) + ' for Hard');
  }
  console.log('\nPower draft, Hard vs Easy (cap 80 plies): Hard ' + hard + ' - Easy ' + easy + ', slowest move ' + slowest + 'ms, ' + ((Date.now() - t6) / 1000).toFixed(1) + 's');
  console.log('  powers used: ' + JSON.stringify(used));
  if (hard <= easy) problems.push('Hard did not come out ahead of Easy in the draft games (' + hard + ' - ' + easy + ')');
  const opt = { surge: false, shuffle: false, clock: null, pw: { w: 'BBBBBB', b: 'BBBBBB' } };
  console.log('Hard preset on the worst-case positions with every draft power (budget ' + budget + 'ms):');
  for (const [name, fen] of stress) {
    const st = Object.assign(ref.fromFEN(fen, { w: 10, b: 10 }), { opt });
    const e = PowerChess(), t = Date.now();
    const a = e.bestAction(st, { ...PRESET.hard, timeMs: budget });
    const ms = Date.now() - t, ok = ref.isLegal(st, a);
    console.log('  ' + name.padEnd(24) + String(ms).padStart(5) + 'ms  ' + ref.legalActions(st).length + ' actions  depth ' + e.searchInfo().depth + '  ' + ref.notation(st, a) + (ok ? '' : '  ILLEGAL'));
    if (!ok) problems.push('Hard returned an illegal action in ' + name + ' with the draft powers');
    if (ms > budget + 150) problems.push('Hard exceeded timeMs on ' + name + ' with the draft powers: ' + ms + 'ms');
  }
}

/* ---------- 7: King of the hill ---------- */
{
  const OPTS = [{ hill: true }, { hill: true, surge: true }, { hill: true, pw: { w: 'AAAAAB', b: 'AAAAAB' } }, { hill: true, shuffle: true, seed: 7 }];
  const t7 = Date.now(), log = [];
  let hard = 0, easy = 0, slowest = 0, hills = 0;
  for (let g = 0; g < OPTS.length; g++) {
    const hardIsWhite = g % 2 === 0;
    const r = playGame(hardIsWhite ? 'hard' : 'easy', hardIsWhite ? 'easy' : 'hard', 200 + g, log, OPTS[g], 80);
    slowest = Math.max(slowest, r.maxMs);
    if (r.reason === 'hill') hills++;
    const hs = hardIsWhite ? '1-0' : '0-1';
    if (r.result === hs) hard++;
    else if (r.result === '1/2-1/2') { hard += 0.5; easy += 0.5; }
    else if (r.result !== '*') easy++;
    else if ((hardIsWhite ? 1 : -1) * material(r.st) > 0) hard += 0.5;   // unfinished at the cap: ahead in material
    console.log('  hill ' + JSON.stringify(OPTS[g]) + ': Hard ' + (hardIsWhite ? 'White' : 'Black') + ' -> ' + r.result + ' ' + r.reason + ' after ' + r.plies + ' plies');
  }
  console.log('\nKing of the hill, Hard vs Easy (cap 80 plies): Hard ' + hard + ' - Easy ' + easy + ', ' + hills + ' won on the hill, slowest move ' +
    slowest + 'ms, ' + ((Date.now() - t7) / 1000).toFixed(1) + 's');
  if (hard <= easy) problems.push('Hard did not come out ahead of Easy in the King of the hill games (' + hard + ' - ' + easy + ')');
}

/* ---------- 8: Three-check ---------- */
{
  const OPTS = [{ check3: true }, { check3: true, surge: true }, { check3: true, pw: { w: 'BBBBBB', b: 'BBBBBB' } }, { check3: true, shuffle: true, seed: 7 }];
  const t8 = Date.now(), log = [];
  let hard = 0, easy = 0, slowest = 0, thirds = 0;
  for (let g = 0; g < OPTS.length; g++) {
    const hardIsWhite = g % 2 === 0;
    const r = playGame(hardIsWhite ? 'hard' : 'easy', hardIsWhite ? 'easy' : 'hard', 300 + g, log, OPTS[g], 80);
    slowest = Math.max(slowest, r.maxMs);
    if (r.reason === 'checks') thirds++;
    const hs = hardIsWhite ? '1-0' : '0-1';
    if (r.result === hs) hard++;
    else if (r.result === '1/2-1/2') { hard += 0.5; easy += 0.5; }
    else if (r.result !== '*') easy++;
    else if ((hardIsWhite ? 1 : -1) * material(r.st) > 0) hard += 0.5;   // unfinished at the cap: ahead in material
    console.log('  three-check ' + JSON.stringify(OPTS[g]) + ': Hard ' + (hardIsWhite ? 'White' : 'Black') + ' -> ' + r.result + ' ' + r.reason + ' after ' + r.plies +
      ' plies, checks ' + JSON.stringify(r.st.chk));
  }
  console.log('\nThree-check, Hard vs Easy (cap 80 plies): Hard ' + hard + ' - Easy ' + easy + ', ' + thirds + ' won by a third check, slowest move ' +
    slowest + 'ms, ' + ((Date.now() - t8) / 1000).toFixed(1) + 's');
  if (hard <= easy) problems.push('Hard did not come out ahead of Easy in the Three-check games (' + hard + ' - ' + easy + ')');
}

/* ---------- 9: Atomic ---------- */
{
  const OPTS = [{ atomic: true }, { atomic: true, surge: true }, { atomic: true, pw: { w: 'BBBBBB', b: 'BBBBBB' } }, { atomic: true, shuffle: true, seed: 7 }];
  const t9 = Date.now(), log = [];
  let hard = 0, easy = 0, slowest = 0, blasts = 0;
  for (let g = 0; g < OPTS.length; g++) {
    const hardIsWhite = g % 2 === 0;
    const r = playGame(hardIsWhite ? 'hard' : 'easy', hardIsWhite ? 'easy' : 'hard', 400 + g, log, OPTS[g], 80);
    slowest = Math.max(slowest, r.maxMs);
    if (r.reason === 'explosion') blasts++;
    const hs = hardIsWhite ? '1-0' : '0-1';
    if (r.result === hs) hard++;
    else if (r.result === '1/2-1/2') { hard += 0.5; easy += 0.5; }
    else if (r.result !== '*') easy++;
    else if ((hardIsWhite ? 1 : -1) * material(r.st) > 0) hard += 0.5;   // unfinished at the cap: ahead in material
    console.log('  atomic ' + JSON.stringify(OPTS[g]) + ': Hard ' + (hardIsWhite ? 'White' : 'Black') + ' -> ' + r.result + ' ' + r.reason + ' after ' + r.plies + ' plies');
  }
  console.log('\nAtomic, Hard vs Easy (cap 80 plies): Hard ' + hard + ' - Easy ' + easy + ', ' + blasts + ' won by blowing up a king, slowest move ' +
    slowest + 'ms, ' + ((Date.now() - t9) / 1000).toFixed(1) + 's');
  if (hard <= easy) problems.push('Hard did not come out ahead of Easy in the Atomic games (' + hard + ' - ' + easy + ')');
}

if (problems.length) { console.log('\nFAIL:\n  ' + problems.join('\n  ')); process.exit(1); }
console.log('\nPASS');
