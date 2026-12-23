// Puzzles in the engine (MODES.md G): forcedWin, defence and makePuzzle, and every puzzle shipped in ui.html.
// forcedWin is checked against a plain reference search written here with the public API only (legalActions, apply,
// status), so the two share nothing but the rules.
// Usage: node tests/puzzles-engine.js   (exits non-zero on any failure)
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ENGINE = process.env.ENGINE_PATH || path.join(__dirname, '..', 'engine.js');
const api = require(ENGINE)();

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n      ')); }
}
const S = n => api.sq(n);
const pos = (fen, w, b, caps) => { const s = api.fromFEN(fen, { w, b }); if (caps) s.caps = caps; return s; };
const names = (st, acts) => acts.map(a => api.notation(st, a));
// the position an action leaves (two Leap paths to one square leave the same one)
const posKey = s => [s.b, s.turn, s.pw.w, s.pw.b, s.cs, s.ep, s.half, s.caps.w, s.caps.b].join('|');
const winner = side => side === 'w' ? '1-0' : '0-1';

/* ---------------- the reference: a plain search over the public API ---------------- */
// after the attacker A's action (s, the defender to move), with k more actions: has A won by force?
function refAfter(s, k, A) {
  const x = api.status(s);
  if (x.over) return x.result === winner(A);
  if (k <= 0) return false;
  return api.legalActions(s).every(d => {
    const s2 = api.apply(s, d);
    if (api.status(s2).over) return false;   // the attacker mated or stalemated, or a draw
    return api.legalActions(s2).some(a => refAfter(api.apply(s2, a), k - 1, A));
  });
}
function refWins(s, n) {
  if (api.status(s).over) return [];
  return api.legalActions(s).filter(a => refAfter(api.apply(s, a), n - 1, s.turn));
}
function sameMoves(st, n) {
  const key = a => JSON.stringify(a);
  const want = refWins(st, n).map(key).sort(), got = api.forcedWin(st, n).moves.map(key).sort();
  assert.deepStrictEqual(got, want, api.toFEN(st) + ' n=' + n);
}

/* ---------------- forcedWin on hand-made positions ---------------- */
// White: Kg1, Qd1, Pd5 (the screen), f2 g2 h2. Black: Kg8, Rd8, f7 g7 h7. Only Pierce reaches d8.
const PIERCE1 = pos('3r2k1/5ppp/8/3P4/8/8/5PPP/3Q2K1 w - - 0 30', 3, 0);
test('mate in 1 by a power: Pierce Qd1×d8# is the only win', () => {
  const r = api.forcedWin(PIERCE1, 1);
  assert.strictEqual(r.win, true);
  assert.deepStrictEqual(names(PIERCE1, r.moves), ['Pierce Qd1\u00d7d8#']);
  assert.deepStrictEqual(r.moves[0], { t: 'pierce', from: S('d1'), over: S('d5'), to: S('d8'), cap: true });
  assert.strictEqual(api.status(api.apply(PIERCE1, r.moves[0])).reason, 'checkmate');
  sameMoves(PIERCE1, 1);
});

test('without the power to pay for it, the same position has no win', () => {
  const st = pos('3r2k1/5ppp/8/3P4/8/8/5PPP/3Q2K1 w - - 0 30', 2, 0);
  assert.deepStrictEqual(api.forcedWin(st, 1), { win: false, moves: [] });
});

// White: Kc7, Re1, a6, d4. Black: Ka8, Ne4, a7, d5. Destroying the knight leaves Black no legal action; taking it with
// the rook lets d5xe4.
const CANNON_STALE = pos('k7/p1K5/P7/3p4/3Pn3/8/8/4R3 w - - 0 50', 4, 0);
test('a stalemate-win in 1: Cannon Re1×e4, and the normal capture is no win', () => {
  const r = api.forcedWin(CANNON_STALE, 1);
  assert.deepStrictEqual(r.moves, [{ t: 'cannon', from: S('e1'), target: S('e4') }]);
  const after = api.apply(CANNON_STALE, r.moves[0]);
  assert.deepStrictEqual(api.status(after), { over: true, result: '1-0', reason: 'stalemate', check: false });
  sameMoves(CANNON_STALE, 1);
});

test('a capture that leaves a draw by material is not a win', () => {
  // White: Ka1, Ng4. Black: Ke8, Rd7. Leaping onto d7 leaves K+N v K with the black king free.
  const st = pos('4k3/3r4/8/8/6N1/8/8/K7 w - - 0 50', 2, 0);
  const leap = api.legalActions(st).find(a => a.t === 'leap' && a.to === S('d7'));
  assert.ok(leap, 'the Leap onto d7 is legal');
  assert.deepStrictEqual(api.status(api.apply(st, leap)), { over: true, result: '1/2-1/2', reason: 'material', check: false });
  assert.deepStrictEqual(api.forcedWin(st, 1), { win: false, moves: [] });
  assert.strictEqual(api.forcedWin(st, 2).win, false);
});

test('the same capture wins when it also leaves no legal action (stalemate beats the material draw)', () => {
  // White: Kb6, Ng4. Black: Ka8, Rd7. The knight on d7 covers b8, the king a7 and b7. Two Leap paths, one position.
  const st = pos('k7/3r4/1K6/8/6N1/8/8/8 w - - 0 50', 2, 0);
  const r = api.forcedWin(st, 1);
  assert.deepStrictEqual(names(st, r.moves).sort(), ['Leap Ng4\u2013e5\u00d7d7', 'Leap Ng4\u2013f6\u00d7d7']);
  const ends = r.moves.map(a => api.apply(st, a));
  assert.strictEqual(posKey(ends[0]), posKey(ends[1]), 'both paths leave the same position');
  assert.strictEqual(new Set(r.moves.map(a => posKey(api.apply(st, a)))).size, 1);
  assert.deepStrictEqual(api.status(ends[0]), { over: true, result: '1-0', reason: 'stalemate', check: false });
  sameMoves(st, 1);
});

test('a Revive counts with the piece the position brings back', () => {
  // White: Ke2, Rd2, Rh5, a3; Black: Kc4, Rf8. White's lost pieces decide: with a queen among them this Revive
  // brings the queen to d3, mate; with only a knight to bring back there is no mate.
  const fen = '5r2/8/8/7R/2k5/P7/3RK3/8 w - - 13 56';
  const withQ = pos(fen, 10, 10, { w: 'nbpppqnpppprpb', b: 'QPNPPPBPBNPP' });
  const r = api.forcedWin(withQ, 1);
  assert.deepStrictEqual(names(withQ, r.moves), ['Revive Ke2\u2192Qd3#']);
  assert.strictEqual(r.moves[0].piece, 'Q');
  const onlyN = pos(fen, 10, 10, { w: 'nbpppqnpppprpb', b: 'N' });
  assert.deepStrictEqual(api.forcedWin(onlyN, 1), { win: false, moves: [] });
});

test('a win in 2: a normal capture, then a Revive that stalemates', () => {
  // White: Ke4, Rf7, Bf4; Black: Kb8, Re5. Kxe5, Ka8 (Kc8 loses at once to Rc7... as the search shows), then the
  // revived bishop on d6 takes the last squares.
  const st = pos('1k6/5R2/8/4r3/4KB2/8/8/8 w - - 0 66', 8, 5, { w: 'nprpqppppnbpppb', b: 'PBQPNNPPPRPP' });
  assert.strictEqual(api.forcedWin(st, 1).win, false);
  sameMoves(st, 2);
  const r = api.forcedWin(st, 2);
  assert.deepStrictEqual(names(st, r.moves), ['Kxe5']);
  let cur = api.apply(st, r.moves[0]);
  const d = api.defence(cur, 1);
  assert.strictEqual(api.notation(cur, d), 'Ka8');
  cur = api.apply(cur, d);
  const fin = api.forcedWin(cur, 1);
  assert.ok(fin.moves.some(a => a.t === 'revive'), names(cur, fin.moves).join(', '));
  const end = api.apply(cur, fin.moves.find(a => a.t === 'revive'));
  assert.deepStrictEqual(api.status(end), { over: true, result: '1-0', reason: 'stalemate', check: false });
});

test('a win in 2 for Black: Revive gives check, then the rook mates', () => {
  const st = pos('5r2/8/2R5/7R/3k4/P7/4K3/8 b - - 12 55', 10, 10, { w: 'nbpppqnpppprpb', b: 'QPNPPPBPBNPP' });
  assert.strictEqual(api.forcedWin(st, 1).win, false);
  sameMoves(st, 2);
  assert.ok(api.forcedWin(st, 2).moves.every(a => a.t === 'revive'));
});

test('a finished game or a lost position has no win and no defence', () => {
  const done = api.resign(PIERCE1, 'b');
  assert.deepStrictEqual(api.forcedWin(done, 1), { win: false, moves: [] });
  assert.strictEqual(api.defence(done, 1), null);
  const mated = api.apply(PIERCE1, api.forcedWin(PIERCE1, 1).moves[0]);
  assert.deepStrictEqual(api.forcedWin(mated, 2), { win: false, moves: [] });
  assert.strictEqual(api.defence(mated, 1), null);
  const drawn = pos('4k3/8/8/8/8/8/8/K5N1 w - - 0 50', 10, 10);
  assert.deepStrictEqual(api.forcedWin(drawn, 2), { win: false, moves: [] });
});

/* ---------------- defence ---------------- */
test('defence escapes a threatened mate, and the replies it avoids do lose', () => {
  // Black to move faces Pierce Qd1×d8#.
  const st = pos('3r2k1/5ppp/8/3P4/8/8/5PPP/3Q2K1 b - - 0 30', 3, 0);
  const d = api.defence(st, 1);
  assert.ok(api.isLegal(st, d));
  assert.strictEqual(api.forcedWin(api.apply(st, d), 1).win, false, 'the chosen reply holds');
  const losing = api.legalActions(st).filter(a => api.forcedWin(api.apply(st, a), 1).win);
  assert.deepStrictEqual(names(st, losing).sort(), ['Kf8', 'Kh8']);
  for (const a of api.legalActions(st)) {
    assert.strictEqual(api.forcedWin(api.apply(st, a), 1).win, refWins(api.apply(st, a), 1).length > 0);
  }
  assert.deepStrictEqual(api.defence(st, 1), d, 'deterministic');
});

test('defence with every reply lost picks the longest survival', () => {
  // After Kxe5 Black loses in 1 after some replies and in 2 after none; the reply chosen must leave White a win in 1
  // only, never an immediate end, and every other reply must not survive longer.
  const st = api.apply(pos('1k6/5R2/8/4r3/4KB2/8/8/8 w - - 0 66', 8, 5, { w: 'nprpqppppnbpppb', b: 'PBQPNNPPPRPP' }),
    { t: 'move', from: S('e4'), to: S('e5') });
  const d = api.defence(st, 1);
  for (const a of api.legalActions(st)) assert.strictEqual(api.forcedWin(api.apply(st, a), 1).win, true, api.notation(st, a));
  assert.ok(api.isLegal(st, d));
  assert.strictEqual(api.status(api.apply(st, d)).over, false);
});

/* ---------------- forcedWin against the reference on game positions ---------------- */
test('forcedWin(1) and (2) match the reference search on positions after every action of bot games', () => {
  let checked = 0, wins = 0;
  for (let g = 0; g < 6; g++) {
    let st = api.newGame();
    for (let i = 0; i < 90 && !api.status(st).over; i++) {
      if (i % 4 === 0) {
        const acts = api.legalActions(st);
        for (let j = 0; j < acts.length; j += (i % 8 === 0 ? 7 : 1)) {
          const c = api.apply(st, acts[j]), n = i % 8 === 0 ? 2 : 1;
          const want = refWins(c, n).map(a => JSON.stringify(a)).sort();
          assert.deepStrictEqual(api.forcedWin(c, n).moves.map(a => JSON.stringify(a)).sort(), want, api.toFEN(c) + ' n=' + n);
          checked++; if (want.length) wins++;
        }
      }
      st = api.apply(st, api.bestAction(st, { depth: 2, timeMs: 1e6, noise: 60, seed: g * 1000 + i }));
    }
  }
  assert.ok(checked > 1500 && wins >= 10, checked + ' positions, ' + wins + ' with a win');
});

/* ---------------- puzzles: the checks every puzzle must pass ---------------- */
const PIECE_COUNT = { P: 8, N: 2, B: 2, R: 2, Q: 1 };
// a position a game could plausibly reach, and a puzzle in exactly n; returns the facts the callers check further
function checkPuzzle(p) {
  const st = api.decode(p.st);
  const A = st.turn, D = A === 'w' ? 'b' : 'w';
  assert.ok(!st.opt, 'standard rules');
  assert.strictEqual(api.status(st).over, false);
  assert.strictEqual(api.inCheck(st, D), false, 'the side not to move is not in check');
  const kw = st.b.indexOf('K'), kb = st.b.indexOf('k');
  assert.ok(Math.max(Math.abs((kw & 7) - (kb & 7)), Math.abs((kw >> 3) - (kb >> 3))) > 1, 'kings apart');
  for (const side of ['w', 'b']) {
    // pieces on the board plus the ones the other side took: no more than a set (no promoted extras in a puzzle start)
    const lost = side === 'w' ? st.caps.b : st.caps.w;
    let total = 0;
    for (const t of 'PNBRQ') {
      const ch = side === 'w' ? t : t.toLowerCase();
      const c = st.b.split(ch).length - 1 + lost.split(ch).length - 1;
      assert.ok(c <= PIECE_COUNT[t], side + ' has ' + c + ' ' + t);
      total += c;
    }
    assert.ok(total <= 15);
  }
  // a forced win in exactly n, one first action by the position it leaves, and it is the solution's first move
  const r = api.forcedWin(st, p.n);
  assert.ok(r.win, 'a forced win in ' + p.n);
  if (p.n > 1) assert.strictEqual(api.forcedWin(st, p.n - 1).win, false, 'no faster win');
  assert.strictEqual(new Set(r.moves.map(a => posKey(api.apply(st, a)))).size, 1, 'one first move: ' + names(st, r.moves));
  assert.strictEqual(api.notation(st, r.moves[0]), p.sol[0]);
  // the main line: legal, the attacker's moves win in what is left, the defence holds as long as it can, a win at the end
  assert.strictEqual(p.sol.length, 2 * p.n - 1);
  let cur = st, powers = [];
  for (let i = 0; i < p.sol.length; i++) {
    const acts = api.legalActions(cur).filter(a => api.notation(cur, a) === p.sol[i]);
    assert.ok(acts.length >= 1, 'move ' + (i + 1) + ' ' + p.sol[i] + ' is legal');
    const a = acts[0], left = p.n - (i >> 1);
    if (i % 2 === 0) {
      assert.ok(api.forcedWin(cur, left).moves.some(w => JSON.stringify(w) === JSON.stringify(a)), p.sol[i] + ' wins');
      if (a.t !== 'move') powers.push(a.t);
    }
    cur = api.apply(cur, a);
    // after the defence the attacker still needs every action it has left: no reply in the line gives up sooner
    if (i % 2 === 1 && left - 2 >= 1) assert.strictEqual(api.forcedWin(cur, left - 2).win, false, p.sol[i] + ' holds');
  }
  const end = api.status(cur);
  assert.ok(end.over && end.result === winner(A), 'the line ends in a win');
  assert.ok(powers.length > 0, 'the solution uses a power');
  assert.ok(p.title.startsWith((end.reason === 'checkmate' ? 'Mate in ' : 'Win in ') + p.n + ': '), p.title);
  assert.ok(!/\b[a-h][1-8]\b/.test(p.hint), 'the hint names no square: ' + p.hint);
  return { st, first: r.moves[0], powers, reason: end.reason };
}

/* ---------------- makePuzzle ---------------- */
test('makePuzzle finds a win in 1 and a win in 2 for fixed seeds, the same each time', () => {
  for (const [seed, n] of [[1, 1], [3, 2]]) {
    const t0 = Date.now();
    const p = api.makePuzzle({ seed, timeMs: 20000, n });
    assert.ok(p, 'seed ' + seed + ' n ' + n);
    assert.ok(Date.now() - t0 < 20000);
    assert.deepStrictEqual(Object.keys(p).sort(), ['hint', 'n', 'sol', 'st', 'title']);
    assert.strictEqual(p.n, n);
    assert.strictEqual(typeof p.st, 'string');
    const f = checkPuzzle(p);
    assert.ok(/^Start with your (pawn|knight|bishop|rook|queen|king)\.$/.test(p.hint), p.hint);
    assert.deepStrictEqual(api.makePuzzle({ seed, timeMs: 20000, n }), p, 'deterministic');
    if (n === 1) assert.notStrictEqual(f.first.t, 'move', 'a win in 1 is the power itself');
  }
});

test('makePuzzle gives up after timeMs', () => {
  const t0 = Date.now();
  const p = api.makePuzzle({ seed: 5, timeMs: 1, n: 2 });
  assert.strictEqual(p, null);
  assert.ok(Date.now() - t0 < 1000, 'returned after ' + (Date.now() - t0) + ' ms');
});

/* ---------------- the shipped puzzles ---------------- */
const UI = fs.readFileSync(path.join(__dirname, '..', 'ui.html'), 'utf8');
const block = /\/\*puzzles:start\*\/([\s\S]*?)\/\*puzzles:end\*\//.exec(UI);
const PUZZLES = block ? new Function(block[1] + '\nreturn PUZZLES;')() : [];

test('ui.html ships the puzzles right after the engine, between their markers', () => {
  assert.ok(block, 'markers found');
  assert.strictEqual(UI.split('/*puzzles:start*/').length, 2);
  assert.ok(/\/\*__ENGINE__\*\/\r?\n\/\*puzzles:start\*\//.test(UI), 'right after the /*__ENGINE__*/ line');
  const ids = PUZZLES.map(p => p.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'ids are unique');
  const group = pre => ids.filter(id => id.startsWith(pre + '-'));
  assert.deepStrictEqual(group('w1'), Array.from({ length: 12 }, (_, i) => 'w1-' + String(i + 1).padStart(2, '0')));
  assert.deepStrictEqual(group('w2'), Array.from({ length: 12 }, (_, i) => 'w2-' + String(i + 1).padStart(2, '0')));
  assert.deepStrictEqual(group('h'), Array.from({ length: 6 }, (_, i) => 'h-0' + (i + 1)));
  assert.strictEqual(ids.length, 30);
  for (const p of PUZZLES) {
    assert.deepStrictEqual(Object.keys(p), ['id', 'n', 'title', 'hint', 'st', 'sol']);
    assert.strictEqual(p.n, p.id.startsWith('w1') ? 1 : p.id.startsWith('w2') ? 2 : p.n);
    if (p.id.startsWith('h')) assert.ok(p.n === 2 || p.n === 3);
  }
});

const facts = {};
for (const p of PUZZLES) test('puzzle ' + p.id + ' (' + p.title + ')', () => { facts[p.id] = checkPuzzle(p); });

test('forcedWin(3) matches the reference search on the win-in-3 puzzles', () => {
  const three = PUZZLES.filter(p => p.n === 3);
  assert.ok(three.length >= 1);
  for (const p of three) sameMoves(api.decode(p.st), 3);
});

test('the puzzles feature all six powers, some stalemate-wins, and harder ones', () => {
  const used = new Set(Object.values(facts).flatMap(f => f.powers));
  assert.deepStrictEqual([...used].sort(), ['cannon', 'charge', 'convert', 'leap', 'pierce', 'revive']);
  assert.ok(Object.values(facts).filter(f => f.reason === 'stalemate').length >= 2, 'stalemate-wins');
  for (const p of PUZZLES.filter(q => q.id.startsWith('w1'))) assert.notStrictEqual(facts[p.id].first.t, 'move', p.id);
  // a harder one is a win in 3, or a win in 2 whose first move is quiet (no check, no capture) or gives material away
  for (const p of PUZZLES.filter(q => q.id.startsWith('h'))) {
    if (p.n === 3) continue;
    assert.ok(!/[+#\u00d7x]/.test(p.sol[0]) || /x|\u00d7/.test(p.sol[1]), p.id + ': ' + p.sol[0]);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
