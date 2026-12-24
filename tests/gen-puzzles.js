// The curated puzzles (MODES.md G): their definitions, a check of each with the engine, and the PUZZLES block in ui.html.
// Each puzzle is a position from a game (FEN, both meters, the captured pieces), a title and a hint. This script checks
// it is a forced win in exactly n with one first move and a power in the solution, works out the main line (the
// attacker's winning moves against the engine's most resisting defence) and writes
//   const PUZZLES = [ {id, n, title, hint, st: encode(state), sol: [notation, ...]}, ... ];
// between /*puzzles:start*/ and /*puzzles:end*/, right after the /*__ENGINE__*/ line of ui.html.
// Usage: node tests/gen-puzzles.js [--check]   (--check: verify and print, write nothing; exits non-zero on a failure)
'use strict';
const fs = require('fs');
const path = require('path');
const api = require(path.join(__dirname, '..', 'engine.js'))();
const FILE = path.join(__dirname, '..', 'ui.html');

// id, fen, meters [white, black], captured pieces [by white, by black], title, hint. n: 1 for w1-, 2 for w2-, given for h-.
const DEFS = [
  { id: 'w1-01', fen: 'r1bqkb1r/pppppppp/5n2/4P3/2B5/5Q2/PPPP1PPP/RNB1K2R w KQkq - 3 6', pw: [7, 4], caps: ['n', 'N'],
    title: 'Mate in 1: through the screen', hint: 'Your queen can jump one piece in her way.' },
  { id: 'w1-02', fen: 'r1bqkr2/ppppbppp/2n5/5p2/5N2/8/PPPPPPPP/R1BQKB1R w KQq - 2 7', pw: [2, 5], caps: ['n', 'N'],
    title: 'Mate in 1: two jumps at once', hint: 'Your knight reaches further than one jump.' },
  { id: 'w1-03', fen: '8/1p2r3/1bp2k2/3p1b2/3P2Q1/8/1P4PP/5R1K w - - 1 55', pw: [4, 2], caps: ['npppprpnq', 'NPNPBPRBP'],
    title: 'Mate in 1: the cannon\u2019s reach', hint: 'Your rook can clear its own file without moving.' },
  { id: 'w1-04', fen: '2k5/1br5/4P1Np/8/1PP3PP/3P4/4K3/8 w - - 1 36', pw: [8, 4], caps: ['nbqpppnppppr', 'NBQPRPBR'],
    title: 'Mate in 1: the pawn\u2019s charge', hint: 'One of your pawns is closer to the end than it looks.' },
  { id: 'w1-05', fen: '5Q2/1p3pp1/2p5/3p1k2/6pP/3PK3/7r/8 b - - 1 40', pw: [10, 10], caps: ['pbnqpbnr', 'NNPPBPPRPPBR'],
    title: 'Mate in 1: back from the fallen', hint: 'Your king has a full meter.' },
  { id: 'w1-06', fen: '5k2/3R4/8/2N5/6P1/8/5P1P/6K1 w - - 3 57', pw: [10, 9], caps: ['nbrqppppnpprppb', 'NBQPPBPPPR'],
    title: 'Win in 1: no squares left', hint: 'Your knight can take the last free squares.' },
  { id: 'w1-07', fen: '6k1/B5p1/R1p4b/1p6/1P2p2P/3p4/5P2/2rBK3 b - - 0 45', pw: [0, 8], caps: ['nppqrbnp', 'NPPQNPRPP'],
    title: 'Mate in 1: fire along the rank', hint: 'Your rook is one piece away from the king.' },
  { id: 'w1-08', fen: 'r1b2rk1/pppp2pp/4p3/8/7q/3PP2p/PPP1BP2/R2Q1RK1 b - - 1 14', pw: [9, 10], caps: ['nbn', 'NBPNP'],
    title: 'Mate in 1: a new queen in the corner', hint: 'Your pawn can cover two squares in one go.' },
  { id: 'w1-09', fen: 'r2q1r1k/pp2Nppp/2p2B2/8/3P4/8/PPP2PPP/R2Q2K1 w - - 0 20', pw: [5, 3], caps: ['bbnnpp', 'PNBR'],
    title: 'Mate in 1: a pawn changes sides', hint: 'Your bishop can win a pawn over without moving.' },
  { id: 'w1-10', fen: 'r1bq3r/ppp1kp1p/2n1pp2/2np4/8/3P1N2/PPPBPPPP/1RKQ1B1R b - - 2 12', pw: [1, 2], caps: ['b', 'N'],
    title: 'Mate in 1: the knight\u2019s double jump', hint: 'Your knight can jump twice.' },
  { id: 'w1-11', fen: '7k/8/4P3/5B2/1Q1P2n1/5PN1/1PP1B1K1/6N1 w - - 1 47', pw: [3, 2], caps: ['nbrprpppqppppb', 'PPRPR'],
    title: 'Win in 1: take the last move away', hint: 'Your queen can remove the only piece that still moves.' },
  { id: 'w1-12', fen: 'r1b1qrk1/1pp2ppp/8/3pp1P1/5n2/1p1P2QP/PPPNPPB1/1R2K2R b K - 5 18', pw: [4, 6], caps: ['bn', 'BN'],
    title: 'Mate in 1: over your own pawn', hint: 'Your queen can jump one piece in her way.' },

  { id: 'w2-01', fen: '4r1k1/pp1p1ppp/5pB1/8/3P4/2P1P3/PP1K2PP/7R w - - 1 19', pw: [10, 6], caps: ['bprqbnn', 'NBQNPR'],
    title: 'Mate in 2: the turncoat pawn', hint: 'Your bishop can make one of their pawns yours.' },
  { id: 'w2-02', fen: 'r1b1bk2/5ppp/p1p2B2/3p4/8/1P5q/2PRRP2/3K4 w - - 3 22', pw: [7, 4], caps: ['nnrpp', 'NQNPPBPPP'],
    title: 'Mate in 2: a pawn changes sides', hint: 'Your bishop can turn a pawn against its own king.' },
  { id: 'w2-03', fen: '4B3/ppr5/5p2/5b2/5K1k/PP6/4P3/6R1 w - - 1 41', pw: [7, 4], caps: ['bpnqppnppr', 'NPRPPBQPNP'],
    title: 'Mate in 2: the blocker goes up in smoke', hint: 'Check with your rook first.' },
  { id: 'w2-04', fen: '1k3b1r/ppp1ppp1/2qP4/7p/2N1P1bP/2P3P1/PP3P2/R1B1KB1R w - - 1 19', pw: [8, 7], caps: ['nnpr', 'NQ'],
    title: 'Mate in 2: a rook from nowhere', hint: 'Your pawn on the sixth rank is closer than it looks.' },
  { id: 'w2-05', fen: 'r1bqk2r/1p1pnppp/2p5/p3p3/7P/2NP1Q2/PPP1PPP1/R3KB1R w KQkq - 2 11', pw: [3, 1], caps: ['nb', 'NB'],
    title: 'Mate in 2: the knight drives the king', hint: 'Your knight can jump twice.' },
  { id: 'w2-06', fen: 'r2k4/ppp1rp1p/4bPp1/8/2P4Q/P2Pp3/5nPP/4KB1R w - - 1 27', pw: [9, 8], caps: ['pqnb', 'NPRBNP'],
    title: 'Mate in 2: through the screen', hint: 'Your queen can jump one piece in her way.' },
  { id: 'w2-07', fen: '8/8/p2b3R/2p2k2/2K5/1P5P/2P2b2/8 b - - 0 47', pw: [4, 10], caps: ['nqppprnrppp', 'PNQNPPBBRPP'],
    title: 'Mate in 2: the queen returns', hint: 'Your king has a full meter.' },
  { id: 'w2-08', fen: 'r1bq1rk1/ppp1bppp/5n2/3pp1N1/8/2NPB3/PPQ1PPPP/R3KB1R w KQ - 1 8', pw: [9, 6], caps: ['n', 'P'],
    title: 'Mate in 2: remove the guard', hint: 'Your knight can jump twice and take a defender.' },
  { id: 'w2-09', fen: 'Q1b2r2/1p1p2kp/3pP3/pP6/7K/2P2R2/P2P4/2q5 w - - 1 38', pw: [10, 6], caps: ['nrbpnpp', 'NPBNPPRB'],
    title: 'Mate in 2: the queen clears the way', hint: 'Your queen can jump one piece in her way.' },
  { id: 'w2-10', fen: '8/6pp/2p5/1b1rkr1P/8/3Q4/4K3/8 b - - 0 66', pw: [0, 9], caps: ['pnbpqpppn', 'PNRPPNPPBPPRB'],
    title: 'Win in 2: two cannon shots', hint: 'Your rooks can fire without moving.' },
  { id: 'w2-11', fen: 'r3k3/p4p1p/4p1r1/3p4/Rb6/1Pq1BP2/2P2P1P/2Q2R1K b q - 2 23', pw: [10, 10], caps: ['nnbppp', 'NNBPPP'],
    title: 'Mate in 2: no piece can save him', hint: 'Your queen can jump one piece in her way.' },
  { id: 'w2-12', fen: '6R1/4k3/8/4P3/1p1P1N2/pR3P2/P1PK4/8 w - - 2 52', pw: [5, 5], caps: ['nprpqrppbbpnp', 'NBPPQPB'],
    title: 'Win in 2: the king runs out of room', hint: 'Start with a pawn.' },

  { id: 'h-01', n: 2, fen: '8/3k4/3p4/p7/1P1Pb3/4p3/4P3/3K4 b - - 0 46', pw: [5, 8], caps: ['nrbpqprpppn', 'NPNPPBQPRBPR'],
    title: 'Mate in 2: the long march', hint: 'A quiet pawn move does it, then another.' },
  { id: 'h-02', n: 2, fen: '8/8/R7/3k2p1/3N2Pp/4K2P/5P2/8 w - h5 0 47', pw: [5, 7], caps: ['pnrbppnprppqb', 'NBPPPPPBRQ'],
    title: 'Win in 2: close the box', hint: 'A quiet rook move first; your knight finishes.' },
  { id: 'h-03', n: 3, fen: '6k1/3RRpb1/7p/4p1p1/4P3/4Q3/q4PPP/1r3BK1 b - - 3 40', pw: [3, 7], caps: ['nrbnpppp', 'BNNPPPP'],
    title: 'Mate in 3: the back rank burns', hint: 'Your rook can fire along the first rank, more than once.' },
  { id: 'h-04', n: 3, fen: 'r1b1kb1Q/pppp1p1p/4p2p/4P1q1/8/4n2P/PPP1N1P1/RK3BR1 b q - 4 15', pw: [5, 8], caps: ['nr', 'NPBP'],
    title: 'Mate in 3: the knight hunts the king', hint: 'Your knight can jump twice, and twice again.' },
  { id: 'h-05', n: 3, fen: 'rnbqkb1r/pppp1ppp/8/8/4n3/1N6/PPPPPPPP/R1BQKB1R b KQkq - 1 5', pw: [1, 6], caps: ['p', 'N'],
    title: 'Mate in 3: an opening trap', hint: 'Bring your queen out quietly.' },
  { id: 'h-06', n: 3, fen: '4k3/1p2pp2/p7/B7/8/Pq6/8/K7 b - - 5 45', pw: [8, 10], caps: ['npnpbpbrpr', 'PQPNPPPRPBRNP'],
    title: 'Win in 3: a quiet return', hint: 'Your king has a full meter, and no check is needed.' }
];

const posKey = s => [s.b, s.turn, s.pw.w, s.pw.b, s.cs, s.ep, s.half, s.caps.w, s.caps.b].join('|');
const winner = side => side === 'w' ? '1-0' : '0-1';
const SET = { P: 8, N: 2, B: 2, R: 2, Q: 1 };

function build(d) {
  const n = d.n || (d.id.startsWith('w1') ? 1 : 2);
  const st = api.fromFEN(d.fen, { w: d.pw[0], b: d.pw[1] });
  st.caps = { w: d.caps[0], b: d.caps[1] };
  const fail = msg => { throw new Error(d.id + ': ' + msg); };
  // a position a game could reach
  api.decode(api.encode(st));
  if (api.status(st).over) fail('the game is over');
  if (api.inCheck(st, st.turn === 'w' ? 'b' : 'w')) fail('the side not to move is in check');
  for (const side of ['w', 'b']) {
    const lost = side === 'w' ? st.caps.b : st.caps.w;
    for (const t of 'PNBRQ') {
      const ch = side === 'w' ? t : t.toLowerCase();
      if (st.b.split(ch).length - 1 + lost.split(ch).length - 1 > SET[t]) fail('too many ' + ch + ' (board and captures)');
    }
  }
  // a forced win in exactly n, one first move
  const r = api.forcedWin(st, n);
  if (!r.win) fail('no forced win in ' + n);
  if (n > 1 && api.forcedWin(st, n - 1).win) fail('a faster win');
  if (new Set(r.moves.map(a => posKey(api.apply(st, a)))).size !== 1) {
    fail('several first moves: ' + r.moves.map(a => api.notation(st, a)).join(', '));
  }
  // the main line: the attacker's winning move (a power when one wins, after the first), the most resisting defence
  const sol = [], powers = [];
  let cur = st;
  for (let left = n; left >= 1; left--) {
    let a = r.moves[0];
    if (left < n) {
      const w = api.forcedWin(cur, left).moves;
      if (!w.length) fail('the line stops winning');
      a = w.find(x => x.t !== 'move') || w[0];
    }
    if (a.t !== 'move') powers.push(a.t);
    sol.push(api.notation(cur, a)); cur = api.apply(cur, a);
    if (left > 1) {
      const def = api.defence(cur, left - 1);
      sol.push(api.notation(cur, def)); cur = api.apply(cur, def);
    }
  }
  const end = api.status(cur);
  if (!end.over || end.result !== winner(st.turn)) fail('the line does not end in a win');
  if (!powers.length) fail('no power in the solution');
  const prefix = (end.reason === 'checkmate' ? 'Mate in ' : 'Win in ') + n + ': ';
  if (!d.title.startsWith(prefix)) fail('the title should start "' + prefix + '"');
  if (/\b[a-h][1-8]\b/.test(d.hint)) fail('the hint names a square');
  return { id: d.id, n, title: d.title, hint: d.hint, st: api.encode(st), sol, powers, reason: end.reason };
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  let bad = 0;
  const out = [];
  for (const d of DEFS) {
    try {
      const t0 = Date.now(), p = build(d);
      out.push(p);
      console.log(p.id.padEnd(6) + (p.reason === 'stalemate' ? 'stalemate ' : 'mate      ') + (p.powers.join('+')).padEnd(16) +
        String(Date.now() - t0).padStart(5) + ' ms  ' + p.title + ' | ' + p.sol.join(', '));
    } catch (e) { bad++; console.log('FAIL  ' + e.message); }
  }
  const used = new Set(out.flatMap(p => p.powers));
  console.log('powers used: ' + [...used].sort().join(', ') + '; stalemate-wins: ' + out.filter(p => p.reason === 'stalemate').length);
  if (bad) { console.log(bad + ' puzzle(s) failed'); process.exit(1); }
  if (!check) {
    const lines = out.map(p => '  ' + JSON.stringify({ id: p.id, n: p.n, title: p.title, hint: p.hint, st: p.st, sol: p.sol }));
    const block = '/*puzzles:start*/\nconst PUZZLES = [\n' + lines.join(',\n') + '\n];\n/*puzzles:end*/';
    let html = fs.readFileSync(FILE, 'utf8');
    const re = /\/\*puzzles:start\*\/[\s\S]*?\/\*puzzles:end\*\//;
    if (re.test(html)) html = html.replace(re, () => block);
    else if (html.split('/*__ENGINE__*/\n').length === 2) html = html.replace('/*__ENGINE__*/\n', () => '/*__ENGINE__*/\n' + block + '\n');
    else throw new Error('ui.html: no puzzle markers and no single /*__ENGINE__*/ line');
    fs.writeFileSync(FILE, html);
    console.log('wrote ' + out.length + ' puzzles to ui.html');
  }
}
