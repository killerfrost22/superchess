// Regression replay of the Power Chess playtest report (21 Dec 2026) through the engine API.
// Every sequence the report gives from move 1 is replayed: each report move must match exactly one legal action
// by the engine's own notation(). After every ply the power meters are checked against SPEC §1 accounting and every
// Revive against the SPEC §1 formula, both computed here independently. The report's observations are asserted
// at the point they were made.
// Usage: node tests/playtest-engine.js   (exits non-zero on any failure)
'use strict';
const assert = require('assert');
const path = require('path');
const api = require(path.join(__dirname, '..', 'engine.js'))();

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e && e.message || e).split('\n').join('\n      ')); }
}

const S = n => (n.charCodeAt(1) - 49) * 8 + (n.charCodeAt(0) - 97);
const at = (st, n) => st.b.charAt(S(n));

// FEN -> SPEC state (local parser, as in tests/edge-engine.js)
function pos(fen, o) {
  o = o || {};
  const [rows, turn, cs, ep, half, full] = fen.trim().split(/\s+/);
  const b = new Array(64).fill('.');
  rows.split('/').forEach((row, i) => {
    const r = 7 - i; let f = 0;
    for (const ch of row) { if (/\d/.test(ch)) f += +ch; else { b[r * 8 + f] = ch; f++; } }
  });
  const t = turn || 'w';
  return {
    b: b.join(''), turn: t, pw: o.pw || { w: 0, b: 0 }, cs: !cs || cs === '-' ? '' : cs, ep: !ep || ep === '-' ? -1 : S(ep),
    frz: [], wd: [], half: +(half || 0), ply: (Math.max(1, +(full || 1)) - 1) * 2 + (t === 'b' ? 1 : 0),
    caps: o.caps || { w: '', b: '' }, last: null, end: null
  };
}

// SPEC §1 Revive formula (copied from test-engine.js 'Revive: the piece follows the documented formula')
function makeRng(str) {
  let a = 2166136261;
  for (let i = 0; i < str.length; i++) a = Math.imul(a ^ str.charCodeAt(i), 16777619);
  a >>>= 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function expectedRevive(st) {
  const own = st.turn === 'w' ? st.caps.b : st.caps.w;
  let pool = '';
  for (const t of 'NBRQ') {
    const ch = st.turn === 'w' ? t : t.toLowerCase();
    pool += t.repeat(own.split(ch).length - 1);
  }
  if (!pool) return null;
  return pool.charAt(Math.floor(makeRng(st.b + st.ply)() * pool.length));
}

// SPEC §1 meter accounting, independent of the engine
const COST = { charge: 1, leap: 2, convert: 4, cannon: 4, pierce: 3 };
const countSide = (b, side) => { let n = 0; for (const c of b) if (c !== '.' && (side === 'w') === (c === c.toUpperCase())) n++; return n; };
function checkPly(prev, a, next, label) {
  const me = prev.turn, op = me === 'w' ? 'b' : 'w';
  const cap = a.t !== 'convert' && countSide(next.b, op) < countSide(prev.b, op);
  let want;
  if (a.t === 'revive') {
    assert.strictEqual(prev.pw[me], 10, label + ': Revive needs a full meter');
    want = 0;
    const piece = expectedRevive(prev);
    assert.strictEqual(a.piece, piece, label + ': Revive piece by the SPEC formula');
    assert.strictEqual(next.b[a.to], me === 'w' ? piece : piece.toLowerCase(), label + ': revived piece on the board');
  } else {
    want = prev.pw[me] - (a.t === 'move' ? 0 : COST[a.t]) + (a.t === 'move' ? 1 : 0) + (cap ? 1 : 0);
    assert.ok(prev.pw[me] >= (COST[a.t] || 0), label + ': affordable');
    want = Math.min(10, want);
  }
  assert.deepStrictEqual(next.pw, { [me]: want, [op]: prev.pw[op] }, label + ': meters after ' + api.notation(prev, a));
}

// report notation -> engine notation, normalising ×/x, –/-, →/->/"to", +/#
const norm = s => s.replace(/×/g, 'x').replace(/[–—]/g, '-').replace(/\s*(→|->|\bto\b)\s*/g, '>')
  .replace(/[+#]/g, '').replace(/\s+/g, ' ').trim();
function match(st, mv) {
  const hits = api.legalActions(st).filter(a => norm(api.notation(st, a)) === norm(mv));
  if (hits.length !== 1) {
    const close = api.legalActions(st).map(a => api.notation(st, a)).filter(n => n.split(/[ –×x→-]/)[0] === mv.split(/[ –×x→-]/)[0]);
    throw new Error('report move "' + mv + '" matches ' + hits.length + ' legal actions at ply ' + st.ply +
      ' (' + api.toFEN(st) + '); similar: ' + close.slice(0, 12).join(', '));
  }
  const n = api.notation(st, hits[0]);
  if (/[+#]$/.test(mv)) assert.ok(/[+#]$/.test(n), 'report says check after "' + mv + '", engine notation ' + n);
  return hits[0];
}
// replay moves from st; returns the list of states (states[i] before moves[i]) and actions
function replay(st, moves) {
  const states = [st], acts = [];
  for (const mv of moves) {
    const a = match(st, mv);
    const snap = JSON.stringify(st);
    const n = api.apply(st, a);
    assert.strictEqual(JSON.stringify(st), snap, 'apply left its input unchanged at "' + mv + '"');
    checkPly(st, a, n, '"' + mv + '"');
    states.push(n); acts.push(a); st = n;
  }
  return { states, acts, end: st };
}
// tokenise a move list: powers take two words ("Leap Nc6–e5×f3+"), everything else one
function moves(s) {
  const w = s.replace(/\b\d+(\.|…)+/g, ' ').replace(/…/g, ' ').trim().split(/\s+/), out = [];
  for (let i = 0; i < w.length; i++) {
    if (/^(Charge|Leap|Convert|Cannon|Pierce|Revive)$/.test(w[i])) {
      let m = w[i] + ' ' + w[++i];
      if (w[i + 1] === 'to') { m += ' to ' + w[i + 2]; i += 2; }
      out.push(m);
    } else out.push(w[i]);
  }
  return out;
}
const legalNames = st => api.legalActions(st).map(a => api.notation(st, a));
const START = api.newGame();

/* ---------------- Local two-player: Charge, en passant, Pierce, Convert, Cannon, Revive ---------------- */
let charge;
test('Start: both meters at 1 (SPEC §1)', () => assert.deepStrictEqual(START.pw, { w: 1, b: 1 }));
test('1.e3 d5 2.Charge e3–e5: en passant dxe4 is offered at once and removes the e5 pawn', () => {
  charge = replay(START, moves('1.e3 d5 2.Charge e3–e5'));
  const st = charge.end;
  assert.strictEqual(st.ep, S('e4'));
  const a = match(st, 'dxe4');
  const n = api.apply(st, a);
  checkPly(st, a, n, 'dxe4 e.p.');
  assert.deepStrictEqual([at(n, 'e5'), at(n, 'e4'), at(n, 'd5')], ['.', 'p', '.']);
  assert.strictEqual(n.caps.b, 'P');
});
test('…2…a6 3.a3: the en passant capture is no longer offered', () => {
  const r = replay(charge.end, moves('a6 3.a3'));
  assert.ok(!legalNames(r.end).some(x => /^dxe4/.test(x)));
  assert.strictEqual(r.end.ep, -1);
  charge = { end: r.end };
});
let pierce;
test('3…Pierce Qd8×d2+: screen d5 stays, d2 captured, White in check', () => {
  pierce = replay(charge.end, moves('Pierce Qd8×d2+')).end;
  assert.deepStrictEqual([at(pierce, 'd8'), at(pierce, 'd5'), at(pierce, 'd2')], ['.', 'p', 'q']);
  assert.strictEqual(api.status(pierce).check, true);
  assert.strictEqual(api.status(pierce).over, false);
});
test('In that check White\'s unrelated pawn moves are illegal', () => {
  for (const mv of ['a4', 'h3', 'h4', 'g3', 'b3', 'f3'])
    assert.ok(!legalNames(pierce).some(x => norm(x) === mv), mv + ' must be illegal in check');
  assert.ok(!api.isLegal(pierce, { t: 'move', from: S('h2'), to: S('h3') }));
});
let afterQxd2;
test('4.Qxd2 ends the check', () => {
  afterQxd2 = replay(pierce, ['Qxd2']).end;
  assert.strictEqual(api.inCheck(afterQxd2, 'w'), false);
  assert.strictEqual(at(afterQxd2, 'd2'), 'Q');
});
let preCannon;
test('4…h6 5.Bb5+ c6 6.Convert Bb5→c6: c6 becomes a white pawn, the bishop stays on b5, not a capture', () => {
  const r = replay(afterQxd2, moves('4…h6 5.Bb5+ c6 6.Convert Bb5→c6'));
  assert.deepStrictEqual([at(r.end, 'c6'), at(r.end, 'b5')], ['P', 'B']);
  assert.strictEqual(r.end.caps.w, r.states[r.states.length - 2].caps.w, 'Convert adds nothing to the captures');
  assert.strictEqual(r.end.half, 0, 'Convert resets the fifty-move clock');
  preCannon = replay(r.end, moves('6…h5 7.g4 hxg4 8.h4')).end;
});
test('8…Cannon Rh8×h4: h4 destroyed at range 4, rook stays on h8, pre-Cannon state untouched (Undo)', () => {
  const snap = JSON.stringify(preCannon);
  const n = replay(preCannon, ['Cannon Rh8×h4']).end;
  assert.deepStrictEqual([at(n, 'h4'), at(n, 'h8'), at(n, 'h5'), at(n, 'h6'), at(n, 'h7')], ['.', 'r', '.', '.', '.']);
  assert.strictEqual(JSON.stringify(preCannon), snap);
});
test('From the pre-Cannon state: 8…Nf6 9.c7+ (discovered check) Bd7 10.cxb8=N Rxb8 11.h5 Revive Ke8→Qd8', () => {
  const r = replay(preCannon, moves('8…Nf6 9.c7+'));
  assert.strictEqual(api.status(r.end).check, true, '9.c7 uncovers Bb5 on e8');
  const r2 = replay(r.end, moves('Bd7 10.cxb8=N Rxb8 11.h5'));
  assert.strictEqual(r2.end.pw.b, 10, 'Black has a full meter');
  const r3 = replay(r2.end, ['Revive Ke8→Qd8']);
  assert.deepStrictEqual([at(r3.end, 'd8'), r3.end.pw.b], ['q', 0]);
});
test('1.f3 e5 2.g4 Qh4+: check, not mate; Leap Ng1–h3–f2 is legal and blocks it', () => {
  const st = replay(START, moves('1.f3 e5 2.g4 Qh4+')).end;
  assert.deepStrictEqual(api.status(st), { over: false, result: null, reason: null, check: true });
  const n = replay(st, ['Leap Ng1–h3–f2']).end;
  assert.strictEqual(api.inCheck(n, 'w'), false);
  assert.strictEqual(at(n, 'f2'), 'N');
});

/* ---------------- Medium game ---------------- */
test('Medium game replays; castling, Pierce screens and the revived knight as reported', () => {
  const r = replay(START, moves('1.e4 Nc6 2.Nf3 Leap Nc6–e5×f3+ 3.gxf3 Nf6 4.Bc4 e5 5.O-O Bd6 6.Pierce Qd1×d6 cxd6 ' +
    '7.d3 O-O 8.Nc3 Qa5 9.Be3 Rd8 10.b4 Pierce Qa5×c3 11.Bd5 Nxd5 12.Revive Kg1→Ng2 Leap Nd5–f4–e2+ 13.Kh1 ' +
    'Leap Ne2–g3×f1 14.Rxf1 Qxb4 15.Leap Ng2–f4–d5 Qa3 16.Ne7+ Pierce Qa3×e7'));
  const s = i => r.states[i];
  assert.strictEqual(api.status(s(4)).check, true, '2…Leap gives check');
  assert.deepStrictEqual([at(s(9), 'g1'), at(s(9), 'f1'), at(s(9), 'e1'), at(s(9), 'h1')], ['K', 'R', '.', '.'], '5.O-O');
  assert.deepStrictEqual([at(s(11), 'd6'), at(s(11), 'd2')], ['Q', 'P'], '6.Pierce over d2');
  assert.deepStrictEqual([at(s(14), 'g8'), at(s(14), 'f8')], ['k', 'r'], '7…O-O');
  assert.deepStrictEqual([at(s(20), 'c3'), at(s(20), 'b4')], ['q', 'P'], '10…Pierce, b4 screen stays');
  assert.deepStrictEqual([at(s(23), 'g2'), s(23).pw.w], ['N', 0], '12.Revive: a knight, meter spent');
  assert.strictEqual(api.status(s(24)).check, true, '12…Leap Ne2+');
  assert.strictEqual(at(r.end, 'e7'), 'q');
});

/* ---------------- Hard game ---------------- */
let hard;
test('Hard game to 6.Bg5 replays', () => {
  hard = replay(START, moves('1.Nc3 e5 2.d4 exd4 3.Leap Ng1–f3×d4 Nc6 4.Leap Nd4–e6×d8 Kxd8 5.e4 Nf6 6.Bg5')).end;
});
test('6.Bg5: pinned Nf6 has no normal move; Leap f6–g8–e7 legal; no Leap leaves the g5–d8 line', () => {
  const from = api.legalActions(hard).filter(a => a.from === S('f6'));
  assert.deepStrictEqual(from.filter(a => a.t === 'move'), []);
  const names = from.map(a => norm(api.notation(hard, a)));
  assert.ok(names.includes(norm('Leap Nf6–g8–e7')), names.join(', '));
  for (const a of from) assert.ok(a.t === 'leap' && [S('e7'), S('g5')].includes(a.to), api.notation(hard, a));
});
test('Hard game 6…Leap Nf6–g8–e7 7.Nd5 … 11…Revive Kd8→Ne8: a knight, Black spends 10', () => {
  const r = replay(hard, moves('6…Leap Nf6–g8–e7 7.Nd5 f6 8.Convert Bg5→f6 gxf6 9.Bxf6 d6 10.Leap Nd5–b4×c6+ bxc6 11.Bxh8'));
  assert.strictEqual(r.states[4].b[S('f6')], 'P', '8.Convert');
  assert.strictEqual(r.end.pw.b, 10);
  const n = replay(r.end, ['Revive Kd8→Ne8']).end;
  assert.deepStrictEqual([at(n, 'e8'), n.pw.b], ['n', 0]);
});

/* ---------------- Easy game ---------------- */
let easy13;
test('Easy game replays to 14.Revive Kf2→Nf3 Ng4+', () => {
  const r = replay(START, moves('1.e4 Nc6 2.Leap Ng1–f3–e5 Nxe5 3.d4 Leap Ne5–d3×c1 4.Qxc1 b6 5.Pierce Qc1×c7 Qxc7 ' +
    '6.Nd2 e6 7.Bb5 g6 8.O-O Qxc2 9.f4 Qxd2 10.Rf2 Qxf2+ 11.Kxf2 Revive Ke8→Qe7 12.Bc6 dxc6 13.a3 Nf6 14.Revive Kf2→Nf3'));
  const s = i => r.states[i];
  assert.deepStrictEqual([at(s(9), 'c7'), at(s(9), 'c2')], ['Q', 'P'], '5.Pierce over c2');
  assert.deepStrictEqual([at(s(15), 'g1'), at(s(15), 'f1')], ['K', 'R'], '8.O-O');
  assert.deepStrictEqual([at(s(22), 'e7'), s(22).pw.b], ['q', 0], '11…Revive a queen');
  assert.deepStrictEqual([at(r.end, 'f3'), r.end.pw.w], ['N', 0], '14.Revive a knight');
  easy13 = r.end;
  const g = replay(easy13, ['Ng4+']).end;
  assert.strictEqual(api.status(g).check, true);
});
test('Alternative 14…Pierce Qe7×e4 over the e6 pawn', () => {
  const n = replay(easy13, ['Pierce Qe7×e4']).end;
  assert.deepStrictEqual([at(n, 'e7'), at(n, 'e6'), at(n, 'e4')], ['.', 'p', 'q']);
});

/* ---------------- Partial sequences rebuilt from FEN ---------------- */
// Leap mates and Revive blocks are covered in edge-engine.js / test-engine.js; the new feature here is that a
// knight revived onto the check line ("27.Revive Kg1→Nf2 blocked Qd4+") is pinned there afterwards.
test('Revive onto the check line blocks Qd4+; the revived knight is then pinned (only Leaps ending on e3)', () => {
  const st = pos('k7/8/8/8/3q4/8/6PP/6K1 w - - 0 30', { pw: { w: 10, b: 5 }, caps: { w: '', b: 'N' } });
  const rv = api.legalActions(st).filter(a => a.t === 'revive');
  assert.deepStrictEqual(rv.map(a => a.to), [S('f2')]);
  const n = replay(st, ['Revive Kg1→Nf2']).end;
  assert.strictEqual(api.inCheck(n, 'w'), false);
  const back = Object.assign({}, replay(n, ['Kb7']).end, { pw: { w: 10, b: 5 } });
  const fromF2 = api.legalActions(back).filter(a => a.from === S('f2'));
  assert.ok(fromF2.length > 0 && fromF2.every(a => a.t === 'leap' && a.to === S('e3')), JSON.stringify(fromF2));
});

console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
