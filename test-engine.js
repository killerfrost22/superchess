'use strict';
// Power Chess engine tests: `node test-engine.js` (exits non-zero on any failure)
const assert = require('assert');
const PowerChess = require('./engine.js');
const api = PowerChess();
const S = api.sq;

let passed = 0, failed = 0;
const notes = [];
function test(name, fn) {
  const t0 = Date.now();
  try {
    fn();
    passed++;
    console.log('PASS  ' + name + '  (' + (Date.now() - t0) + 'ms)');
  } catch (e) {
    failed++;
    console.log('FAIL  ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n      '));
  }
}

/* ---------- helpers ---------- */
// position from FEN with power and, for Revive, the captured pieces (rules version 3; no frozen / warded squares
// since version 2)
function pos(fen, o) {
  o = o || {};
  const st = api.fromFEN(fen, o.pw || { w: 0, b: 0 });
  if (o.caps) st.caps = { w: o.caps.w || '', b: o.caps.b || '' };
  return st;
}
// convert a spec with square names into numbers
function spec(sp) {
  const o = {};
  for (const k of Object.keys(sp)) o[k] = (['from', 'to', 'mid', 'target', 'over'].includes(k) && typeof sp[k] === 'string') ? S(sp[k]) : sp[k];
  return o;
}
function matches(a, sp) { for (const k of Object.keys(sp)) if (a[k] !== sp[k]) return false; return true; }
function find(st, sp) { const s = spec(sp); return api.legalActions(st).filter(a => matches(a, s)); }
function has(st, sp) { return find(st, sp).length > 0; }
function one(st, sp) {
  const f = find(st, sp);
  assert.strictEqual(f.length, 1, 'expected exactly one legal action matching ' + JSON.stringify(sp) + ', got ' + JSON.stringify(f));
  return f[0];
}
function play(st, sp) { return api.apply(st, one(st, sp)); }
function boardAt(st, name) { return st.b.charAt(S(name)); }
function kinds(st) { const c = {}; for (const a of api.legalActions(st)) c[a.t] = (c[a.t] || 0) + 1; return c; }
function targetsOf(st, t, from) {
  return api.legalActions(st).filter(a => a.t === t && (from === undefined || a.from === S(from)))
    .map(a => api.name(a.target !== undefined ? a.target : a.to)).sort();
}
function deepCopy(o) { return JSON.parse(JSON.stringify(o)); }

// deterministic PRNG for random play
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// a list of random positions reached by random play (powers included)
function randomPositions(count, seed, maxPlies) {
  const r = rng(seed), out = [];
  while (out.length < count) {
    let st = api.newGame();
    const plies = 1 + Math.floor(r() * (maxPlies || 80));
    for (let i = 0; i < plies; i++) {
      const acts = api.legalActions(st);
      if (!acts.length) break;
      st = api.apply(st, acts[Math.floor(r() * acts.length)]);
      if (api.status(st).over) break;
      if (r() < 0.25) out.push(st);
      if (out.length >= count) break;
    }
    out.push(st);
  }
  return out.slice(0, count);
}

/* ======================= basics ======================= */
test('squares and names', () => {
  assert.strictEqual(api.name(0), 'a1');
  assert.strictEqual(api.name(7), 'h1');
  assert.strictEqual(api.name(28), 'e4');
  assert.strictEqual(api.name(63), 'h8');
  assert.strictEqual(api.sq('e4'), 28);
  assert.strictEqual(api.sq('a8'), 56);
  assert.strictEqual(api.sq('e1'), 4);
});

test('engine.js is one self-contained function (Web Worker via toString)', () => {
  const src = require('fs').readFileSync(__dirname + '/engine.js', 'utf8');
  assert.ok(/^function PowerChess\(\) \{/.test(src), 'starts with function PowerChess()');
  assert.ok(/\nif \(typeof module !== 'undefined'\) module\.exports = PowerChess;\s*$/.test(src), 'ends with module.exports line');
  // eslint-disable-next-line no-control-regex -- every character outside ASCII, control characters included
  assert.ok(!/[^\x00-\x7f]/.test(src), 'pure ASCII source');
  assert.ok(!/\brequire\s*\(|\bdocument\.|\bwindow\.|\bself\.|\bglobalThis\b/.test(PowerChess.toString()), 'no require / DOM inside');
  // rebuild from source text alone, as a worker would, in a scope with no module variables
  const Rebuilt = new Function('"use strict"; return (' + PowerChess.toString() + ');')();
  const w = Rebuilt();
  const enc = api.encode(api.newGame());
  assert.strictEqual(w.perft(w.decode(enc), 3, { powers: false }), 8902);
  const a = w.bestAction(w.decode(enc), { depth: 2, timeMs: 500 });
  assert.ok(api.isLegal(api.newGame(), a));
});

test('constants: COST, MAXP, POWERS (rules version 3, draft powers of version 4)', () => {
  assert.deepStrictEqual(api.COST, { charge: 1, leap: 2, convert: 4, cannon: 4, pierce: 3, revive: 10,
    sidestep: 1, step: 1, phase: 2, vault: 2, rampage: 4, blink: 2 });
  assert.strictEqual(api.MAXP, 10);
  assert.strictEqual(api.POWERS.length, 12);
  // the six standard powers first, then the six draft ones, each in the order P N B R Q K
  assert.strictEqual(api.POWERS.map(p => p.piece).join(''), 'PNBRQKPNBRQK');
  assert.deepStrictEqual(api.POWERS.map(p => p.std), [true, true, true, true, true, true, false, false, false, false, false, false]);
  for (const p of api.POWERS) {
    assert.strictEqual(p.cost, api.COST[p.t]);
    assert.ok(typeof p.name === 'string' && p.name.length > 0);
    assert.ok(typeof p.text === 'string' && p.text.length > 10 && p.text.length < 150);
  }
  assert.deepStrictEqual(api.POWERS.map(p => p.t + ':' + p.name), ['charge:Charge', 'leap:Leap', 'convert:Convert', 'cannon:Cannon',
    'pierce:Pierce', 'revive:Revive', 'sidestep:Sidestep', 'step:Step', 'phase:Phase', 'vault:Vault', 'rampage:Rampage', 'blink:Blink']);
  assert.deepStrictEqual(api.POWERS.find(p => p.piece === 'K'), { t: 'revive', piece: 'K', name: 'Revive', cost: 10, std: true,
    text: 'Spend a full meter to bring back one of your captured knights, bishops, rooks or queens, picked at random, on an empty square next to the king.' });
  assert.ok(!/ward|freeze|swap/i.test(JSON.stringify(api.POWERS)), 'no v1 / v2 powers left');
});

test('newGame state shape', () => {
  const g = api.newGame();
  assert.deepStrictEqual(g, {
    b: 'RNBQKBNRPPPPPPPP' + '.'.repeat(32) + 'pppppppprnbqkbnr',
    turn: 'w', pw: { w: 1, b: 1 }, cs: 'KQkq', ep: -1, frz: [], wd: [], half: 0, ply: 0,
    caps: { w: '', b: '' }, last: null, end: null
  });
  const acts = api.legalActions(g);
  assert.strictEqual(acts.length, 20);
  assert.ok(acts.every(a => a.t === 'move'));
  assert.deepStrictEqual(api.status(g), { over: false, result: null, reason: null, check: false });
});

/* ======================= perft ======================= */
const perftLog = [];
test('perft start position, powers off: 20 / 400 / 8902 / 197281', () => {
  const g = api.newGame();
  const exp = [20, 400, 8902, 197281];
  for (let d = 1; d <= 4; d++) {
    const t0 = Date.now();
    const n = api.perft(g, d, { powers: false });
    perftLog.push('start d' + d + ' = ' + n + ' (' + (Date.now() - t0) + 'ms)');
    assert.strictEqual(n, exp[d - 1], 'depth ' + d);
  }
});

test('perft Kiwipete, powers off: 48 / 2039 / 97862', () => {
  const k = api.fromFEN('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -');
  const exp = [48, 2039, 97862];
  for (let d = 1; d <= 3; d++) {
    const t0 = Date.now();
    const n = api.perft(k, d, { powers: false });
    perftLog.push('kiwipete d' + d + ' = ' + n + ' (' + (Date.now() - t0) + 'ms)');
    assert.strictEqual(n, exp[d - 1], 'depth ' + d);
  }
});

test('perft extra reference positions (en passant, promotion, castling edge cases)', () => {
  const p3 = api.fromFEN('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -');
  assert.deepStrictEqual([1, 2, 3, 4].map(d => api.perft(p3, d, { powers: false })), [14, 191, 2812, 43238]);
  const p4 = api.fromFEN('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1');
  assert.deepStrictEqual([1, 2, 3].map(d => api.perft(p4, d, { powers: false })), [6, 264, 9467]);
  const p5 = api.fromFEN('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8');
  assert.deepStrictEqual([1, 2, 3].map(d => api.perft(p5, d, { powers: false })), [44, 1486, 62379]);
});

test('perft with powers equals legalActions count and is stable', () => {
  const k = api.fromFEN('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -', { w: 10, b: 10 });
  assert.strictEqual(api.perft(k, 1), api.legalActions(k).length);
  assert.ok(api.perft(k, 1) > 48, 'powers add actions');
  const n2 = api.perft(k, 2);
  let sum = 0;
  for (const a of api.legalActions(k)) sum += api.legalActions(api.apply(k, a)).length;
  assert.strictEqual(n2, sum, 'perft(2) with powers equals the sum over apply()');
});

/* ======================= power meter ======================= */
test('power: both start with 1; the mover gains +1 for a normal move, the other side nothing', () => {
  let g = api.newGame();
  assert.deepStrictEqual(g.pw, { w: 1, b: 1 });
  g = play(g, { from: 'e2', to: 'e4' });
  assert.deepStrictEqual(g.pw, { w: 2, b: 1 });
  g = play(g, { from: 'e7', to: 'e5' });
  assert.deepStrictEqual(g.pw, { w: 2, b: 2 });
  g = play(g, { from: 'g1', to: 'f3' });
  assert.deepStrictEqual(g.pw, { w: 3, b: 2 });
  // castling is a normal move too
  const c = play(pos('4k3/8/8/8/8/8/8/4K2R w K - 0 1', { pw: { w: 4, b: 6 } }), { castle: 'K' });
  assert.deepStrictEqual(c.pw, { w: 5, b: 6 });
});

test('power: a turn spent on a power earns no turn gain; a power capture earns +1 only', () => {
  // Charge at 1 -> 0; plain Leap at 2 -> 0; Convert at 4 -> 0; the opponent's meter is untouched
  assert.deepStrictEqual(play(pos('4k3/8/8/8/4P3/8/8/4K3 w - - 0 1', { pw: { w: 1, b: 5 } }), { t: 'charge' }).pw, { w: 0, b: 5 });
  assert.deepStrictEqual(play(pos('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1', { pw: { w: 2, b: 3 } }), { t: 'leap', mid: 'c3', to: 'e4' }).pw, { w: 0, b: 3 });
  assert.deepStrictEqual(play(pos('4k3/8/8/3p4/4B3/8/8/4K3 w - - 0 1', { pw: { w: 4, b: 7 } }), { t: 'convert' }).pw, { w: 0, b: 7 });
  // Leap capture at 2 -> 1; Cannon at 10 -> 7; Pierce at 3 -> 1
  assert.deepStrictEqual(play(pos('4k3/8/8/8/4r3/8/8/KN6 w - - 0 1', { pw: { w: 2, b: 0 } }), { t: 'leap', mid: 'c3', to: 'e4' }).pw, { w: 1, b: 0 });
  assert.deepStrictEqual(play(pos('4k3/8/8/q7/8/8/8/R3K3 w - - 0 1', { pw: { w: 10, b: 10 } }), { t: 'cannon' }).pw, { w: 7, b: 10 });
  assert.deepStrictEqual(play(pos('7k/3n4/8/8/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 3, b: 2 } }), { t: 'pierce' }).pw, { w: 1, b: 2 });
  // Black's power turns work the same
  assert.deepStrictEqual(play(pos('4k3/8/8/3p4/8/8/8/4K3 b - - 0 1', { pw: { w: 4, b: 1 } }), { t: 'charge' }).pw, { w: 4, b: 0 });
});

test('power: capped at 10', () => {
  let g = api.newGame();
  const shuffle = [['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8']];
  let maxSeen = 0;
  for (let i = 0; i < 40; i++) {
    const [f, t] = shuffle[i % 4];
    g = play(g, { t: 'move', from: f, to: t });
    maxSeen = Math.max(maxSeen, g.pw.w, g.pw.b);
  }
  assert.strictEqual(maxSeen, 10);
  assert.deepStrictEqual(g.pw, { w: 10, b: 10 });
});

test('power: a normal capture earns +2 (move + capture), capped at 10', () => {
  const st = pos('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', { pw: { w: 3, b: 0 } });
  const a = play(st, { from: 'e4', to: 'd5' });
  assert.strictEqual(a.pw.w, 5);
  assert.strictEqual(a.pw.b, 0);
  assert.strictEqual(a.caps.w, 'p');
  assert.strictEqual(a.half, 0);
  const st9 = pos('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', { pw: { w: 9, b: 0 } });
  assert.strictEqual(play(st9, { from: 'e4', to: 'd5' }).pw.w, 10);
  const st10 = pos('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', { pw: { w: 10, b: 0 } });
  assert.strictEqual(play(st10, { from: 'e4', to: 'd5' }).pw.w, 10);
});

test('power: en passant is a capture too (+2)', () => {
  const st = pos('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', { pw: { w: 2, b: 0 } });
  const a = one(st, { from: 'e5', to: 'd6' });
  assert.strictEqual(a.ep, true);
  assert.strictEqual(a.cap, true);
  const r = api.apply(st, a);
  assert.strictEqual(boardAt(r, 'd5'), '.');
  assert.strictEqual(boardAt(r, 'd6'), 'P');
  assert.strictEqual(r.pw.w, 4);
  assert.strictEqual(r.caps.w, 'p');
});

test('power: cannot use a power you cannot afford', () => {
  const st = pos('4k3/8/8/q7/8/8/8/R3K3 w - - 0 1', { pw: { w: 3, b: 0 } });
  assert.ok(!has(st, { t: 'cannon' }));
  assert.ok(!api.isLegal(st, { t: 'cannon', from: S('a1'), target: S('a5') }));
  const st4 = pos('4k3/8/8/q7/8/8/8/R3K3 w - - 0 1', { pw: { w: 4, b: 0 } });
  assert.ok(api.isLegal(st4, { t: 'cannon', from: S('a1'), target: S('a5') }));
});

/* ======================= Charge ======================= */
test('Charge: two squares from a non-starting rank, costs 1, sets en passant, resets clock', () => {
  const st = pos('4k3/8/8/8/4P3/8/8/4K3 w - - 7 20', { pw: { w: 1, b: 0 } });
  assert.deepStrictEqual(targetsOf(st, 'charge'), ['e6']);
  const r = play(st, { t: 'charge', from: 'e4', to: 'e6' });
  assert.strictEqual(boardAt(r, 'e6'), 'P');
  assert.strictEqual(boardAt(r, 'e4'), '.');
  assert.strictEqual(r.pw.w, 0);
  assert.strictEqual(r.ep, S('e5'));
  assert.strictEqual(r.half, 0);
  assert.deepStrictEqual(r.last, { t: 'charge', from: S('e4'), to: S('e6') });
});

test('Charge: not from the starting rank, not when unaffordable', () => {
  const g = api.newGame();
  assert.ok(!has(g, { t: 'charge' }), 'pawns on the starting rank cannot charge');
  const st = pos('4k3/8/8/8/4P3/8/8/4K3 w - - 0 1', { pw: { w: 0, b: 0 } });
  assert.ok(!has(st, { t: 'charge' }));
});

test('Charge: both squares must be empty, cannot capture', () => {
  assert.ok(!has(pos('4k3/8/4n3/8/4P3/8/8/4K3 w - - 0 1', { pw: { w: 5 } }), { t: 'charge' }), 'enemy on landing square');
  assert.ok(!has(pos('4k3/8/8/4n3/4P3/8/8/4K3 w - - 0 1', { pw: { w: 5 } }), { t: 'charge' }), 'piece in between');
  assert.ok(!has(pos('4k3/8/4N3/8/4P3/8/8/4K3 w - - 0 1', { pw: { w: 5 } }), { t: 'charge' }), 'friend on landing square');
});

test('Charge: black pawns charge downward', () => {
  const st = pos('4k3/8/8/3p4/8/8/8/4K3 b - - 0 1', { pw: { w: 0, b: 1 } });
  const r = play(st, { t: 'charge', from: 'd5', to: 'd3' });
  assert.strictEqual(boardAt(r, 'd3'), 'p');
  assert.strictEqual(r.ep, S('d4'));
  assert.strictEqual(r.pw.b, 0);
});

test('Charge: promotes on the last rank (one action per piece), never from the 7th rank', () => {
  const st = pos('k7/8/4P3/8/8/8/8/4K3 w - - 0 1', { pw: { w: 1, b: 0 } });
  const ch = find(st, { t: 'charge' });
  assert.deepStrictEqual(ch.map(a => a.promo).sort(), ['B', 'N', 'Q', 'R']);
  assert.ok(ch.every(a => a.to === S('e8')));
  const r = play(st, { t: 'charge', from: 'e6', to: 'e8', promo: 'N' });
  assert.strictEqual(boardAt(r, 'e8'), 'N');
  assert.ok(!has(pos('k7/4P3/8/8/8/8/8/4K3 w - - 0 1', { pw: { w: 5 } }), { t: 'charge' }));
});

test('Charge: can be taken en passant', () => {
  const st = pos('4k3/8/3p4/8/4P3/8/8/4K3 w - - 0 1', { pw: { w: 1, b: 0 } });
  const r = play(st, { t: 'charge', from: 'e4', to: 'e6' });
  assert.strictEqual(r.ep, S('e5'));
  const a = one(r, { t: 'move', from: 'd6', to: 'e5' });
  assert.strictEqual(a.ep, true);
  const r2 = api.apply(r, a);
  assert.strictEqual(boardAt(r2, 'e6'), '.');
  assert.strictEqual(boardAt(r2, 'e5'), 'p');
  assert.strictEqual(r2.caps.b, 'P');
  assert.strictEqual(r2.pw.b, 2, 'black: 0 + 1 for the move + 1 for the capture');
});

test('Charge: white can take a black charge en passant', () => {
  const st = pos('4k3/8/8/4p3/8/3P4/8/4K3 b - - 0 1', { pw: { w: 0, b: 1 } });
  const r = play(st, { t: 'charge', from: 'e5', to: 'e3' });
  const a = one(r, { t: 'move', from: 'd3', to: 'e4' });
  assert.strictEqual(a.ep, true);
  const r2 = api.apply(r, a);
  assert.strictEqual(boardAt(r2, 'e3'), '.');
  assert.strictEqual(boardAt(r2, 'e4'), 'P');
});

/* ======================= Leap ======================= */
test('Leap: two knight jumps; first lands on empty; final != start; costs 2', () => {
  const st = pos('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1', { pw: { w: 2, b: 0 } });
  const leaps = find(st, { t: 'leap' });
  assert.strictEqual(leaps.length, 15);
  assert.ok(leaps.every(a => a.to !== a.from));
  const r = play(st, { t: 'leap', from: 'b1', mid: 'c3', to: 'e4' });
  assert.strictEqual(boardAt(r, 'e4'), 'N');
  assert.strictEqual(boardAt(r, 'b1'), '.');
  assert.strictEqual(boardAt(r, 'c3'), '.');
  assert.strictEqual(r.pw.w, 0);
  assert.strictEqual(r.half, 1);
  assert.ok(!has(pos('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1', { pw: { w: 1 } }), { t: 'leap' }));
});

test('Leap: the first jump cannot land on any piece', () => {
  const st = pos('4k3/8/8/8/8/p1P5/8/1N2K3 w - - 0 1', { pw: { w: 2, b: 0 } });
  const leaps = find(st, { t: 'leap' });
  assert.ok(leaps.length > 0);
  assert.ok(leaps.every(a => a.mid === S('d2')), 'only d2 is an empty first square');
});

test('Leap: second jump may capture an enemy (+1 power), not a friend or a king', () => {
  const st = pos('4k3/8/8/8/4r3/8/8/KN6 w - - 0 1', { pw: { w: 2, b: 0 } });
  const caps = find(st, { t: 'leap', to: 'e4' });
  assert.strictEqual(caps.length, 2); // via c3 and via d2
  assert.ok(caps.every(a => a.cap === true));
  const r = play(st, { t: 'leap', from: 'b1', mid: 'c3', to: 'e4' });
  assert.strictEqual(boardAt(r, 'e4'), 'N');
  assert.strictEqual(r.caps.w, 'r');
  assert.strictEqual(r.pw.w, 1);
  assert.strictEqual(r.half, 0);
  // friend on target
  assert.ok(!has(pos('4k3/8/8/8/4P3/8/8/1N2K3 w - - 0 1', { pw: { w: 2 } }), { t: 'leap', to: 'e4' }));
  // king on target
  assert.ok(!has(pos('8/8/8/3k4/8/8/8/1N2K3 w - - 0 1', { pw: { w: 2 } }), { t: 'leap', to: 'd5' }));
});

/* ======================= Convert (Bishop, v2) ======================= */
test('Convert: only enemy pawns on the 4 diagonally touching squares; costs 4', () => {
  // Bd4: black pawns c5 e5 (diagonal), d5 (straight ahead), f6 (2 away); black knight e3 (diagonal,
  // not a pawn); white pawn c3 (own pawn)
  const fen = '4k3/8/5p2/2ppp3/3B4/2P1n3/8/4K3 w - - 37 40';
  const st = pos(fen, { pw: { w: 4, b: 0 } });
  assert.deepStrictEqual(targetsOf(st, 'convert'), ['c5', 'e5']);
  assert.ok(!has(pos(fen, { pw: { w: 3 } }), { t: 'convert' }), 'unaffordable with 3');
  assert.ok(!api.isLegal(pos(fen, { pw: { w: 10 } }), { t: 'convert', from: S('d4'), target: S('d5') }), 'not straight ahead');
  assert.ok(!api.isLegal(pos(fen, { pw: { w: 10 } }), { t: 'convert', from: S('d4'), target: S('e3') }), 'not a knight');
  assert.ok(!api.isLegal(pos(fen, { pw: { w: 10 } }), { t: 'convert', from: S('d4'), target: S('f6') }), 'not 2 squares away');
  // all four touching squares, both directions of the board
  const four = pos('4k3/8/8/2p1p3/3B4/2p1p3/8/4K3 w - - 0 1', { pw: { w: 4 } });
  assert.deepStrictEqual(targetsOf(four, 'convert'), ['c3', 'c5', 'e3', 'e5']);
  const corner = pos('7k/8/8/8/8/8/1p6/B3K3 w - - 0 1', { pw: { w: 4 } });
  assert.deepStrictEqual(targetsOf(corner, 'convert'), ['b2']);
});

test('Convert: the pawn changes colour in place; bishop stays; no capture, no +1, but the clock resets', () => {
  const st = pos('4k3/8/5p2/2ppp3/3B4/2P1n3/8/4K3 w - - 37 40', { pw: { w: 4, b: 2 } });
  const a = one(st, { t: 'convert', target: 'e5' });
  assert.deepStrictEqual(a, { t: 'convert', from: S('d4'), target: S('e5') });
  const r = api.apply(st, a);
  assert.strictEqual(boardAt(r, 'e5'), 'P', 'now a white pawn');
  assert.strictEqual(boardAt(r, 'd4'), 'B', 'bishop does not move');
  assert.strictEqual(r.b.replace(/./g, (c, i) => i === S('e5') ? '?' : c), st.b.replace(/./g, (c, i) => i === S('e5') ? '?' : c), 'nothing else changes');
  assert.deepStrictEqual(r.pw, { w: 0, b: 2 }, 'white 4 - 4 (no capture bonus, no turn gain); black untouched');
  assert.deepStrictEqual(r.caps, { w: '', b: '' }, 'not a capture');
  assert.strictEqual(r.half, 0, 'irreversible: resets the 50-move clock');
  assert.strictEqual(r.ep, -1);
  assert.deepStrictEqual(r.last, { t: 'convert', from: S('d4'), target: S('e5') });
  assert.deepStrictEqual([r.frz, r.wd], [[], []]);
  // black converts too: a white pawn becomes black
  const bl = pos('4k3/8/8/8/8/2b5/1P6/7K b - - 0 1', { pw: { w: 0, b: 4 } });
  const rb = play(bl, { t: 'convert', from: 'c3', target: 'b2' });
  assert.strictEqual(boardAt(rb, 'b2'), 'p');
  assert.strictEqual(rb.pw.b, 0);
});

test('Convert: the new pawn moves in its new direction (double step from its 2nd rank, promotes from its 7th)', () => {
  // white converts a black pawn standing on c2 (white's pawn start rank): later it may double-step
  let st = play(pos('4k3/8/8/8/8/3B4/2p5/7K w - - 0 1', { pw: { w: 4 } }), { t: 'convert', target: 'c2' });
  st = play(st, { from: 'e8', to: 'e7' });
  assert.deepStrictEqual(api.actionsFrom(st, S('c2')).map(a => a.t + ' ' + api.name(a.to)).sort(), ['move c3', 'move c4']);
  const dbl = play(st, { from: 'c2', to: 'c4' });
  assert.strictEqual(dbl.ep, S('c3'), 'a normal two-square advance');
  // white converts a black pawn on g7 (white's 7th rank): it promotes on its next step
  st = play(pos('7B/6p1/8/8/8/8/k7/4K3 w - - 0 1', { pw: { w: 4 } }), { t: 'convert', from: 'h8', target: 'g7' });
  assert.strictEqual(boardAt(st, 'g7'), 'P');
  st = play(st, { from: 'a2', to: 'a3' });
  const pr = api.actionsFrom(st, S('g7'));
  assert.deepStrictEqual(pr.map(a => api.name(a.to) + '=' + a.promo).sort(), ['g8=B', 'g8=N', 'g8=Q', 'g8=R']);
  assert.strictEqual(boardAt(play(st, { from: 'g7', promo: 'Q' }), 'g8'), 'Q');
  // black converts a white pawn on b2 (black's 7th rank) and promotes it on b1 next turn
  st = play(pos('4k3/8/8/8/8/2b5/1P6/7K b - - 0 1', { pw: { b: 4 } }), { t: 'convert', target: 'b2' });
  st = play(st, { from: 'h1', to: 'h2' });
  assert.deepStrictEqual(api.actionsFrom(st, S('b2')).map(a => api.name(a.to) + '=' + a.promo).sort(), ['b1=B', 'b1=N', 'b1=Q', 'b1=R']);
  // black converts a white pawn on e7 (black's start rank): it may double-step downward
  st = play(pos('3b3k/4P3/8/8/8/8/8/K7 b - - 0 1', { pw: { b: 4 } }), { t: 'convert', target: 'e7' });
  st = play(st, { from: 'a1', to: 'a2' });
  assert.deepStrictEqual(api.actionsFrom(st, S('e7')).map(a => api.name(a.to)).sort(), ['e5', 'e6']);
});

test('Convert removes a checking pawn: the only escape, so not mate; mate without the power', () => {
  // Pf2 checks Ke1 and is guarded by Bh4; Bg1 is pinned by Rh1, so Bxf2 is illegal; d1/f1 covered
  const fen = 'k7/8/8/8/b6b/7b/3PPp2/4K1Br w - - 0 1';
  const st = pos(fen, { pw: { w: 4, b: 0 } });
  assert.strictEqual(api.inCheck(st), true);
  assert.deepStrictEqual(api.legalActions(st), [{ t: 'convert', from: S('g1'), target: S('f2') }]);
  assert.strictEqual(api.status(st).over, false);
  const r = api.apply(st, api.legalActions(st)[0]);
  assert.strictEqual(boardAt(r, 'f2'), 'P');
  assert.strictEqual(api.inCheck(r, 'w'), false);
  assert.deepStrictEqual(api.status(pos(fen, { pw: { w: 3, b: 0 } })), { over: true, result: '0-1', reason: 'checkmate', check: true });
});

test('Convert: legal only if the own king is safe afterwards (pins, checks by other pieces)', () => {
  // the bishop is pinned on the e-file: it cannot take d3, but converting keeps it on the pin line
  const pin = pos('4r1k1/8/8/8/8/3p4/4B3/4K3 w - - 0 1', { pw: { w: 10 } });
  assert.deepStrictEqual(api.actionsFrom(pin, S('e2')), [{ t: 'convert', from: S('e2'), target: S('d3') }]);
  // in check from a rook: converting a pawn does not help, so it is not offered
  const chk = pos('4k3/8/8/8/8/3p4/4B3/r3K3 w - - 0 1', { pw: { w: 10 } });
  assert.strictEqual(api.inCheck(chk), true);
  assert.ok(!has(chk, { t: 'convert' }));
  assert.ok(!api.isLegal(chk, { t: 'convert', from: S('e2'), target: S('d3') }));
});

/* ======================= Cannon ======================= */
test('Cannon: destroys the first enemy within 4 squares; rook does not move; +1 power; resets clock', () => {
  const st = pos('4k3/8/8/q7/8/8/8/R3K3 w - - 5 30', { pw: { w: 4, b: 0 } });
  assert.deepStrictEqual(targetsOf(st, 'cannon'), ['a5']);
  const r = play(st, { t: 'cannon', from: 'a1', target: 'a5' });
  assert.strictEqual(boardAt(r, 'a5'), '.');
  assert.strictEqual(boardAt(r, 'a1'), 'R');
  assert.strictEqual(r.pw.w, 1, '4 - 4 + 1');
  assert.strictEqual(r.caps.w, 'q');
  assert.strictEqual(r.half, 0);
  assert.deepStrictEqual(r.last, { t: 'cannon', from: S('a1'), target: S('a5') });
});

test('Cannon: no shot beyond 4 squares, or when the first piece is a friend or a king', () => {
  assert.ok(!has(pos('4k3/8/q7/8/8/8/8/R3K3 w - - 0 1', { pw: { w: 10 } }), { t: 'cannon' }), '5 squares away');
  assert.ok(!has(pos('4k3/8/8/q7/8/P7/8/R3K3 w - - 0 1', { pw: { w: 10 } }), { t: 'cannon' }), 'friend first');
  assert.ok(!has(pos('8/8/8/q7/k7/8/8/R3K3 w - - 0 1', { pw: { w: 10 } }), { t: 'cannon' }), 'king first, no shot through it');
  // all four directions, range exactly 4
  const st = pos('4k3/1K6/3b4/8/n2R2pr/8/8/3q4 w - - 0 1', { pw: { w: 4 } });
  assert.deepStrictEqual(targetsOf(st, 'cannon'), ['a4', 'd1', 'd6', 'g4']);
});

test('Cannon: destroying a rook on its home square removes that castling right', () => {
  const st = pos('4k2r/8/8/8/7R/8/8/4K3 w k - 0 1', { pw: { w: 4 } });
  const r = play(st, { t: 'cannon', from: 'h4', target: 'h8' });
  assert.strictEqual(r.cs, '');
});

/* ======================= Pierce (Queen, v2) ======================= */
test('Pierce: over empties, over exactly one screen, over empties, captures the next enemy piece; costs 3', () => {
  // Qd1: d-file d2 empty, d3 own pawn (screen), d4-d6 empty, d7 black knight; diagonal: e2 black pawn
  // (screen), f3 empty, g4 black bishop. Rank 1 right: h1 own king (screen) with nothing beyond.
  const fen = '4k3/3n4/8/8/6b1/3P4/4p3/3Q3K w - - 41 50';
  const st = pos(fen, { pw: { w: 3, b: 1 } });
  assert.deepStrictEqual(targetsOf(st, 'pierce'), ['d7', 'g4']);
  assert.ok(!has(pos(fen, { pw: { w: 2 } }), { t: 'pierce' }), 'unaffordable with 2');
  const a = one(st, { t: 'pierce', to: 'd7' });
  assert.deepStrictEqual(a, { t: 'pierce', from: S('d1'), over: S('d3'), to: S('d7'), cap: true });
  const b = one(st, { t: 'pierce', to: 'g4' });
  assert.strictEqual(b.over, S('e2'), 'an enemy piece can be the screen');
  const r = api.apply(st, a);
  assert.strictEqual(boardAt(r, 'd7'), 'Q', 'the queen moves onto the target');
  assert.strictEqual(boardAt(r, 'd1'), '.');
  assert.strictEqual(boardAt(r, 'd3'), 'P', 'the screen is untouched');
  assert.strictEqual(r.caps.w, 'n');
  assert.deepStrictEqual(r.pw, { w: 1, b: 1 }, '3 - 3 + 1 for the capture');
  assert.strictEqual(r.half, 0);
  assert.deepStrictEqual(r.last, a);
  // isLegal: the screen follows from from/to; a wrong screen is rejected
  assert.ok(api.isLegal(st, { t: 'pierce', from: S('d1'), to: S('d7') }));
  assert.ok(!api.isLegal(st, { t: 'pierce', from: S('d1'), over: S('d2'), to: S('d7') }));
});

test('Pierce: the target is the FIRST piece after the screen and must be an enemy non-king', () => {
  // blocked by a second piece: d3 screen, d5 own pawn, d8 knight -> nothing on the d-file
  assert.deepStrictEqual(targetsOf(pos('3nk3/8/8/3P4/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 3 } }), 'pierce'), []);
  // an enemy pawn second in line is the target (not the knight behind it)
  assert.deepStrictEqual(targetsOf(pos('3nk3/8/8/3p4/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 3 } }), 'pierce'), ['d5']);
  // the enemy king behind the screen: no pierce in that direction
  assert.deepStrictEqual(targetsOf(pos('3k4/8/8/8/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 3 } }), 'pierce'), []);
  // a piece with nothing behind it is only a normal capture; no screen at all means no pierce
  const adj = pos('4k3/8/8/8/8/8/3n4/3QK3 w - - 0 1', { pw: { w: 3 } });
  assert.deepStrictEqual(targetsOf(adj, 'pierce'), []);
  assert.ok(has(adj, { t: 'move', from: 'd1', to: 'd2' }));
  // two pieces in front of the rook on d8: it cannot be pierced (exactly one screen), d5 can
  const two = pos('3rk3/8/8/3p4/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 3 } });
  assert.deepStrictEqual(targetsOf(two, 'pierce'), ['d5']);
  assert.ok(!api.isLegal(two, { t: 'pierce', from: S('d1'), over: S('d5'), to: S('d8') }));
  // only queens pierce
  assert.deepStrictEqual(targetsOf(pos('3nk3/8/8/8/8/3P4/8/3RK3 w - - 0 1', { pw: { w: 10 } }), 'pierce'), []);
});

test('Pierce: the screen may be a king; no range limit; empty squares on both sides', () => {
  // own king as the screen
  const own = pos('4k3/8/8/8/8/8/8/QK5n w - - 0 1', { pw: { w: 3 } });
  assert.deepStrictEqual(find(own, { t: 'pierce' }), [{ t: 'pierce', from: S('a1'), over: S('b1'), to: S('h1'), cap: true }]);
  // the enemy king as the screen (only possible in a position where it already stands in check)
  const enemy = pos('7K/8/8/8/8/8/8/Qk4n1 w - - 0 1', { pw: { w: 3 } });
  assert.deepStrictEqual(find(enemy, { t: 'pierce' }), [{ t: 'pierce', from: S('a1'), over: S('b1'), to: S('g1'), cap: true }]);
  // the whole long diagonal: a1 over b2 to h8; taking the rook on its home square ends that castling right
  const long = pos('4k2r/8/8/8/8/8/1p6/Q3K3 w k - 0 1', { pw: { w: 3 } });
  const r = play(long, { t: 'pierce', from: 'a1', over: 'b2', to: 'h8' });
  assert.strictEqual(boardAt(r, 'h8'), 'Q');
  assert.strictEqual(r.cs, '');
  assert.strictEqual(r.caps.w, 'r');
  // black pierces too (towards rank 1)
  const bl = pos('3qk3/8/3p4/8/8/8/3B4/4K3 b - - 0 1', { pw: { b: 3 } });
  assert.deepStrictEqual(find(bl, { t: 'pierce' }).map(a => api.name(a.over) + '>' + api.name(a.to)), ['d6>d2']);
});

test('Pierce escapes check by taking the checker: the only escape, so not mate; mate without the power', () => {
  // Ra1 checks Kh1 along the first rank; Qa3 cannot reach it (own pawn a2 in the way) but can pierce over it
  const fen = '4k3/8/8/8/8/Q7/PP4PP/r6K w - - 0 1';
  const st = pos(fen, { pw: { w: 3, b: 0 } });
  assert.strictEqual(api.inCheck(st), true);
  assert.deepStrictEqual(api.legalActions(st), [{ t: 'pierce', from: S('a3'), over: S('a2'), to: S('a1'), cap: true }]);
  assert.strictEqual(api.status(st).over, false);
  const r = api.apply(st, api.legalActions(st)[0]);
  assert.strictEqual(api.inCheck(r, 'w'), false);
  assert.strictEqual(r.caps.w, 'r');
  assert.deepStrictEqual(api.status(pos(fen, { pw: { w: 2, b: 0 } })), { over: true, result: '0-1', reason: 'checkmate', check: true });
});

test('Pierce: a pinned queen cannot pierce off the pin line', () => {
  const pinned = pos('4r1k1/8/8/8/8/8/1n1PQ3/4K3 w - - 0 1', { pw: { w: 3 } });
  assert.deepStrictEqual(targetsOf(pinned, 'pierce'), []);
  assert.ok(has(pinned, { t: 'move', from: 'e2', to: 'e8' }), 'it can still take the pinner');
  // the same queen, not pinned (black pawn on e4 blocks the rook), may pierce over d2 to b2
  const free = pos('4r1k1/8/8/8/4p3/8/1n1PQ3/4K3 w - - 0 1', { pw: { w: 3 } });
  assert.ok(has(free, { t: 'pierce', over: 'd2', to: 'b2' }));
});

test('inCheck(state, side): normal attacks only; the side defaults to the side to move', () => {
  const st = pos('4k3/8/8/8/8/8/8/4r2K b - - 0 1');
  assert.strictEqual(api.inCheck(st, 'w'), true);
  assert.strictEqual(api.inCheck(st), false);
  assert.strictEqual(api.inCheck(st, 'b'), false);
  // a queen that could Pierce the king's square does not give check (powers never target kings)
  const q = pos('4k3/8/8/4P3/8/8/8/4Q2K b - - 0 1', { pw: { w: 10 } });
  assert.strictEqual(api.inCheck(q), false);
});

/* ======================= Revive (King, v3) ======================= */
// the documented choice of the revived piece: makeRng(b + ply)() picks from knights, bishops, rooks, queens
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

test('Revive: every empty square next to the king; corner king; surrounded king -> none', () => {
  const caps = { b: 'R' };
  // Ke4: d3 own pawn and f5 enemy knight are taken squares; the other six are targets
  const mid = pos('4k3/8/8/5n2/4K3/3P4/8/8 w - - 0 1', { pw: { w: 10 }, caps });
  assert.deepStrictEqual(targetsOf(mid, 'revive'), ['d4', 'd5', 'e3', 'e5', 'f3', 'f4']);
  assert.ok(find(mid, { t: 'revive' }).every(a => a.from === S('e4') && a.piece === 'R'));
  const open = pos('4k3/8/8/8/4K3/8/8/8 w - - 0 1', { pw: { w: 10 }, caps });
  assert.strictEqual(targetsOf(open, 'revive').length, 8);
  const corner = pos('4k3/8/8/8/8/8/8/K7 w - - 0 1', { pw: { w: 10 }, caps });
  assert.deepStrictEqual(targetsOf(corner, 'revive'), ['a2', 'b1', 'b2']);
  const boxed = pos('4k3/8/8/8/8/8/PP6/KB6 w - - 0 1', { pw: { w: 10 }, caps });
  assert.deepStrictEqual(targetsOf(boxed, 'revive'), []);
});

test('Revive: needs a full meter and a captured knight, bishop, rook or queen of the mover\'s colour', () => {
  const fen = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
  assert.strictEqual(targetsOf(pos(fen, { pw: { w: 10 }, caps: { b: 'N' } }), 'revive').length, 5);
  assert.deepStrictEqual(targetsOf(pos(fen, { pw: { w: 9 }, caps: { b: 'NBRQ' } }), 'revive'), [], '9 is not enough');
  assert.deepStrictEqual(targetsOf(pos(fen, { pw: { w: 10 } }), 'revive'), [], 'empty pool');
  assert.deepStrictEqual(targetsOf(pos(fen, { pw: { w: 10 }, caps: { b: 'PPPP' } }), 'revive'), [], 'pawns never come back');
  assert.deepStrictEqual(targetsOf(pos(fen, { pw: { w: 10 }, caps: { w: 'NBRQ', b: 'nbrqp' } }), 'revive'), [], 'wrong-case letters');
  assert.ok(!api.isLegal(pos(fen, { pw: { w: 9 }, caps: { b: 'N' } }), { t: 'revive', from: S('e1'), to: S('e2') }));
  // Black revives from caps.w (its pieces White took); uppercase letters there are ignored
  const bl = pos('4k3/8/8/8/8/8/8/4K3 b - - 0 1', { pw: { b: 10 }, caps: { w: 'PqN', b: 'Q' } });
  const acts = find(bl, { t: 'revive' });
  assert.deepStrictEqual(acts.map(a => api.name(a.to)).sort(), ['d7', 'd8', 'e7', 'f7', 'f8']);
  assert.ok(acts.every(a => a.piece === 'Q'), 'the piece letter is uppercase for both colours');
  const r = play(bl, { t: 'revive', to: 'd8' });
  assert.strictEqual(boardAt(r, 'd8'), 'q');
  assert.deepStrictEqual(r.caps, { w: 'PN', b: 'Q' });
  assert.deepStrictEqual(r.pw, { w: 0, b: 0 });
  assert.deepStrictEqual(r.last, { t: 'revive', from: S('e8'), to: S('d8'), piece: 'Q' });
});

test('Revive: the piece follows the documented formula from b + ply, the same for every target', () => {
  const r = rng(31), mix = 'NBRQPnbrqp';
  let checked = 0;
  const seen = {};
  for (const base of randomPositions(160, 4242, 70)) {
    if (api.status(base).over) continue;
    let cw = '', cb = '';
    for (let i = Math.floor(r() * 9); i > 0; i--) cw += mix.charAt(Math.floor(r() * mix.length));
    for (let i = Math.floor(r() * 9); i > 0; i--) cb += mix.charAt(Math.floor(r() * mix.length));
    const st = Object.assign(deepCopy(base), { pw: { w: 10, b: 10 }, caps: { w: cw, b: cb } });
    const want = expectedRevive(st);
    const rv = api.legalActions(st).filter(a => a.t === 'revive');
    if (!want) { assert.deepStrictEqual(rv, [], 'no pool, no Revive: ' + api.encode(st)); continue; }
    for (const a of rv) {
      assert.strictEqual(a.piece, want, api.encode(st));
      const n = api.apply(st, a);
      const ch = st.turn === 'w' ? want : want.toLowerCase();
      assert.strictEqual(n.b[a.to], ch);
      assert.strictEqual(n.last.piece, want);
      // the action's own piece is ignored: apply recomputes it, isLegal matches t / from / to
      const other = want === 'N' ? 'Q' : 'N';
      assert.ok(api.isLegal(st, Object.assign({}, a, { piece: other })));
      assert.deepStrictEqual(api.apply(st, Object.assign({}, a, { piece: other })), n);
    }
    if (rv.length) { checked++; seen[want] = (seen[want] || 0) + 1; }
  }
  assert.ok(checked > 60, 'positions with a Revive: ' + checked);
  assert.strictEqual(Object.keys(seen).length, 4, 'every piece type came back: ' + JSON.stringify(seen));
  notes.push('Revive formula checked over ' + checked + ' positions: ' + JSON.stringify(seen));
});

test('Revive: apply spends the meter, places the piece, empties it from the opponent\'s caps; clock reset, castling kept', () => {
  const st = pos('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 30 40', { pw: { w: 10, b: 6 }, caps: { w: 'pp', b: 'PBNB' } });
  const want = expectedRevive(st);
  const a = one(st, { t: 'revive', to: 'd2' });
  assert.deepStrictEqual(a, { t: 'revive', from: S('e1'), to: S('d2'), piece: want });
  const r = api.apply(st, a);
  assert.strictEqual(boardAt(r, 'd2'), want);
  assert.strictEqual(boardAt(r, 'e1'), 'K', 'the king stays');
  assert.deepStrictEqual(r.pw, { w: 0, b: 6 }, 'full meter spent; no capture bonus, no turn gain');
  const ci = 'PBNB'.lastIndexOf(want);
  assert.deepStrictEqual(r.caps, { w: 'pp', b: 'PBNB'.slice(0, ci) + 'PBNB'.slice(ci + 1) }, 'the last occurrence leaves');
  assert.strictEqual(r.half, 0);
  assert.strictEqual(r.cs, 'KQkq');
  assert.strictEqual(r.ep, -1);
  assert.deepStrictEqual([r.turn, r.ply], ['b', st.ply + 1]);
  assert.deepStrictEqual(r.last, a);
  // a pool of one type: two bishops, the last B leaves
  const bb = api.apply(pos('4k3/8/8/8/8/8/8/4K3 w - - 0 1', { pw: { w: 10 }, caps: { b: 'BPB' } }), { t: 'revive', from: S('e1'), to: S('e2') });
  assert.deepStrictEqual([boardAt(bb, 'e2'), bb.caps.b], ['B', 'BP']);
});

test('Revive in check: only onto a square that blocks the check; mate without the meter or the pool', () => {
  // Ra1 checks Ke1: of the king's empty neighbours only d1 is between them
  const st = pos('4k3/8/8/8/8/8/8/r3K3 w - - 0 1', { pw: { w: 10 }, caps: { b: 'N' } });
  assert.deepStrictEqual(targetsOf(st, 'revive'), ['d1']);
  // Kh1 boxed in by its pawns: only the Revive onto g1 answers Ra1
  const fen = '4k3/8/8/8/8/8/6PP/r6K w - - 0 1';
  const rich = pos(fen, { pw: { w: 10 }, caps: { b: 'R' } });
  assert.deepStrictEqual(api.legalActions(rich), [{ t: 'revive', from: S('h1'), to: S('g1'), piece: 'R' }]);
  assert.deepStrictEqual(api.status(rich), { over: false, result: null, reason: null, check: true });
  assert.strictEqual(api.inCheck(api.apply(rich, api.legalActions(rich)[0]), 'w'), false);
  const mate = { over: true, result: '0-1', reason: 'checkmate', check: true };
  assert.deepStrictEqual(api.status(pos(fen, { pw: { w: 9 }, caps: { b: 'R' } })), mate);
  assert.deepStrictEqual(api.status(pos(fen, { pw: { w: 10 }, caps: { b: 'PP' } })), mate);
});

test('Revive may give check or mate; notation "Revive Ke1→Nd2" with + / #', () => {
  const A = '→';
  const quiet = pos('4k3/8/8/8/8/8/8/4K3 w - - 0 1', { pw: { w: 10 }, caps: { b: 'N' } });
  assert.strictEqual(api.notation(quiet, one(quiet, { t: 'revive', to: 'd2' })), 'Revive Ke1' + A + 'Nd2');
  const st = pos('7k/8/6K1/8/8/8/8/8 w - - 0 1', { pw: { w: 10 }, caps: { b: 'Q' } });
  const label = sq => api.notation(st, one(st, { t: 'revive', to: sq }));
  assert.strictEqual(label('h6'), 'Revive Kg6' + A + 'Qh6+');
  assert.strictEqual(label('g7'), 'Revive Kg6' + A + 'Qg7#');
  assert.strictEqual(label('h7'), 'Revive Kg6' + A + 'Qh7#');
  assert.strictEqual(label('f7'), 'Revive Kg6' + A + 'Qf7', 'a stalemate gets no suffix');
  const m = play(st, { t: 'revive', to: 'g7' });
  assert.deepStrictEqual(api.status(m), { over: true, result: '1-0', reason: 'checkmate', check: true });
  assert.deepStrictEqual(api.status(play(st, { t: 'revive', to: 'f7' })), { over: true, result: '1-0', reason: 'stalemate', check: false });
  // Black too
  const bl = pos('4k3/8/8/8/8/8/8/4K3 b - - 0 1', { pw: { b: 10 }, caps: { w: 'r' } });
  assert.strictEqual(api.notation(bl, one(bl, { t: 'revive', to: 'e7' })), 'Revive Ke8' + A + 'Re7+');
});

test('Revive states round-trip; a v2 Royal swap "last" still decodes and is named; bad revive "last" rejected', () => {
  const st = pos('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 3 20', { pw: { w: 10, b: 4 }, caps: { w: 'n', b: 'QR' } });
  const r = play(st, { t: 'revive', to: 'f2' });
  assert.deepStrictEqual(api.decode(api.encode(r)), r);
  assert.strictEqual(api.encode(api.decode(api.encode(r))), api.encode(r));
  const good = JSON.parse(api.encode(r));
  // v2 saved state whose last action was a Royal swap
  const v2 = Object.assign({}, good, { last: { t: 'swap', from: S('e1'), target: S('g1') } });
  const d = api.decode(JSON.stringify(v2));
  assert.deepStrictEqual(d.last, { t: 'swap', from: S('e1'), target: S('g1') });
  assert.strictEqual(api.notation(api.newGame(), { t: 'swap', from: S('e1'), target: S('g1') }), 'Swap Ke1↔g1');
  assert.ok(!api.isLegal(st, { t: 'swap', from: S('e1'), target: S('f1') }), 'never legal any more');
  assert.ok(!api.legalActions(st).some(a => a.t === 'swap'));
  for (const last of [{ t: 'revive', from: 4, to: 12, piece: 'K' }, { t: 'revive', from: 4, to: 12, piece: 'n' },
    { t: 'revive', from: 4, to: 12, piece: 'NB' }, { t: 'revive', from: 4, to: 12, piece: 3 },
    { t: 'revive', from: 4, piece: 'N' }, { t: 'revive', from: 4, to: 64, piece: 'N' }, { t: 'revive', from: 4, to: -1, piece: 'N' },
    { t: 'revive', from: 4, to: 'e2', piece: 'N' }]) {
    assert.throws(() => api.decode(JSON.stringify(Object.assign({}, good, { last }))), undefined, JSON.stringify(last));
  }
});

/* ======================= timing of effects ======================= */
test('Turn change order: action, then the mover\'s gain, then switch side; no lasting effects (frz / wd stay [])', () => {
  // W converts e5; B pierces over the bishop to take d2 (check); W recaptures with the rook
  const st = pos('3qk3/8/8/4p3/3B4/8/3P4/3RK3 w - - 0 1', { pw: { w: 4, b: 3 } });
  const s1 = play(st, { t: 'convert', from: 'd4', target: 'e5' });
  assert.deepStrictEqual([s1.wd, s1.frz, s1.pw, s1.turn], [[], [], { w: 0, b: 3 }, 'b']);
  const s2 = play(s1, { t: 'pierce', from: 'd8', over: 'd4', to: 'd2' });
  assert.deepStrictEqual([s2.wd, s2.frz, s2.pw, s2.turn], [[], [], { w: 0, b: 1 }, 'w']);
  assert.strictEqual(api.inCheck(s2), true);
  const s3 = play(s2, { from: 'd1', to: 'd2' });
  assert.deepStrictEqual([s3.wd, s3.frz, s3.pw], [[], [], { w: 2, b: 1 }]);
  assert.deepStrictEqual([s3.ply, s3.caps], [3, { w: 'q', b: 'P' }]);
  // the converted pawn acts normally on its new owner's very next turn
  const s4 = play(s3, { from: 'e8', to: 'e7' });
  assert.deepStrictEqual(api.actionsFrom(s4, S('e5')).map(a => api.name(a.to)), ['e6']);
});

/* ======================= check, mate, stalemate ======================= */
test('Scholar\'s mate is mate, even with a full meter and a captured piece (a Revive cannot block an adjacent queen)', () => {
  let g = api.newGame();
  for (const [f, t] of [['e2', 'e4'], ['e7', 'e5'], ['f1', 'c4'], ['b8', 'c6'], ['d1', 'h5'], ['g8', 'f6'], ['h5', 'f7']]) g = play(g, { t: 'move', from: f, to: t });
  assert.deepStrictEqual(g.pw, { w: 6, b: 4 }, '1 + four moves + the capture vs 1 + three moves');
  const mate = { over: true, result: '1-0', reason: 'checkmate', check: true };
  assert.deepStrictEqual(api.status(g), mate);
  const rich = Object.assign(deepCopy(g), { pw: { w: g.pw.w, b: 10 }, caps: { w: 'pn', b: '' } });
  assert.deepStrictEqual(api.status(rich), mate);
  assert.deepStrictEqual(api.legalActions(rich), []);
});

test('Mate where only a power escapes is not mate (convert / pierce / revive), but is mate without the power', () => {
  const cases = [
    ['convert', 'k7/8/8/8/b6b/7b/3PPp2/4K1Br w - - 0 1', 4],
    ['pierce', '4k3/8/8/8/8/Q7/PP4PP/r6K w - - 0 1', 3],
    ['revive', '4k3/8/8/8/8/8/6PP/r6K w - - 0 1', 10]
  ];
  for (const [t, fen, cost] of cases) {
    const rich = pos(fen, { pw: { w: cost }, caps: { b: 'B' } });
    assert.strictEqual(api.status(rich).over, false, t);
    assert.deepStrictEqual(api.legalActions(rich).map(a => a.t), [t]);
    assert.deepStrictEqual(api.status(pos(fen, { pw: { w: cost - 1 }, caps: { b: 'B' } })), { over: true, result: '0-1', reason: 'checkmate', check: true }, t);
  }
});

test('Mate where powers cannot help (full power, convert/leap available but useless)', () => {
  const st = pos('N3k3/1B6/2p5/8/8/8/6PP/r6K w - - 0 1', { pw: { w: 10, b: 0 } });
  assert.deepStrictEqual(api.legalActions(st), [], 'no legal action at all');
  assert.deepStrictEqual(api.status(st), { over: true, result: '0-1', reason: 'checkmate', check: true });
  // same pieces, not in check: converts and leaps exist
  const free = pos('N3k3/1B6/2p5/8/8/8/r5PP/7K w - - 0 1', { pw: { w: 10 } });
  const kf = kinds(free);
  assert.ok(kf.convert > 0 && kf.leap > 0, JSON.stringify(kf));
});

test('Mate delivered by a power (Leap smothered mate) gets "#"', () => {
  const st = pos('6rk/6pp/8/8/2N5/8/8/4K3 w - - 0 1', { pw: { w: 2, b: 1 } });
  const a = one(st, { t: 'leap', mid: 'e5', to: 'f7' });
  const r = api.apply(st, a);
  assert.deepStrictEqual(api.status(r), { over: true, result: '1-0', reason: 'checkmate', check: true });
  assert.strictEqual(api.notation(st, a), 'Leap Nc4–e5–f7#');
  // a full meter and a captured piece do not help: no empty square next to the smothered king
  const r10 = Object.assign(deepCopy(r), { pw: { w: r.pw.w, b: 10 }, caps: { w: 'q', b: '' } });
  assert.strictEqual(api.status(r10).reason, 'checkmate');
});

test('Stalemate is a WIN for the side that delivered it (v2), with powers considered', () => {
  const st = pos('k7/8/1Q6/8/8/8/8/7K b - - 0 1', { pw: { w: 0, b: 10 } });
  assert.deepStrictEqual(api.status(st), { over: true, result: '1-0', reason: 'stalemate', check: false });
  const sw = pos('K7/8/1q6/8/8/8/8/7k w - - 0 1', { pw: { w: 10, b: 0 } });
  assert.deepStrictEqual(api.status(sw), { over: true, result: '0-1', reason: 'stalemate', check: false });
  // the move that stalemates: game over, won by the mover, no "+" / "#"
  const before = pos('k7/8/8/1Q6/8/8/8/7K w - - 0 1');
  const a = one(before, { from: 'b5', to: 'b6' });
  assert.strictEqual(api.notation(before, a), 'Qb6');
  assert.deepStrictEqual(api.status(api.apply(before, a)), { over: true, result: '1-0', reason: 'stalemate', check: false });
  // a pinned bishop has no moves: stalemate (a loss) with 3 power, but with 4 it can still Convert the white
  // pawn next to it
  const s1 = pos('k7/b1K5/1P6/8/8/8/8/R7 b - - 0 1', { pw: { w: 0, b: 3 } });
  assert.deepStrictEqual(api.status(s1), { over: true, result: '1-0', reason: 'stalemate', check: false });
  const s2 = pos('k7/b1K5/1P6/8/8/8/8/R7 b - - 0 1', { pw: { w: 0, b: 4 } });
  assert.strictEqual(api.status(s2).over, false);
  assert.deepStrictEqual(api.legalActions(s2), [{ t: 'convert', from: S('a7'), target: S('b6') }]);
  // a stalemate beats the 50-move draw, just like a mate (same order as checkmate)
  const fifty = Object.assign(deepCopy(st), { half: 100 });
  assert.deepStrictEqual(api.status(fifty), { over: true, result: '1-0', reason: 'stalemate', check: false });
  assert.deepStrictEqual(api.status(Object.assign(deepCopy(s2), { half: 100 })).reason, 'fifty');
});

test('Illegal to leave own king in check (pins apply to powers that move pieces)', () => {
  // knight pinned on the e-file: no normal moves; only leaps that land back on the e-file
  const st = pos('4r1k1/8/8/8/8/8/4N3/4K3 w - - 0 1', { pw: { w: 10 } });
  const fromE2 = api.actionsFrom(st, S('e2'));
  assert.ok(fromE2.length > 0);
  assert.ok(fromE2.every(a => a.t === 'leap' && (a.to & 7) === 4), JSON.stringify(fromE2));
  const st0 = pos('4r1k1/8/8/8/8/8/4N3/4K3 w - - 0 1', { pw: { w: 0 } });
  assert.strictEqual(api.actionsFrom(st0, S('e2')).length, 0);
  // pinned bishop cannot leave the pin line (not even to capture) but can still convert from its square
  const st2 = pos('4r1k1/8/8/8/8/3p4/4B3/4K3 w - - 0 1', { pw: { w: 10 } });
  assert.deepStrictEqual(api.actionsFrom(st2, S('e2')).map(a => a.t), ['convert']);
  const st2b = pos('4r1k1/8/8/8/8/3p4/4B3/4K3 w - - 0 1', { pw: { w: 3 } });
  assert.strictEqual(api.actionsFrom(st2b, S('e2')).length, 0);
  // in check from an adjacent rook: the king takes it
  const st3 = pos('4k3/8/8/8/8/8/4r3/3RK3 w - - 0 1', { pw: { w: 10 } });
  assert.ok(has(st3, { from: 'e1', to: 'e2' }), 'king takes rook');
});

/* ======================= castling ======================= */
test('Castling: normal, through / into / out of check illegal', () => {
  const base = pos('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.ok(has(base, { castle: 'K' }) && has(base, { castle: 'Q' }));
  const r = play(base, { castle: 'K' });
  assert.strictEqual(boardAt(r, 'g1'), 'K');
  assert.strictEqual(boardAt(r, 'f1'), 'R');
  assert.strictEqual(r.cs, 'kq');
  assert.strictEqual(api.notation(base, one(base, { castle: 'Q' })), 'O-O-O');
  assert.ok(!has(pos('4kr2/8/8/8/8/8/8/R3K2R w KQ - 0 1'), { castle: 'K' }), 'through check');
  assert.ok(has(pos('4kr2/8/8/8/8/8/8/R3K2R w KQ - 0 1'), { castle: 'Q' }));
  assert.ok(!has(pos('4k1r1/8/8/8/8/8/8/R3K2R w KQ - 0 1'), { castle: 'K' }), 'into check');
  assert.ok(!has(pos('4r1k1/8/8/8/8/8/8/R3K2R w KQ - 0 1'), { castle: 'K' }), 'out of check');
  assert.ok(!has(pos('4r1k1/8/8/8/8/8/8/R3K2R w KQ - 0 1'), { castle: 'Q' }), 'out of check');
  assert.ok(has(pos('1r2k3/8/8/8/8/8/8/R3K2R w KQ - 0 1'), { castle: 'Q' }), 'b1 attacked is fine');
});

test('Castling rights: lost on king/rook move and rook capture', () => {
  const base = pos('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.strictEqual(play(base, { from: 'h1', to: 'h5' }).cs, 'Qkq');
  assert.strictEqual(play(base, { from: 'e1', to: 'e2' }).cs, 'kq');
  assert.strictEqual(play(base, { from: 'a1', to: 'a8' }).cs, 'Kk');
});

/* ======================= draws, resign ======================= */
test('50-move rule: 100 plies without capture or pawn move', () => {
  const st = pos('4k3/8/8/8/8/8/8/R3K3 w - - 99 60');
  const r = play(st, { from: 'a1', to: 'a2' });
  assert.strictEqual(r.half, 100);
  assert.deepStrictEqual(api.status(r), { over: true, result: '1/2-1/2', reason: 'fifty', check: false });
  const st2 = pos('4k3/8/8/8/8/8/8/R3K3 w - - 98 60');
  assert.strictEqual(api.status(play(st2, { from: 'a1', to: 'a2' })).over, false);
});

test('50-move clock: charge / cannon / leap capture / convert / pierce / revive reset; plain leap counts', () => {
  const H = 40;
  const ch = pos('4k3/8/8/8/4P3/8/8/4K3 w - - ' + H + ' 50', { pw: { w: 10 } });
  assert.strictEqual(play(ch, { t: 'charge' }).half, 0);
  const cn = pos('4k3/8/8/q7/8/8/8/R3K3 w - - ' + H + ' 50', { pw: { w: 10 } });
  assert.strictEqual(play(cn, { t: 'cannon' }).half, 0);
  const lp = pos('4k3/8/8/8/4r3/8/8/KN6 w - - ' + H + ' 50', { pw: { w: 10 } });
  assert.strictEqual(play(lp, { t: 'leap', mid: 'c3', to: 'e4' }).half, 0);
  assert.strictEqual(play(lp, { t: 'leap', mid: 'c3', to: 'd5' }).half, H + 1);
  const cv = pos('4k3/8/8/3p4/4B3/8/8/4K3 w - - ' + H + ' 50', { pw: { w: 10 } });
  assert.strictEqual(play(cv, { t: 'convert', target: 'd5' }).half, 0, 'convert is irreversible');
  const pc = pos('7k/3n4/8/8/8/3P4/8/3QK3 w - - ' + H + ' 50', { pw: { w: 10 } });
  assert.strictEqual(play(pc, { t: 'pierce' }).half, 0, 'pierce is a capture');
  const rv = pos('4k3/8/8/8/8/8/8/4K3 w - - ' + H + ' 50', { pw: { w: 10 }, caps: { b: 'N' } });
  assert.strictEqual(play(rv, { t: 'revive', to: 'e2' }).half, 0, 'a piece comes back: irreversible');
});

test('Insufficient material: K v K, K+B v K, K+N v K', () => {
  for (const fen of ['4k3/8/8/8/8/8/8/4K3 w - - 0 1', '4k3/8/8/8/8/8/8/4KB2 w - - 0 1',
    '4k3/8/8/8/8/8/8/4KN2 b - - 0 1', '4kn2/8/8/8/8/8/8/4K3 w - - 0 1', '4kb2/8/8/8/8/8/8/4K3 w - - 0 1']) {
    assert.deepStrictEqual(api.status(pos(fen)), { over: true, result: '1/2-1/2', reason: 'material', check: false }, fen);
  }
  for (const fen of ['4k3/8/8/8/8/8/8/4KR2 w - - 0 1', '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1',
    '4kb2/8/8/8/8/8/8/4KB2 w - - 0 1', '4k3/8/8/8/8/8/8/3NKN2 w - - 0 1']) {
    assert.strictEqual(api.status(pos(fen)).over, false, fen);
  }
});

test('Resignation', () => {
  const g = api.newGame();
  const r = api.resign(g, 'w');
  assert.deepStrictEqual(r.end, { result: '0-1', reason: 'resign' });
  assert.strictEqual(r.ply, 1);
  assert.deepStrictEqual(Object.assign({}, r, { ply: 0, end: null }), g);
  assert.deepStrictEqual(api.status(r), { over: true, result: '0-1', reason: 'resign', check: false });
  assert.deepStrictEqual(api.resign(g, 'b').end, { result: '1-0', reason: 'resign' });
  assert.deepStrictEqual(api.legalActions(r), []);
  assert.strictEqual(api.bestAction(r, { depth: 1 }), null);
  assert.deepStrictEqual(g, api.newGame(), 'input not mutated');
});

/* ======================= notation ======================= */
test('Notation: SAN-like normal moves', () => {
  const g = api.newGame();
  assert.strictEqual(api.notation(g, one(g, { from: 'e2', to: 'e4' })), 'e4');
  assert.strictEqual(api.notation(g, one(g, { from: 'g1', to: 'f3' })), 'Nf3');
  const k = api.fromFEN('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -');
  assert.strictEqual(api.notation(k, one(k, { from: 'e5', to: 'f7' })), 'Nxf7');
  assert.strictEqual(api.notation(k, one(k, { castle: 'K' })), 'O-O');
  assert.strictEqual(api.notation(k, one(k, { from: 'd5', to: 'e6' })), 'dxe6');
  const ep = pos('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
  assert.strictEqual(api.notation(ep, one(ep, { from: 'e5', to: 'd6' })), 'exd6');
  const pr = pos('8/4P3/8/8/8/8/8/k3K3 w - - 0 1');
  assert.strictEqual(api.notation(pr, one(pr, { from: 'e7', promo: 'Q' })), 'e8=Q');
  const prc = pos('k7/4P3/8/8/8/8/8/4K3 w - - 0 1');
  assert.strictEqual(api.notation(prc, one(prc, { from: 'e7', promo: 'Q' })), 'e8=Q+');
  const amb = pos('4k3/8/8/8/8/1N6/8/1N2KN2 w - - 0 1');
  assert.strictEqual(api.notation(amb, one(amb, { from: 'f1', to: 'd2' })), 'Nfd2');
  assert.strictEqual(api.notation(amb, one(amb, { from: 'b1', to: 'd2' })), 'Nb1d2', 'needs file and rank');
  assert.strictEqual(api.notation(amb, one(amb, { from: 'b3', to: 'd2' })), 'N3d2');
  assert.strictEqual(api.notation(amb, one(amb, { from: 'b3', to: 'd4' })), 'Nd4');
  const amb2 = pos('4k3/8/8/8/8/1N6/8/1N2K3 w - - 0 1');
  assert.strictEqual(api.notation(amb2, one(amb2, { from: 'b1', to: 'd2' })), 'N1d2');
  const amb3 = pos('4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1');
  assert.strictEqual(api.notation(amb3, one(amb3, { from: 'b1', to: 'd2' })), 'Nbd2');
  const ra = pos('4k3/8/8/8/8/8/4K3/R6R w - - 0 1');
  const rb = pos('4k3/8/8/8/8/8/8/R3K2R w - - 0 1');
  assert.strictEqual(api.notation(rb, one(rb, { from: 'a1', to: 'd1' })), 'Rd1', 'h-rook blocked by the king');
  assert.strictEqual(api.notation(ra, one(ra, { from: 'a1', to: 'd1' })), 'Rad1');
});

test('Notation: check "+" and mate "#"', () => {
  let g = api.newGame();
  for (const [f, t] of [['e2', 'e4'], ['e7', 'e5'], ['f1', 'c4'], ['b8', 'c6'], ['d1', 'h5'], ['g8', 'f6']]) g = play(g, { t: 'move', from: f, to: t });
  const q = one(g, { from: 'h5', to: 'f7' });
  assert.strictEqual(api.notation(g, q), 'Qxf7#');
  // "+" when only a power answers the check: the Revive onto g1 blocks Ra1
  const rv = pos('r3k3/8/8/8/8/8/6PP/7K b - - 0 1', { pw: { w: 10, b: 0 }, caps: { w: '', b: 'N' } });
  const ra = one(rv, { from: 'a8', to: 'a1' });
  assert.strictEqual(api.notation(rv, ra), 'Ra1+');
  assert.strictEqual(api.notation(Object.assign(deepCopy(rv), { pw: { w: 9, b: 0 } }), ra), 'Ra1#');
  const bk = pos('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', { pw: { w: 0, b: 10 } });
  assert.strictEqual(api.notation(bk, one(bk, { from: 'a1', to: 'a8' })), 'Ra8#');
});

test('Notation: powers', () => {
  const D = '–', X = '×', A = '→';
  const ch = pos('4k3/8/8/8/4P3/8/8/4K3 w - - 0 1', { pw: { w: 1 } });
  assert.strictEqual(api.notation(ch, one(ch, { t: 'charge' })), 'Charge e4' + D + 'e6');
  const lp = pos('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1', { pw: { w: 2 } });
  assert.strictEqual(api.notation(lp, one(lp, { t: 'leap', mid: 'c3', to: 'e4' })), 'Leap Nb1' + D + 'c3' + D + 'e4');
  const lc = pos('4k3/8/8/8/4r3/8/8/KN6 w - - 0 1', { pw: { w: 2 } });
  assert.strictEqual(api.notation(lc, one(lc, { t: 'leap', mid: 'c3', to: 'e4' })), 'Leap Nb1' + D + 'c3' + X + 'e4');
  const lk = pos('8/4k3/8/8/8/8/8/1N2K3 w - - 0 1', { pw: { w: 2 } });
  assert.strictEqual(api.notation(lk, one(lk, { t: 'leap', mid: 'c3', to: 'd5' })), 'Leap Nb1' + D + 'c3' + D + 'd5+');
  const cv = pos('4k3/8/8/3p4/2B5/8/8/4K3 w - - 0 1', { pw: { w: 4 } });
  assert.strictEqual(api.notation(cv, one(cv, { t: 'convert', target: 'd5' })), 'Convert Bc4' + A + 'd5');
  const cvc = pos('8/8/4k3/3p4/2B5/8/8/4K3 w - - 0 1', { pw: { w: 4 } });
  assert.strictEqual(api.notation(cvc, one(cvc, { t: 'convert' })), 'Convert Bc4' + A + 'd5+', 'the new pawn gives check');
  const cn = pos('4k3/8/8/q7/8/8/8/R3K3 w - - 0 1', { pw: { w: 4 } });
  assert.strictEqual(api.notation(cn, one(cn, { t: 'cannon' })), 'Cannon Ra1' + X + 'a5');
  const pc = pos('7k/3n4/8/8/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 3 } });
  assert.strictEqual(api.notation(pc, one(pc, { t: 'pierce' })), 'Pierce Qd1' + X + 'd7');
  const pcc = pos('4k3/3n4/8/8/8/3P4/8/3QK3 w - - 0 1', { pw: { w: 3 } });
  assert.strictEqual(api.notation(pcc, one(pcc, { t: 'pierce' })), 'Pierce Qd1' + X + 'd7+');
  const pcm = pos('3r2k1/5ppp/8/8/3P4/8/8/3Q2K1 w - - 0 1', { pw: { w: 3, b: 0 } });
  assert.strictEqual(api.notation(pcm, one(pcm, { t: 'pierce' })), 'Pierce Qd1' + X + 'd8#', 'back-rank mate through a screen');
  const rv = pos('4k3/8/8/8/8/8/8/4K3 w - - 0 1', { pw: { w: 10 }, caps: { b: 'N' } });
  assert.strictEqual(api.notation(rv, one(rv, { t: 'revive', to: 'd2' })), 'Revive Ke1' + A + 'Nd2');
  const rvc = pos('4k3/8/8/8/8/8/8/4K3 w - - 0 1', { pw: { w: 10 }, caps: { b: 'R' } });
  assert.strictEqual(api.notation(rvc, one(rvc, { t: 'revive', to: 'e2' })), 'Revive Ke1' + A + 'Re2+');
  const cp = pos('k7/8/4P3/8/8/8/8/4K3 w - - 0 1', { pw: { w: 1 } });
  assert.strictEqual(api.notation(cp, one(cp, { t: 'charge', promo: 'R' })), 'Charge e6' + D + 'e8=R+');
});

/* ======================= API consistency ======================= */
const RANDOM = randomPositions(200, 2024, 90);

test('encode/decode round-trips exactly over 200 random self-play positions (< 1500 bytes)', () => {
  let maxLen = 0, withPowers = 0;
  for (const st of RANDOM) {
    const e = api.encode(st);
    maxLen = Math.max(maxLen, e.length);
    assert.ok(Buffer.byteLength(e) < 1500);
    const d = api.decode(e);
    assert.deepStrictEqual(d, st);
    assert.strictEqual(api.encode(d), e);
    if (st.last && st.last.t !== 'move') withPowers++;
  }
  assert.ok(withPowers > 10, 'sample includes positions reached by powers');
  notes.push('encode: max length ' + maxLen + ' bytes over 200 positions');
});

test('decode rejects garbage', () => {
  const good = JSON.parse(api.encode(api.newGame()));
  const bad = [
    'not json', '{}', 'null', '[]',
    JSON.stringify(Object.assign({}, good, { b: 'x'.repeat(64) })),
    JSON.stringify(Object.assign({}, good, { b: good.b.slice(1) })),
    JSON.stringify(Object.assign({}, good, { b: good.b.replace('K', '.') })),
    JSON.stringify(Object.assign({}, good, { turn: 'x' })),
    JSON.stringify(Object.assign({}, good, { pw: { w: 11, b: 0 } })),
    JSON.stringify(Object.assign({}, good, { frz: ['e4'] })),
    JSON.stringify(Object.assign({}, good, { frz: [4] })),
    JSON.stringify(Object.assign({}, good, { frz: 'e4' })),
    JSON.stringify(Object.assign({}, good, { last: { t: 'nuke', from: 1 } })),
    JSON.stringify(Object.assign({}, good, { last: { t: 'pierce', from: 3, to: 51 } })),
    JSON.stringify(Object.assign({}, good, { last: { t: 'convert', from: 3 } })),
    JSON.stringify(Object.assign({}, good, { last: { t: 'ward', from: 3 } })),
    JSON.stringify(Object.assign({}, good, { end: { result: 'win', reason: 'resign' } })),
    // a promotion is one of the letters Q R B N
    JSON.stringify(Object.assign({}, good, { last: { t: 'move', from: 52, to: 60, promo: 'QRBN' } })),
    JSON.stringify(Object.assign({}, good, { last: { t: 'move', from: 52, to: 60, promo: '' } })),
    JSON.stringify(Object.assign({}, good, { last: { t: 'move', from: 52, to: 60, promo: ['Q'] } })),
    JSON.stringify(Object.assign({}, good, { last: { t: 'charge', from: 44, to: 60, promo: 'K' } })),
    // an en passant square no two-square advance leaves: White to move on rank 1, 7 or 8, Black to move on rank 1, 2 or 8
    JSON.stringify(Object.assign({}, good, { ep: S('c8') })),
    JSON.stringify(Object.assign({}, good, { ep: S('e7') })),
    JSON.stringify(Object.assign({}, good, { ep: S('e1') })),
    JSON.stringify(Object.assign({}, good, { turn: 'b', ep: S('d1') })),
    JSON.stringify(Object.assign({}, good, { turn: 'b', ep: S('d2') })),
    JSON.stringify(Object.assign({}, good, { turn: 'b', ep: S('d8') }))
  ];
  for (const s of bad) assert.throws(() => api.decode(s), undefined, s.slice(0, 60));
});

test('decode keeps of `last` only the fields its type has, so junk can\'t make a state outgrow 1500 bytes', () => {
  const g = api.newGame(), good = JSON.parse(api.encode(api.apply(g, one(g, { t: 'move', from: 'e2', to: 'e4' }))));
  const dec = (last) => api.decode(JSON.stringify(Object.assign({}, good, { last })));
  const d = dec({ t: 'move', from: S('e2'), to: S('e4'), mid: 'x'.repeat(5000), over: 'K', target: { evil: [1] }, piece: 'Q' });
  assert.deepStrictEqual(d.last, { t: 'move', from: S('e2'), to: S('e4') });
  assert.ok(api.encode(d).length < 1500, api.encode(d).length + ' bytes');
  assert.deepStrictEqual(dec({ t: 'cannon', from: 0, target: 8, to: -7, promo: 12345, cap: true }).last, { t: 'cannon', from: 0, target: 8 });
  assert.deepStrictEqual(dec({ t: 'charge', from: 8, to: 24, cap: true, castle: 'K', ep: true }).last, { t: 'charge', from: 8, to: 24 });
  assert.deepStrictEqual(dec({ t: 'revive', from: 4, to: 12, piece: 'N', target: 3 }).last, { t: 'revive', from: 4, to: 12, piece: 'N' });
  // the draft powers' shapes (SPEC section 2): each keeps its squares, and a capture flag where it can capture
  assert.deepStrictEqual(dec({ t: 'sidestep', from: 12, to: 13, cap: true, promo: 'Q' }).last, { t: 'sidestep', from: 12, to: 13 });
  assert.deepStrictEqual(dec({ t: 'step', from: 6, to: 21, cap: true, target: 3 }).last, { t: 'step', from: 6, to: 21, cap: true });
  assert.deepStrictEqual(dec({ t: 'phase', from: 5, to: 33, cap: true, mid: 3 }).last, { t: 'phase', from: 5, to: 33, cap: true });
  assert.deepStrictEqual(dec({ t: 'vault', from: 0, over: 8, to: 16, cap: true, mid: 4 }).last, { t: 'vault', from: 0, over: 8, to: 16, cap: true });
  assert.deepStrictEqual(dec({ t: 'rampage', from: 3, mid: 27, to: 31, cap: true, over: 5 }).last, { t: 'rampage', from: 3, mid: 27, to: 31, cap: true });
  assert.deepStrictEqual(dec({ t: 'blink', from: 4, to: 6, cap: true, piece: 'Q' }).last, { t: 'blink', from: 4, to: 6 });
  assert.strictEqual(api.encode(dec(good.last)), JSON.stringify(good), 'a real one is kept as it was');
});

test('decode accepts the en passant square of every two-square advance, a Charge onto the last rank too', () => {
  const g = api.newGame(), e4 = api.apply(g, one(g, { t: 'move', from: 'e2', to: 'e4' }));
  assert.strictEqual(api.decode(api.encode(e4)).ep, S('e3'));
  const e5 = api.apply(e4, one(e4, { t: 'move', from: 'e7', to: 'e5' }));
  assert.strictEqual(api.decode(api.encode(e5)).ep, S('e6'));
  const w = pos('k7/8/4P3/8/8/8/8/K7 w - - 0 1', { pw: { w: 1 } }), wq = api.apply(w, one(w, { t: 'charge', from: 'e6', to: 'e8', promo: 'Q' }));
  assert.strictEqual(wq.ep, S('e7'));
  assert.strictEqual(api.encode(api.decode(api.encode(wq))), api.encode(wq));
  const b = pos('k7/8/8/8/8/4p3/8/K7 b - - 0 1', { pw: { b: 1 } }), bq = api.apply(b, one(b, { t: 'charge', from: 'e3', to: 'e1', promo: 'Q' }));
  assert.strictEqual(bq.ep, S('e2'));
  assert.strictEqual(api.encode(api.decode(api.encode(bq))), api.encode(bq));
});

test('decode of a v1 save: frozen / warded squares are cleared, a ward / freeze "last" is kept and named', () => {
  // v1: White froze the black knight on d7 (Black to move), then a v1 Ward state
  const v1freeze = '{"b":"' + pos('3bk3/3n4/8/8/8/8/8/3QK3 b - - 3 11').b + '","turn":"b","pw":{"w":0,"b":1},' +
    '"cs":"","ep":-1,"frz":[51],"wd":[],"half":3,"ply":21,"caps":{"w":"","b":""},' +
    '"last":{"t":"freeze","from":3,"target":51},"end":null}';
  const st = api.decode(v1freeze);
  assert.deepStrictEqual([st.frz, st.wd], [[], []]);
  assert.deepStrictEqual(st.last, { t: 'freeze', from: S('d1'), target: S('d7') });
  assert.ok(api.actionsFrom(st, S('d7')).length > 0, 'the knight is no longer frozen');
  assert.strictEqual(api.status(st).over, false);
  assert.ok(!/"frz":\[\d/.test(api.encode(st)) && /"frz":\[\],"wd":\[\]/.test(api.encode(st)), api.encode(st));
  assert.deepStrictEqual(api.decode(api.encode(st)), st, 'round-trips once loaded');
  const v1ward = JSON.stringify(Object.assign(JSON.parse(api.encode(pos('4k3/8/3p4/4N3/8/2B5/8/4K3 b - - 0 1', { pw: { w: 0, b: 1 } }))),
    { frz: [], wd: [S('e5')], last: { t: 'ward', from: S('c3'), target: S('e5') } }));
  const st2 = api.decode(v1ward);
  assert.deepStrictEqual([st2.frz, st2.wd], [[], []]);
  assert.ok(has(st2, { from: 'd6', to: 'e5' }), 'the knight is no longer warded');
  // the move log of an old game can still name its v1 powers; they are never legal any more
  const A = '\u2192';
  assert.strictEqual(api.notation(api.newGame(), { t: 'ward', from: S('c4'), target: S('d5') }), 'Ward Bc4' + A + 'd5');
  assert.strictEqual(api.notation(api.newGame(), { t: 'freeze', from: S('d1'), target: S('d7') }), 'Freeze Qd1' + A + 'd7');
  assert.ok(!api.isLegal(st2, { t: 'ward', from: S('c3'), target: S('e5') }));
  assert.ok(!api.isLegal(st, { t: 'freeze', from: S('d1'), target: S('d7') }));
  // resign() / apply() from a v1 state give v2 states
  assert.deepStrictEqual([api.resign(st, 'b').frz, api.resign(st, 'b').wd], [[], []]);
  const nx = api.apply(st, api.legalActions(st)[0]);
  assert.deepStrictEqual([nx.frz, nx.wd], [[], []]);
});

test('apply does not mutate its input; last holds the action; ply advances', () => {
  for (const st of RANDOM.slice(0, 60)) {
    const before = deepCopy(st);
    const acts = api.legalActions(st);
    for (const a of acts.slice(0, 6)) {
      const r = api.apply(st, a);
      assert.deepStrictEqual(r.last, a);
      assert.strictEqual(r.ply, st.ply + 1);
      assert.strictEqual(r.turn, st.turn === 'w' ? 'b' : 'w');
    }
    assert.deepStrictEqual(st, before);
  }
});

test('actionsFrom / isLegal / perft(1) agree with legalActions', () => {
  for (const st of RANDOM.slice(0, 80)) {
    const acts = api.legalActions(st);
    assert.strictEqual(api.perft(st, 1), acts.length);
    let total = 0;
    for (let s = 0; s < 64; s++) total += api.actionsFrom(st, s).length;
    assert.strictEqual(total, acts.length);
    for (const a of acts) assert.ok(api.isLegal(st, a));
  }
  const g = api.newGame();
  assert.ok(!api.isLegal(g, { t: 'move', from: S('e7'), to: S('e5') }), 'not your piece');
  assert.ok(!api.isLegal(g, { t: 'move', from: S('e2'), to: S('e5') }));
  assert.ok(!api.isLegal(g, { t: 'charge', from: S('e2'), to: S('e4') }));
  assert.ok(!api.isLegal(g, null));
  const pr = pos('8/4P3/8/8/8/8/8/k3K3 w - - 0 1');
  assert.ok(!api.isLegal(pr, { t: 'move', from: S('e7'), to: S('e8') }), 'promotion needs a piece');
  assert.ok(api.isLegal(pr, { t: 'move', from: S('e7'), to: S('e8'), promo: 'N' }));
  assert.strictEqual(find(pr, { from: 'e7' }).length, 4);
});

test('random play: every legal action leaves the mover\'s king safe; status is consistent; v2 / v3 power shapes', () => {
  const seen = {};
  const own = (st, c) => c !== '.' && ((c === c.toUpperCase()) === (st.turn === 'w'));
  for (const st of RANDOM) {
    const acts = api.legalActions(st);
    const s = api.status(st);
    if (acts.length === 0) {
      assert.ok(s.over && (s.reason === 'checkmate' || s.reason === 'stalemate'));
      assert.strictEqual(s.result, st.turn === 'w' ? '0-1' : '1-0', 'no legal action loses, in check or not');
    }
    for (const a of acts) {
      seen[a.t] = (seen[a.t] || 0) + 1;
      assert.ok(a.t !== 'ward' && a.t !== 'freeze');
      const r = api.apply(st, a);
      assert.strictEqual(api.inCheck(r, st.turn), false, 'mover left in check: ' + JSON.stringify(a));
      assert.ok(r.pw.w >= 0 && r.pw.w <= 10 && r.pw.b >= 0 && r.pw.b <= 10);
      assert.deepStrictEqual([r.frz, r.wd], [[], []]);
      if (a.t === 'convert') {
        const from = st.b[a.from], tg = st.b[a.target];
        assert.ok(from.toUpperCase() === 'B' && own(st, from), 'bishop converts');
        assert.ok(tg.toUpperCase() === 'P' && !own(st, tg), 'an enemy pawn');
        assert.ok(Math.abs((a.from & 7) - (a.target & 7)) === 1 && Math.abs((a.from >> 3) - (a.target >> 3)) === 1, 'diagonally touching');
        assert.strictEqual(r.b[a.target], st.turn === 'w' ? 'P' : 'p');
        assert.strictEqual(r.b[a.from], from);
        assert.strictEqual(r.half, 0);
        assert.deepStrictEqual(r.caps, st.caps);
      } else if (a.t === 'pierce') {
        assert.ok(st.b[a.from].toUpperCase() === 'Q' && own(st, st.b[a.from]), 'queen pierces');
        const tg = st.b[a.to];
        assert.ok(tg !== '.' && tg.toUpperCase() !== 'K' && !own(st, tg), 'enemy non-king target');
        assert.ok(st.b[a.over] !== '.', 'screen');
        const df = Math.sign((a.to & 7) - (a.from & 7)), dr = Math.sign((a.to >> 3) - (a.from >> 3));
        let n = 0;
        for (let q = a.from + df + 8 * dr; q !== a.to; q += df + 8 * dr) if (st.b[q] !== '.') { n++; assert.strictEqual(q, a.over); }
        assert.strictEqual(n, 1, 'exactly one piece between queen and target');
        assert.strictEqual(r.b[a.to], st.b[a.from]);
        assert.strictEqual(r.b[a.from], '.');
        assert.strictEqual(a.cap, true);
      } else if (a.t === 'revive') {
        assert.strictEqual(st.b[a.from], st.turn === 'w' ? 'K' : 'k', 'the king revives');
        assert.ok(Math.max(Math.abs((a.from & 7) - (a.to & 7)), Math.abs((a.from >> 3) - (a.to >> 3))) === 1, 'next to the king');
        assert.strictEqual(st.b[a.to], '.', 'onto an empty square');
        assert.strictEqual(st.pw[st.turn], 10);
        assert.strictEqual(a.piece, expectedRevive(st));
        assert.strictEqual(r.pw[st.turn], 0);
        assert.strictEqual(r.half, 0);
      }
    }
  }
  assert.ok(seen.convert > 0 && seen.pierce > 0 && seen.revive > 0, JSON.stringify(seen));
  notes.push('random positions offer actions: ' + JSON.stringify(seen));
});

/* ======================= bot ======================= */
const { beginner: BEGINNER, easy: EASY, medium: MEDIUM } = api.PRESETS;
const HARD = { depth: 5, timeMs: 1500, noise: 0 };

test('Beginner sometimes misses a free queen that Easy takes', () => {
  const st = pos('4k3/8/8/8/4q3/8/8/KN6 w - - 0 1', { pw: { w: 2, b: 0 } });
  function captures(preset) {
    let count = 0;
    for (let seed = 1; seed <= 32; seed++) {
      const a = api.bestAction(st, { ...preset, seed });
      assert.ok(api.isLegal(st, a));
      if (a.t === 'leap' && a.to === S('e4')) count++;
    }
    return count;
  }
  const taken = captures(BEGINNER);
  assert.ok(taken > 0 && taken < captures(EASY), 'Beginner captured the queen ' + taken + ' times');
});

test('bestAction returns a legal action in 300 random positions (Easy preset)', () => {
  const ps = randomPositions(300, 77, 100);
  let n = 0;
  for (let i = 0; i < ps.length; i++) {
    const st = ps[i];
    if (api.status(st).over) continue;
    const a = api.bestAction(st, Object.assign({ seed: i }, EASY));
    assert.ok(a && api.isLegal(st, a), 'illegal bot action ' + JSON.stringify(a) + ' in ' + api.encode(st));
    n++;
  }
  assert.ok(n > 250);
});

test('bestAction finds a win in 1 at every preset (normal mate, Leap mate, as Black, queen mate or stalemate)', () => {
  const cases = [
    { st: pos('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', { pw: { w: 0, b: 10 } }), name: 'back rank' },
    { st: pos('6rk/6pp/8/8/2N5/8/8/4K3 w - - 0 1', { pw: { w: 2, b: 1 } }), name: 'leap smother' },
    { st: pos('r5k1/8/8/8/8/8/5PPP/6K1 b - - 0 1', { pw: { w: 0, b: 0 } }), name: 'black back rank' },
    // here several queen moves mate and Qh2 / Qb1... stalemate: since v2 both win at once
    { st: pos('k7/8/1K6/8/8/8/8/7Q w - - 0 1', { pw: { w: 10, b: 10 } }), name: 'queen mate', stalemateOk: true }
  ];
  for (const c of cases) {
    for (const [label, preset] of Object.entries(api.PRESETS)) {
      const a = api.bestAction(c.st, Object.assign({ seed: 5 }, preset));
      const s = api.status(api.apply(c.st, a));
      const ok = s.reason === 'checkmate' || (c.stalemateOk && s.reason === 'stalemate');
      assert.ok(ok && s.result === (c.st.turn === 'w' ? '1-0' : '0-1'), c.name + ' at ' + label + ': played ' + api.notation(c.st, a) + ' -> ' + s.reason);
    }
  }
});

test('bestAction plays a stalemate that wins (v2) at every preset, and scores it as a win', () => {
  // K+B+P v K: no mate in 1, but Bd3 takes h7 from the cornered king: stalemate, White wins
  const st = pos('7k/5K2/8/8/8/8/P3B3/8 w - - 0 1');
  const wins = api.legalActions(st).filter(a => api.status(api.apply(st, a)).over);
  assert.deepStrictEqual(wins.map(a => api.notation(st, a)), ['Bd3']);
  for (const [label, preset] of Object.entries(api.PRESETS)) {
    const a = api.bestAction(st, Object.assign({ seed: 7 }, preset));
    assert.deepStrictEqual(api.status(api.apply(st, a)), { over: true, result: '1-0', reason: 'stalemate', check: false }, label + ': ' + api.notation(st, a));
    if (label === 'hard') assert.ok(api.searchInfo().score > 90000, 'scored like a mate: ' + api.searchInfo().score);
  }
  // the same as Black
  const bs = pos('8/p3b3/8/8/8/8/5k2/7K b - - 0 1');
  const ab = api.bestAction(bs, Object.assign({ seed: 7 }, MEDIUM));
  assert.deepStrictEqual(api.status(api.apply(bs, ab)), { over: true, result: '0-1', reason: 'stalemate', check: false });
});

test('bestAction avoids a move that lets the opponent stalemate it (Medium, Hard)', () => {
  // Black: ...b5?? blocks its last pawn, then Bd3 stalemates (a loss). ...b6 and ...Kh7 do not lose at once.
  const st = pos('7k/1p3K2/8/8/1P6/8/8/5B2 b - - 0 1');
  const losing = api.legalActions(st).filter(a => {
    const r = api.apply(st, a);
    return api.legalActions(r).some(b => api.status(api.apply(r, b)).over);
  }).map(a => api.notation(st, a));
  assert.deepStrictEqual(losing, ['b5']);
  for (const [label, preset] of [['medium', MEDIUM], ['hard', HARD]]) {
    const a = api.bestAction(st, Object.assign({ seed: 1 }, preset));
    assert.notStrictEqual(api.notation(st, a), 'b5', label);
  }
});

test('Hard converts a won endgame (K+R / K+Q / K+B+B v K) before the 50-move rule, against Hard defence', () => {
  // the first one was a 50-move draw before the mop-up term (losing king to the edge, kings closer)
  const cases = ['8/8/2k5/8/8/3R4/2K5/8 w - - 0 21', '8/R7/8/5k2/8/8/8/K7 w - - 0 21', '7r/8/8/8/8/5K2/1k6/8 b - - 0 21',
    '8/8/8/3k4/8/8/8/Q6K w - - 0 21', '7K/8/6B1/8/4B3/8/8/4k3 w - - 0 21'];
  for (const fen of cases) {
    let st = pos(fen, { pw: { w: 3, b: 3 } });
    const winner = st.turn === 'w' ? '1-0' : '0-1', bots = { w: PowerChess(), b: PowerChess() };
    let s = api.status(st), p = 0;
    for (; !s.over && p < 120; p++) {
      st = api.apply(st, bots[st.turn].bestAction(st, HARD));
      s = api.status(st);
    }
    assert.ok(s.over && s.result === winner && (s.reason === 'checkmate' || s.reason === 'stalemate'),
      fen + ': ' + JSON.stringify(s) + ' after ' + p + ' plies');
    assert.ok(p < 100, fen + ': took ' + p + ' plies');
  }
});

test('bestAction: returns the only legal action at once (Convert, Pierce and Revive escapes)', () => {
  const cv = pos('k7/8/8/8/b6b/7b/3PPp2/4K1Br w - - 0 1', { pw: { w: 4 } });
  let t0 = Date.now();
  assert.deepStrictEqual(api.bestAction(cv, HARD), { t: 'convert', from: S('g1'), target: S('f2') });
  assert.ok(Date.now() - t0 < 50);
  const pc = pos('4k3/8/8/8/8/Q7/PP4PP/r6K w - - 0 1', { pw: { w: 3 } });
  t0 = Date.now();
  assert.deepStrictEqual(api.bestAction(pc, HARD), { t: 'pierce', from: S('a3'), over: S('a2'), to: S('a1'), cap: true });
  assert.ok(Date.now() - t0 < 50);
  const rv = pos('4k3/8/8/8/8/8/6PP/r6K w - - 0 1', { pw: { w: 10 }, caps: { b: 'R' } });
  t0 = Date.now();
  assert.deepStrictEqual(api.bestAction(rv, HARD), { t: 'revive', from: S('h1'), to: S('g1'), piece: 'R' });
  assert.ok(Date.now() - t0 < 50);
  assert.strictEqual(api.bestAction(pos('k7/8/1Q6/8/8/8/8/7K b - - 0 1'), HARD), null, 'no action when stalemated');
});

test('searchInfo().win: the turns to a forced win (this one included), negative for a forced loss, else 0', () => {
  const win = (st) => { const e = PowerChess(); e.bestAction(st, HARD); return e.searchInfo().win; };
  assert.strictEqual(win(pos('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { pw: { w: 1, b: 0 } })), 1, 'Ra8# now');
  assert.strictEqual(win(pos('k7/P7/8/1K6/8/8/8/8 w - - 0 1')), 1, 'Ka6 stalemates, which wins now');
  assert.strictEqual(win(pos('7k/8/5K2/8/8/8/8/R7 w - - 0 1')), 2, 'a king move, then mate');
  assert.strictEqual(win(pos('7k/8/5K2/8/8/8/8/R7 b - - 0 1')), -2, 'mated on White\'s second turn whatever Black does');
  assert.strictEqual(win(api.newGame()), 0, 'nothing forced in sight');
  assert.strictEqual(win(pos('4k3/8/8/8/8/8/6PP/r6K w - - 0 1', { pw: { w: 10 }, caps: { b: 'R' } })), 0, 'one legal action: no search');
});

test('searchInfo().near: the other actions scored within the margin of the best, best first; none with a mate in sight', () => {
  const e = PowerChess(), st = api.newGame(), a = e.bestAction(st, Object.assign({ near: 30 }, HARD)), info = e.searchInfo();
  const legal = api.legalActions(st).map((x) => JSON.stringify(x));
  assert.ok(info.near.length > 1, 'the start has first moves nearly as good as the best: ' + info.near.length);
  info.near.forEach((n, k) => {
    const say = api.notation(st, n.a) + ' ' + n.score + ' (best ' + info.score + ')';
    assert.ok(legal.includes(JSON.stringify(n.a)) && JSON.stringify(n.a) !== JSON.stringify(a), 'a legal action other than the best: ' + say);
    assert.ok(n.score >= info.score - 30 && n.score <= info.score, 'within the margin: ' + say);
    if (k) assert.ok(n.score <= info.near[k - 1].score, 'best first: ' + say);
  });
  e.bestAction(st, HARD);
  assert.strictEqual(e.searchInfo().near, undefined, 'only when asked for');
  e.bestAction(pos('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { pw: { w: 1, b: 0 } }), Object.assign({ near: 30 }, HARD));
  assert.strictEqual(e.searchInfo().near, undefined, 'Ra8# now: nothing else is near a mate');
});

test('searchInfo() after a bestAction with no action to return: nothing searched, all 0', () => {
  const e = PowerChess(), mateIn1 = pos('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { pw: { w: 1, b: 0 } });
  const zero = { depth: 0, score: 0, win: 0, nodes: 0, ms: 0 };
  e.bestAction(mateIn1, HARD);
  assert.strictEqual(e.searchInfo().win, 1);
  assert.strictEqual(e.bestAction(api.apply(mateIn1, one(mateIn1, { t: 'move', from: 'a1', to: 'a8' })), HARD), null, 'mated');
  assert.deepStrictEqual(e.searchInfo(), zero, 'mated: not the search before');
  e.bestAction(mateIn1, HARD);
  assert.strictEqual(e.bestAction(api.resign(mateIn1, 'w'), HARD), null, 'resigned');
  assert.deepStrictEqual(e.searchInfo(), zero, 'resigned: not the search before');
});

test('searchInfo().near: a Revive in it names the piece it brings back, as legalActions does', () => {
  // the middle piece of Black's pool, which the search plans with, isn't the one the position brings back
  const st = pos('7q/8/8/4k3/p7/2b5/6K1/8 b - - 3 59', { pw: { w: 0, b: 10 }, caps: { w: 'pnrbqppnbprp', b: 'PPPQBPNPNPRPRBN' } });
  const legal = api.legalActions(st).map((x) => JSON.stringify(x)), e = PowerChess();
  e.bestAction(st, { depth: 2, timeMs: 5000, noise: 0, near: 100000, nearMs: 5000 });
  const revives = e.searchInfo().near.filter((n) => n.a.t === 'revive');
  assert.ok(revives.length > 0, 'the near list has Revives');
  for (const n of revives) assert.ok(legal.includes(JSON.stringify(n.a)), 'a legal action: ' + JSON.stringify(n.a));
});

test('a pass the time cuts short: score, win and near agree with each other and with an unhurried search', () => {
  // positions where a pass used to stop partway (a step clock makes it stop at the same node every run): the first move
  // searched losing by force there made the bot claim a forced loss other moves avoid, and near lists were measured from
  // another pass's best
  const states = [
    '{"b":"R.B...K.P..P..p.p......b..................Q...........bpr....rk.","turn":"w","pw":{"w":10,"b":5},"cs":"","ep":-1,"frz":[],"wd":[],"half":0,"ply":52,"caps":{"w":"pnnpqpppp","b":"BNPRNPPQP"},"last":{"t":"move","from":25,"to":16,"cap":true},"end":null}',
    '{"b":"...r....P......bp.....K.........................r......k.....b..","turn":"w","pw":{"w":6,"b":2},"cs":"","ep":-1,"frz":[],"wd":[],"half":2,"ply":76,"caps":{"w":"pnnpqppppbp","b":"BNPRPPQPQNBRP"},"last":{"t":"move","from":6,"to":15},"end":null}',
    '{"b":"..R.KB.RPP.P.P.........P.n.............P....k...p...N..pQ.b..b.r","turn":"w","pw":{"w":4,"b":2},"cs":"K","ep":-1,"frz":[],"wd":[],"half":1,"ply":34,"caps":{"w":"ppnppprqp","b":"NPPB"},"last":{"t":"move","from":51,"to":44},"end":null}'
  ];
  const now = Date.now;
  let clock = 0;
  Date.now = () => ++clock; // the search looks at the clock every 1024 nodes
  try {
    for (const enc of states) {
      const st = api.decode(enc), e = PowerChess(), full = PowerChess();
      const legal = api.legalActions(st).map((x) => JSON.stringify(x));
      for (let tms = 10; tms <= 120; tms += 10) {
        clock = 0;
        const a = e.bestAction(st, { depth: 8, timeMs: tms, noise: 0, near: 30, nearMs: 200 }), info = e.searchInfo();
        const say = api.notation(st, a) + ' in ' + tms + ' ticks: ' + JSON.stringify({ depth: info.depth, score: info.score, win: info.win });
        assert.ok(legal.includes(JSON.stringify(a)), 'legal: ' + say);
        if (info.near) {
          assert.strictEqual(info.win, 0, 'no near list with a forced mate in sight: ' + say);
          info.near.forEach((n, k) => {
            const nsay = api.notation(st, n.a) + ' ' + n.score + ' after ' + say;
            assert.ok(n.score >= info.score - 30 && n.score <= info.score, 'within the margin below the best: ' + nsay);
            assert.notStrictEqual(JSON.stringify(n.a), JSON.stringify(a), 'not the action itself: ' + nsay);
            if (k) assert.ok(n.score <= info.near[k - 1].score, 'best first: ' + nsay);
          });
        }
        if (info.win < 0) {
          clock = 0;
          full.bestAction(st, { depth: info.depth, timeMs: 1e12, noise: 0 });
          assert.ok(full.searchInfo().win < 0, 'a forced loss a search of that depth with no time limit confirms: ' + say);
        }
      }
    }
  } finally { Date.now = now; }
});

test('bestAction uses Cannon to win a defended queen (Easy and above)', () => {
  const st = pos('6k1/5ppp/8/2p1p3/3q4/8/5PPP/3R2K1 w - - 0 1', { pw: { w: 4, b: 4 } });
  for (const preset of [EASY, MEDIUM, HARD]) {
    const a = api.bestAction(st, Object.assign({ seed: 3 }, preset));
    assert.deepStrictEqual(a, { t: 'cannon', from: S('d1'), target: S('d4') });
  }
});

test('bestAction uses Leap to win a hanging queen out of normal reach', () => {
  const st = pos('4k3/8/8/8/4q3/8/8/KN6 w - - 0 1', { pw: { w: 2, b: 0 } });
  for (const preset of [EASY, MEDIUM, HARD]) {
    const a = api.bestAction(st, Object.assign({ seed: 9 }, preset));
    assert.ok(a.t === 'leap' && a.to === S('e4'), 'played ' + api.notation(st, a));
  }
});

test('bestAction uses Pierce to win a rook behind its own pawn (Easy and above)', () => {
  const st = pos('6k1/3r1ppp/8/8/3P4/8/5PPP/3Q2K1 w - - 0 1', { pw: { w: 3, b: 3 } });
  for (const preset of [EASY, MEDIUM, HARD]) {
    const a = api.bestAction(st, Object.assign({ seed: 6 }, preset));
    assert.deepStrictEqual(a, { t: 'pierce', from: S('d1'), over: S('d4'), to: S('d7'), cap: true });
  }
  // and as Black, through a white screen
  const bs = pos('3q2k1/5ppp/8/3p4/8/8/3R1PPP/6K1 b - - 0 1', { pw: { w: 3, b: 3 } });
  for (const preset of [MEDIUM, HARD]) {
    const a = api.bestAction(bs, Object.assign({ seed: 6 }, preset));
    assert.deepStrictEqual(a, { t: 'pierce', from: S('d8'), over: S('d5'), to: S('d2'), cap: true });
  }
});

test('bestAction uses Convert to make a queen (Medium, Hard)', () => {
  // Bf8 converts g7: the new white pawn promotes next turn and nothing can stop it; Bxg7 only wins a pawn
  const st = pos('5B2/6pp/8/1k6/8/8/PP6/2K5 w - - 0 1', { pw: { w: 4, b: 0 } });
  for (const preset of [MEDIUM, HARD]) {
    const a = api.bestAction(st, Object.assign({ seed: 8 }, preset));
    assert.deepStrictEqual(a, { t: 'convert', from: S('f8'), target: S('g7') });
  }
});

test('bestAction sees capturing Leaps and Charge promotions at the end of its search (quiescence)', () => {
  const quick = { depth: 1, timeMs: 300, noise: 0 };   // Easy without its noise: one ply, then quiescence
  // Qxd5?? loses the queen to Leap Ng8–f6×d5
  const lp = pos('rqb1kbnr/ppp1pppp/8/3p4/8/8/PPP2PPP/R1BQKB1R w KQkq - 0 8', { pw: { w: 5, b: 2 } });
  const qx = api.apply(lp, api.legalActions(lp).find(a => api.notation(lp, a) === 'Qxd5'));
  assert.ok(api.legalActions(qx).some(a => a.t === 'leap' && a.to === S('d5')), 'a Leap takes back on d5');
  assert.notStrictEqual(api.notation(lp, PowerChess().bestAction(lp, quick)), 'Qxd5');
  // Rxa4?? lets the c3 pawn Charge to c1 and promote with check
  const ch = pos('6k1/5pp1/7p/8/n3R3/2p5/8/6K1 w - - 0 40', { pw: { w: 0, b: 1 } });
  const rx = api.apply(ch, api.legalActions(ch).find(a => api.notation(ch, a) === 'Rxa4'));
  assert.ok(api.legalActions(rx).some(a => a.t === 'charge' && a.promo === 'Q'), 'Charge c3–c1=Q follows');
  assert.notStrictEqual(api.notation(ch, PowerChess().bestAction(ch, quick)), 'Rxa4');
});

test('bestAction keeps quiescence bounded when many knights can Leap-capture', () => {
  // A capturing Leap pays for itself (+1 for the capture, +1 at the next turn), so unbounded chains of them made a
  // depth-2 search of this position run for minutes, and Hard fell back to depth 1 within its 1.5 s. Quiescence now
  // looks at capturing Leaps only in its first two plies: depth 3 takes a few hundred thousand nodes.
  const st = pos('n1n1k1n1/1n1n1n1n/n1n1n1n1/8/8/N1N1N1N1/1N1N1N1N/N1N1K1N1 w - - 0 30', { pw: { w: 10, b: 10 } });
  const e = PowerChess();
  e.bestAction(st, { depth: 3, timeMs: 20000, noise: 0 });
  const info = e.searchInfo();
  assert.strictEqual(info.depth, 3, 'depth 3 finished');
  assert.ok(info.nodes < 2000000, 'depth 3 took ' + info.nodes + ' nodes');
});

test('bestAction: captures the checker rather than walking into mate', () => {
  // White is in check from Re1. Bf1 blocks but allows Rxf1#; Qxe1 Nxe1 Bxb5 is best.
  const st = pos('7k/8/8/Qb6/8/3B1n2/6PP/4r2K w - - 0 1', { pw: { w: 3, b: 3 } });
  const legal = api.legalActions(st).map(a => api.notation(st, a)).sort();
  assert.deepStrictEqual(legal, ['Bf1', 'Qxe1']);
  for (const preset of [MEDIUM, HARD]) {
    const a = api.bestAction(st, Object.assign({ seed: 2 }, preset));
    assert.deepStrictEqual(a, { t: 'move', from: S('a5'), to: S('e1'), cap: true });
  }
});

test('bestAction does not waste power in quiet openings (Hard self-play, 16 plies)', () => {
  let st = api.newGame();
  const used = [], quiet = [];
  for (let i = 0; i < 16; i++) {
    const a = api.bestAction(st, HARD);
    if (a.t !== 'move') {
      used.push(api.notation(st, a));
      // powers that neither capture nor convert (Charge, plain Leap, Revive)
      if (!a.cap && a.t !== 'cannon' && a.t !== 'convert') quiet.push(api.notation(st, a));
    }
    st = api.apply(st, a);
  }
  notes.push('Hard self-play first 16 plies, powers used: ' + (used.join(', ') || 'none'));
  assert.ok(quiet.length <= 3, 'too many non-capturing powers: ' + quiet.join(', '));
});

test('bestAction is deterministic with a seed and noise', () => {
  const st = api.fromFEN('r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 8', { w: 5, b: 5 });
  const a1 = api.bestAction(st, { depth: 1, timeMs: 300, noise: 150, seed: 42 });
  const a2 = api.bestAction(st, { depth: 1, timeMs: 300, noise: 150, seed: 42 });
  assert.deepStrictEqual(a1, a2);
  const seen = new Set();
  for (let s = 0; s < 20; s++) seen.add(JSON.stringify(api.bestAction(st, { depth: 1, timeMs: 300, noise: 150, seed: s })));
  assert.ok(seen.size > 1, 'noise varies the choice');
});

test('bestAction forgets positions from a line taken back with Undo, and from unrelated searches', () => {
  // A is two plies down Hard's line from C. A bot that searched A in a line the player then took back
  // must not score reaching A again as a repetition (a draw).
  const C = pos('1rbqk2r/p1p1ppb1/2p3pp/4p3/3P4/2N2N2/PPPK1PPP/R2Q3R w k - 4 11', { pw: { w: 10, b: 10 } });
  const fresh = PowerChess(), x = fresh.bestAction(C, HARD), want = [x, fresh.searchInfo().score];
  const C1 = api.apply(C, x), A = api.apply(C1, PowerChess().bestAction(C1, HARD));
  const at = (st, ply) => Object.assign({}, st, { ply });
  const g = api.newGame(), quick = { depth: 1, timeMs: 100 };
  // the bot searched A two plies before C; Undo took the game back one bot turn further, and play went on to C
  const undo = PowerChess();
  for (const [st, ply] of [[A, C.ply - 2], [g, C.ply - 4], [g, C.ply - 2]]) undo.bestAction(at(st, ply), quick);
  assert.deepStrictEqual([undo.bestAction(C, HARD), undo.searchInfo().score], want, 'after Undo');
  // a search 4 plies before C is no earlier turn of the same game
  const jump = PowerChess();
  jump.bestAction(at(A, C.ply - 4), quick);
  assert.deepStrictEqual([jump.bestAction(C, HARD), jump.searchInfo().score], want, 'after an unrelated search');
});

test('bestAction respects timeMs on a deep request', () => {
  const st = api.fromFEN('r2q1rk1/1b2bppp/p2ppn2/1p6/3NP3/1BN1B3/PPP1QPPP/R4RK1 w - - 0 12', { w: 10, b: 10 });
  const t0 = Date.now();
  const a = api.bestAction(st, { depth: 30, timeMs: 400 });
  const ms = Date.now() - t0;
  assert.ok(api.isLegal(st, a));
  assert.ok(ms < 600, 'took ' + ms + 'ms');
  notes.push('depth-30 request with timeMs 400: returned in ' + ms + 'ms after depth ' + api.searchInfo().depth);
});

test('Hard preset returns in < 2.0s: start position and middlegames', () => {
  const list = [
    ['start', api.newGame()],
    ['kiwipete', api.fromFEN('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -', { w: 10, b: 10 })],
    ['qgd', api.fromFEN('r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 8', { w: 8, b: 7 })],
    ['sicilian', api.fromFEN('r2q1rk1/1b2bppp/p2ppn2/1p6/3NP3/1BN1B3/PPP1QPPP/R4RK1 w - - 0 12', { w: 10, b: 10 })],
    ['open', api.fromFEN('r1b2rk1/pp3ppp/2n1pq2/3p4/3P4/2PBPN2/P4PPP/R2QK2R b KQ - 2 11', { w: 6, b: 9 })]
  ];
  for (const st of randomPositions(5, 99, 40)) if (!api.status(st).over) list.push(['random', st]);
  const out = [];
  for (const [label, st] of list) {
    const t0 = Date.now();
    const a = api.bestAction(st, HARD);
    const ms = Date.now() - t0;
    assert.ok(api.isLegal(st, a));
    assert.ok(ms < 2000, label + ' took ' + ms + 'ms');
    out.push(label + ' ' + ms + 'ms (d' + api.searchInfo().depth + ')');
  }
  notes.push('Hard timings: ' + out.join(', '));
});

test('evaluate: symmetric start, material and power matter', () => {
  const g = api.newGame();
  const e0 = api.evaluate(Object.assign(deepCopy(g), { pw: { w: 0, b: 0 } }));
  assert.ok(Math.abs(e0) < 30);
  const up = pos('4k3/8/8/8/8/8/8/3QK3 w - - 0 1');
  assert.ok(api.evaluate(up) > 700);
  const upB = pos('4k3/8/8/8/8/8/8/3QK3 b - - 0 1');
  assert.ok(api.evaluate(upB) < -700);
  const p1 = pos('4k3/pppp4/8/8/8/8/PPPP4/4K3 w - - 0 1', { pw: { w: 5, b: 0 } });
  const p2 = pos('4k3/pppp4/8/8/8/8/PPPP4/4K3 w - - 0 1', { pw: { w: 0, b: 0 } });
  const d = api.evaluate(p1) - api.evaluate(p2);
  assert.ok(d >= 100 && d <= 150, 'five power points worth ' + d);
  const p9 = pos('4k3/pppp4/8/8/8/8/PPPP4/4K3 w - - 0 1', { pw: { w: 9, b: 0 } });
  const p10 = pos('4k3/pppp4/8/8/8/8/PPPP4/4K3 w - - 0 1', { pw: { w: 10, b: 0 } });
  assert.ok(api.evaluate(p10) - api.evaluate(p9) < api.evaluate(p1) - api.evaluate(pos('4k3/pppp4/8/8/8/8/PPPP4/4K3 w - - 0 1', { pw: { w: 4, b: 0 } })), 'worth less near the cap');
});

/* ======================= summary ======================= */
console.log('');
for (const l of perftLog) console.log('  perft ' + l);
for (const n of notes) console.log('  ' + n);
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
