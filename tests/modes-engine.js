// Game options in the engine (MODES.md A, B, C, D, I, J and E's flag): state.opt, Power Surge, Shuffle start, the power
// draft (opt.pw, powersOf), the time-out, isStart, King of the hill (opt.hill) and Three-check (opt.check3, state.chk).
// Every expectation is worked out by hand from MODES.md and SPEC.md.
// Usage: node tests/modes-engine.js   (exits non-zero on any failure)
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
const S = n => (n.charCodeAt(1) - 49) * 8 + (n.charCodeAt(0) - 97);
function find(st, q) {
  const a = api.legalActions(st).find(x => Object.keys(q).every(k => x[k] === q[k]));
  assert.ok(a, 'no legal action like ' + JSON.stringify(q));
  return a;
}
function withOpt(st, opt) { st.opt = opt; return st; }

// The rules version 3 encoding of the starting position: a standard game must not change by a byte.
const V3_START = '{"b":"RNBQKBNRPPPPPPPP................................pppppppprnbqkbnr","turn":"w","pw":{"w":1,"b":1},' +
  '"cs":"KQkq","ep":-1,"frz":[],"wd":[],"half":0,"ply":0,"caps":{"w":"","b":""},"last":null,"end":null}';

/* ---------------- defaults ---------------- */
test('newGame() with no options is the rules v3 start, with no opt', () => {
  const g = api.newGame();
  assert.strictEqual(api.encode(g), V3_START);
  assert.ok(!('opt' in g));
  assert.strictEqual(api.encode(api.newGame({})), V3_START);
  assert.strictEqual(api.encode(api.newGame({ surge: false, shuffle: false, clock: null })), V3_START);
});

test('a standard game stays free of opt through apply, resign and decode', () => {
  let st = api.apply(api.newGame(), find(api.newGame(), { t: 'move', from: S('e2'), to: S('e4') }));
  assert.ok(!('opt' in st));
  assert.ok(!('opt' in api.resign(st)));
  assert.ok(!('opt' in api.decode(api.encode(st))));
  assert.ok(!('opt' in api.decode(V3_START)));
});

/* ---------------- Power Surge ---------------- */
test('Surge: both sides start with 1', () => {
  const g = api.newGame({ surge: true });
  assert.deepStrictEqual(g.pw, { w: 1, b: 1 });
  assert.deepStrictEqual(g.opt, { surge: true, shuffle: false, clock: null });
  assert.strictEqual(g.cs, 'KQkq');
  assert.strictEqual(g.b, api.newGame().b);
});

test('Surge: no opening Blink to rush the hill or Pierce mate against Step in Atomic', () => {
  const hill = api.newGame({ surge: true, hill: true, pw: { w: 'AAAAAB' } });
  const atomic = api.newGame({ surge: true, atomic: true, pw: { b: 'ABAAAA' } });
  for (const [st, power] of [[hill, 'blink'], [atomic, 'pierce']]) {
    assert.ok(!api.legalActions(st).some((a) => a.t === power), power);
    assert.strictEqual(api.forcedWin(st, 2).win, false, power);
  }
});

test('Surge: a normal move earns +2, a normal capture +3', () => {
  let st = api.newGame({ surge: true });
  st = api.apply(st, find(st, { t: 'move', from: S('e2'), to: S('e4') }));
  assert.deepStrictEqual(st.pw, { w: 3, b: 1 });
  st = api.apply(st, find(st, { t: 'move', from: S('d7'), to: S('d5') }));
  assert.deepStrictEqual(st.pw, { w: 3, b: 3 });
  st = api.apply(st, find(st, { t: 'move', from: S('e4'), to: S('d5') }));
  assert.deepStrictEqual(st.pw, { w: 6, b: 3 });
  assert.deepStrictEqual(st.opt, { surge: true, shuffle: false, clock: null });
});

test('Surge: a power earns nothing, a capture by a power +1, the cap is 10', () => {
  // Leap Nb1-c3-d5 takes the d5 pawn: cost 2, +1 for the capture, no move bonus
  let st = withOpt(api.fromFEN('4k3/8/8/3p4/8/8/8/1N2K3 w - - 0 1', { w: 4, b: 0 }), { surge: true });
  st = api.apply(st, find(st, { t: 'leap', from: S('b1'), mid: S('c3'), to: S('d5') }));
  assert.strictEqual(st.pw.w, 3);
  // a quiet Leap: cost 2, nothing earned
  st = withOpt(api.fromFEN('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1', { w: 4, b: 0 }), { surge: true });
  st = api.apply(st, find(st, { t: 'leap', from: S('b1'), mid: S('c3'), to: S('e4') }));
  assert.strictEqual(st.pw.w, 2);
  // 9 + 2 caps at 10
  st = withOpt(api.fromFEN('4k3/8/8/8/8/8/8/4K3 w - - 0 1', { w: 9, b: 0 }), { surge: true });
  st = api.apply(st, find(st, { t: 'move', from: S('e1'), to: S('d1') }));
  assert.strictEqual(st.pw.w, 10);
});

test('Surge off: the same positions earn the v3 amounts', () => {
  let st = api.fromFEN('4k3/8/8/3p4/8/8/8/1N2K3 w - - 0 1', { w: 4, b: 0 });
  assert.strictEqual(api.apply(st, find(st, { t: 'leap', from: S('b1'), mid: S('c3'), to: S('d5') })).pw.w, 3);
  st = api.newGame();
  assert.strictEqual(api.apply(st, find(st, { t: 'move', from: S('e2'), to: S('e4') })).pw.w, 2);
});

test('Surge: the bot plays a legal action and keeps the option', () => {
  let st = api.newGame({ surge: true });
  for (let i = 0; i < 6; i++) {
    const a = api.bestAction(st, { depth: 2, timeMs: 300, noise: 0, seed: i });
    assert.ok(api.isLegal(st, a), 'illegal bot action ' + JSON.stringify(a));
    st = api.apply(st, a);
    assert.strictEqual(st.opt && st.opt.surge, true);
  }
});

/* ---------------- Shuffle start ---------------- */
function checkShuffled(g) {
  const w = g.b.slice(0, 8), bl = g.b.slice(56);
  assert.notStrictEqual(w, 'RNBQKBNR', 'the standard setup');
  assert.strictEqual(bl, w.toLowerCase(), 'Black mirrors White');
  assert.strictEqual(w.split('').sort().join(''), 'BBKNNQRR');
  const b1 = w.indexOf('B'), b2 = w.lastIndexOf('B');
  assert.notStrictEqual(b1 % 2, b2 % 2, 'bishops on the same colour: ' + w);
  const k = w.indexOf('K');
  assert.ok(w.indexOf('R') < k && w.lastIndexOf('R') > k, 'king not between the rooks: ' + w);
  assert.strictEqual(g.b.slice(8, 16), 'PPPPPPPP');
  assert.strictEqual(g.b.slice(48, 56), 'pppppppp');
  assert.strictEqual(g.cs, '');
  assert.deepStrictEqual(g.pw, { w: 1, b: 1 });
  assert.strictEqual(g.opt.shuffle, true);
}

test('Shuffle: valid setups, never the standard one, over 3000 seeds', () => {
  const seen = new Set();
  for (let seed = 0; seed < 3000; seed++) {
    const g = api.newGame({ shuffle: true, seed });
    checkShuffled(g);
    seen.add(g.b.slice(0, 8));
  }
  // 960 setups less the standard one; 3000 draws should find nearly all of them
  assert.ok(seen.size > 900, 'only ' + seen.size + ' different setups');
});

test('Shuffle: deterministic for a seed, random without one', () => {
  assert.strictEqual(api.newGame({ shuffle: true, seed: 42 }).b, api.newGame({ shuffle: true, seed: 42 }).b);
  assert.strictEqual(api.newGame({ shuffle: true, seed: 'abc' }).b, api.newGame({ shuffle: true, seed: 'abc' }).b);
  const boards = new Set();
  for (let i = 0; i < 20; i++) { const g = api.newGame({ shuffle: true }); checkShuffled(g); boards.add(g.b); }
  assert.ok(boards.size > 1, 'no seed gave the same setup 20 times');
});

test('Shuffle: no castling, even with the path clear', () => {
  // a shuffled setup with the king on f1 and rooks on a1/h1; clear everything between them
  let g = null;
  for (let seed = 0; seed < 5000 && !g; seed++) {
    const t = api.newGame({ shuffle: true, seed });
    if (t.b[0] === 'R' && t.b[7] === 'R') g = t;
  }
  assert.ok(g, 'no setup with rooks in both corners');
  const k = g.b.indexOf('K');
  const b = g.b.split('');
  for (let f = 1; f < 7; f++) if (f !== k) b[f] = '.';
  const st = Object.assign({}, g, { b: b.join('') });
  assert.ok(!api.legalActions(st).some(a => a.castle), 'a castling move in a shuffled game');
});

test('Shuffle: the first moves are legal and the game plays on', () => {
  for (let seed = 0; seed < 40; seed++) {
    let st = api.newGame({ shuffle: true, surge: seed % 2 === 0, seed });
    for (let i = 0; i < 8; i++) {
      const acts = api.legalActions(st);
      assert.ok(acts.length > 0);
      const a = acts[(seed * 7 + i * 13) % acts.length];
      st = api.apply(st, a);
      assert.strictEqual(st.opt.shuffle, true);
      if (api.status(st).over) break;
    }
  }
});

/* ---------------- clock and flag ---------------- */
test('Clock: stored in opt, carried through apply and encode', () => {
  let st = api.newGame({ clock: { base: 300, inc: 3 } });
  assert.deepStrictEqual(st.opt, { surge: false, shuffle: false, clock: { base: 300, inc: 3 } });
  assert.deepStrictEqual(st.pw, { w: 1, b: 1 });
  st = api.apply(st, find(st, { t: 'move', from: S('g1'), to: S('f3') }));
  st = api.decode(api.encode(st));
  assert.deepStrictEqual(st.opt.clock, { base: 300, inc: 3 });
});

test('flag: the side out of time loses', () => {
  const g = api.newGame({ clock: { base: 180, inc: 2 } });
  const f = api.flag(g, 'w');
  assert.deepStrictEqual(f.end, { result: '0-1', reason: 'time' });
  assert.strictEqual(f.ply, 1);
  assert.deepStrictEqual(api.status(f), { over: true, result: '0-1', reason: 'time', check: false });
  assert.deepStrictEqual(api.flag(g, 'b').end, { result: '1-0', reason: 'time' });
  assert.deepStrictEqual(api.flag(g).end, { result: '0-1', reason: 'time' }, 'default: the side to move');
  assert.deepStrictEqual(api.legalActions(f), []);
  assert.deepStrictEqual(g.end, null, 'flag mutated its input');
});

test('flag: a draw when the other side has only its king', () => {
  const st = api.fromFEN('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', { w: 0, b: 0 });
  // White (rook + king) runs out against a lone black king: a draw
  assert.deepStrictEqual(api.flag(st, 'w').end, { result: '1/2-1/2', reason: 'time' });
  // Black (lone king) runs out against the rook: White wins
  assert.deepStrictEqual(api.flag(st, 'b').end, { result: '1-0', reason: 'time' });
});

test('decode accepts a timed-out state, resign still works', () => {
  const f = api.flag(api.newGame({ clock: { base: 300, inc: 3 } }), 'b');
  const d = api.decode(api.encode(f));
  assert.deepStrictEqual(d.end, { result: '1-0', reason: 'time' });
  assert.deepStrictEqual(api.status(d).reason, 'time');
  assert.deepStrictEqual(api.status(api.resign(api.newGame())).reason, 'resign');
});

/* ---------------- validation and encoding ---------------- */
test('decode rejects malformed options and end reasons', () => {
  const base = JSON.parse(V3_START);
  const bad = [
    { opt: 'surge' }, { opt: [] }, { opt: { surge: 1 } }, { opt: { shuffle: 'yes' } }, { opt: { power: true } },
    { opt: { clock: { base: 0, inc: 3 } } }, { opt: { clock: { base: 300, inc: -1 } } }, { opt: { clock: { base: 300 } } },
    { opt: { clock: 300 } }, { end: { result: '1-0', reason: 'flag' } }
  ];
  for (const b of bad) {
    assert.throws(() => api.decode(JSON.stringify(Object.assign({}, base, b))), /invalid state/, JSON.stringify(b));
  }
  // all options off decodes to a standard state
  assert.strictEqual(api.encode(api.decode(Object.assign({}, base, { opt: { surge: false, shuffle: false, clock: null } }))), V3_START);
});

test('newGame: a clock decode would refuse throws; none, or an off one, means no clock', () => {
  for (const clock of [{ base: 300 }, { base: 0, inc: 0 }, { base: 300.5, inc: 2 }, { base: '300', inc: 3 }, { base: 36001, inc: 0 },
    { base: 300, inc: 601 }, [300, 3], 300, 'fast']) {
    assert.throws(() => api.newGame({ clock }), /invalid clock/, JSON.stringify(clock));
  }
  for (const clock of [null, undefined, false, 0]) assert.strictEqual(api.encode(api.newGame({ clock })), V3_START, String(clock));
  const g = api.newGame({ clock: { base: 36000, inc: 600 } });
  assert.deepStrictEqual(api.decode(api.encode(g)).opt.clock, { base: 36000, inc: 600 });
});

test('options round-trip, stay small and are fresh copies', () => {
  const g = api.newGame({ surge: true, shuffle: true, seed: 9, clock: { base: 600, inc: 5 } });
  const e = api.encode(g);
  assert.ok(e.length < 1500, e.length + ' bytes');
  assert.strictEqual(api.encode(api.decode(e)), e);
  const n = api.apply(g, api.legalActions(g)[0]);
  n.opt.surge = false; n.opt.clock.base = 1;
  assert.strictEqual(g.opt.surge, true);
  assert.strictEqual(g.opt.clock.base, 600);
});

/* ---------------- power draft (MODES.md D) ---------------- */
const STD = api.POWERS.slice(0, 6), DR = api.POWERS.slice(6);
function draftOf(w, b) { return { surge: false, shuffle: false, clock: null, pw: { w, b } }; }

test('Draft: newGame takes A/B letters or maps per side; a missing piece or side is standard', () => {
  let g = api.newGame({ pw: { w: 'BAAAAB', b: 'AABBAA' } });
  assert.deepStrictEqual(g.opt, draftOf('BAAAAB', 'AABBAA'));
  assert.strictEqual(g.b, api.newGame().b);
  assert.deepStrictEqual(g.pw, { w: 1, b: 1 });
  g = api.newGame({ pw: { w: { P: 'sidestep', K: 'blink' }, b: { N: 'step', B: 'convert', Q: 'rampage' } } });
  assert.deepStrictEqual(g.opt.pw, { w: 'BAAAAB', b: 'ABAABA' });
  g = api.newGame({ pw: { b: { R: 'vault' } } });
  assert.deepStrictEqual(g.opt.pw, { w: 'AAAAAA', b: 'AAABAA' });
  g = api.newGame({ pw: { w: 'BBBBBB' }, surge: true, shuffle: true, seed: 3, clock: { base: 300, inc: 3 } });
  assert.deepStrictEqual(Object.keys(g.opt), ['surge', 'shuffle', 'clock', 'pw'], 'key order');
  assert.deepStrictEqual(g.opt, { surge: true, shuffle: true, clock: { base: 300, inc: 3 }, pw: { w: 'BBBBBB', b: 'AAAAAA' } });
  assert.strictEqual(g.b, api.newGame({ shuffle: true, seed: 3 }).b, 'the draft does not change the shuffle');
});

test('Draft: no pw key when every letter is A; no opt at all without other options', () => {
  for (const pw of [{ w: 'AAAAAA', b: 'AAAAAA' }, { w: { P: 'charge', N: 'leap', B: 'convert', R: 'cannon', Q: 'pierce', K: 'revive' } }, {}, null]) {
    assert.strictEqual(api.encode(api.newGame({ pw })), V3_START, JSON.stringify(pw));
  }
  const g = api.newGame({ surge: true, pw: { w: 'AAAAAA', b: 'AAAAAA' } });
  assert.deepStrictEqual(g.opt, { surge: true, shuffle: false, clock: null });
  assert.ok(!('pw' in g.opt));
});

test('Draft: bad pw input throws', () => {
  const bad = ['BBBBBB', ['B'], 5, { w: 'BBBBB' }, { w: 'BBBBBBB' }, { w: 'bbbbbb' }, { w: 'CAAAAA' }, { w: 5 }, { w: [] },
    { w: { P: 'step' } }, { w: { X: 'step' } }, { w: { p: 'sidestep' } }, { w: { K: 'Blink' } }, { b: { Q: 'pierce', R: 'rampage' } }];
  for (const pw of bad) assert.throws(() => api.newGame({ pw }), /PowerChess: bad pw/, JSON.stringify(pw));
});

test('Draft: opt.pw rides through apply, encode/decode and cloning; decode rejects malformed sets', () => {
  let st = api.newGame({ pw: { w: 'BBBBBB', b: 'ABABAB' } });
  st = api.apply(st, find(st, { t: 'move', from: S('e2'), to: S('e4') }));
  assert.deepStrictEqual(st.opt.pw, { w: 'BBBBBB', b: 'ABABAB' });
  const e = api.encode(st);
  assert.strictEqual(api.encode(api.decode(e)), e);
  assert.deepStrictEqual(api.decode(e).opt, st.opt);
  assert.deepStrictEqual(api.resign(st).opt, st.opt);
  // a fresh copy each time
  const n = api.apply(st, api.legalActions(st)[0]);
  n.opt.pw.w = 'AAAAAA';
  assert.strictEqual(st.opt.pw.w, 'BBBBBB');
  const base = JSON.parse(V3_START);
  for (const pw of ['BBBBBB', [], { w: 'BBBBBB' }, { w: 'bbbbbb', b: 'AAAAAA' }, { w: 'BBBBB', b: 'AAAAAA' }, { w: 'BBBBBB', b: 1 },
    { w: 'BBBBBB', b: 'AAAAAA', x: 'A' }, { w: { P: 'sidestep' }, b: 'AAAAAA' }]) {
    assert.throws(() => api.decode(JSON.stringify(Object.assign({}, base, { opt: { pw } }))), /invalid state/, JSON.stringify(pw));
  }
  // an all-A set decodes to a standard state
  assert.strictEqual(api.encode(api.decode(Object.assign({}, base, { opt: draftOf('AAAAAA', 'AAAAAA') }))), V3_START);
});

test('Draft: a state with every option on, long captures and a Rampage as its last action encodes under 1500 bytes', () => {
  const g = api.newGame({ surge: true, shuffle: true, seed: 7, clock: { base: 600, inc: 5 }, pw: { w: 'BBBBBB', b: 'BBBBBB' } });
  const st = Object.assign({}, g, { caps: { w: 'pppppppnnbbrrq', b: 'PPPPPPPNNBBRRQ' }, ply: 999999, half: 99999,
    last: { t: 'rampage', from: 3, mid: 59, to: 63, cap: true } });
  const e = api.encode(st);
  assert.ok(e.length < 1500, e.length + ' bytes');
  assert.strictEqual(api.encode(api.decode(e)), e);
});

test('powersOf: each side\'s POWERS entries, standard without a draft', () => {
  const std = api.powersOf(api.newGame(), 'w');
  assert.deepStrictEqual(Object.keys(std), ['P', 'N', 'B', 'R', 'Q', 'K']);
  assert.deepStrictEqual(Object.values(std), STD);
  assert.deepStrictEqual(api.powersOf(api.newGame(), 'b'), std);
  const g = api.newGame({ pw: { w: 'BABABA', b: 'ABABAB' } });
  const w = api.powersOf(g, 'w'), b = api.powersOf(g, 'b');
  assert.deepStrictEqual(Object.values(w).map(p => p.t), ['sidestep', 'leap', 'phase', 'cannon', 'rampage', 'revive']);
  assert.deepStrictEqual(Object.values(b).map(p => p.t), ['charge', 'step', 'convert', 'vault', 'pierce', 'blink']);
  assert.strictEqual(w.P, DR[0]);
  assert.strictEqual(b.K, DR[5]);
  assert.deepStrictEqual(api.powersOf(g), w, 'default: the side to move');
});

test('Draft: each side generates only its own power for each piece type', () => {
  // full meters from the start: White has the draft set, Black the standard one, then the other way round
  const run = (w, b) => {
    let st = Object.assign(api.newGame({ pw: { w, b } }), { pw: { w: 10, b: 10 } });
    const wt = new Set(api.legalActions(st).map(a => a.t));
    st = api.apply(st, find(st, { t: 'move', from: S('g1'), to: S('f3') }));
    st.pw = { w: 10, b: 10 };
    const bt = new Set(api.legalActions(st).map(a => a.t));
    return [wt, bt];
  };
  // from the start: Phase (Bc1 over d2), Vault (Ra1 over a2), Blink (Ke1 to rank 3) for the drafted side (its pawns,
  // knights and queen are boxed in); Leap and Pierce (Qd1 over d2 takes d7) for the standard side
  let [wt, bt] = run('BBBBBB', 'AAAAAA');
  assert.deepStrictEqual([...wt].sort(), ['blink', 'move', 'phase', 'vault']);
  assert.deepStrictEqual([...bt].sort(), ['leap', 'move', 'pierce']);
  [wt, bt] = run('AAAAAA', 'BBBBBB');
  assert.deepStrictEqual([...wt].sort(), ['leap', 'move', 'pierce']);
  assert.deepStrictEqual([...bt].sort(), ['blink', 'move', 'phase', 'vault']);
});

test('Draft: costs; a turn on a draft power earns nothing, a capture by one +1 and resets the clock (with and without Surge)', () => {
  const cases = [
    // [fen, action, power before, power after, half after]
    ['4k3/8/8/8/4P3/8/8/4K3 w - - 9 30', { t: 'sidestep', from: S('e4'), to: S('d4') }, 1, 0, 0],
    ['4k3/8/8/8/4N3/8/8/4K3 w - - 9 30', { t: 'step', from: S('e4'), to: S('e5') }, 1, 0, 10],
    ['4k3/8/8/4p3/4N3/8/8/4K3 w - - 9 30', { t: 'step', from: S('e4'), to: S('e5') }, 1, 1, 0],
    ['4k3/8/8/8/8/2P5/8/B3K3 w - - 9 30', { t: 'phase', from: S('a1'), to: S('d4') }, 2, 0, 10],
    ['4k3/8/8/4n3/8/2P5/8/B3K3 w - - 9 30', { t: 'phase', from: S('a1'), to: S('e5') }, 2, 1, 0],
    ['4k3/8/8/8/8/8/P7/R3K3 w - - 9 30', { t: 'vault', from: S('a1'), to: S('a3') }, 2, 0, 10],
    ['4k3/8/8/8/8/n7/P7/R3K3 w - - 9 30', { t: 'vault', from: S('a1'), to: S('a3') }, 2, 1, 0],
    ['4k3/8/8/8/8/8/8/Q3K3 w - - 9 30', { t: 'rampage', from: S('a1'), to: S('c2') }, 4, 0, 10],
    ['4k3/8/8/8/8/8/2p5/Q3K3 w - - 9 30', { t: 'rampage', from: S('a1'), to: S('c2') }, 4, 1, 0],
    ['4k3/8/8/8/8/8/8/4K3 w - - 9 30', { t: 'blink', from: S('e1'), to: S('e3') }, 2, 0, 10]
  ];
  for (const surge of [false, true]) {
    for (const [fen, a, before, after, half] of cases) {
      const st = withOpt(api.fromFEN(fen, { w: before, b: 0 }), { surge, shuffle: false, clock: null, pw: { w: 'BBBBBB', b: 'AAAAAA' } });
      assert.ok(api.isLegal(st, a), 'not legal: ' + JSON.stringify(a) + ' in ' + fen);
      const n = api.apply(st, a);
      assert.deepStrictEqual([n.pw.w, n.pw.b, n.half], [after, 0, half], (surge ? 'surge ' : '') + api.notation(st, a));
      assert.ok(!api.isLegal(Object.assign({}, st, { pw: { w: before - 1, b: 0 } }), a), 'affordable with ' + (before - 1));
    }
  }
});

/* ---------------- isStart ---------------- */
test('isStart: the start of a game with its own options (standard, shuffled, Surge, draft, clock)', () => {
  assert.strictEqual(api.isStart(api.newGame()), true);
  assert.strictEqual(api.isStart(api.decode(V3_START)), true);
  for (let seed = 0; seed < 50; seed++) assert.strictEqual(api.isStart(api.newGame({ shuffle: true, seed })), true, 'seed ' + seed);
  assert.strictEqual(api.isStart(api.newGame({ surge: true })), true);
  assert.strictEqual(api.isStart(api.newGame({ surge: true, shuffle: true, seed: 5, clock: { base: 180, inc: 2 }, pw: { w: 'BBBBBB', b: 'ABABAB' } })), true);
  assert.strictEqual(api.isStart(api.newGame({ pw: { w: 'AABAAB' } })), true);
});

test('isStart: rejects mid-game states, wrong meters, wrong castling rights and bad or mismatched shuffles', () => {
  const g = api.newGame();
  const no = (st, why) => assert.strictEqual(api.isStart(st), false, why);
  const mod = (st, o) => Object.assign(JSON.parse(JSON.stringify(st)), o);
  no(api.apply(g, find(g, { t: 'move', from: S('e2'), to: S('e4') })), 'after a move');
  const back = api.apply(api.apply(api.apply(api.apply(g, find(g, { t: 'move', from: S('g1'), to: S('f3') })),
    { t: 'move', from: S('g8'), to: S('f6') }), { t: 'move', from: S('f3'), to: S('g1') }), { t: 'move', from: S('f6'), to: S('g8') });
  assert.strictEqual(back.b, g.b);
  no(back, 'the start board again, four plies on');
  no(mod(g, { ply: 2 }), 'ply 2');
  no(mod(g, { half: 1 }), 'half 1');
  no(mod(g, { turn: 'b' }), 'Black to move');
  no(mod(g, { ep: S('e3') }), 'an en passant square');
  no(mod(g, { caps: { w: 'p', b: '' } }), 'a capture');
  no(mod(g, { last: { t: 'move', from: S('e2'), to: S('e4') } }), 'a last action');
  no(api.resign(g), 'resigned');
  no(mod(g, { pw: { w: 3, b: 3 } }), 'too much starting power');
  no(mod(api.newGame({ surge: true }), { pw: { w: 3, b: 3 } }), 'obsolete Surge start');
  no(mod(g, { pw: { w: 1, b: 2 } }), 'uneven meters');
  no(mod(g, { cs: 'KQk' }), 'a missing castling right');
  no(mod(g, { cs: '' }), 'no castling rights in a standard game');
  const sh = api.newGame({ shuffle: true, seed: 11 });
  no(mod(sh, { cs: 'KQkq' }), 'castling rights in a shuffled game');
  no(mod(g, { opt: { surge: false, shuffle: true, clock: null } }), 'a shuffle flag on the standard board');
  no(mod(sh, { opt: undefined }), 'a shuffled board without the shuffle flag');
  const setBack = (st, w) => mod(st, { b: w + st.b.slice(8, 56) + w.toLowerCase() });
  const sf = { opt: { surge: false, shuffle: true, clock: null }, cs: '' };
  assert.strictEqual(api.isStart(mod(setBack(g, 'RNBKQBNR'), sf)), true, 'a valid shuffle');
  no(mod(setBack(g, 'RNBQKNBR'), sf), 'bishops on the same colour');
  no(mod(setBack(g, 'NRBQRBNK'), sf), 'the king not between the rooks');
  no(mod(setBack(g, 'RNBQQBNR'), sf), 'two queens and no king');
  no(mod(setBack(g, 'RNBKQBNR'), Object.assign({}, sf, { b: 'RNBKQBNR' + g.b.slice(8, 56) + 'rnbqkbnr' })), 'Black not mirroring White');
  no(mod(g, { b: g.b.slice(0, 8) + 'PPPPPPP.P' + g.b.slice(17) }), 'a pawn moved');
  no('garbage', 'not a state');
  no(null, 'null');
});

/* ---------------- King of the hill (MODES.md I) ---------------- */
// a hand-made position with King of the hill on, and any other options in o
const onHill = (fen, pw, o) => withOpt(api.fromFEN(fen, pw || { w: 0, b: 0 }), Object.assign({ surge: false, shuffle: false, clock: null, hill: true }, o || {}));
const HILL = ['d4', 'e4', 'd5', 'e5'].map(S);
// can the side to move put its king on the hill now?
const reachesHill = (st) => api.legalActions(st).some((a) => (a.t === 'move' || a.t === 'blink') && 'Kk'.includes(st.b[a.from]) && HILL.includes(a.to));
const PRESETS = api.PRESETS;

test('Hill: newGame({hill: true}) is the standard start with opt.hill; other games carry no hill key', () => {
  const g = api.newGame({ hill: true });
  assert.deepStrictEqual(g.opt, { surge: false, shuffle: false, clock: null, hill: true });
  assert.strictEqual(g.b, api.newGame().b);
  assert.deepStrictEqual([g.pw, g.cs], [{ w: 1, b: 1 }, 'KQkq']);
  assert.strictEqual(api.isStart(g), true);
  assert.strictEqual(api.legalActions(g).length, 20);
  assert.strictEqual(api.encode(api.newGame({ hill: false })), V3_START);
  assert.ok(!('hill' in api.newGame({ surge: true }).opt));
  const all = api.newGame({ surge: true, shuffle: true, seed: 4, clock: { base: 300, inc: 3 }, hill: true, pw: { w: 'BAAAAB', b: 'AAAAAA' } });
  assert.deepStrictEqual(Object.keys(all.opt), ['surge', 'shuffle', 'clock', 'hill', 'pw'], 'key order');
  assert.strictEqual(all.b, api.newGame({ shuffle: true, seed: 4 }).b, 'the hill does not change the shuffle');
  assert.strictEqual(api.isStart(all), true);
});

test('Hill: a king that steps onto a centre square wins at once, for either side', () => {
  let st = onHill('4k3/8/8/8/8/4K3/8/8 w - - 0 1');
  assert.strictEqual(api.status(st).over, false);
  for (const to of ['d4', 'e4']) {
    const after = api.apply(st, find(st, { t: 'move', from: S('e3'), to: S(to) }));
    assert.deepStrictEqual(api.status(after), { over: true, result: '1-0', reason: 'hill', check: false }, to);
    assert.strictEqual(after.opt.hill, true);
  }
  assert.strictEqual(api.status(api.apply(st, find(st, { t: 'move', from: S('e3'), to: S('f4') }))).over, false, 'f4 is no hill square');
  st = onHill('8/8/3k4/8/8/8/8/4K3 b - - 0 1');
  for (const to of ['d5', 'e5']) {
    assert.deepStrictEqual(api.status(api.apply(st, find(st, { t: 'move', from: S('d6'), to: S(to) }))), { over: true, result: '0-1', reason: 'hill', check: false }, to);
  }
  // the same step in a game without the option wins nothing
  const plain = api.fromFEN('4k3/8/8/2r5/8/4K3/8/8 w - - 0 1', { w: 0, b: 0 });
  assert.strictEqual(api.status(api.apply(plain, find(plain, { t: 'move', from: S('e3'), to: S('e4') }))).over, false);
});

test('Hill: only a legal action gets a king there: never into check, a defended piece stays, a free one is taken', () => {
  // a black rook on a4 covers d4 and e4, and d5 / e5 are two steps away
  let st = onHill('4k3/8/8/8/r7/4K3/8/8 w - - 0 1');
  assert.strictEqual(reachesHill(st), false);
  // a black knight on e4 that the f5 pawn defends can't be taken; one that nothing defends can, and that wins (+2 power)
  assert.strictEqual(api.isLegal(onHill('4k3/8/8/5p2/4n3/4K3/8/8 w - - 0 1'), { t: 'move', from: S('e3'), to: S('e4') }), false);
  st = onHill('4k3/8/8/8/4n3/4K3/8/8 w - - 0 1', { w: 3, b: 0 });
  const after = api.apply(st, find(st, { t: 'move', from: S('e3'), to: S('e4'), cap: true }));
  assert.deepStrictEqual(api.status(after), { over: true, result: '1-0', reason: 'hill', check: false });
  assert.deepStrictEqual([after.pw.w, after.caps.w], [5, 'n']);
});

test('Hill: a Blink onto an empty hill square wins', () => {
  const st = onHill('4k3/8/8/8/8/8/4K3/8 w - - 0 1', { w: 2, b: 0 }, { pw: { w: 'AAAAAB', b: 'AAAAAA' } });
  for (const to of ['d4', 'e4']) {
    const after = api.apply(st, find(st, { t: 'blink', from: S('e2'), to: S(to) }));
    assert.deepStrictEqual(api.status(after), { over: true, result: '1-0', reason: 'hill', check: false }, to);
    assert.strictEqual(after.pw.w, 0);
  }
  assert.strictEqual(reachesHill(Object.assign({}, st, { pw: { w: 1, b: 0 } })), false, 'not without the power for it');
});

test('Hill: the hill comes before a stalemate and the fifty-move rule', () => {
  // Kd3-d4 also leaves Black's king on h8 with no legal action
  const st = onHill('7k/5Q2/8/8/8/3K4/8/8 w - - 0 1');
  const a = find(st, { t: 'move', from: S('d3'), to: S('d4') });
  assert.deepStrictEqual(api.status(api.apply(st, a)), { over: true, result: '1-0', reason: 'hill', check: false });
  assert.strictEqual(api.status(api.apply(api.fromFEN('7k/5Q2/8/8/8/3K4/8/8 w - - 0 1'), a)).reason, 'stalemate');
  // the 100th ply without a capture or a pawn move ends on the hill: a win, not a draw
  const late = onHill('7k/8/8/8/8/3K4/8/R7 w - - 99 80');
  const after = api.apply(late, find(late, { t: 'move', from: S('d3'), to: S('d4') }));
  assert.strictEqual(after.half, 100);
  assert.deepStrictEqual(api.status(after), { over: true, result: '1-0', reason: 'hill', check: false });
  assert.strictEqual(api.status(Object.assign({}, after, { opt: undefined })).reason, 'fifty');
});

test('Hill: a king on the hill has won for its side, whoever is to move; a resignation still counts as one', () => {
  for (const turn of ['w', 'b']) {
    assert.deepStrictEqual(api.status(onHill('4k3/8/8/8/4K3/8/8/8 ' + turn + ' - - 0 1')), { over: true, result: '1-0', reason: 'hill', check: false }, turn);
    assert.deepStrictEqual(api.status(onHill('8/8/8/3k4/8/8/8/4K3 ' + turn + ' - - 0 1')).result, '0-1', turn);
  }
  assert.strictEqual(api.status(api.resign(onHill('4k3/8/8/8/4K3/8/8/8 b - - 0 1'))).reason, 'resign');
});

test('Hill: no draw by insufficient material; a time-out loses even against a lone king', () => {
  for (const fen of ['4k3/8/8/8/8/8/8/4K3 w - - 0 1', '4k3/8/8/8/8/8/8/2B1K3 w - - 0 1', '4k3/8/8/8/8/8/8/1N2K3 b - - 0 1']) {
    assert.strictEqual(api.status(api.fromFEN(fen, { w: 0, b: 0 })).reason, 'material', fen);
    assert.deepStrictEqual(api.status(onHill(fen)), { over: false, result: null, reason: null, check: false }, fen);
  }
  const st = onHill('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', null, { clock: { base: 180, inc: 2 } });
  assert.deepStrictEqual(api.flag(st, 'w').end, { result: '0-1', reason: 'time' }, 'White runs out against a lone king: Black wins');
  assert.deepStrictEqual(api.flag(st, 'b').end, { result: '1-0', reason: 'time' });
  assert.deepStrictEqual(api.flag(Object.assign({}, st, { opt: { surge: false, shuffle: false, clock: { base: 180, inc: 2 } } }), 'w').end,
    { result: '1/2-1/2', reason: 'time' }, 'without the hill: a draw');
});

test('Hill: decode takes hill: true, drops hill: false, rejects anything else', () => {
  const base = JSON.parse(V3_START);
  const on = api.decode(Object.assign({}, base, { opt: { hill: true } }));
  assert.deepStrictEqual(on.opt, { surge: false, shuffle: false, clock: null, hill: true });
  assert.strictEqual(api.encode(api.decode(api.encode(on))), api.encode(on));
  assert.strictEqual(api.encode(api.decode(Object.assign({}, base, { opt: { surge: false, shuffle: false, clock: null, hill: false } }))), V3_START);
  for (const hill of [1, 'yes', null, {}, []]) {
    assert.throws(() => api.decode(JSON.stringify(Object.assign({}, base, { opt: { hill } }))), /invalid state/, JSON.stringify(hill));
  }
  // carried through apply, resign and flag, a fresh copy each time
  let st = api.apply(on, find(on, { t: 'move', from: S('e2'), to: S('e4') }));
  assert.strictEqual(st.opt.hill, true);
  assert.strictEqual(api.resign(st).opt.hill, true);
  assert.strictEqual(api.flag(st).opt.hill, true);
  const n = api.apply(st, api.legalActions(st)[0]);
  delete n.opt.hill;
  assert.strictEqual(st.opt.hill, true);
});

test('Hill: every preset takes the hill, and keeps the other king off it', () => {
  // White's king on e3 can step onto d4 or e4
  const win = onHill('r3k3/pp6/8/8/8/4K3/8/7R w - - 0 1', { w: 3, b: 3 });
  // Black to move against the same king: only Ra4 covers both squares
  const def = onHill('r6k/8/8/8/8/4K3/8/8 b - - 0 1');
  for (const [name, p] of Object.entries(PRESETS)) {
    for (const seed of [1, 2]) {
      const a = api.bestAction(win, Object.assign({ seed }, p));
      assert.strictEqual(api.status(api.apply(win, a)).reason, 'hill', name + ' played ' + api.notation(win, a));
      const d = api.bestAction(def, Object.assign({ seed }, p));
      assert.strictEqual(reachesHill(api.apply(def, d)), false, name + ' played ' + api.notation(def, d));
    }
  }
});

test('Hill: forcedWin and defence know the hill; the bot plays legal hill games', () => {
  const st = onHill('k7/8/8/8/8/8/4K3/8 w - - 0 1');
  assert.strictEqual(api.forcedWin(st, 1).win, false);
  assert.deepStrictEqual(api.forcedWin(st, 2).moves.map((a) => api.name(a.to)).sort(), ['d3', 'e3', 'f3']);
  // with the hill taken, the game is over: no win to find, no defence to make
  const over = onHill('k7/8/8/8/4K3/8/8/8 b - - 0 1');
  assert.deepStrictEqual(api.forcedWin(over, 2), { win: false, moves: [] });
  assert.strictEqual(api.defence(over, 1), null);
  let g = api.newGame({ hill: true, surge: true });
  for (let i = 0; i < 8 && !api.status(g).over; i++) {
    const a = api.bestAction(g, { depth: 2, timeMs: 300, noise: 0, seed: i });
    assert.ok(api.isLegal(g, a), 'illegal bot action ' + JSON.stringify(a));
    g = api.apply(g, a);
    assert.strictEqual(g.opt.hill, true);
  }
});

/* ---------------- Three-check (MODES.md J) ---------------- */
// a hand-made Three-check position: chk = the checks each side has given so far, o = any other options
const threeCheck = (fen, pw, chk, o) => {
  const st = withOpt(api.fromFEN(fen, pw || { w: 0, b: 0 }), Object.assign({ surge: false, shuffle: false, clock: null, check3: true }, o || {}));
  if (chk) st.chk = chk;
  return st;
};
// does the action give check, by the count it leaves?
const gives = (st, a) => api.apply(st, a).chk[st.turn] > st.chk[st.turn];

test('Three-check: newGame({check3: true}) starts with no checks given; other games carry neither key', () => {
  const g = api.newGame({ check3: true });
  assert.deepStrictEqual(g.opt, { surge: false, shuffle: false, clock: null, check3: true });
  assert.deepStrictEqual(g.chk, { w: 0, b: 0 });
  assert.deepStrictEqual(Object.keys(g), ['b', 'turn', 'pw', 'cs', 'ep', 'frz', 'wd', 'half', 'ply', 'caps', 'chk', 'last', 'end', 'opt'], 'key order');
  assert.strictEqual(g.b, api.newGame().b);
  assert.strictEqual(api.isStart(g), true);
  assert.strictEqual(api.encode(api.newGame({ check3: false })), V3_START);
  assert.ok(!('chk' in api.newGame({ hill: true })));
  const all = api.newGame({ surge: true, shuffle: true, seed: 4, clock: { base: 300, inc: 3 }, hill: true, check3: true, pw: { w: 'BAAAAB', b: 'AAAAAA' } });
  assert.deepStrictEqual(Object.keys(all.opt), ['surge', 'shuffle', 'clock', 'hill', 'check3', 'pw'], 'option order');
  assert.strictEqual(api.isStart(all), true);
  assert.ok(api.encode(all).length < 1500);
});

test('Three-check: each check is counted for the side that gives it, and the third wins at once', () => {
  let st = api.newGame({ check3: true });
  for (const [from, to] of [['e2', 'e4'], ['e7', 'e5'], ['d1', 'h5'], ['b8', 'c6']]) st = api.apply(st, find(st, { t: 'move', from: S(from), to: S(to) }));
  assert.deepStrictEqual(st.chk, { w: 0, b: 0 });
  st = api.apply(st, find(st, { t: 'move', from: S('h5'), to: S('f7'), cap: true }));
  assert.deepStrictEqual([st.chk, api.status(st).over], [{ w: 1, b: 0 }, false], 'Qxf7+: the first check');
  st = api.apply(st, find(st, { t: 'move', from: S('e8'), to: S('f7'), cap: true }));
  assert.deepStrictEqual(st.chk, { w: 1, b: 0 }, 'Kxf7 gives no check');
  // Black's checks are Black's: Ra1+ in a bare position
  let b = threeCheck('r3k3/8/8/8/8/8/8/4K3 b - - 0 1', null, { w: 2, b: 1 });
  b = api.apply(b, find(b, { t: 'move', from: S('a8'), to: S('a1') }));
  assert.deepStrictEqual(b.chk, { w: 2, b: 2 });
  assert.strictEqual(api.status(b).over, false);
  // a third check: over, even with the king able to step out of it
  let w = threeCheck('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', null, { w: 2, b: 0 });
  w = api.apply(w, find(w, { t: 'move', from: S('a1'), to: S('a8') }));
  assert.deepStrictEqual([w.chk, api.status(w)], [{ w: 3, b: 0 }, { over: true, result: '1-0', reason: 'checks', check: true }]);
  assert.ok(api.legalActions(w).length > 0, 'the king could still move: the count ends the game');
  // the same move without the option is no win, and leaves no chk in the state
  const plain = api.apply(api.fromFEN('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', { w: 0, b: 0 }), { t: 'move', from: S('a1'), to: S('a8') });
  assert.ok(!('chk' in plain) && !api.status(plain).over);
});

test('Three-check: a power that leaves the king attacked is a check too', () => {
  const cases = [
    ['8/8/5k2/8/8/8/8/1N2K3 w - - 0 1', { w: 2, b: 0 }, { t: 'leap', from: S('b1'), mid: S('c3'), to: S('e4') }],
    ['3k4/8/8/8/R2n4/8/8/3QK3 w - - 0 1', { w: 4, b: 0 }, { t: 'cannon', from: S('a4'), target: S('d4') }],    // the queen's line opens
    ['8/8/5k2/8/8/4P3/8/4K3 w - - 0 1', { w: 1, b: 0 }, { t: 'charge', from: S('e3'), to: S('e5') }],
    ['8/5k2/4p3/3B4/8/8/8/4K3 w - - 0 1', { w: 4, b: 0 }, { t: 'convert', from: S('d5'), target: S('e6') }]   // the turned pawn checks
  ];
  for (const [fen, pw, q] of cases) {
    const st = threeCheck(fen, pw, { w: 1, b: 0 });
    const a = find(st, q);
    assert.ok(gives(st, a), api.notation(st, a) + ' should count');
    assert.deepStrictEqual(api.apply(st, a).chk, { w: 2, b: 0 }, api.notation(st, a));
  }
  // a Blink that uncovers the rook's file, with the draft
  const bl = threeCheck('4k3/8/8/8/8/8/4K3/4R3 w - - 0 1', { w: 2, b: 0 }, null, { pw: { w: 'AAAAAB', b: 'AAAAAA' } });
  assert.deepStrictEqual(api.apply(bl, find(bl, { t: 'blink', from: S('e2'), to: S('c4') })).chk, { w: 1, b: 0 });
  // a Revive that brings back a rook on the black king's file (and one that doesn't)
  const rv = Object.assign(threeCheck('3k4/8/8/8/8/8/8/4K3 w - - 0 1', { w: 10, b: 0 }), { caps: { w: '', b: 'R' } });
  assert.deepStrictEqual(api.apply(rv, find(rv, { t: 'revive', to: S('d1') })).chk, { w: 1, b: 0 });
  assert.deepStrictEqual(api.apply(rv, find(rv, { t: 'revive', to: S('f1') })).chk, { w: 0, b: 0 });
});

test('Three-check: the third check comes before checkmate and the fifty-move rule; the hill before it', () => {
  // Ra8 mates and is the third check
  const m = threeCheck('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', null, { w: 2, b: 0 });
  const mated = api.apply(m, find(m, { t: 'move', from: S('a1'), to: S('a8') }));
  assert.deepStrictEqual(api.status(mated), { over: true, result: '1-0', reason: 'checks', check: true });
  assert.strictEqual(api.status(api.apply(api.fromFEN('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', { w: 0, b: 0 }), { t: 'move', from: S('a1'), to: S('a8') })).reason, 'checkmate');
  // the hundredth quiet ply is a third check
  const late = threeCheck('4k3/8/8/8/8/8/8/R3K3 w - - 99 80', null, { w: 2, b: 1 });
  const after = api.apply(late, find(late, { t: 'move', from: S('a1'), to: S('a8') }));
  assert.deepStrictEqual([after.half, api.status(after).reason], [100, 'checks']);
  // King of the hill too: the king steps onto d4 and uncovers the rook's third check: the hill is named
  const both = threeCheck('4k3/8/8/8/8/4K3/8/4R3 w - - 0 1', null, { w: 2, b: 0 }, { hill: true });
  const won = api.apply(both, find(both, { t: 'move', from: S('e3'), to: S('d4') }));
  assert.deepStrictEqual([won.chk, api.status(won).reason, api.status(won).result], [{ w: 3, b: 0 }, 'hill', '1-0']);
  // a resignation still ends the game as one
  assert.strictEqual(api.status(api.resign(threeCheck('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', null, { w: 2, b: 2 }))).reason, 'resign');
});

test('Three-check: only bare kings are a material draw; a time-out against a lone king still draws', () => {
  assert.strictEqual(api.status(threeCheck('4k3/8/8/8/8/8/8/4K3 w - - 0 1')).reason, 'material');
  for (const fen of ['4k3/8/8/8/8/8/8/2B1K3 w - - 0 1', '4k3/8/8/8/8/8/8/1N2K3 b - - 0 1']) {
    assert.strictEqual(api.status(api.fromFEN(fen, { w: 0, b: 0 })).reason, 'material', fen);
    assert.deepStrictEqual(api.status(threeCheck(fen)), { over: false, result: null, reason: null, check: false }, fen);
  }
  const st = threeCheck('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', null, null, { clock: { base: 180, inc: 2 } });
  assert.deepStrictEqual(api.flag(st, 'w').end, { result: '1/2-1/2', reason: 'time' }, 'a lone king gives no check');
  assert.deepStrictEqual(api.flag(st, 'b').end, { result: '1-0', reason: 'time' });
});

test('Three-check: chk rides through apply, resign and decode; decode rejects it without the option or out of range', () => {
  let st = api.newGame({ check3: true });
  st = api.apply(st, find(st, { t: 'move', from: S('e2'), to: S('e4') }));
  assert.deepStrictEqual(st.chk, { w: 0, b: 0 });
  const w2 = threeCheck('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', null, { w: 2, b: 1 });
  for (const x of [api.resign(w2), api.flag(w2), api.decode(api.encode(w2))]) assert.deepStrictEqual(x.chk, { w: 2, b: 1 });
  const e = api.encode(w2);
  assert.strictEqual(api.encode(api.decode(e)), e);
  // a Three-check state saved without chk counts from 0
  const bare = JSON.parse(api.encode(api.newGame({ check3: true })));
  delete bare.chk;
  assert.deepStrictEqual(api.decode(bare).chk, { w: 0, b: 0 });
  const base = JSON.parse(V3_START);
  const on = { surge: false, shuffle: false, clock: null, check3: true };
  for (const bad of [{ chk: { w: 0, b: 0 } }, { opt: on, chk: { w: 4, b: 0 } }, { opt: on, chk: { w: -1, b: 0 } }, { opt: on, chk: { w: 1 } },
    { opt: on, chk: '1,0' }, { opt: { check3: 1 } }, { opt: { check3: 'yes' } }]) {
    assert.throws(() => api.decode(JSON.stringify(Object.assign({}, base, bad))), /invalid state/, JSON.stringify(bad));
  }
  assert.strictEqual(api.encode(api.decode(Object.assign({}, base, { opt: { surge: false, shuffle: false, clock: null, check3: false } }))), V3_START);
  // isStart: no check given yet
  assert.strictEqual(api.isStart(Object.assign(api.newGame({ check3: true }), { chk: { w: 1, b: 0 } })), false);
  // a fresh copy each time
  const n = api.apply(st, api.legalActions(st)[0]);
  n.chk.w = 2;
  assert.strictEqual(st.chk.w, 0);
});

test('Three-check: every preset gives the third check, and keeps from allowing one', () => {
  // White has two checks: Ra8+ is the third
  const win = threeCheck('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', null, { w: 2, b: 0 });
  // Black has two and threatens Ne2+ and Nf3+: only Qxd4, Kf1 and Kh1 leave it no check
  const def = threeCheck('r5k1/ppp2ppp/8/8/3n4/8/PPP2PPP/3Q2K1 w - - 0 1', null, { w: 0, b: 2 });
  const safe = api.legalActions(def).filter((a) => { const n = api.apply(def, a); return !api.legalActions(n).some((r) => gives(n, r)); });
  assert.deepStrictEqual(safe.map((a) => api.notation(def, a)).sort(), ['Kf1', 'Kh1', 'Qxd4']);
  for (const [name, p] of Object.entries(PRESETS)) {
    for (const seed of [1, 2]) {
      const a = api.bestAction(win, Object.assign({ seed }, p));
      assert.strictEqual(api.status(api.apply(win, a)).reason, 'checks', name + ' played ' + api.notation(win, a));
      const d = api.bestAction(def, Object.assign({ seed }, p));
      assert.ok(safe.some((x) => x.from === d.from && x.to === d.to), name + ' played ' + api.notation(def, d));
    }
  }
});

test('Three-check: forcedWin and defence know the count; the bot plays legal Three-check games', () => {
  const win = threeCheck('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', null, { w: 2, b: 0 });
  const fw = api.forcedWin(win, 1);
  assert.ok(fw.win && fw.moves.length > 0 && fw.moves.every((a) => gives(win, a)), JSON.stringify(fw.moves));
  assert.strictEqual(api.forcedWin(threeCheck('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', null, { w: 1, b: 0 }), 1).win, false, 'one check short');
  const over = api.apply(win, fw.moves[0]);
  assert.deepStrictEqual(api.forcedWin(over, 2), { win: false, moves: [] });
  assert.strictEqual(api.defence(over, 1), null);
  let g = api.newGame({ check3: true, surge: true });
  for (let i = 0; i < 10 && !api.status(g).over; i++) {
    const a = api.bestAction(g, { depth: 2, timeMs: 300, noise: 0, seed: i });
    assert.ok(api.isLegal(g, a), 'illegal bot action ' + JSON.stringify(a));
    g = api.apply(g, a);
    assert.strictEqual(g.opt.check3, true);
  }
});

/* ---------------- Atomic (MODES.md K) ---------------- */
// a hand-made Atomic position, o = any other options
const atomic = (fen, pw, o) => withOpt(api.fromFEN(fen, pw || { w: 0, b: 0 }), Object.assign({ surge: false, shuffle: false, clock: null, atomic: true }, o || {}));
// does the action blow up the other king?
const blowsUp = (st, a) => api.status(api.apply(st, a)).reason === 'explosion';

test('Atomic: newGame({atomic: true}) is the standard start with the option; nothing else changes in the state', () => {
  const g = api.newGame({ atomic: true });
  assert.deepStrictEqual(g.opt, { surge: false, shuffle: false, clock: null, atomic: true });
  assert.deepStrictEqual(Object.keys(g), ['b', 'turn', 'pw', 'cs', 'ep', 'frz', 'wd', 'half', 'ply', 'caps', 'last', 'end', 'opt'], 'key order');
  assert.strictEqual(g.b, api.newGame().b);
  assert.strictEqual(api.isStart(g), true);
  assert.strictEqual(api.encode(api.newGame({ atomic: false })), V3_START);
  const all = api.newGame({ surge: true, shuffle: true, seed: 4, clock: { base: 300, inc: 3 }, hill: true, check3: true, atomic: true, pw: { w: 'BAAAAB', b: 'AAAAAA' } });
  assert.deepStrictEqual(Object.keys(all.opt), ['surge', 'shuffle', 'clock', 'hill', 'check3', 'atomic', 'pw'], 'option order');
  assert.strictEqual(api.isStart(all), true);
});

test('Atomic: a capture blows up the capturing piece and every piece but a pawn around it, of both sides', () => {
  // Nxe5: the knight and the captured knight go, so do the bishop on d6 and White's own rook on f6; the pawns on d4 and e6 stay
  const st = atomic('k7/8/3bpR2/4n3/3P4/5N2/8/7K w - - 0 1');
  const a = find(st, { t: 'move', from: S('f3'), to: S('e5') });
  assert.strictEqual(a.cap, true);
  const n = api.apply(st, a);
  assert.strictEqual(api.toFEN(n), 'k7/8/4p3/8/3P4/8/8/7K b - - 0 1');
  // the captured knight under White first; then the capturing knight, then the others from a1 to h8, each under its opponent
  assert.deepStrictEqual(n.caps, { w: 'nb', b: 'NR' });
  assert.deepStrictEqual(n.pw, { w: 2, b: 0 }, '+1 for the move, +1 for the capture, however many pieces go');
  assert.strictEqual(n.half, 0);
  // the same capture without the option takes one knight
  assert.strictEqual(api.toFEN(api.apply(api.fromFEN('k7/8/3bpR2/4n3/3P4/5N2/8/7K w - - 0 1', { w: 0, b: 0 }), a)), 'k7/8/3bpR2/4N3/3P4/8/8/7K b - - 0 1');
  // a capture next to the black king blows it up: White wins at once
  const k = atomic('4k3/3p4/8/8/8/8/8/3RK3 w - - 0 1');
  const won = api.apply(k, find(k, { t: 'move', from: S('d1'), to: S('d7') }));
  assert.deepStrictEqual(api.status(won), { over: true, result: '1-0', reason: 'explosion', check: false });
  assert.ok(!won.b.includes('k'));
  assert.deepStrictEqual(won.caps, { w: 'p', b: 'R' }, 'kings never join the captures');
  assert.deepStrictEqual(api.legalActions(won), []);
});

test('Atomic: en passant blows up where the pawn lands; powers take only their target; a castling right goes with its rook', () => {
  // exd6 e.p.: the blast is on d6, where the pawn lands: the knight on c7 and the bishop on e7 go, the pawn on c6 stays
  const ep = atomic('k7/2n1b3/2p5/3pP3/8/8/8/7K w - d6 0 2');
  assert.strictEqual(api.toFEN(api.apply(ep, find(ep, { t: 'move', from: S('e5'), to: S('d6') }))), 'k7/8/2p5/8/8/8/8/7K b - - 0 2');
  // a Cannon next to its target destroys it and nothing else
  const near = atomic('k7/8/8/8/2Bn4/3R4/8/7K w - - 0 1', { w: 4, b: 0 });
  const shot = api.apply(near, find(near, { t: 'cannon', from: S('d3'), target: S('d4') }));
  assert.deepStrictEqual([api.toFEN(shot), shot.caps], ['k7/8/8/8/2B5/3R4/8/7K b - - 0 1', { w: 'n', b: '' }]);
  // a Leap onto f7 takes the pawn and stands next to the black king, which stays: a power never blows anything up
  const leap = atomic('4k3/5p2/8/4p3/8/5N2/8/4K3 w - - 0 1', { w: 2, b: 0 });
  const landed = api.apply(leap, find(leap, { t: 'leap', from: S('f3'), mid: S('g5'), to: S('f7') }));
  assert.deepStrictEqual([api.toFEN(landed), api.status(landed).over], ['4k3/5N2/8/4p3/8/8/8/4K3 b - - 0 1', false]);
  // Bxg2 blows up the rook on h1: White can no longer castle short; Black gets +2 for the capturing move, White a rook to revive
  const cs = atomic('4k3/1b6/8/8/8/8/6P1/4K2R b K - 0 1');
  const n = api.apply(cs, find(cs, { t: 'move', from: S('b7'), to: S('g2') }));
  assert.deepStrictEqual([n.cs, n.caps, n.pw], ['', { w: 'b', b: 'PR' }, { w: 0, b: 2 }]);
  const full = Object.assign({}, n, { pw: { w: 10, b: 2 } });
  assert.ok(api.legalActions(full).some((x) => x.t === 'revive' && x.piece === 'R'), 'the blown-up rook can come back');
});

test('Atomic: a king never captures, and no action may blow up its own king', () => {
  // the king in check by the pawn on d2 can't take it
  const kc = atomic('4k3/8/8/8/8/8/3p4/4K3 w - - 0 1');
  assert.deepStrictEqual(api.legalActions(kc).map((a) => api.notation(kc, a)).sort(), ['Kd1', 'Ke2', 'Kf1', 'Kf2']);
  // Rxd2 would blow up White's own king; without the option it is legal
  const own = '4k3/8/8/8/8/8/3n4/3RK3 w - - 0 1';
  assert.strictEqual(api.isLegal(atomic(own), { t: 'move', from: S('d1'), to: S('d2') }), false);
  assert.strictEqual(api.isLegal(api.fromFEN(own, { w: 0, b: 0 }), { t: 'move', from: S('d1'), to: S('d2') }), true);
  // a piece next to the other king can't be taken by a normal move, whose blast would take the taker's own king, but a
  // power may take it: Black's Cannon shoots the knight off f7
  const guard = atomic('4k3/5N2/8/8/5r2/8/8/4K3 b - - 0 1', { w: 0, b: 4 });
  assert.strictEqual(api.isLegal(guard, { t: 'move', from: S('f4'), to: S('f7') }), false);
  const shot = api.apply(guard, find(guard, { t: 'cannon', from: S('f4'), target: S('f7') }));
  assert.deepStrictEqual([api.toFEN(shot), api.status(shot).over], ['4k3/8/8/8/5r2/8/8/4K3 w - - 0 2', false]);
  // and a blast that would take both kings
  const both = atomic('8/4R3/8/8/8/5k2/4n3/3K4 w - - 0 1');
  assert.strictEqual(api.isLegal(both, { t: 'move', from: S('e7'), to: S('e2') }), false);
});

test('Atomic: touching kings are never in check; a capture next to a king isn\'t check', () => {
  // the rook on a2 attacks e2, but the kings touch
  const t = atomic('8/8/8/8/8/4k3/r3K3/8 w - - 0 1');
  assert.deepStrictEqual([api.inCheck(t), api.inCheck(t, 'b'), api.status(t).check], [false, false, false]);
  // so the king may step onto an attacked square beside the other king, and not onto one away from it
  const step = atomic('8/8/8/8/8/4k3/r7/4K3 w - - 0 1');
  const moves = api.legalActions(step).map((a) => api.notation(step, a)).sort();
  assert.ok(moves.includes('Kd2') && moves.includes('Ke2') && moves.includes('Kf2'), moves.join(' '));
  assert.ok(!api.legalActions(api.fromFEN('8/8/8/8/8/4k3/r7/4K3 w - - 0 1', { w: 0, b: 0 })).some((a) => a.to === S('e2')), 'not without the option');
  // Black's rook can take the knight beside White's king, which would blow it up: that is no check
  const threat = atomic('4r2k/8/8/8/8/8/4N3/4K3 w - - 0 1');
  assert.strictEqual(api.status(threat).check, false);
  const black = Object.assign({}, threat, { turn: 'b' });
  assert.ok(blowsUp(black, find(black, { t: 'move', from: S('e8'), to: S('e2') })), 'Rxe2 blows up the white king');
  // Three-check: a rook move along the black king's rank is no check while the kings touch
  const c3 = withOpt(api.fromFEN('8/8/4k3/4K3/8/8/8/R7 w - - 0 1', { w: 0, b: 0 }), { surge: false, shuffle: false, clock: null, check3: true, atomic: true });
  c3.chk = { w: 0, b: 0 };
  assert.deepStrictEqual(api.apply(c3, find(c3, { t: 'move', from: S('a1'), to: S('a6') })).chk, { w: 0, b: 0 });
  c3.opt = { surge: false, shuffle: false, clock: null, check3: true };
  assert.deepStrictEqual(api.apply(c3, { t: 'move', from: S('a1'), to: S('a6') }).chk, { w: 1, b: 0 }, 'counted without Atomic');
});

test('Atomic: blowing up the other king wins at once, even out of check; it comes first in status()', () => {
  // White is in check from the rook on a8, but Rxg8 blows up the black king
  const st = atomic('r5nk/8/8/8/8/8/8/K5R1 w - - 0 1');
  const a = find(st, { t: 'move', from: S('g1'), to: S('g8') });
  assert.strictEqual(api.isLegal(api.fromFEN('r5nk/8/8/8/8/8/8/K5R1 w - - 0 1', { w: 0, b: 0 }), a), false, 'not without the option');
  const won = api.apply(st, a);
  assert.deepStrictEqual(api.status(won), { over: true, result: '1-0', reason: 'explosion', check: false });
  // with the hill and Three-check on, a blast that takes the king is still an explosion, before anything else
  const all = withOpt(api.fromFEN('r5nk/8/8/8/8/8/8/K5R1 w - - 0 1', { w: 0, b: 0 }), { surge: false, shuffle: false, clock: null, hill: true, check3: true, atomic: true });
  all.chk = { w: 2, b: 0 };
  assert.strictEqual(api.status(api.apply(all, a)).reason, 'explosion');
  // a resignation crossing it is still a resignation
  assert.strictEqual(api.status(api.resign(won, 'b')).reason, 'resign');
});

test('Atomic: decode accepts a missing king only in a finished Atomic game', () => {
  const won = api.apply(atomic('4k3/3p4/8/8/8/8/8/3RK3 w - - 0 1'), { t: 'move', from: S('d1'), to: S('d7') });
  const e = api.encode(won);
  assert.strictEqual(api.encode(api.decode(e)), e);
  assert.deepStrictEqual([api.inCheck(won), api.inCheck(won, 'w'), api.bestAction(won, PRESETS.easy)], [false, false, null]);
  assert.deepStrictEqual(api.forcedWin(won, 1), { win: false, moves: [] });
  const o = JSON.parse(e);
  for (const bad of [Object.assign({}, o, { opt: { surge: false, shuffle: false, clock: null, hill: true } }),   // no Atomic
    Object.assign({}, o, { turn: 'w' }),                                                                        // the mover's king gone
    Object.assign({}, o, { b: o.b.replace('K', '.') }),                                                         // both gone
    Object.assign({}, JSON.parse(V3_START), { opt: { atomic: 'yes' } })]) {
    assert.throws(() => api.decode(JSON.stringify(bad)), /invalid state/, JSON.stringify(bad).slice(0, 80));
  }
  assert.throws(() => api.legalActions(Object.assign({}, o, { opt: null })), /both kings/);
  assert.strictEqual(api.encode(api.decode(Object.assign(JSON.parse(V3_START), { opt: { surge: false, shuffle: false, clock: null, atomic: false } }))), V3_START);
});

test('Atomic: every preset blows up the king when it can, and keeps its own out of reach', () => {
  const win = atomic('r5nk/8/8/8/8/8/8/K5R1 w - - 0 1');
  // Black's rook threatens Rxf1, which would blow up White's king beside the bishop
  const def = atomic('5r1k/8/8/8/8/8/8/4KB2 w - - 0 1');
  const safe = api.legalActions(def).filter((a) => { const n = api.apply(def, a); return !api.legalActions(n).some((r) => blowsUp(n, r)); });
  assert.ok(safe.length > 0 && safe.length < api.legalActions(def).length, safe.map((a) => api.notation(def, a)).join(' '));
  for (const [name, p] of Object.entries(PRESETS)) {
    for (const seed of [1, 2]) {
      const a = api.bestAction(win, Object.assign({ seed }, p));
      assert.ok(blowsUp(win, a), name + ' played ' + api.notation(win, a));
      const d = api.bestAction(def, Object.assign({ seed }, p));
      assert.ok(safe.some((x) => x.t === d.t && x.from === d.from && x.to === d.to), name + ' played ' + api.notation(def, d));
    }
  }
});

test('Atomic: forcedWin and defence know blasts; the bot plays legal Atomic games', () => {
  const win = atomic('r5nk/8/8/8/8/8/8/K5R1 w - - 0 1');
  const fw = api.forcedWin(win, 1);
  assert.ok(fw.win && fw.moves.length > 0 && fw.moves.every((a) => blowsUp(win, a)), JSON.stringify(fw.moves));
  const over = api.apply(win, fw.moves[0]);
  assert.deepStrictEqual(api.forcedWin(over, 2), { win: false, moves: [] });
  assert.strictEqual(api.defence(over, 1), null);
  let g = api.newGame({ atomic: true, surge: true });
  for (let i = 0; i < 12 && !api.status(g).over; i++) {
    const a = api.bestAction(g, { depth: 2, timeMs: 300, noise: 0, seed: i });
    assert.ok(api.isLegal(g, a), 'illegal bot action ' + JSON.stringify(a));
    g = api.apply(g, a);
    assert.strictEqual(g.opt.atomic, true);
  }
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
