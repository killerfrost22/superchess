// Game options in the engine (MODES.md A, B, C and E's flag): state.opt, Power Surge, Shuffle start, the time-out.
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
test('Surge: both sides start with 3', () => {
  const g = api.newGame({ surge: true });
  assert.deepStrictEqual(g.pw, { w: 3, b: 3 });
  assert.deepStrictEqual(g.opt, { surge: true, shuffle: false, clock: null });
  assert.strictEqual(g.cs, 'KQkq');
  assert.strictEqual(g.b, api.newGame().b);
});

test('Surge: a normal move earns +2, a normal capture +3', () => {
  let st = api.newGame({ surge: true });
  st = api.apply(st, find(st, { t: 'move', from: S('e2'), to: S('e4') }));
  assert.deepStrictEqual(st.pw, { w: 5, b: 3 });
  st = api.apply(st, find(st, { t: 'move', from: S('d7'), to: S('d5') }));
  assert.deepStrictEqual(st.pw, { w: 5, b: 5 });
  st = api.apply(st, find(st, { t: 'move', from: S('e4'), to: S('d5') }));
  assert.deepStrictEqual(st.pw, { w: 8, b: 5 });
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

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
