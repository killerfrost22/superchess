// Hand-crafted edge cases for engine.js against SPEC §1–2 (rules version 3: Revive, the mover's power gain;
// version 2: Convert, Pierce, stalemate wins).
// Every expectation below is worked out by hand from SPEC.md. Positions are built from FEN by a local parser
// (the SPEC state shape), so the only engine functions used are the public API of SPEC §2.
// Usage: node tests/edge-engine.js   (exits non-zero on any failure)
'use strict';
const assert = require('assert');
const path = require('path');
const ENGINE = process.env.ENGINE_PATH || path.join(__dirname, '..', 'engine.js');
const api = require(ENGINE)();

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + String(e && e.message || e).split('\n').join('\n      ')); }
}

// square names, independent of the engine
const S = n => (n.charCodeAt(1) - 49) * 8 + (n.charCodeAt(0) - 97);
const nm = x => (typeof x === 'number' ? 'abcdefgh'[x & 7] + ((x >> 3) + 1) : x);

// FEN -> SPEC state with power 0/0; pos() then applies o.pw and optional o.ep / o.cs / o.caps overrides.
function fromFEN(fen) {
  const [rows, turn, cs, ep, half, full] = fen.trim().split(/\s+/);
  const b = new Array(64).fill('.');
  rows.split('/').forEach((row, i) => {
    const r = 7 - i; let f = 0;
    for (const ch of row) { if (/\d/.test(ch)) f += +ch; else { b[r * 8 + f] = ch; f++; } }
  });
  const t = turn || 'w';
  return {
    b: b.join(''), turn: t, pw: { w: 0, b: 0 }, cs: !cs || cs === '-' ? '' : cs, ep: !ep || ep === '-' ? -1 : S(ep),
    frz: [], wd: [], half: +(half || 0), ply: (Math.max(1, +(full || 1)) - 1) * 2 + (t === 'b' ? 1 : 0),
    caps: { w: '', b: '' }, last: null, end: null
  };
}
function pos(fen, o) {
  o = o || {};
  const st = fromFEN(fen);
  if (o.pw) st.pw = { w: o.pw.w, b: o.pw.b };
  if (o.ep) st.ep = S(o.ep);
  if (o.cs !== undefined) st.cs = o.cs;
  if (o.caps) st.caps = { w: o.caps.w || '', b: o.caps.b || '' };
  return st;
}
function acts(st, t, from) { return api.legalActions(st).filter(a => (!t || a.t === t) && (from === undefined || a.from === S(from))); }
function targets(st, t, from) { return acts(st, t, from).map(a => nm(a.target !== undefined ? a.target : a.to)).sort(); }
const SQKEYS = ['from', 'to', 'mid', 'target', 'over'];
function find(st, sp) {
  return api.legalActions(st).filter(a => Object.keys(sp).every(k => a[k] === (SQKEYS.includes(k) ? S(sp[k]) : sp[k])));
}
function one(st, sp) {
  const f = find(st, sp);
  assert.strictEqual(f.length, 1, 'expected exactly one action ' + JSON.stringify(sp) + ', got ' + JSON.stringify(f));
  return f[0];
}
function play(st, sp) { return api.apply(st, one(st, sp)); }
function list(st) { return api.legalActions(st).map(a => api.notation(st, a)).sort(); }
function stat(st) { const s = api.status(st); return { over: s.over, result: s.result, reason: s.reason, check: s.check }; }

/* ---------------- COST table / power list (v3) ---------------- */
test('COST is {charge:1, leap:2, convert:4, cannon:4, pierce:3, revive:10}, MAXP 10; POWERS lists the six v3 powers', () => {
  assert.deepStrictEqual(Object.assign({}, api.COST), { charge: 1, leap: 2, convert: 4, cannon: 4, pierce: 3, revive: 10 });
  assert.strictEqual(api.MAXP, 10);
  const p = api.POWERS.map(x => x.t + ':' + x.piece + ':' + x.cost).sort();
  assert.deepStrictEqual(p, ['cannon:R:4', 'charge:P:1', 'convert:B:4', 'leap:N:2', 'pierce:Q:3', 'revive:K:10']);
});
test('v2 state: newGame and every applied state have frz [] and wd []', () => {
  let st = api.newGame();
  assert.deepStrictEqual([st.frz, st.wd], [[], []]);
  st = pos('3r3k/8/8/8/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 10, b: 10 } });
  for (const a of api.legalActions(st)) {
    const n = api.apply(st, a);
    assert.deepStrictEqual([n.frz, n.wd], [[], []], api.notation(st, a));
  }
});

/* ---------------- Cannon ---------------- */
test('Cannon: friend at range 2 blocks an enemy at range 3 (no shot)', () => {
  const st = pos('7k/8/8/8/n7/P7/8/R6K w - - 0 1', { pw: { w: 10, b: 0 } });
  assert.deepStrictEqual(targets(st, 'cannon'), []);
});
test('Cannon: enemy at range 5 -> no shot; at range 4 -> shot', () => {
  assert.deepStrictEqual(targets(pos('7k/8/n7/8/8/8/8/R6K w - - 0 1', { pw: { w: 10, b: 0 } }), 'cannon'), []);
  assert.deepStrictEqual(targets(pos('7k/8/8/n7/8/8/8/R6K w - - 0 1', { pw: { w: 10, b: 0 } }), 'cannon'), ['a5']);
});
test('Cannon: needs 4 power', () => {
  assert.deepStrictEqual(targets(pos('7k/8/8/n7/8/8/8/R6K w - - 0 1', { pw: { w: 3, b: 0 } }), 'cannon'), []);
});
test('Cannon: king first in line -> no shot, nothing behind it', () => {
  const st = pos('8/8/8/n7/k7/8/8/R6K w - - 0 1', { pw: { w: 10, b: 0 } });
  assert.deepStrictEqual(targets(st, 'cannon'), []);
});
test('Cannon: capture gives +1 power, resets the clock, clears the castling right of a rook on its home square', () => {
  const st = pos('r3k2r/8/8/8/7R/8/8/4K3 w kq - 37 30', { pw: { w: 10, b: 2 } });
  const a = one(st, { t: 'cannon', target: 'h8' });
  const n = api.apply(st, a);
  assert.strictEqual(n.b[S('h8')], '.');
  assert.strictEqual(n.b[S('h4')], 'R', 'rook does not move');
  assert.strictEqual(n.pw.w, 7, '10 - 4 + 1');
  assert.strictEqual(n.pw.b, 2, 'the side that did not move gains nothing');
  assert.strictEqual(n.half, 0);
  assert.strictEqual(n.cs, 'q');
  assert.strictEqual(api.notation(st, a), 'Cannon Rh4×h8');
});

/* ---------------- Convert (bishop, cost 4) ---------------- */
test('Convert: only an ENEMY PAWN on one of the 4 diagonally touching squares (not orthogonal, not distance 2, not a non-pawn, not a friend)', () => {
  // Bd4. Black pawns c5, e5 (diagonal, adjacent) -> yes; d5 (orthogonal) no; b6 (diagonal, distance 2) no;
  // e3 black knight (adjacent diagonal, not a pawn) no; c3 white pawn (friendly) no.
  const fen = '7k/8/1p6/2ppp3/3B4/2P1n3/8/7K w - - 0 1';
  assert.deepStrictEqual(targets(pos(fen, { pw: { w: 10, b: 0 } }), 'convert'), ['c5', 'e5']);
  assert.ok(acts(pos(fen, { pw: { w: 10, b: 0 } }), 'convert').every(a => a.from === S('d4')));
});
test('Convert: needs 4 power', () => {
  const fen = '7k/8/1p6/2ppp3/3B4/2P1n3/8/7K w - - 0 1';
  assert.deepStrictEqual(targets(pos(fen, { pw: { w: 3, b: 0 } }), 'convert'), []);
  assert.deepStrictEqual(targets(pos(fen, { pw: { w: 4, b: 0 } }), 'convert'), ['c5', 'e5']);
});
test('Convert: pawn switches sides in place, bishop stays; -4 power, no capture bonus, nothing captured, clock reset; notation', () => {
  const st = pos('7k/8/1p6/2ppp3/3B4/2P1n3/8/7K w - - 37 30', { pw: { w: 10, b: 2 } });
  const a = one(st, { t: 'convert', target: 'c5' });
  assert.ok(!a.cap, 'convert is not a capture');
  assert.strictEqual(api.notation(st, a), 'Convert Bd4→c5');
  const n = api.apply(st, a);
  assert.strictEqual(n.b[S('c5')], 'P', 'now a white pawn');
  assert.strictEqual(n.b[S('d4')], 'B', 'bishop does not move');
  const diff = []; for (let i = 0; i < 64; i++) if (n.b[i] !== st.b[i]) diff.push(nm(i));
  assert.deepStrictEqual(diff, ['c5'], 'only the target square changes');
  assert.deepStrictEqual(n.pw, { w: 6, b: 2 }, '10 - 4 (no capture bonus, no turn gain); black untouched');
  assert.deepStrictEqual(n.caps, { w: '', b: '' });
  assert.strictEqual(n.half, 0, 'irreversible: resets the 50-move clock');
  assert.strictEqual(n.turn, 'b');
  assert.strictEqual(n.ep, -1);
});
test('Convert: the converted pawn moves as the converter\'s pawn (white pawn on c5 goes to c6 and takes on b6)', () => {
  let st = pos('7k/8/1p6/2ppp3/3B4/2P1n3/8/7K w - - 0 1', { pw: { w: 10, b: 0 } });
  st = play(st, { t: 'convert', target: 'c5' });
  st = play(st, { t: 'move', from: 'h8', to: 'g8' });
  assert.deepStrictEqual(targets(st, 'move', 'c5'), ['b6', 'c6']);
});
test('Black converts: the white pawn becomes a black pawn and moves down the board', () => {
  // black Be3 converts the white pawn on d2 (black's 7th rank) -> it promotes on its next step d2-d1
  let st = pos('7K/8/8/8/8/4b3/3P4/7k b - - 0 1', { pw: { w: 0, b: 4 } });
  const a = one(st, { t: 'convert', from: 'e3', target: 'd2' });
  assert.strictEqual(api.notation(st, a), 'Convert Be3→d2');
  st = api.apply(st, a);
  assert.strictEqual(st.b[S('d2')], 'p');
  assert.deepStrictEqual(st.pw, { w: 0, b: 0 });
  st = play(st, { t: 'move', from: 'h8', to: 'g8' });
  const pr = acts(st, 'move', 'd2');
  assert.deepStrictEqual(pr.map(x => nm(x.to) + x.promo).sort(), ['d1B', 'd1N', 'd1Q', 'd1R'], 'one action per promotion piece');
  const q = api.apply(st, pr.find(x => x.promo === 'Q'));
  assert.strictEqual(q.b[S('d1')], 'q');
});
test('Convert that removes the checking pawn is legal; the converted pawn later double-steps from its own 2nd rank', () => {
  // black pawn d2 checks Ke1 (protected by Rd8, so Kxd2 is illegal). Bc1 converts it.
  let st = pos('3r3k/8/8/8/8/8/3p4/2B1K3 w - - 0 1', { pw: { w: 4, b: 0 } });
  assert.strictEqual(api.inCheck(st), true);
  const a = one(st, { t: 'convert', from: 'c1', target: 'd2' });
  st = api.apply(st, a);
  assert.strictEqual(st.b[S('d2')], 'P');
  assert.strictEqual(api.inCheck(st, 'w'), false, 'check is gone');
  assert.strictEqual(api.status(st).over, false);
  st = play(st, { t: 'move', from: 'h8', to: 'g8' });
  // d2 is White's pawn starting rank: normal double step (not Charge), sets the en passant square
  assert.strictEqual(find(st, { t: 'charge', from: 'd2' }).length, 0, 'no Charge from the starting rank');
  const dbl = one(st, { t: 'move', from: 'd2', to: 'd4' });
  const n = api.apply(st, dbl);
  assert.strictEqual(n.b[S('d4')], 'P');
  assert.strictEqual(n.ep, S('d3'));
});
test('Convert that leaves the own king in check is illegal', () => {
  // Kh1 checked by the rook h8: converting c5 does not help
  assert.deepStrictEqual(targets(pos('7r/k7/8/2p5/3B4/8/8/7K w - - 0 1', { pw: { w: 4, b: 0 } }), 'convert'), []);
  assert.deepStrictEqual(targets(pos('6r1/k7/8/2p5/3B4/8/8/7K w - - 0 1', { pw: { w: 4, b: 0 } }), 'convert'), ['c5'], 'legal without the check');
  // double check by pawns d4 and f4: converting d4 still leaves f4 giving check
  assert.deepStrictEqual(targets(pos('7k/8/8/8/3p1p2/2B1K3/8/8 w - - 0 1', { pw: { w: 4, b: 0 } }), 'convert'), []);
});
test('Converted pawn on its 7th rank promotes on its next step', () => {
  let st = pos('8/4p3/3B4/7k/8/8/8/K7 w - - 0 1', { pw: { w: 4, b: 0 } });
  st = play(st, { t: 'convert', from: 'd6', target: 'e7' });
  assert.strictEqual(st.b[S('e7')], 'P');
  st = play(st, { t: 'move', from: 'h5', to: 'h4' });
  const pr = acts(st, 'move', 'e7');
  assert.deepStrictEqual(pr.map(x => nm(x.to) + x.promo).sort(), ['e8B', 'e8N', 'e8Q', 'e8R']);
  assert.strictEqual(api.apply(st, pr.find(x => x.promo === 'N')).b[S('e8')], 'N');
});
test('Convert can give check (the new pawn attacks the king): notation has +', () => {
  const st = pos('6k1/5p2/4B3/8/8/8/8/K7 w - - 0 1', { pw: { w: 4, b: 0 } });
  const a = one(st, { t: 'convert', target: 'f7' });
  assert.strictEqual(api.notation(st, a), 'Convert Be6→f7+');
  const n = api.apply(st, a);
  assert.strictEqual(api.inCheck(n), true);
  assert.strictEqual(api.status(n).over, false);
});
test('Check that only a Convert answers is not mate; without the power it is mate', () => {
  // pawn g2 checks Kh1 (protected by Be4); g1 covered by Nh3; Bf1 is pinned on rank 1 by Ra1 so Bxg2 is illegal;
  // converting g2 keeps the bishop on the pin line.
  const fen = '7k/8/8/8/4b3/7n/6pP/r4B1K w - - 0 1';
  const st = pos(fen, { pw: { w: 4, b: 0 } });
  assert.deepStrictEqual(list(st), ['Convert Bf1→g2']);
  assert.deepStrictEqual(stat(st), { over: false, result: null, reason: null, check: true });
  assert.deepStrictEqual(stat(pos(fen, { pw: { w: 3, b: 0 } })), { over: true, result: '0-1', reason: 'checkmate', check: true });
});

/* ---------------- Pierce (queen, cost 3) ---------------- */
test('Pierce over one FRIENDLY screen, with empty squares on both sides of it', () => {
  // Qd1, d2 empty, Pd3 (screen), d4-d7 empty, black rook d8
  const st = pos('3r3k/8/8/8/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 3, b: 0 } });
  const p = acts(st, 'pierce');
  assert.strictEqual(p.length, 1, JSON.stringify(p));
  assert.deepStrictEqual([nm(p[0].from), nm(p[0].over), nm(p[0].to), p[0].cap], ['d1', 'd3', 'd8', true]);
  const n = api.apply(st, p[0]);
  assert.strictEqual(n.b[S('d8')], 'Q', 'queen lands on the target');
  assert.strictEqual(n.b[S('d1')], '.');
  assert.strictEqual(n.b[S('d3')], 'P', 'screen untouched');
  assert.strictEqual(api.notation(st, p[0]), 'Pierce Qd1×d8+');
});
test('Pierce over one ENEMY screen (the screen itself could also be taken normally)', () => {
  const st = pos('3r3k/8/8/8/3n4/8/8/3QK3 w - - 0 1', { pw: { w: 3, b: 0 } });
  assert.deepStrictEqual(acts(st, 'pierce').map(a => nm(a.over) + '>' + nm(a.to)), ['d4>d8']);
  assert.strictEqual(find(st, { t: 'move', from: 'd1', to: 'd4' }).length, 1);
  const n = play(st, { t: 'pierce', over: 'd4', to: 'd8' });
  assert.strictEqual(n.b[S('d4')], 'n', 'enemy screen untouched');
  assert.strictEqual(n.b[S('d8')], 'Q');
});
test('Pierce over a KING screen (own king; an enemy king as first piece on the line would already be in check)', () => {
  const st = pos('3n3k/8/8/8/8/8/3K4/3Q4 w - - 0 1', { pw: { w: 3, b: 0 } });
  assert.deepStrictEqual(acts(st, 'pierce').map(a => nm(a.over) + '>' + nm(a.to)), ['d2>d8']);
  const n = play(st, { t: 'pierce', over: 'd2', to: 'd8' });
  assert.strictEqual(n.b[S('d2')], 'K');
  assert.strictEqual(n.b[S('d8')], 'Q');
});
test('Pierce never targets a king (and nothing past it); a screened queen gives no check', () => {
  // Qd1, Pd3 screen, black king d6 is the next piece, black rook d8 behind it
  assert.deepStrictEqual(targets(pos('3r4/8/3k4/8/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 10, b: 0 } }), 'pierce'), []);
  // Check is defined by normal attacks only: the queen "behind" a screen does not check the king beyond it
  const st = pos('3k4/8/8/8/8/3P4/8/3QK3 b - - 0 1', { pw: { w: 10, b: 0 } });
  assert.strictEqual(api.inCheck(st), false);
});
test('Pierce: two pieces between -> only the first piece after the screen can be taken; never a friend', () => {
  // Qd1, Pd3 (screen), black pawn d4 (target), black rook d8 is out of reach
  assert.deepStrictEqual(targets(pos('3r3k/8/8/8/3p4/3P4/8/3QK3 w - - 0 1', { pw: { w: 3, b: 0 } }), 'pierce'), ['d4']);
  // Pd3, Pd4 both white: the piece after the screen is a friend -> no pierce on that line at all
  assert.deepStrictEqual(targets(pos('3r3k/8/8/8/3P4/3P4/8/3QK3 w - - 0 1', { pw: { w: 3, b: 0 } }), 'pierce'), []);
});
test('Pierce: screen right next to the queen and target right next to the screen is legal', () => {
  const st = pos('7k/8/8/8/8/3r4/3P4/3QK3 w - - 0 1', { pw: { w: 3, b: 0 } });
  assert.deepStrictEqual(acts(st, 'pierce').map(a => nm(a.over) + '>' + nm(a.to)), ['d2>d3']);
});
test('Pierce: along a diagonal with no range limit; a king further along a rank is not a target', () => {
  // Qa1: diagonal b2 empty, Nc3 screen, d4-g7 empty, rook h8. Rank 1: own Ke1 screen, black king h1 -> nothing.
  const st = pos('7r/8/8/8/8/2N5/8/Q3K2k w - - 0 1', { pw: { w: 3, b: 0 } });
  assert.deepStrictEqual(acts(st, 'pierce').map(a => nm(a.over) + '>' + nm(a.to)), ['c3>h8']);
});
test('Pierce power accounting: -3 +1 for the capture; clock reset; caps; castling right of a captured home rook; cap 10', () => {
  const st = pos('r3k3/8/8/8/P7/8/8/Q3K3 w q - 21 30', { pw: { w: 3, b: 4 } });
  const a = one(st, { t: 'pierce', from: 'a1', over: 'a4', to: 'a8' });
  assert.strictEqual(api.notation(st, a), 'Pierce Qa1×a8+');
  const n = api.apply(st, a);
  assert.deepStrictEqual(n.pw, { w: 1, b: 4 }, '3 - 3 + 1 = 1; black untouched');
  assert.strictEqual(n.half, 0);
  assert.strictEqual(n.caps.w.toUpperCase(), 'R');
  assert.strictEqual(n.cs, '', 'black lost the a8 rook and its castling right');
  assert.strictEqual(n.b[S('a8')], 'Q');
  assert.strictEqual(n.b[S('a1')], '.');
  assert.strictEqual(n.b[S('a4')], 'P');
  assert.strictEqual(targets(pos('r3k3/8/8/8/P7/8/8/Q3K3 w q - 21 30', { pw: { w: 2, b: 4 } }), 'pierce').length, 0, 'needs 3 power');
  const full = api.apply(pos('r3k3/8/8/8/P7/8/8/Q3K3 w q - 21 30', { pw: { w: 10, b: 10 } }), a);
  assert.deepStrictEqual(full.pw, { w: 8, b: 10 }, '10 - 3 + 1 = 8; black stays capped at 10');
});
test('Pierce that leaves the own king in check is illegal (queen pinned by Bh5)', () => {
  assert.deepStrictEqual(targets(pos('4r2k/8/8/7b/8/4P3/4Q3/3K4 w - - 0 1', { pw: { w: 3, b: 0 } }), 'pierce'), []);
  assert.deepStrictEqual(targets(pos('4r2k/8/8/8/8/4P3/4Q3/3K4 w - - 0 1', { pw: { w: 3, b: 0 } }), 'pierce'), ['e8'], 'legal without the pin');
});
test('Check that only a Pierce answers is not mate; without the power it is mate', () => {
  // Nf2+ checks Kh1, g1 covered by Nh3. Qf5 cannot take f2 normally (own Pf4 in the way) but pierces over it.
  const fen = 'k7/8/8/5Q2/5P2/7n/5nPP/7K w - - 0 1';
  const st = pos(fen, { pw: { w: 3, b: 0 } });
  assert.deepStrictEqual(list(st), ['Pierce Qf5×f2']);
  assert.deepStrictEqual(stat(st), { over: false, result: null, reason: null, check: true });
  assert.deepStrictEqual(stat(pos(fen, { pw: { w: 2, b: 0 } })), { over: true, result: '0-1', reason: 'checkmate', check: true });
});

/* ---------------- Leap ---------------- */
test('Leap: occupied first landing squares give no leap through them', () => {
  const st = pos('7k/8/8/8/8/P1P5/3P4/1N5K w - - 0 1', { pw: { w: 2, b: 0 } });
  assert.strictEqual(acts(st, 'leap').length, 0, 'all first squares (a3, c3, d2) occupied');
  const st2 = pos('7k/8/8/8/8/P7/3P4/1N5K w - - 0 1', { pw: { w: 2, b: 0 } });
  assert.ok(acts(st2, 'leap').length > 0 && acts(st2, 'leap').every(a => a.mid === S('c3')), 'only via c3');
});
test('Leap: never captures a king; never ends on the start square', () => {
  // Nb1 -> c3 -> (a2 b5 d5 e4 e2 d1 a4 b1). Black king on e4, black rook on d5, black pawn on b5.
  const st = pos('8/8/8/1p1r4/4k3/8/8/1N5K w - - 0 1', { pw: { w: 2, b: 0 } });
  const t = targets(st, 'leap');
  assert.ok(!t.includes('e4'), 'no leap onto the king');
  assert.ok(!t.includes('b1'), 'never the start square');
  assert.ok(t.includes('d5'), 'can capture the rook');
  assert.ok(t.includes('b5'), 'can capture the pawn');
});
test('Leap: capture costs 2 and gives +1; notation uses ×', () => {
  const st = pos('7k/8/8/1p6/8/8/8/1N5K w - - 0 1', { pw: { w: 2, b: 5 } });
  const a = one(st, { t: 'leap', mid: 'c3', to: 'b5' });
  assert.strictEqual(a.cap, true);
  assert.strictEqual(api.notation(st, a), 'Leap Nb1–c3×b5');
  const n = api.apply(st, a);
  assert.strictEqual(n.pw.w, 1);
  assert.strictEqual(n.pw.b, 5);
  assert.strictEqual(n.half, 0);
});
test('Leap can deliver mate (and is reported as checkmate)', () => {
  // black king h8 boxed by own pawns g7/h7 and rook g8; knight leap to f7 mates (smothered)
  const st = pos('6rk/6pp/8/8/4N3/8/8/K7 w - - 0 1', { pw: { w: 2, b: 0 } });
  const a = find(st, { t: 'leap', to: 'f7' })[0];
  assert.ok(a, 'leap to f7 exists');
  const n = api.apply(st, a);
  assert.strictEqual(api.status(n).reason, 'checkmate');
  assert.ok(/#$/.test(api.notation(st, a)));
});

/* ---------------- Charge ---------------- */
test('Charge: not offered from the starting rank (only the normal double step)', () => {
  const st = pos('4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1', { pw: { w: 5, b: 5 } });
  assert.strictEqual(acts(st, 'charge').length, 0);
  assert.ok(find(st, { t: 'move', from: 'e2', to: 'e4' }).length === 1);
  const stb = pos('4k3/4p3/8/8/8/8/4P3/4K3 b - - 0 1', { pw: { w: 5, b: 5 } });
  assert.strictEqual(acts(stb, 'charge').length, 0);
});
test('Charge: from rank 3 needs both squares empty and 1 power', () => {
  assert.deepStrictEqual(targets(pos('4k3/8/8/8/8/4P3/8/4K3 w - - 0 1', { pw: { w: 1, b: 0 } }), 'charge'), ['e5']);
  assert.deepStrictEqual(targets(pos('4k3/8/8/8/8/4P3/8/4K3 w - - 0 1', { pw: { w: 0, b: 0 } }), 'charge'), []);
  assert.deepStrictEqual(targets(pos('4k3/8/8/4p3/8/4P3/8/4K3 w - - 0 1', { pw: { w: 1, b: 0 } }), 'charge'), []);
  assert.deepStrictEqual(targets(pos('4k3/8/8/8/4p3/4P3/8/4K3 w - - 0 1', { pw: { w: 1, b: 0 } }), 'charge'), []);
});
test('Charge: promotion gives one action per piece; result promotes, costs 1, resets the clock', () => {
  const st = pos('k7/8/4P3/8/8/8/8/K7 w - - 12 40', { pw: { w: 3, b: 0 } });
  const ch = acts(st, 'charge');
  assert.deepStrictEqual(ch.map(a => a.promo).sort(), ['B', 'N', 'Q', 'R']);
  const q = ch.find(a => a.promo === 'Q');
  const n = api.apply(st, q);
  assert.strictEqual(n.b[S('e8')], 'Q');
  assert.strictEqual(n.b[S('e6')], '.');
  assert.strictEqual(n.pw.w, 2);
  assert.strictEqual(n.half, 0);
  assert.strictEqual(api.notation(st, q), 'Charge e6–e8=Q+');
});
test('En passant of a charged pawn (white charges e3-e5, black d5xe4 e.p.)', () => {
  let st = pos('4k3/8/8/3p4/8/4P3/8/4K3 w - - 0 1', { pw: { w: 1, b: 0 } });
  st = play(st, { t: 'charge', from: 'e3', to: 'e5' });
  assert.strictEqual(st.ep, S('e4'));
  const a = one(st, { t: 'move', from: 'd5', to: 'e4' });
  assert.strictEqual(a.ep, true);
  assert.strictEqual(api.notation(st, a), 'dxe4');
  const n = api.apply(st, a);
  assert.strictEqual(n.b[S('e5')], '.');
  assert.strictEqual(n.b[S('e4')], 'p');
  assert.strictEqual(n.pw.b, 2, 'black: 0 + 1 for the move + 1 for the capture');
});
test('En passant that exposes the king along the rank is illegal', () => {
  const st = pos('4k3/8/8/KPp4r/8/8/8/8 w - c6 0 1');
  assert.strictEqual(find(st, { t: 'move', from: 'b5', to: 'c6' }).length, 0);
});

/* ---------------- Revive (king, a full meter) ---------------- */
test('Revive: only empty squares next to the king (friends, enemies, distance 2 excluded); edge king', () => {
  // Kd1 on the edge: c1 own bishop, e2 enemy knight -> c2, d2, e1; f1 is two squares away
  const st = pos('7k/8/8/8/8/8/4n3/2BK4 w - - 0 1', { pw: { w: 10, b: 0 }, caps: { b: 'N' } });
  assert.deepStrictEqual(targets(st, 'revive'), ['c2', 'd2', 'e1']);
  assert.ok(acts(st, 'revive').every(a => a.from === S('d1') && a.piece === 'N' && !a.cap));
  // boxed in by its own pieces and an enemy one: nothing
  assert.deepStrictEqual(targets(pos('7k/8/8/8/8/8/PPn5/KR6 w - - 0 1', { pw: { w: 10, b: 0 }, caps: { b: 'Q' } }), 'revive'), []);
});
test('Revive: 9 power, an empty pool, a pawn-only pool or only the other colour\'s letters -> no Revive', () => {
  const fen = '7k/8/8/8/8/8/8/K7 w - - 0 1';
  assert.deepStrictEqual(targets(pos(fen, { pw: { w: 10, b: 0 }, caps: { b: 'pPqQ' } }), 'revive'), ['a2', 'b1', 'b2']);
  assert.deepStrictEqual(targets(pos(fen, { pw: { w: 9, b: 0 }, caps: { b: 'Q' } }), 'revive'), []);
  assert.deepStrictEqual(targets(pos(fen, { pw: { w: 10, b: 0 } }), 'revive'), []);
  assert.deepStrictEqual(targets(pos(fen, { pw: { w: 10, b: 0 }, caps: { b: 'PPPPPPPP' } }), 'revive'), []);
  assert.deepStrictEqual(targets(pos(fen, { pw: { w: 10, b: 0 }, caps: { w: 'QRBN', b: 'qrbnp' } }), 'revive'), []);
  // the same for Black, whose pool is the lowercase letters in caps.w
  const bfen = '7k/8/8/8/8/8/8/K7 b - - 0 1';
  assert.deepStrictEqual(targets(pos(bfen, { pw: { w: 0, b: 10 }, caps: { w: 'Pb' } }), 'revive'), ['g7', 'g8', 'h7']);
  assert.deepStrictEqual(targets(pos(bfen, { pw: { w: 0, b: 10 }, caps: { w: 'PNBRQ', b: 'nbrq' } }), 'revive'), []);
});
test('Revive: spends the whole meter, no capture bonus; the piece leaves the captures; clock reset; rights kept', () => {
  const st = pos('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 57 40', { pw: { w: 3, b: 10 }, caps: { w: 'pnpn', b: 'P' } });
  const a = one(st, { t: 'revive', to: 'e7' });
  assert.strictEqual(a.piece, 'N');
  assert.strictEqual(api.notation(st, a), 'Revive Ke8→Ne7');
  const n = api.apply(st, a);
  assert.strictEqual(n.b[S('e7')], 'n');
  assert.deepStrictEqual(n.pw, { w: 3, b: 0 });
  assert.deepStrictEqual(n.caps, { w: 'pnp', b: 'P' }, 'the last n leaves caps.w');
  assert.strictEqual(n.half, 0);
  assert.strictEqual(n.cs, 'KQkq');
  assert.deepStrictEqual(n.last, { t: 'revive', from: S('e8'), to: S('e7'), piece: 'N' });
});
test('Revive in check: only the square that blocks; never onto a square that leaves the king attacked', () => {
  // Bb4 checks Ke1 along b4-d2: of the king's neighbours only d2 blocks
  const st = pos('7k/8/8/8/1b6/8/8/4K3 w - - 0 1', { pw: { w: 10, b: 0 }, caps: { b: 'R' } });
  assert.deepStrictEqual(targets(st, 'revive'), ['d2']);
  // a knight check cannot be blocked: no Revive at all
  assert.deepStrictEqual(targets(pos('7k/8/8/8/8/3n4/8/4K3 w - - 0 1', { pw: { w: 10, b: 0 }, caps: { b: 'R' } }), 'revive'), []);
});
test('Check that only a Revive answers is not mate; without the power it is mate', () => {
  // Ra1 checks Kh1, boxed in by its pawns: a revived piece on g1 blocks
  const fen = '4k3/8/8/8/8/8/6PP/r6K w - - 0 1';
  const st = pos(fen, { pw: { w: 10, b: 0 }, caps: { b: 'Q' } });
  assert.deepStrictEqual(list(st), ['Revive Kh1→Qg1']);
  const s = api.status(st);
  assert.strictEqual(s.over, false); assert.strictEqual(s.check, true);
  for (const o of [{ pw: { w: 9, b: 0 }, caps: { b: 'Q' } }, { pw: { w: 10, b: 0 }, caps: { b: 'P', w: 'Q' } }]) {
    const s2 = api.status(pos(fen, o));
    assert.strictEqual(s2.reason, 'checkmate', JSON.stringify(o)); assert.strictEqual(s2.result, '0-1');
  }
});
test('A v2 Royal swap in a saved state\'s "last" still decodes and is named, but is never legal', () => {
  const st = pos('r3k2r/8/8/8/8/8/8/R3K1NR b KQkq - 0 1', { pw: { w: 0, b: 3 } });
  const saved = Object.assign({}, st, { last: { t: 'swap', from: S('e1'), target: S('g1') } });
  const d = api.decode(JSON.stringify(saved));
  assert.deepStrictEqual(d.last, { t: 'swap', from: S('e1'), target: S('g1') });
  assert.strictEqual(api.notation(st, d.last), 'Swap Ke1↔g1');
  assert.strictEqual(api.isLegal(pos('4k3/8/8/8/8/8/8/4K1N1 w - - 0 1', { pw: { w: 10, b: 0 } }), { t: 'swap', from: S('e1'), target: S('g1') }), false);
  assert.throws(() => api.decode(JSON.stringify(Object.assign({}, st, { last: { t: 'swap', from: S('e1') } }))));
});

/* ---------------- Check / mate ---------------- */
test('Check answered only by Cannon (diagonally pinned rook fires without moving) is not mate', () => {
  // Ng3+ checks Kh1. Rg2 is pinned by Bd5, so Rxg3 is illegal; Cannon g2->g3 keeps the rook on the pin line.
  // g1 is covered by Bc5; Leap via f1 is blocked by Bf1.
  const fen = '7r/k7/8/2bb4/8/6n1/6RN/5B1K w - - 0 1';
  const st = pos(fen, { pw: { w: 4, b: 0 } });
  assert.deepStrictEqual(list(st), ['Cannon Rg2×g3']);
  assert.strictEqual(api.status(st).over, false);
  assert.strictEqual(api.status(pos(fen, { pw: { w: 3, b: 0 } })).reason, 'checkmate');
});
test('Castling: not out of check, not through an attacked square', () => {
  assert.strictEqual(acts(pos('4r1k1/8/8/8/8/8/8/R3K2R w KQ - 0 1'), 'move', 'e1').filter(a => a.castle).length, 0);
  assert.deepStrictEqual(acts(pos('5rk1/8/8/8/8/8/8/R3K2R w KQ - 0 1'), 'move', 'e1').filter(a => a.castle).map(a => a.castle), ['Q']);
});

/* ---------------- Stalemate is a WIN for the side that delivered it (v2) ---------------- */
test('Stalemate: the side NOT to move wins, reason "stalemate", no check', () => {
  // black Ka8, white Qc7: black to move has no legal action (no other pieces -> no powers)
  assert.deepStrictEqual(stat(pos('k7/2Q5/8/8/8/8/8/7K b - - 0 1', { pw: { w: 0, b: 10 } })),
    { over: true, result: '1-0', reason: 'stalemate', check: false });
  // white stalemated by the black queen: black wins
  assert.deepStrictEqual(stat(pos('7k/8/8/8/8/8/2q5/K7 w - - 0 1', { pw: { w: 10, b: 0 } })),
    { over: true, result: '0-1', reason: 'stalemate', check: false });
  assert.strictEqual(api.legalActions(pos('k7/2Q5/8/8/8/8/8/7K b - - 0 1', { pw: { w: 0, b: 10 } })).length, 0);
});
test('Stalemate unless a power is affordable (Convert by a pinned bishop is the only legal action)', () => {
  // Bb8 pinned on rank 8 by Rc8; Ka8's squares covered by Kb6.
  const fen = 'kbR5/2P5/1K6/8/8/8/8/8 b - - 0 1';
  assert.deepStrictEqual(stat(pos(fen, { pw: { w: 0, b: 3 } })), { over: true, result: '1-0', reason: 'stalemate', check: false });
  const st = pos(fen, { pw: { w: 0, b: 4 } });
  assert.deepStrictEqual(stat(st), { over: false, result: null, reason: null, check: false });
  assert.deepStrictEqual(list(st), ['Convert Bb8→c7+'], 'the new black pawn on c7 attacks Kb6');
});
test('Stalemate delivered by a power: White converts Black\'s last mobile pawn and wins', () => {
  const st = pos('k7/2K5/2N5/6p1/5B2/8/8/8 w - - 0 1', { pw: { w: 4, b: 10 } });
  const a = one(st, { t: 'convert', from: 'f4', target: 'g5' });
  assert.strictEqual(api.notation(st, a), 'Convert Bf4→g5', 'no +/# for stalemate');
  const n = api.apply(st, a);
  assert.deepStrictEqual(stat(n), { over: true, result: '1-0', reason: 'stalemate', check: false });
});
test('Stalemate is decided before the fifty-move and material draws (as checkmate is; judgement call)', () => {
  // same stalemate with the 50-move clock at 100
  assert.deepStrictEqual(stat(pos('k7/2Q5/8/8/8/8/8/7K b - - 100 90', { pw: { w: 0, b: 10 } })),
    { over: true, result: '1-0', reason: 'stalemate', check: false });
  // K+N v K with Black stalemated (Ka8; Kc7 covers b7/b8, Nc8 covers a7)
  assert.deepStrictEqual(stat(pos('k1N5/2K5/8/8/8/8/8/8 b - - 0 1', { pw: { w: 0, b: 10 } })),
    { over: true, result: '1-0', reason: 'stalemate', check: false });
});

/* ---------------- Power meter ---------------- */
test('Power: both start with 1; the mover gains +1 for a normal move and +1 for a capture; powers earn no turn gain; cap 10', () => {
  let st = api.newGame();
  assert.deepStrictEqual(st.pw, { w: 1, b: 1 });
  st = play(st, { t: 'move', from: 'e2', to: 'e4' });
  assert.deepStrictEqual(st.pw, { w: 2, b: 1 });
  st = play(st, { t: 'move', from: 'd7', to: 'd5' });
  assert.deepStrictEqual(st.pw, { w: 2, b: 2 });
  st = play(st, { t: 'move', from: 'e4', to: 'd5' });
  assert.deepStrictEqual(st.pw, { w: 4, b: 2 });
  const top = pos('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', { pw: { w: 9, b: 10 } });
  assert.deepStrictEqual(play(top, { t: 'move', from: 'e4', to: 'd5' }).pw, { w: 10, b: 10 });
  // Charge at 1 -> 0, Convert at 4 -> 0: nothing back for a turn spent on a power
  assert.deepStrictEqual(play(pos('4k3/8/8/8/8/4P3/8/4K3 w - - 0 1', { pw: { w: 1, b: 4 } }), { t: 'charge' }).pw, { w: 0, b: 4 });
  assert.deepStrictEqual(play(pos('4k3/8/8/3p4/4B3/8/8/4K3 w - - 0 1', { pw: { w: 4, b: 4 } }), { t: 'convert' }).pw, { w: 0, b: 4 });
});
test('Fifty-move rule: 100 plies without capture/pawn move -> draw; Charge resets the clock', () => {
  const st = pos('4k3/8/8/8/8/4P3/8/4K2R w - - 99 80', { pw: { w: 1, b: 0 } });
  assert.deepStrictEqual(stat(play(st, { t: 'move', from: 'h1', to: 'h2' })), { over: true, result: '1/2-1/2', reason: 'fifty', check: false });
  assert.strictEqual(play(st, { t: 'charge', from: 'e3', to: 'e5' }).half, 0);
});
test('Fifty-move rule: Convert and Pierce reset the clock at 99; a king move makes it a draw', () => {
  const st = pos('k2n4/8/8/8/3P4/8/2p5/1B1QK3 w - - 99 80', { pw: { w: 10, b: 0 } });
  const c = play(st, { t: 'convert', from: 'b1', target: 'c2' });
  assert.strictEqual(c.half, 0);
  assert.strictEqual(api.status(c).over, false);
  const p = play(st, { t: 'pierce', from: 'd1', over: 'd4', to: 'd8' });
  assert.strictEqual(p.half, 0);
  assert.strictEqual(api.status(p).over, false);
  const k = play(st, { t: 'move', from: 'e1', to: 'f2' });
  assert.strictEqual(k.half, 100);
  assert.strictEqual(api.status(k).reason, 'fifty');
});
test('Insufficient material: K v K, K+B v K, K+N v K drawn; K+N+N v K, K+P v K, K+B v K+B not', () => {
  const r = fen => api.status(pos(fen)).reason;
  assert.strictEqual(r('4k3/8/8/8/8/8/8/4K3 w - - 0 1'), 'material');
  assert.strictEqual(r('4k3/8/8/8/8/8/8/2B1K3 w - - 0 1'), 'material');
  assert.strictEqual(r('4k3/8/8/8/8/8/8/1n2K3 w - - 0 1'), 'material');
  assert.strictEqual(api.status(pos('4k3/8/8/8/8/8/8/2B1K3 w - - 0 1')).result, '1/2-1/2');
  assert.strictEqual(r('4k3/8/8/8/8/8/8/1NN1K3 w - - 0 1'), null);
  assert.strictEqual(r('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1'), null);
  assert.strictEqual(r('2b1k3/8/8/8/8/8/8/2B1K3 w - - 0 1'), null);
});

/* ---------------- encode / decode, legacy v1 states ---------------- */
test('decode() of a legacy v1 state clears frz / wd and keeps everything else', () => {
  // v1 saved state after 1.e4 e5: white's Ng1 frozen, black's Qd8 warded, last action a Freeze
  const b = fromFEN('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2').b;
  const v1 = { b, turn: 'w', pw: { w: 3, b: 2 }, cs: 'KQkq', ep: -1, frz: [S('g1')], wd: [S('d8')], half: 0, ply: 2,
    caps: { w: '', b: '' }, last: null, end: null };
  const d = api.decode(JSON.stringify(v1));
  assert.deepStrictEqual([d.frz, d.wd], [[], []]);
  for (const k of ['b', 'turn', 'cs', 'ep', 'half', 'ply']) assert.strictEqual(d[k], v1[k], k);
  assert.deepStrictEqual(d.pw, v1.pw);
  assert.deepStrictEqual(d.caps, v1.caps);
  assert.ok(find(d, { t: 'move', from: 'g1', to: 'f3' }).length === 1, 'the formerly frozen knight can move');
  assert.deepStrictEqual(api.decode(api.encode(d)), d, 'round-trips after the upgrade');
  // an old state whose last action was a Freeze still decodes
  const v1b = Object.assign({}, v1, { last: { t: 'freeze', from: S('d8'), target: S('g1') } });
  const d2 = api.decode(JSON.stringify(v1b));
  assert.deepStrictEqual([d2.frz, d2.wd], [[], []]);
  assert.strictEqual(d2.b, b);
});

/* ---------------- API robustness ---------------- */
test('apply does not mutate its input; isLegal tolerates junk and rejects the removed v1 powers', () => {
  const st = pos('r3k2r/8/8/8/8/8/4B3/R3K2R w KQkq - 0 1', { pw: { w: 10, b: 10 } });
  const before = JSON.stringify(st);
  for (const a of api.legalActions(st)) api.apply(st, a);
  assert.strictEqual(JSON.stringify(st), before);
  assert.strictEqual(api.isLegal(st, null), false);
  assert.strictEqual(api.isLegal(st, { t: 'nope', from: 1 }), false);
  assert.strictEqual(api.isLegal(st, { t: 'move', from: 4, to: 6 }), true);
  assert.strictEqual(api.isLegal(st, { t: 'ward', from: S('e2'), target: S('e2') }), false);
  const q = pos('k2r4/8/8/8/8/8/8/3QK3 w - - 0 1', { pw: { w: 10, b: 0 } });
  assert.strictEqual(api.isLegal(q, { t: 'freeze', from: S('d1'), target: S('d8') }), false);
  assert.strictEqual(api.isLegal(st, { t: 'swap', from: S('e1'), target: S('e2') }), false);
  assert.ok(api.legalActions(q).every(a => ['move', 'charge', 'leap', 'convert', 'cannon', 'pierce', 'revive'].includes(a.t)));
});
test('SAN disambiguation and special notation', () => {
  const st = pos('4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1');
  assert.strictEqual(api.notation(st, one(st, { t: 'move', from: 'b1', to: 'd2' })), 'Nbd2');
  const st2 = pos('4k3/8/8/R7/8/8/8/R3K3 w - - 0 1');
  assert.strictEqual(api.notation(st2, one(st2, { t: 'move', from: 'a1', to: 'a3' })), 'R1a3');
  const st3 = pos('r3k3/8/8/8/8/8/8/4K3 b q - 0 1');
  assert.strictEqual(api.notation(st3, one(st3, { t: 'move', from: 'e8', to: 'c8' })), 'O-O-O');
});
test('bestAction: single legal action returns fast; mated or stalemated side gets null', () => {
  const st = pos('4k3/8/8/8/8/8/6PP/r6K w - - 0 1', { pw: { w: 10, b: 0 }, caps: { b: 'N' } });
  const t0 = Date.now();
  const a = api.bestAction(st, { depth: 4, timeMs: 1500, noise: 0 });
  assert.ok(Date.now() - t0 < 50, 'took ' + (Date.now() - t0) + 'ms');
  assert.deepStrictEqual(a, { t: 'revive', from: S('h1'), to: S('g1'), piece: 'N' });
  assert.strictEqual(api.bestAction(pos('4k3/8/8/8/8/8/6PP/r6K w - - 0 1', { pw: { w: 9, b: 0 }, caps: { b: 'N' } }), { depth: 4, timeMs: 1500 }), null);
  assert.strictEqual(api.bestAction(pos('k7/2Q5/8/8/8/8/8/7K b - - 0 1', { pw: { w: 0, b: 10 } }), { depth: 4, timeMs: 1500 }), null);
});
test('bestAction finds a Leap mate in one (Medium and Hard)', () => {
  const leap = pos('6rk/6pp/8/8/4N3/8/8/K7 w - - 0 1', { pw: { w: 2, b: 0 } });
  for (const preset of [{ depth: 2, timeMs: 700, noise: 25, seed: 3 }, { depth: 5, timeMs: 1500, noise: 0 }]) {
    const a = api.bestAction(leap, preset);
    assert.strictEqual(api.status(api.apply(leap, a)).reason, 'checkmate', 'leap mate with ' + JSON.stringify(preset) + ' got ' + api.notation(leap, a));
  }
});
/* ---------------- 50-move clock vs mate / stalemate: the bot must agree with status() ---------------- */
const PRESETS = {
  easy: { depth: 1, timeMs: 300, noise: 150, seed: 7 },
  medium: { depth: 2, timeMs: 700, noise: 25, seed: 7 },
  hard: { depth: 5, timeMs: 1500, noise: 0 }
};
// actions after which the side that played them has won (checkmate, or in v2 also stalemate)
function winsInOne(st) {
  const me = st.turn === 'w' ? '1-0' : '0-1';
  return api.legalActions(st).filter(a => api.status(api.apply(st, a)).result === me);
}
test('Bot plays the mate in one that lands on the 100th ply (status() calls it checkmate, not a fifty-move draw)', () => {
  // clock at 99: Ra8# ends the game on ply 100 (half = 100) in White's favour; every other move is a fifty-move draw
  const st = pos('7k/8/6K1/8/8/8/8/R7 w - - 99 80');
  const wins = winsInOne(st);
  assert.deepStrictEqual(wins.map(a => api.notation(st, a)), ['Ra8#'], 'status() treats Ra8 as checkmate even at half 100');
  const bad = [];
  for (const k of Object.keys(PRESETS)) {
    const e = require(ENGINE)();
    const a = e.bestAction(st, PRESETS[k]);
    const r = api.status(api.apply(st, a));
    if (r.result !== '1-0') bad.push(k + ' played ' + api.notation(st, a) + ' -> ' + r.reason + (e.searchInfo ? ' (search score ' + e.searchInfo().score + ')' : ''));
  }
  assert.deepStrictEqual(bad, [], 'every preset wins at half 99 (as it does at half 0..98)');
});
test('Bot does not walk into a loss on the 100th ply when a safe king move exists', () => {
  // black to move, clock at 98: Ka1?? allows Re1# on ply 100; Kc1 allows neither a mate nor a stalemate on that ply.
  // (The v1 version of this test used 2K5/4R3/1k6, where in v2 both king moves lose: Kc1 Re1#, Ka1 Rb2 stalemate.)
  const st = pos('8/8/8/8/8/K7/4R3/1k6 b - - 98 91');
  const safe = api.legalActions(st).filter(a => winsInOne(api.apply(st, a)).length === 0).map(a => api.notation(st, a));
  assert.deepStrictEqual(safe, ['Kc1'], 'the only safe move');
  const bad = [];
  for (const k of ['medium', 'hard']) {
    const e = require(ENGINE)();
    const a = e.bestAction(st, PRESETS[k]);
    const after = api.apply(st, a), m = winsInOne(after);
    if (m.length) bad.push(k + ' played ' + api.notation(st, a) + ', allowing ' + api.notation(after, m[0]) + ' which status() reports as ' + api.status(api.apply(after, m[0])).reason);
  }
  assert.deepStrictEqual(bad, []);
});

test('Hard bot fires Cannon at a pawn-defended queen instead of trading the rook for it', () => {
  const st = pos('4k3/8/8/1p6/q7/8/8/R3K3 w - - 0 1', { pw: { w: 10, b: 3 } });
  const a = api.bestAction(st, { depth: 5, timeMs: 1500, noise: 0 });
  assert.strictEqual(api.notation(st, a), 'Cannon Ra1×a4');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
