// Adversarial fuzz test for engine.js against SPEC §1–2 (rules version 3).
// Plays random self-play games (mixed uniformly random actions, power-biased random actions and
// Easy-bot actions) and, after every action, compares the engine with an INDEPENDENT reference
// implementation of the SPEC rules written below (legal action set, apply() result, status()).
// It also checks the explicit invariants listed in the review brief.
//
// Rules version 3: Ward/Freeze are gone (frz/wd are always []), the bishop has Convert, the queen has
// Pierce, the king has Revive (full meter: a random captured N/B/R/Q comes back next to the king),
// stalemate is a WIN for the side that delivered it, and only the mover gains power (+1 per capture,
// +1 for a normal move).
// Rules version 4 (MODES.md B-D): the reference also knows Power Surge (+2 for a normal move) and the power draft
// (state.opt.pw: per side and piece type P N B R Q K, A = the standard power, B = Sidestep / Step / Phase / Vault /
// Rampage / Blink). After the standard games it plays games with random draft sets for both sides (some with Surge
// and Shuffle too), and Phase 2 gives half of its random positions random draft sets.
// King of the hill (MODES.md I, state.opt.hill): a king on d4, e4, d5 or e5 has won for its side, before anything else in
// status(), and there is no material draw. After the draft games come King of the hill games (some with Surge, Shuffle
// and draft sets), and Phase 2 plays a third of its random positions as King of the hill.
// Three-check (MODES.md J, state.opt.check3 and state.chk): an action after which the other king is attacked is a check
// for the mover; a side with three has won (after the hill, before everything else); only bare kings are a material
// draw. Three-check games come next (some with Surge, Shuffle, draft sets and the hill), and Phase 2 plays a third of its
// random positions as Three-check with random counts.
// Atomic (MODES.md K, state.opt.atomic): a capture by a normal move explodes on its capture square (where the capturing
// piece lands), taking the piece there and every piece but a pawn around it, kings too, each listed under its opponent's
// captures; a power's capture takes only its target; a king never captures, a blast may not take the own king, and one
// that takes the other king wins (reason explosion); touching kings are never in check. Atomic games come last (some
// with Surge, Shuffle, draft sets, the hill and Three-check), and Phase 2 plays a third of its random positions as Atomic,
// some with the kings touching.
//
// Phase 0 checks the reference itself against the standard perft numbers (powers off) and cross-checks
// the engine's perft (powers off and on) with it.
// Phase 2 checks the same things on random (non-game) positions with random power, castling rights,
// en passant squares and seeded Convert / Pierce set-ups (RANDOM_POSITIONS=4000 by default).
// Usage: node tests/fuzz-engine.js [games=320] [seed=1] [draftGames=160] [hillGames=80] [check3Games=80] [atomicGames=80]
//   (ENGINE_PATH=... to test another engine file)
// Exits non-zero on any failure and prints the first failures with a reproducible encoded state.
// require()-ing this file does not run anything; it exports the reference rules (module.exports.ref).
'use strict';
const path = require('path');

/* ---------------- tiny seeded rng ---------------- */
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ================================================================
 * Reference rules (written from SPEC.md only, independent of engine.js)
 * ================================================================ */
const COST = { charge: 1, leap: 2, convert: 4, cannon: 4, pierce: 3, revive: 10,
  sidestep: 1, step: 1, phase: 2, vault: 2, rampage: 4, blink: 2 };
const DRAFT_TYPES = ['sidestep', 'step', 'phase', 'vault', 'rampage', 'blink'];
const POWER_TYPES = ['charge', 'leap', 'convert', 'cannon', 'pierce', 'revive'].concat(DRAFT_TYPES);
const ACTION_TYPES = ['move'].concat(POWER_TYPES);
const MAXP = 10;
const FILE = sq => sq & 7, RANK = sq => sq >> 3;
const colorOf = c => (c === '.' ? null : (c === c.toUpperCase() ? 'w' : 'b'));
const typeOf = c => c.toUpperCase();
const opp = s => (s === 'w' ? 'b' : 'w');
const cheb = (a, b) => Math.max(Math.abs(FILE(a) - FILE(b)), Math.abs(RANK(a) - RANK(b)));
const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
const sqName = sq => 'abcdefgh'[FILE(sq)] + (RANK(sq) + 1);
const HILL_SQ = ['d4', 'e4', 'd5', 'e5'].map(n => (n.charCodeAt(1) - 49) * 8 + n.charCodeAt(0) - 97);
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KINGD = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

// Revive pool: the mover's captured N/B/R/Q (letters of the mover's case in the opponent's caps), listed
// knights, bishops, rooks, queens. The piece is pool[floor(r * n)] with r from FNV-1a(b + ply) + one mulberry32 step.
function refRevivePool(st) {
  const s = st.turn, theirs = st.caps[opp(s)] || '';
  const out = [];
  for (const T of 'NBRQ') {
    const L = s === 'w' ? T : T.toLowerCase();
    for (const c of theirs) if (c === L) out.push(T);
  }
  return out;
}
function refReviveRandom(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 16777619); h >>>= 0; }
  return makeRng(h)();
}
function refRevivePiece(st) {
  const pool = refRevivePool(st);
  if (!pool.length) return null;
  return pool[Math.floor(refReviveRandom(st.b + String(st.ply)) * pool.length)];
}

function jumps(sq, deltas) {
  const out = [];
  for (const [df, dr] of deltas) { const f = FILE(sq) + df, r = RANK(sq) + dr; if (onBoard(f, r)) out.push(r * 8 + f); }
  return out;
}
function ray(sq, df, dr) {
  const out = []; let f = FILE(sq) + df, r = RANK(sq) + dr;
  while (onBoard(f, r)) { out.push(r * 8 + f); f += df; r += dr; }
  return out;
}
// squares strictly between a and b if they share a rank, file or diagonal; otherwise null
function between(a, b) {
  const df = FILE(b) - FILE(a), dr = RANK(b) - RANK(a);
  if (a === b || !(df === 0 || dr === 0 || Math.abs(df) === Math.abs(dr))) return null;
  const sf = Math.sign(df), sr = Math.sign(dr), out = [];
  let f = FILE(a) + sf, r = RANK(a) + sr;
  while (f !== FILE(b) || r !== RANK(b)) { out.push(r * 8 + f); f += sf; r += sr; }
  return out;
}

// Is `sq` attacked by side `by` with normal attacks (pawn diagonals, knight jumps, sliding lines, king adjacency)?
// v2: there are no frozen pieces any more, every piece attacks.
function refAttacked(b, sq, by) {
  const pr = by === 'w' ? -1 : 1;     // the attacking pawn sits one rank "behind" the target from its own view
  for (const df of [-1, 1]) {
    const f = FILE(sq) + df, r = RANK(sq) + pr;
    if (onBoard(f, r) && b[r * 8 + f] === (by === 'w' ? 'P' : 'p')) return true;
  }
  const N = by === 'w' ? 'N' : 'n', K = by === 'w' ? 'K' : 'k', B = by === 'w' ? 'B' : 'b',
    R = by === 'w' ? 'R' : 'r', Q = by === 'w' ? 'Q' : 'q';
  for (const t of jumps(sq, KNIGHT)) if (b[t] === N) return true;
  for (const t of jumps(sq, KINGD)) if (b[t] === K) return true;
  for (const [df, dr] of ORTH) for (const t of ray(sq, df, dr)) { if (b[t] !== '.') { if (b[t] === R || b[t] === Q) return true; break; } }
  for (const [df, dr] of DIAG) for (const t of ray(sq, df, dr)) { if (b[t] !== '.') { if (b[t] === B || b[t] === Q) return true; break; } }
  return false;
}

function kingSq(b, s) { return b.indexOf(s === 'w' ? 'K' : 'k'); }
// Is side s in check on board b? Its king attacked; with Atomic never while the kings touch, nor with a king gone.
function refChecked(b, s, atomic) {
  const k = kingSq(b, s), other = kingSq(b, opp(s));
  if (k < 0 || (atomic && (other < 0 || cheb(k, other) === 1))) return false;
  return refAttacked(b, k, opp(s));
}

// Does side s play piece type T ('P'..'K') with its draft power (opt.pw[s] has a 'B' at T's place in "PNBRQK")?
function refDraft(st, s, T) {
  const p = st.opt && st.opt.pw && st.opt.pw[s];
  return typeof p === 'string' && p['PNBRQK'.indexOf(T)] === 'B';
}
// a Rampage's first moves are listed in this order: up, down, right, left, up-right, up-left, down-right, down-left
// (nearer squares first); the canonical middle square of a final square is the first one that reaches it
const RAMPAGE_ORDER = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]];
// the squares one normal queen (or bishop / rook) move from sq reaches on board b: empty ones, and the first enemy non-king
function refSlideTargets(b, sq, dirs, o) {
  const out = new Set();
  for (const [df, dr] of dirs) for (const t of ray(sq, df, dr)) {
    if (b[t] === '.') { out.add(t); continue; }
    if (colorOf(b[t]) === o && typeOf(b[t]) !== 'K') out.add(t);
    break;
  }
  return out;
}

// pseudo-legal actions per the SPEC. opts.powers === false -> normal chess moves only (perft).
function refPseudo(st, opts) {
  const powers = !(opts && opts.powers === false), atomic = !!(st.opt && st.opt.atomic);
  const b = st.b.split(''), s = st.turn, o = opp(s), p = powers ? st.pw[s] : -1;
  const enemyCapturable = t => colorOf(b[t]) === o && typeOf(b[t]) !== 'K';
  const out = [];
  const dir = s === 'w' ? 1 : -1, startR = s === 'w' ? 1 : 6, lastR = s === 'w' ? 7 : 0;
  const enemyPawn = o === 'w' ? 'P' : 'p';
  const pushPromo = (base, to) => {
    if (RANK(to) === lastR) for (const pr of ['Q', 'R', 'B', 'N']) out.push(Object.assign({}, base, { promo: pr }));
    else out.push(base);
  };
  for (let sq = 0; sq < 64; sq++) {
    const c = b[sq];
    if (colorOf(c) !== s) continue;
    const T = typeOf(c);
    const dr = refDraft(st, s, T);
    if (dr && p >= COST[DRAFT_TYPES['PNBRQK'.indexOf(T)]]) {
      if (T === 'P') {
        // Sidestep: one square straight left or right onto an empty square
        for (const df of [-1, 1]) {
          const f = FILE(sq) + df;
          if (onBoard(f, RANK(sq)) && b[sq + df] === '.') out.push({ t: 'sidestep', from: sq, to: sq + df });
        }
      } else if (T === 'N') {
        // Step: one king step onto an empty square or an enemy non-king
        for (const t of jumps(sq, KINGD)) if (b[t] === '.' || enemyCapturable(t)) out.push({ t: 'step', from: sq, to: t, cap: b[t] !== '.' || undefined });
      } else if (T === 'B') {
        // Phase: a square on one of the bishop's diagonals with at least one piece strictly between, empty or an enemy non-king
        for (const [df, dr2] of DIAG) for (const t of ray(sq, df, dr2)) {
          if (between(sq, t).some(x => b[x] !== '.') && (b[t] === '.' || enemyCapturable(t))) out.push({ t: 'phase', from: sq, to: t, cap: b[t] !== '.' || undefined });
        }
      } else if (T === 'R') {
        // Vault: the touching square on a rank or file holds a piece; the square beyond it is empty or an enemy non-king
        for (const [df, dr2] of ORTH) {
          const f1 = FILE(sq) + df, r1 = RANK(sq) + dr2, f2 = f1 + df, r2 = r1 + dr2;
          if (!onBoard(f2, r2)) continue;
          const over = r1 * 8 + f1, t = r2 * 8 + f2;
          if (b[over] !== '.' && (b[t] === '.' || enemyCapturable(t))) out.push({ t: 'vault', from: sq, over, to: t, cap: b[t] !== '.' || undefined });
        }
      } else if (T === 'Q') {
        // Rampage: two queen moves (the first onto an empty square, the queen gone from sq meanwhile); final squares
        // that one queen move can't reach and that aren't sq, each once with its first middle square
        const one = refSlideTargets(b, sq, ORTH.concat(DIAG), o);
        const b2 = b.slice(); b2[sq] = '.';
        const fin = new Map();
        for (const [df, dr2] of RAMPAGE_ORDER) for (const m of ray(sq, df, dr2)) {
          if (b[m] !== '.') break;
          for (const t of refSlideTargets(b2, m, ORTH.concat(DIAG), o)) if (t !== sq && !one.has(t) && !fin.has(t)) fin.set(t, m);
        }
        for (const [t, m] of fin) out.push({ t: 'rampage', from: sq, mid: m, to: t, cap: b[t] !== '.' || undefined });
      } else if (T === 'K') {
        // Blink: any empty square at Chebyshev distance exactly 2
        for (let t = 0; t < 64; t++) if (cheb(sq, t) === 2 && b[t] === '.') out.push({ t: 'blink', from: sq, to: t });
      }
    }
    if (T === 'P') {
      const r1 = RANK(sq) + dir, f = FILE(sq);
      if (r1 >= 0 && r1 < 8) {
        const t1 = r1 * 8 + f;
        if (b[t1] === '.') {
          pushPromo({ t: 'move', from: sq, to: t1 }, t1);
          const r2 = r1 + dir;
          if (r2 >= 0 && r2 < 8) {
            const t2 = r2 * 8 + f;
            if (b[t2] === '.') {
              // the starting rank is the colour's own 2nd rank (so a converted pawn standing there double-steps too)
              if (RANK(sq) === startR) out.push({ t: 'move', from: sq, to: t2 });
              else if (p >= COST.charge && !dr) pushPromo({ t: 'charge', from: sq, to: t2 }, t2);
            }
          }
        }
        for (const df of [-1, 1]) {
          if (!onBoard(f + df, r1)) continue;
          const t = r1 * 8 + f + df;
          if (b[t] !== '.') { if (enemyCapturable(t)) pushPromo({ t: 'move', from: sq, to: t }, t); }
          else if (t === st.ep) {
            const cq = t - dir * 8;
            if (b[cq] === enemyPawn) out.push({ t: 'move', from: sq, to: t });
          }
        }
      }
    } else if (T === 'N') {
      for (const t of jumps(sq, KNIGHT)) if (b[t] === '.' || enemyCapturable(t)) out.push({ t: 'move', from: sq, to: t });
      if (p >= COST.leap && !dr) {
        for (const m of jumps(sq, KNIGHT)) {
          if (b[m] !== '.') continue;
          for (const t of jumps(m, KNIGHT)) {
            if (t === sq) continue;
            if (b[t] === '.' || enemyCapturable(t)) out.push({ t: 'leap', from: sq, mid: m, to: t });
          }
        }
      }
    } else if (T === 'B' || T === 'R' || T === 'Q') {
      const dirs = T === 'B' ? DIAG : T === 'R' ? ORTH : ORTH.concat(DIAG);
      for (const [df, dr] of dirs) for (const t of ray(sq, df, dr)) {
        if (b[t] === '.') out.push({ t: 'move', from: sq, to: t });
        else { if (enemyCapturable(t)) out.push({ t: 'move', from: sq, to: t }); break; }
      }
      // Convert: an enemy PAWN on one of the 4 diagonally touching squares becomes ours; the bishop stays
      if (T === 'B' && p >= COST.convert && !dr) {
        for (const t of jumps(sq, DIAG)) if (b[t] === enemyPawn) out.push({ t: 'convert', from: sq, target: t });
      }
      if (T === 'R' && p >= COST.cannon && !dr) {
        for (const [df, dr] of ORTH) {
          const rr = ray(sq, df, dr);
          for (let i = 0; i < rr.length; i++) {
            const t = rr[i];
            if (b[t] === '.') continue;
            if (i < 4 && enemyCapturable(t)) out.push({ t: 'cannon', from: sq, target: t });
            break;
          }
        }
      }
      // Pierce: empty squares (0+), exactly one screen of either colour (kings included), empty squares (0+),
      // then the next piece, captured if it is an enemy non-king. No range limit.
      if (T === 'Q' && p >= COST.pierce && !dr) {
        for (const [df, dr] of ORTH.concat(DIAG)) {
          const rr = ray(sq, df, dr);
          let i = 0;
          while (i < rr.length && b[rr[i]] === '.') i++;
          if (i >= rr.length) continue;                 // no screen on this line
          let j = i + 1;
          while (j < rr.length && b[rr[j]] === '.') j++;
          if (j >= rr.length) continue;                 // nothing beyond the screen
          if (enemyCapturable(rr[j])) out.push({ t: 'pierce', from: sq, over: rr[i], to: rr[j], cap: true });
        }
      }
    } else if (T === 'K') {
      // Atomic: a king never captures
      for (const t of jumps(sq, KINGD)) if (b[t] === '.' || (!atomic && enemyCapturable(t))) out.push({ t: 'move', from: sq, to: t });
      // castling
      const home = s === 'w' ? 4 : 60;
      if (sq === home && !refAttacked(b, home, o)) {
        const kc = s === 'w' ? 'K' : 'k', qc = s === 'w' ? 'Q' : 'q', rook = s === 'w' ? 'R' : 'r';
        if (st.cs.includes(kc) && b[home + 1] === '.' && b[home + 2] === '.' && b[home + 3] === rook &&
          !refAttacked(b, home + 1, o) && !refAttacked(b, home + 2, o)) out.push({ t: 'move', from: sq, to: home + 2 });
        if (st.cs.includes(qc) && b[home - 1] === '.' && b[home - 2] === '.' && b[home - 3] === '.' && b[home - 4] === rook &&
          !refAttacked(b, home - 1, o) && !refAttacked(b, home - 2, o)) out.push({ t: 'move', from: sq, to: home - 2 });
      }
      if (p >= COST.revive && !dr) {
        const piece = refRevivePiece(st);
        if (piece) for (const t of jumps(sq, KINGD)) if (b[t] === '.') out.push({ t: 'revive', from: sq, to: t, piece });
      }
    }
  }
  return out;
}

// apply per SPEC (returns state + capture info). Assumes the action is pseudo-legal.
function refApply(st, a) {
  const b = st.b.split(''), s = st.turn, o = opp(s);
  const pw = { w: st.pw.w, b: st.pw.b };
  let cs = st.cs, ep = -1, half = st.half + 1, captured = '';
  const caps = { w: st.caps.w, b: st.caps.b };
  const dropRights = (sqs) => {
    for (const x of sqs) {
      if (x === 4) cs = cs.replace('K', '').replace('Q', '');
      if (x === 60) cs = cs.replace('k', '').replace('q', '');
      if (x === 7) cs = cs.replace('K', '');
      if (x === 0) cs = cs.replace('Q', '');
      if (x === 63) cs = cs.replace('k', '');
      if (x === 56) cs = cs.replace('q', '');
    }
  };
  const pc = b[a.from];
  if (a.t === 'move') {
    const T = typeOf(pc);
    if (T === 'P' && FILE(a.from) !== FILE(a.to) && b[a.to] === '.') {   // en passant
      const cq = a.to - (s === 'w' ? 8 : -8);
      captured = b[cq]; b[cq] = '.';
    } else if (b[a.to] !== '.') captured = b[a.to];
    b[a.to] = a.promo ? (s === 'w' ? a.promo : a.promo.toLowerCase()) : pc;
    b[a.from] = '.';
    if (T === 'K' && Math.abs(a.to - a.from) === 2) {
      if (a.to > a.from) { b[a.from + 1] = b[a.from + 3]; b[a.from + 3] = '.'; }
      else { b[a.from - 1] = b[a.from - 4]; b[a.from - 4] = '.'; }
    }
    if (T === 'P') { half = 0; if (Math.abs(a.to - a.from) === 16) ep = (a.from + a.to) / 2; }
    dropRights([a.from, a.to]);
  } else if (a.t === 'charge') {
    pw[s] -= COST.charge;
    b[a.to] = a.promo ? (s === 'w' ? a.promo : a.promo.toLowerCase()) : pc;
    b[a.from] = '.';
    half = 0; ep = (a.from + a.to) / 2;
  } else if (a.t === 'leap') {
    pw[s] -= COST.leap;
    if (b[a.to] !== '.') captured = b[a.to];
    b[a.to] = pc; b[a.from] = '.';
    dropRights([a.from, a.to]);
  } else if (a.t === 'convert') {
    // not a capture (no +1, nothing added to caps) but irreversible: resets the 50-move clock
    pw[s] -= COST.convert;
    b[a.target] = s === 'w' ? 'P' : 'p';
    half = 0;
  } else if (a.t === 'cannon') {
    pw[s] -= COST.cannon; captured = b[a.target]; b[a.target] = '.';
    dropRights([a.target]);
  } else if (a.t === 'pierce') {
    // a capture: the queen lands on the captured piece's square; the screen is untouched
    pw[s] -= COST.pierce; captured = b[a.to];
    b[a.to] = pc; b[a.from] = '.';
    dropRights([a.from, a.to]);
  } else if (a.t === 'revive') {
    pw[s] -= COST.revive;
    const T = refRevivePiece(st), L = s === 'w' ? T : T.toLowerCase();
    b[a.to] = L;
    const i = caps[o].lastIndexOf(L);
    caps[o] = caps[o].slice(0, i) + caps[o].slice(i + 1);
    half = 0;
    dropRights([a.to]);
  } else if (a.t === 'sidestep') {
    // a pawn move: the clock resets, but no en passant square
    pw[s] -= COST.sidestep;
    b[a.to] = pc; b[a.from] = '.';
    half = 0;
    dropRights([a.from, a.to]);
  } else if (a.t === 'step' || a.t === 'phase' || a.t === 'vault' || a.t === 'rampage') {
    // the piece lands on `to` (taking an enemy there); squares passed over or through are untouched
    pw[s] -= COST[a.t];
    if (b[a.to] !== '.') captured = b[a.to];
    b[a.to] = pc; b[a.from] = '.';
    dropRights([a.from, a.to]);
  } else if (a.t === 'blink') {
    // the king's side loses both castling rights
    pw[s] -= COST.blink;
    b[a.to] = pc; b[a.from] = '.';
    cs = s === 'w' ? cs.replace('K', '').replace('Q', '') : cs.replace('k', '').replace('q', '');
    dropRights([a.from, a.to]);
  }
  if (captured) { half = 0; caps[s] += captured; }
  // Atomic: a normal move's capture explodes on its capture square (where the capturing piece landed): the piece standing
  // there and every piece but a pawn on the squares around go, kings too. Each joins its opponent's captures (kings never),
  // the one on the capture square first, then the others from a1 to h8. A power's capture takes only its target.
  const atomic = !!(st.opt && st.opt.atomic);
  if (atomic && captured && a.t === 'move') {
    const gz = a.to, blown = [];
    if (b[gz] !== '.') blown.push(gz);
    for (const t of jumps(gz, KINGD).sort((x, y) => x - y)) if (b[t] !== '.' && typeOf(b[t]) !== 'P') blown.push(t);
    for (const t of blown) { if (typeOf(b[t]) !== 'K') caps[opp(colorOf(b[t]))] += b[t]; b[t] = '.'; }
    dropRights(blown);
  }
  const moveGain = a.t === 'move' ? (st.opt && st.opt.surge ? 2 : 1) : 0;   // Power Surge: +2 for a normal move
  pw[s] = Math.min(MAXP, pw[s] + (captured ? 1 : 0) + moveGain);
  const next = { b: b.join(''), turn: o, pw, cs, ep, frz: [], wd: [], half, ply: st.ply + 1, caps };
  // Three-check: the mover's check is counted when the action leaves the other king attacked
  if (st.opt && st.opt.check3) {
    const c = { w: st.chk ? st.chk.w : 0, b: st.chk ? st.chk.b : 0 };
    if (c[s] < 3 && refChecked(next.b, o, atomic)) c[s]++;   // three has won: the count stops there
    next.chk = c;
  }
  if (st.opt) next.opt = st.opt;
  return { st: next, captured };
}

// Atomic: an action whose blast takes the mover's own king is illegal; one that takes only the other king is legal (a
// win) whatever else stands
function refLegal(st, opts) {
  if (st.end) return [];
  const out = [], atomic = !!(st.opt && st.opt.atomic), me = st.turn;
  for (const a of refPseudo(st, opts)) {
    const b2 = refApply(st, a).st.b;
    if (atomic && kingSq(b2, me) < 0) continue;
    if ((atomic && kingSq(b2, opp(me)) < 0) || !refChecked(b2, me, atomic)) out.push(a);
  }
  return out;
}

function refInsufficient(b) {
  const others = b.split('').filter(c => c !== '.' && c !== 'K' && c !== 'k');
  if (others.length === 0) return true;
  return others.length === 1 && 'NBnb'.includes(others[0]);
}

// status per SPEC. In a King of the hill game a king on the hill wins for its side first; in a Three-check game a side
// with three checks next; then no legal action (checkmate, and in v2 stalemate, are wins for the side NOT to move), then
// the fifty-move rule, then insufficient material (never with the hill: a lone king can still win there; only bare kings
// with Three-check: a lone bishop or knight can still give checks).
function refStatus(st, legal) {
  const s = st.turn, hill = !!(st.opt && st.opt.hill), check3 = !!(st.opt && st.opt.check3), atomic = !!(st.opt && st.opt.atomic);
  const check = refChecked(st.b, s, atomic);
  if (st.end) return { over: true, result: st.end.result, reason: 'resign', check };
  // Atomic: a blown-up king has lost, before anything else
  if (atomic) for (const k of ['w', 'b']) if (kingSq(st.b, k) < 0) return { over: true, result: k === 'w' ? '0-1' : '1-0', reason: 'explosion', check };
  if (hill) {
    for (const k of ['w', 'b']) if (HILL_SQ.includes(kingSq(st.b, k))) return { over: true, result: k === 'w' ? '1-0' : '0-1', reason: 'hill', check };
  }
  if (check3 && st.chk) {
    for (const k of ['w', 'b']) if (st.chk[k] >= 3) return { over: true, result: k === 'w' ? '1-0' : '0-1', reason: 'checks', check };
  }
  if (!legal) legal = refLegal(st);
  if (legal.length === 0) return { over: true, result: s === 'w' ? '0-1' : '1-0', reason: check ? 'checkmate' : 'stalemate', check };
  if (st.half >= 100) return { over: true, result: '1/2-1/2', reason: 'fifty', check };
  if (!hill && (check3 ? st.b.replace(/[.Kk]/g, '') === '' : refInsufficient(st.b))) return { over: true, result: '1/2-1/2', reason: 'material', check };
  return { over: false, result: null, reason: null, check };
}

function refPerft(st, depth, opts) {
  const l = refLegal(st, opts);
  if (depth <= 1) return l.length;
  let n = 0;
  for (const a of l) n += refPerft(refApply(st, a).st, depth - 1, opts);
  return n;
}

// FEN -> state (SPEC state shape), independent of the engine's own helpers
function refFromFEN(fen, pw) {
  const [rows, turn, cs, ep, half, full] = fen.trim().split(/\s+/);
  const b = new Array(64).fill('.');
  rows.split('/').forEach((row, i) => {
    const r = 7 - i; let f = 0;
    for (const ch of row) { if (/\d/.test(ch)) f += +ch; else { b[r * 8 + f] = ch; f++; } }
  });
  const t = turn || 'w';
  return {
    b: b.join(''), turn: t, pw: pw ? { w: pw.w, b: pw.b } : { w: 0, b: 0 }, cs: !cs || cs === '-' ? '' : cs,
    ep: !ep || ep === '-' ? -1 : (+ep[1] - 1) * 8 + 'abcdefgh'.indexOf(ep[0]), frz: [], wd: [],
    half: +(half || 0), ply: (Math.max(1, +(full || 1)) - 1) * 2 + (t === 'b' ? 1 : 0), caps: { w: '', b: '' }, last: null, end: null
  };
}

function aKey(a) {
  return [a.t, a.from, a.mid === undefined ? '' : a.mid, a.to === undefined ? '' : a.to,
    a.target === undefined ? '' : a.target, a.over === undefined ? '' : a.over, a.promo || ''].join(':');
}

module.exports = {
  ref: {
    COST, MAXP, POWER_TYPES, DRAFT_TYPES, ACTION_TYPES, HILL_SQ, refAttacked, refChecked, refPseudo, refApply, refLegal, refStatus, refInsufficient,
    refRevivePool, refRevivePiece, refDraft,
    refPerft, refFromFEN, aKey, kingSq, between, sqName
  }
};

/* ================================================================
 * Fuzz driver
 * ================================================================ */
function main() {
  const PowerChess = require(process.env.ENGINE_PATH || path.join(__dirname, '..', 'engine.js'));
  const api = PowerChess();

  const GAMES = +(process.argv[2] || 320);
  const SEED = +(process.argv[3] || 1);
  const MAX_PLIES = 160;

  let failures = 0, checks = 0;
  const failMsgs = [];
  function fail(msg, st, a) {
    failures++;
    if (failMsgs.length < 25) failMsgs.push(msg + (st ? '\n    state: ' + JSON.stringify(st) : '') + (a ? '\n    action: ' + JSON.stringify(a) : ''));
  }
  function check(cond, msg, st, a) { checks++; if (!cond) fail(msg, st, a); return cond; }
  function guard(name, fn) { try { fn(); } catch (e) { fail(name + ' threw: ' + (e && e.stack || e)); } }

  const stats = { perft: 0, cov: {}, games: 0, plies: 0, actionsChecked: 0, chosen: {}, results: {}, maxActions: 0 };
  const cv = k => { stats.cov[k] = (stats.cov[k] || 0) + 1; };

  function count(c, ch) { let n = 0; for (const x of c) if (x === ch) n++; return n; }
  function pieces(b) { let n = 0; for (const x of b) if (x !== '.') n++; return n; }
  // canonical JSON (sorted keys, undefined/false flags dropped) for deep comparisons
  function canon(v) {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (typeof v === 'object') return '{' + Object.keys(v).filter(k => v[k] !== undefined && v[k] !== false).sort().map(k => k + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  const isEmptyArr = v => Array.isArray(v) && v.length === 0;

  /* ---------- Phase 0: the reference itself, and perft cross-checks ---------- */
  guard('phase 0', () => {
    const start = refFromFEN('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { w: 1, b: 0 });
    const kiwi = refFromFEN('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', { w: 0, b: 0 });
    const p3 = refFromFEN('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1');
    const p4 = refFromFEN('r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1');
    const p5 = refFromFEN('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8');
    const off = { powers: false };
    const known = [[start, 1, 20], [start, 2, 400], [start, 3, 8902], [kiwi, 1, 48], [kiwi, 2, 2039], [kiwi, 3, 97862],
      [p3, 4, 43238], [p4, 3, 9467], [p5, 3, 62379]];
    for (const [st, d, n] of known) {
      const r = refPerft(st, d, off);
      check(r === n, 'REFERENCE self-check: perft(' + d + ', powers off) = ' + r + ', expected ' + n, st);
      if (!(st === kiwi && d === 3)) {
        const e = api.perft(st, d, off);
        check(e === n, 'engine perft(' + d + ', powers off) = ' + e + ', expected ' + n, st);
      }
      stats.perft++;
    }
    check(canon(api.newGame().pw) === canon({ w: 1, b: 1 }), 'newGame starts both meters at 1');
    // with powers: from the start (both sides full) and from Kiwipete with full power
    const startFull = Object.assign({}, start, { pw: { w: 10, b: 10 } });
    const kiwiFull = Object.assign({}, kiwi, { pw: { w: 10, b: 10 } });
    for (const [st, d] of [[api.newGame(), 3], [startFull, 2], [kiwiFull, 2]]) {
      const e = api.perft(st, d), r = refPerft(st, d);
      check(e === r, 'perft(' + d + ') with powers = ' + e + ', reference ' + r, st);
      stats.perft++;
    }
    // draft sets: every draft power, each side's own set, from the start and Kiwipete with full meters
    const draftOpt = (w, b) => ({ surge: false, shuffle: false, clock: null, pw: { w, b } });
    for (const [base, w, b, d] of [[startFull, 'BBBBBB', 'BBBBBB', 3], [startFull, 'BABABA', 'ABABAB', 3],
      [kiwiFull, 'BBBBBB', 'BBBBBB', 2], [kiwiFull, 'ABBABA', 'BAABAB', 2]]) {
      const st = Object.assign({}, base, { opt: draftOpt(w, b) });
      const e = api.perft(st, d), r = refPerft(st, d);
      check(e === r, 'draft ' + w + '/' + b + ' perft(' + d + ') with powers = ' + e + ', reference ' + r, st);
      stats.perft++;
    }
    // Atomic: from the start and Kiwipete with full meters, with the standard powers and every draft one
    for (const [base, pw, d] of [[startFull, null, 3], [kiwiFull, null, 2], [kiwiFull, { w: 'BBBBBB', b: 'BBBBBB' }, 2]]) {
      const st = Object.assign({}, base, { opt: Object.assign({ surge: false, shuffle: false, clock: null, atomic: true }, pw ? { pw } : {}) });
      const e = api.perft(st, d), r = refPerft(st, d);
      check(e === r, 'Atomic' + (pw ? ' draft' : '') + ' perft(' + d + ') with powers = ' + e + ', reference ' + r, st);
      stats.perft++;
    }
  });

  function checkState(st) {
    const s = st.turn, o = opp(s), atomic = !!(st.opt && st.opt.atomic);
    // exactly one king per side (Atomic: the side to move's may have been blown up, which ends the game)
    if (atomic) check(count(st.b, 'K') <= 1 && count(st.b, 'k') <= 1 && kingSq(st.b, o) >= 0, 'one king per side, the side to move\'s maybe blown up', st);
    else check(count(st.b, 'K') === 1 && count(st.b, 'k') === 1, 'exactly one king per side', st);
    check(st.pw.w >= 0 && st.pw.w <= MAXP && st.pw.b >= 0 && st.pw.b <= MAXP, 'power within 0..10', st);
    // v2: no lasting effects; frz / wd always []
    check(isEmptyArr(st.frz) && isEmptyArr(st.wd), 'frz and wd are always [] (v2)', st);
    // pawns never stand on the first or last rank (promotion is forced; a converted pawn keeps its square)
    for (let x = 0; x < 64; x++) if ((RANK(x) === 0 || RANK(x) === 7) && typeOf(st.b[x]) === 'P') { fail('pawn on rank ' + (RANK(x) + 1), st); break; }
    // the side NOT to move must not be in check (it just acted legally)
    check(!refChecked(st.b, o, atomic), 'side that just acted is not in check', st);
    // encode / decode round trip
    let enc, dec;
    try { enc = api.encode(st); dec = api.decode(enc); } catch (e) { fail('encode/decode threw: ' + e.message, st); return; }
    check(enc.length < 1500, 'encode under 1500 bytes (' + enc.length + ')', st);
    check(JSON.stringify(dec) === JSON.stringify(JSON.parse(enc)) && api.encode(dec) === enc, 'encode/decode round trip', st);
    for (const k of ['b', 'turn', 'cs', 'ep', 'half', 'ply']) check(dec[k] === st[k], 'decode keeps ' + k, st);
    check(JSON.stringify(dec.pw) === JSON.stringify(st.pw) && isEmptyArr(dec.frz) && isEmptyArr(dec.wd) &&
      JSON.stringify(dec.caps) === JSON.stringify(st.caps), 'decode keeps pw/caps, frz/wd stay []', st);
    check(canon(dec.opt) === canon(st.opt), 'decode keeps opt (the draft sets too)', st);
    check(canon(dec.last) === canon(st.last === undefined ? null : st.last) && canon(dec.end) === canon(st.end === undefined ? null : st.end),
      'decode keeps last/end (deep, key order ignored)', st);
    // legacy (v1) saved state: same encoding with frz / wd filled in -> decode clears them, nothing else changes
    try {
      const old = JSON.parse(enc);
      const own = [], theirs = [];
      for (let x = 0; x < 64; x++) {
        if (colorOf(st.b[x]) === s && typeOf(st.b[x]) !== 'K') own.push(x);
        if (colorOf(st.b[x]) === o && typeOf(st.b[x]) !== 'K') theirs.push(x);
      }
      old.frz = own.slice(0, 1); old.wd = theirs.slice(0, 1);
      const d2 = api.decode(JSON.stringify(old));
      check(isEmptyArr(d2.frz) && isEmptyArr(d2.wd), 'decode() of a legacy state with frz/wd clears them', st);
      check(api.encode(d2) === enc, 'decode() of a legacy state keeps everything else', st);
    } catch (e) { fail('legacy decode threw: ' + e.message, st); }
  }

  function compareStates(got, exp, st, a) {
    const fields = ['b', 'turn', 'cs', 'ep', 'half', 'ply'];
    for (const f of fields) if (got[f] !== exp[f]) { fail('apply(): field ' + f + ' = ' + JSON.stringify(got[f]) + ', expected ' + JSON.stringify(exp[f]), st, a); return false; }
    if (got.pw.w !== exp.pw.w || got.pw.b !== exp.pw.b) { fail('apply(): pw ' + JSON.stringify(got.pw) + ', expected ' + JSON.stringify(exp.pw), st, a); return false; }
    if (!isEmptyArr(got.frz)) { fail('apply(): frz ' + JSON.stringify(got.frz) + ', expected [] (v2)', st, a); return false; }
    if (!isEmptyArr(got.wd)) { fail('apply(): wd ' + JSON.stringify(got.wd) + ', expected [] (v2)', st, a); return false; }
    // caps: compare case-insensitively (SPEC only says "as piece letters")
    if (got.caps.w.toUpperCase() !== exp.caps.w.toUpperCase() || got.caps.b.toUpperCase() !== exp.caps.b.toUpperCase()) {
      fail('apply(): caps ' + JSON.stringify(got.caps) + ', expected ' + JSON.stringify(exp.caps), st, a); return false;
    }
    if (got.end) { fail('apply(): end must stay null (only resignation sets it)', st, a); return false; }
    if (canon(got.opt) !== canon(exp.opt)) { fail('apply(): opt ' + JSON.stringify(got.opt) + ', expected ' + JSON.stringify(exp.opt), st, a); return false; }
    if (canon(got.chk) !== canon(exp.chk)) { fail('apply(): chk ' + JSON.stringify(got.chk) + ', expected ' + JSON.stringify(exp.chk), st, a); return false; }
    if (!got.last || aKey(got.last) !== aKey(a)) { fail('apply(): last should be the action that produced the state, got ' + JSON.stringify(got.last), st, a); return false; }
    return true;
  }

  // Explicit, table-driven invariants for one transition (written separately from refApply on purpose):
  // power, 50-move clock, captured pieces, piece count, and the exact board effect of Convert and Pierce.
  function checkTransition(st, a, got) {
    const s = st.turn, o = opp(s), pc = st.b[a.from], atomic = !!(st.opt && st.opt.atomic);
    const isEp = a.t === 'move' && typeOf(pc) === 'P' && FILE(a.from) !== FILE(a.to) && st.b[a.to] === '.';
    let capSq = -1;
    if (a.t === 'cannon') capSq = a.target;
    else if (a.t === 'move' || a.t === 'leap' || a.t === 'pierce') capSq = isEp ? a.to - (s === 'w' ? 8 : -8) : a.to;
    else if (a.t === 'step' || a.t === 'phase' || a.t === 'vault' || a.t === 'rampage') capSq = a.to;
    const isCap = capSq >= 0 && st.b[capSq] !== '.';
    // Atomic: a normal capture's blast, checked square by square on its own terms (the standard capture checks below don't
    // hold); a power's capture is checked like any other
    const boomed = atomic && isCap && a.t === 'move';
    if (atomic && isCap && !boomed) cv('Atomic: a power captures without a blast');
    if (boomed) {
      const gz = a.to, moved = true;
      check(typeOf(pc) !== 'K', 'Atomic: a king never captures', st, a);
      let lost = 0, around = 0, pawnStays = false;
      for (let x = 0; x < 64; x++) {
        // the board as the action left it before the blast: the mover off `from` (onto gz), the captured piece gone
        const was = x === capSq || (moved && x === a.from) ? '.' : x === gz && moved ? pc : st.b[x];
        const goes = x === gz || (cheb(x, gz) === 1 && was !== '.' && typeOf(was) !== 'P');
        if (goes && cheb(x, gz) === 1) around++;
        if (cheb(x, gz) === 1 && typeOf(was) === 'P') pawnStays = true;
        const want = goes ? '.' : x === capSq || (moved && x === a.from) ? '.' : st.b[x];
        if (!check(got.b[x] === want, 'Atomic: after the blast ' + sqName(x) + ' holds ' + got.b[x] + ', expected ' + want, st, a)) break;
        if (st.b[x] !== '.' && got.b[x] === '.' && x !== capSq) lost++;
      }
      check(pieces(got.b) === pieces(st.b) - 1 - lost, 'Atomic: the piece count drops by the captured piece and the blast\'s', st, a);
      const added = (got.caps.w.length - st.caps.w.length) + (got.caps.b.length - st.caps.b.length);
      const kings = (kingSq(st.b, 'w') >= 0 && kingSq(got.b, 'w') < 0 ? 1 : 0) + (kingSq(st.b, 'b') >= 0 && kingSq(got.b, 'b') < 0 ? 1 : 0);
      check(added === 1 + lost - kings && got.caps[s].startsWith(st.caps[s] + st.b[capSq]), 'Atomic: every piece taken joins the captures, the captured one first, kings never', st, a);
      check(kingSq(got.b, s) >= 0, 'Atomic: a blast never takes the mover\'s own king', st, a);
      cv('Atomic: a move sets off a blast');
      if (around > 0) cv('Atomic: a blast takes pieces around');
      if (pawnStays) cv('Atomic: a pawn stays beside a blast');
      if (isEp) cv('Atomic: an en passant blast');
      if (kingSq(got.b, o) < 0) cv('Atomic: a blast takes the other king');
      const homes = [0, 4, 7, 56, 60, 63];
      if (got.cs !== st.cs && !homes.includes(a.from) && !homes.includes(capSq)) cv('Atomic: a blast ends a castling right');
    }
    if (a.t === 'pierce') check(isCap, 'pierce always captures', st, a);
    if (a.t === 'convert') check(!isCap, 'convert is not a capture', st, a);
    const cost = a.t === 'move' ? 0 : COST[a.t];
    // power changes exactly by the rules: mover pays the cost, +1 for a capture, +1 for a normal move (+2 with
    // Power Surge), cap 10 (Pierce: +1 -3; Convert: -4, no bonus; Revive: full meter spent -> 0)
    const surge = !!(st.opt && st.opt.surge);
    check(got.pw[s] === Math.min(MAXP, st.pw[s] - cost + (isCap ? 1 : 0) + (a.t === 'move' ? (surge ? 2 : 1) : 0)),
      'power changes exactly by the rules (mover ' + st.pw[s] + ' -> ' + got.pw[s] + ' for ' + a.t + (isCap ? ' with capture' : '') + ')', st, a);
    if (a.t === 'revive') check(got.pw[s] === 0, 'revive empties the meter', st, a);
    check(got.pw[o] === st.pw[o], 'the side that did not move gains nothing', st, a);
    // Three-check: the mover's count grows by one exactly when the other king ends up attacked; the other count stays
    if (st.opt && st.opt.check3) {
      const was = st.chk || { w: 0, b: 0 }, gave = refChecked(got.b, o, atomic);
      check(got.chk && got.chk[s] === Math.min(3, was[s] + (gave ? 1 : 0)) && got.chk[o] === was[o],
        'chk ' + JSON.stringify(got.chk) + ' counts the check' + (gave ? '' : ' (none given)') + ' from ' + JSON.stringify(was), st, a);
      if (gave) cv('Three-check: ' + (a.t === 'move' ? 'a move' : 'a power') + ' gives check');
      if (gave && was[s] === 2) cv('Three-check: a third check');
    } else check(!('chk' in got), 'no chk without Three-check', st, a);
    // 50-move clock: reset by any capture, any pawn move (incl. Charge and Sidestep), Convert and Revive; otherwise +1
    const resets = isCap || a.t === 'charge' || a.t === 'sidestep' || a.t === 'convert' || a.t === 'revive' || (a.t === 'move' && typeOf(pc) === 'P');
    check(got.half === (resets ? 0 : st.half + 1), '50-move clock ' + (resets ? 'reset' : 'incremented') + ' (got ' + got.half + ')', st, a);
    check(got.ply === st.ply + 1 && got.turn === o, 'ply + 1 and turn switches', st, a);
    if (a.t === 'revive') {
      const L = s === 'w' ? a.piece : a.piece.toLowerCase(), i = st.caps[o].lastIndexOf(L);
      check(i >= 0 && got.caps[o] === st.caps[o].slice(0, i) + st.caps[o].slice(i + 1) && got.caps[s] === st.caps[s],
        'revive removes the last ' + L + ' from the opponent\'s caps and nothing else', st, a);
    } else if (!boomed) {
      check(got.caps[s].length === st.caps[s].length + (isCap ? 1 : 0) && got.caps[o] === st.caps[o], 'caps grows by one letter exactly on a capture', st, a);
    }
    if (isCap && !boomed) check(got.caps[s].slice(-1).toUpperCase() === typeOf(st.b[capSq]), 'caps records the captured piece', st, a);
    if (!boomed) check(pieces(got.b) === pieces(st.b) - (isCap ? 1 : 0) + (a.t === 'revive' ? 1 : 0), 'piece count drops by one exactly on a capture (+1 on revive)', st, a);
    const diff = [];
    for (let x = 0; x < 64; x++) if (got.b[x] !== st.b[x]) diff.push(x);
    if (a.t === 'revive') {
      check(typeOf(pc) === 'K' && colorOf(pc) === s && cheb(a.from, a.to) === 1 && st.b[a.to] === '.', 'revive: empty square next to the own king', st, a);
      check(diff.length === 1 && diff[0] === a.to && got.b[a.to] === (s === 'w' ? a.piece : a.piece.toLowerCase()) && 'NBRQ'.includes(a.piece),
        'revive places exactly the named N/B/R/Q on the target and changes nothing else', st, a);
      check(got.ep === -1, 'revive clears en passant', st, a);
    }
    if (a.t === 'convert') {
      check(cheb(a.from, a.target) === 1 && FILE(a.from) !== FILE(a.target) && RANK(a.from) !== RANK(a.target), 'convert target is diagonally adjacent', st, a);
      check(typeOf(pc) === 'B' && st.b[a.target] === (s === 'w' ? 'p' : 'P'), 'convert: own bishop on an enemy pawn', st, a);
      check(diff.length === 1 && diff[0] === a.target && got.b[a.target] === (s === 'w' ? 'P' : 'p'),
        'convert changes exactly the target square, enemy pawn -> own pawn (bishop stays)', st, a);
      check(got.cs === st.cs && got.ep === -1, 'convert keeps castling rights and clears en passant', st, a);
    }
    if (a.t === 'pierce') {
      const b1 = between(a.from, a.over), b2 = between(a.over, a.to), all = between(a.from, a.to);
      const lineOk = b1 && b2 && all && all.includes(a.over);
      check(lineOk && typeOf(pc) === 'Q', 'pierce: queen, screen and target on one queen line, screen between', st, a);
      if (lineOk) {
        check(b1.every(x => st.b[x] === '.') && b2.every(x => st.b[x] === '.') && st.b[a.over] !== '.',
          'pierce: only empty squares around exactly one screen', st, a);
      }
      check(colorOf(st.b[a.to]) === o && typeOf(st.b[a.to]) !== 'K', 'pierce target is an enemy non-king', st, a);
      check(a.cap === true, 'pierce.cap is true', st, a);
      if (!boomed) {
        check(got.b[a.to] === pc && got.b[a.from] === '.' && got.b[a.over] === st.b[a.over] && diff.length === 2,
          'pierce: queen lands on the target, screen untouched, nothing else changes', st, a);
      }
    }
    if (DRAFT_TYPES.includes(a.t)) {
      const T = 'PNBRQK'[DRAFT_TYPES.indexOf(a.t)];
      check(typeOf(pc) === T && colorOf(pc) === s && refDraft(st, s, T), a.t + ': moves a ' + T + ' of a side that drafted it', st, a);
      if (!boomed) check(diff.length === 2 && got.b[a.to] === pc && got.b[a.from] === '.', a.t + ': the piece moves from -> to, nothing else changes', st, a);
      check(st.b[a.to] === '.' || (colorOf(st.b[a.to]) === o && typeOf(st.b[a.to]) !== 'K'), a.t + ': lands on an empty square or an enemy non-king', st, a);
      check(got.ep === -1, a.t + ': no en passant square', st, a);
      if (a.t === 'sidestep') check(RANK(a.from) === RANK(a.to) && Math.abs(a.to - a.from) === 1 && !isCap, 'sidestep: one square sideways, no capture', st, a);
      if (a.t === 'step') check(cheb(a.from, a.to) === 1, 'step: one square', st, a);
      if (a.t === 'blink') {
        check(cheb(a.from, a.to) === 2 && !isCap, 'blink: distance exactly 2, no capture', st, a);
        check((s === 'w' ? got.cs.replace(/[kq]/g, '') : got.cs.replace(/[KQ]/g, '')) === '', 'blink: no castling right left for the king\'s side', st, a);
      }
      if (a.t === 'vault') {
        check(between(a.from, a.to) && between(a.from, a.to).length === 1 && between(a.from, a.to)[0] === a.over &&
          (FILE(a.from) === FILE(a.to) || RANK(a.from) === RANK(a.to)) && st.b[a.over] !== '.' &&
          (boomed || got.b[a.over] === st.b[a.over]),
        'vault: over the touching piece on a rank or file to the square just beyond, which stays as it was', st, a);
      }
      if (a.t === 'phase') {
        const bt = between(a.from, a.to);
        check(bt && FILE(a.from) !== FILE(a.to) && RANK(a.from) !== RANK(a.to) && bt.some(x => st.b[x] !== '.'), 'phase: along a diagonal past at least one piece', st, a);
      }
      if (a.t === 'rampage') {
        const b1 = between(a.from, a.mid), cleared = st.b.slice(0, a.from) + '.' + st.b.slice(a.from + 1), b2 = between(a.mid, a.to);
        check(st.b[a.mid] === '.' && b1 && b1.every(x => st.b[x] === '.') && b2 && b2.every(x => cleared[x] === '.') && a.to !== a.from,
          'rampage: two clear queen moves through an empty middle square, not back to the start', st, a);
        const bt = between(a.from, a.to);
        check(!(bt && bt.every(x => st.b[x] === '.')), 'rampage: never a square one queen move reaches', st, a);
      }
    }
  }

  function checkActions(st, rng) {
    const snapshot = JSON.stringify(st);
    const acts = api.legalActions(st);
    const ref = refLegal(st);
    stats.maxActions = Math.max(stats.maxActions, acts.length);
    // 1. identical legal action sets
    const eKeys = new Map(acts.map(a => [aKey(a), a])), rKeys = new Map(ref.map(a => [aKey(a), a]));
    check(eKeys.size === acts.length, 'legalActions has no duplicates', st);
    for (const [k, a] of eKeys) if (!rKeys.has(k)) fail('engine offers an action the SPEC forbids: ' + k, st, a);
    for (const [k, a] of rKeys) if (!eKeys.has(k)) fail('engine is missing a SPEC-legal action: ' + k, st, a);
    checks++;
    // 2. per-action invariants + apply() against the reference
    for (const a of acts) {
      stats.actionsChecked++;
      check(ACTION_TYPES.includes(a.t), 'action type is one of ' + ACTION_TYPES.join('/') + ' (no ward/freeze in v2)', st, a);
      const tgt = a.to !== undefined ? a.to : a.target;
      check(st.b[tgt] !== 'K' && st.b[tgt] !== 'k', 'action never captures or targets a king', st, a);
      if (st.opt && st.opt.atomic && a.cap) check(typeOf(st.b[a.from]) !== 'K', 'Atomic: a king never captures', st, a);
      if (a.t !== 'move') check(st.pw[st.turn] >= COST[a.t], 'power used only when affordable', st, a);
      // flags in the action object
      if (a.t === 'move') {
        const isCap = st.b[a.to] !== '.' || (typeOf(st.b[a.from]) === 'P' && FILE(a.from) !== FILE(a.to));
        check(!!a.cap === isCap, 'move.cap flag correct', st, a);
        const isEp = typeOf(st.b[a.from]) === 'P' && FILE(a.from) !== FILE(a.to) && st.b[a.to] === '.';
        check(!!a.ep === isEp, 'move.ep flag correct', st, a);
        const isCastle = typeOf(st.b[a.from]) === 'K' && Math.abs(a.to - a.from) === 2;
        check(!!a.castle === isCastle && (!isCastle || a.castle === (a.to > a.from ? 'K' : 'Q')), 'move.castle flag correct', st, a);
      }
      if (a.t === 'leap' || a.t === 'step' || a.t === 'phase' || a.t === 'vault' || a.t === 'rampage') {
        check(a.cap === (st.b[a.to] !== '.' ? true : undefined), a.t + '.cap flag correct', st, a);
      }
      if (a.t === 'sidestep' || a.t === 'blink') check(!('cap' in a), a.t + ' has no cap flag', st, a);
      if (a.t === 'pierce') check(a.cap === true, 'pierce.cap flag is true', st, a);
      if (a.t === 'convert') check(!a.cap, 'convert has no cap flag', st, a);
      if (a.t === 'revive') check(a.piece === refRevivePiece(st), 'revive.piece is the position\'s random pick', st, a);
      let got;
      try { got = api.apply(st, a); } catch (e) { fail('apply threw: ' + e.message, st, a); continue; }
      const exp = refApply(st, a).st;
      compareStates(got, exp, st, a);
      checkTransition(st, a, got);
      check(api.isLegal(st, a), 'isLegal agrees with legalActions', st, a);
    }
    // 2b. pseudo-legal powers that the reference rejects must be rejected by isLegal too (own king left in check)
    let rejRampage = 0;
    for (const a of refPseudo(st)) {
      if (rKeys.has(aKey(a))) continue;
      if (a.t === 'blink') cv('blink into check rejected');
      if (st.opt && st.opt.atomic && kingSq(refApply(st, a).st.b, st.turn) < 0) {
        cv('Atomic: a capture that would blow up its own king rejected');
        check(!api.isLegal(st, a), 'isLegal rejects a capture whose blast takes the own king', st, a);
      }
      if (a.t === 'convert' || a.t === 'pierce' || a.t === 'revive' || a.t === 'blink' || a.t === 'step' || a.t === 'phase' ||
        a.t === 'vault' || a.t === 'sidestep' || (a.t === 'rampage' && rejRampage++ < 3)) {
        cv(a.t + ' rejected: own king would be in check');
        check(!api.isLegal(st, a), 'isLegal rejects a ' + a.t + ' that leaves the own king in check', st, a);
      }
    }
    // a Vault's `over` and a Rampage's `mid` follow from the board: isLegal accepts them left out, rejects wrong ones
    for (const a of acts) {
      if (a.t !== 'vault' && a.t !== 'rampage') continue;
      const k = a.t === 'vault' ? 'over' : 'mid', bare = Object.assign({}, a);
      delete bare[k];
      check(api.isLegal(st, bare), 'isLegal accepts a ' + a.t + ' without ' + k, st, a);
      check(!api.isLegal(st, Object.assign({}, a, { [k]: (a[k] + 1) & 63 })), 'isLegal rejects a ' + a.t + ' with another ' + k, st, a);
      check(aKey(api.apply(st, bare).last) === aKey(a), 'apply() of a ' + a.t + ' without ' + k + ' records it with the board\'s ' + k, st, a);
      break;
    }
    // 3. notation never throws; suffixes consistent (sample)
    const sample = acts.length <= 12 ? acts : Array.from({ length: 12 }, () => acts[Math.floor(rng() * acts.length)]);
    for (const a of acts) if ((a.t === 'convert' || a.t === 'pierce' || a.t === 'revive') && !sample.includes(a)) sample.push(a);
    const draftSeen = {};
    for (const a of acts) {
      if (DRAFT_TYPES.includes(a.t) && !sample.includes(a) && (draftSeen[a.t + (a.cap ? 'x' : '')] = (draftSeen[a.t + (a.cap ? 'x' : '')] || 0) + 1) <= 3) sample.push(a);
    }
    const s = st.turn;
    for (const a of sample) {
      let txt;
      try { txt = api.notation(st, a); } catch (e) { fail('notation threw: ' + e.message, st, a); continue; }
      check(typeof txt === 'string' && txt.length > 0, 'notation is a non-empty string', st, a);
      const after = api.apply(st, a), s2 = api.status(after);
      if (s2.reason === 'checkmate') check(/#$/.test(txt), 'notation ends with # on mate: ' + txt, st, a);
      else if (s2.check) check(/\+$/.test(txt), 'notation ends with + on check: ' + txt, st, a);
      else check(!/[+#]$/.test(txt), 'notation has no +/# without check: ' + txt, st, a);
      const prefix = { charge: 'Charge ', leap: 'Leap N', convert: 'Convert B', cannon: 'Cannon R', pierce: 'Pierce Q', revive: 'Revive K',
        sidestep: 'Sidestep ', step: 'Step N', phase: 'Phase B', vault: 'Vault R', rampage: 'Rampage Q', blink: 'Blink K' }[a.t];
      if (DRAFT_TYPES.includes(a.t)) {
        const sep = st.b[a.to] !== '.' ? '×' : '–';
        const want = a.t === 'sidestep' ? 'Sidestep ' + sqName(a.from) + '–' + sqName(a.to)
          : a.t === 'rampage' ? 'Rampage Q' + sqName(a.from) + '–' + sqName(a.mid) + sep + sqName(a.to)
            : prefix + sqName(a.from) + sep + sqName(a.to);
        check(txt === want + (s2.reason === 'checkmate' ? '#' : s2.check ? '+' : ''), a.t + ' notation "' + want + '": ' + txt, st, a);
        if (s2.check) cv(a.t + ' giving check');
        if (s2.reason === 'checkmate') cv(a.t + ' giving mate');
      }
      if (a.t === 'revive') {
        check(new RegExp('^Revive K' + sqName(a.from) + '→' + refRevivePiece(st) + sqName(a.to) + '[+#]?$').test(txt), 'revive notation "Revive Ke1→Nd2": ' + txt, st, a);
        // the action's piece field is ignored: notation recomputes it
        const other = 'NBRQ'.split('').find(x => x !== a.piece);
        check(api.notation(st, Object.assign({}, a, { piece: other })) === txt, 'revive notation ignores the action\'s piece field', st, a);
        if (s2.check) cv('revive giving check');
      }
      if (prefix) check(txt.indexOf(prefix) === 0, 'power notation prefix ' + prefix + ': ' + txt, st, a);
      if (a.t === 'convert') check(new RegExp('^Convert B' + sqName(a.from) + '→' + sqName(a.target) + '[+#]?$').test(txt), 'convert notation "Convert Bc4→d5": ' + txt, st, a);
      if (a.t === 'pierce') check(new RegExp('^Pierce Q' + sqName(a.from) + '×' + sqName(a.to) + '[+#]?$').test(txt), 'pierce notation "Pierce Qd1×d7": ' + txt, st, a);
    }
    // 4. actionsFrom agrees
    if (acts.length) {
      const sq = acts[Math.floor(rng() * acts.length)].from;
      const af = api.actionsFrom(st, sq);
      check(af.length === acts.filter(a => a.from === sq).length, 'actionsFrom agrees with legalActions', st);
    }
    // coverage of the tricky situations (so a PASS means they were actually exercised)
    const o = opp(s), ks = kingSq(st.b, s), atomic = !!(st.opt && st.opt.atomic);
    const inChkNow = refChecked(st.b, s, atomic);
    if (atomic && ks >= 0 && kingSq(st.b, o) >= 0 && cheb(ks, kingSq(st.b, o)) === 1) {
      cv('Atomic: the kings touch');
      if (refAttacked(st.b, ks, o)) cv('Atomic: a king stands attacked beside the other king');
    }
    const startR = s === 'w' ? 1 : 6, seventhR = s === 'w' ? 6 : 1;
    if (acts.some(a => a.ep)) cv('en passant available');
    if (st.last && st.last.t === 'charge' && acts.some(a => a.ep)) cv('en passant of a charged pawn available');
    if (acts.some(a => a.castle)) cv('castling available');
    if (acts.some(a => a.t === 'charge' && a.promo)) cv('charge promotion available');
    if (acts.some(a => a.t === 'leap' && a.cap)) cv('leap capture available');
    if (acts.some(a => a.t === 'cannon')) cv('cannon shot available');
    if (acts.some(a => a.t === 'revive')) {
      cv('revive available');
      if (s === 'b') cv('black revive available');
      if (new Set(refRevivePool(st)).size > 1) cv('revive from a multi-type pool');
      if (inChkNow) cv('revive blocks a check');
    }
    for (const a of acts) {
      if (a.t === 'convert') {
        cv('convert available');
        if (RANK(a.target) === startR) cv('convert onto own 2nd rank (double step next)');
        if (RANK(a.target) === seventhR) cv('convert onto own 7th rank (promotes next)');
        if (inChkNow) cv('convert legal while in check');
        if (inChkNow && jumps(a.target, DIAG).includes(ks) && RANK(ks) === RANK(a.target) + (s === 'w' ? -1 : 1)) cv('convert of the checking pawn');
      }
      if (a.t === 'pierce') {
        cv('pierce available');
        const scr = st.b[a.over];
        if (typeOf(scr) === 'K') cv('pierce over own king');
        else if (colorOf(scr) === s) cv('pierce over a friendly piece');
        else cv('pierce over an enemy piece');
        if (between(a.from, a.over).length && between(a.over, a.to).length) cv('pierce with gaps on both sides of the screen');
        if (!between(a.from, a.over).length && !between(a.over, a.to).length) cv('pierce with adjacent screen and target');
        if (inChkNow) cv('pierce legal while in check');
      }
    }
    if (inChkNow && acts.length && acts.every(a => a.t !== 'move')) cv('in check and only powers answer it');
    for (const a of acts) {
      if (!DRAFT_TYPES.includes(a.t)) continue;
      cv(a.t + (a.cap ? ' capture' : '') + ' available');
      if (inChkNow) cv(a.t + ' legal while in check');
      if (a.t === 'vault' && typeOf(st.b[a.over]) === 'K') cv('vault over a king');
      if (a.t === 'vault' && colorOf(st.b[a.over]) === s) cv('vault over a friendly piece');
      if (a.t === 'phase' && between(a.from, a.to).filter(x => st.b[x] !== '.').length >= 2) cv('phase past several pieces');
      if (a.t === 'phase' && between(a.from, a.to).some(x => typeOf(st.b[x]) === 'K')) cv('phase past a king');
      if (a.t === 'phase' && between(a.from, a.to).some(x => colorOf(st.b[x]) === s)) cv('phase past a friendly piece');
      if (a.t === 'blink' && /[KQ]/.test(s === 'w' ? st.cs.replace(/[kq]/g, '') : st.cs.replace(/[KQ]/g, '').toUpperCase())) cv('blink with castling rights');
    }
    if (inChkNow && st.pw[s] >= COST.revive && refRevivePool(st).length) cv('in check with a revive pool and full meter');
    // 5. status agrees with the reference
    const stt = api.status(st);
    const rs = refStatus(st, ref);
    check(stt.check === rs.check, 'status.check agrees with reference attack test', st);
    check(api.inCheck(st) === rs.check, 'inCheck agrees with reference attack test', st);
    check(api.inCheck(st, o) === refChecked(st.b, o, atomic), 'inCheck(other side) agrees', st);
    check(stt.over === rs.over && stt.reason === rs.reason && stt.result === rs.result,
      'status ' + JSON.stringify({ over: stt.over, result: stt.result, reason: stt.reason }) + ', expected ' + JSON.stringify({ over: rs.over, result: rs.result, reason: rs.reason }), st);
    if (rs.reason === 'stalemate') cv('stalemate (win for the side that delivered it)');
    if (rs.reason === 'checkmate') cv('checkmate');
    if (rs.reason === 'hill') cv('a king on the hill');
    if (st.opt && st.opt.hill && !rs.over && refInsufficient(st.b)) cv('bare kings play on with the hill');
    if (st.opt && st.opt.hill && !rs.over) {
      for (const a of acts) {
        if (!HILL_SQ.includes(a.to) || typeOf(st.b[a.from]) !== 'K') continue;
        cv('a king can reach the hill' + (a.t === 'blink' ? ' by Blink' : a.cap ? ' by a capture' : ''));
        if (!a.cap && refAttacked(st.b, kingSq(st.b, s), opp(s))) cv('a king in check escapes onto the hill');
      }
    }
    // none of legalActions / apply / isLegal / notation / actionsFrom / status / inCheck may mutate the input state
    check(JSON.stringify(st) === snapshot, 'API calls left the input state unchanged', st);
    return acts;
  }

  const t0 = Date.now();
  const rng = makeRng(SEED);
  // after the standard games, draft games: random sets for both sides (at least one draft power each), some with Surge
  // and Shuffle; a draft set of the form 'ABBAAB'
  const DRAFT_GAMES = +(process.argv[4] || 160);
  const drng = makeRng(SEED * 31 + 7);
  const randomSet = () => {
    for (;;) { let x = ''; for (let i = 0; i < 6; i++) x += drng() < 0.5 ? 'B' : 'A'; if (x.includes('B')) return x; }
  };
  // then King of the hill games, from a generator of their own (so the games before them stay as they were): half of them
  // with draft sets (each draft power for a side half the time, so Blink comes often), some with Surge and Shuffle
  const HILL_GAMES = +(process.argv[5] || 80);
  const hrng = makeRng(SEED * 53 + 11);
  const hillSet = () => { let x = ''; for (let i = 0; i < 6; i++) x += hrng() < 0.5 ? 'B' : 'A'; return x; };
  // then Three-check games, from a generator of their own too: some with draft sets, Surge, Shuffle or the hill
  const CHECK3_GAMES = +(process.argv[6] || 80);
  const crng = makeRng(SEED * 97 + 17);
  const checkSet = () => { let x = ''; for (let i = 0; i < 6; i++) x += crng() < 0.5 ? 'B' : 'A'; return x; };
  // last, Atomic games, from a generator of their own too: some with draft sets, Surge, Shuffle, the hill or Three-check
  const ATOMIC_GAMES = +(process.argv[7] || 80);
  const arng = makeRng(SEED * 61 + 23);
  const atomSet = () => { let x = ''; for (let i = 0; i < 6; i++) x += arng() < 0.5 ? 'B' : 'A'; return x; };
  for (let g = 0; g < GAMES + DRAFT_GAMES + HILL_GAMES + CHECK3_GAMES + ATOMIC_GAMES; g++) {
    stats.games++;
    let st = api.newGame();
    if (g >= GAMES + DRAFT_GAMES + HILL_GAMES + CHECK3_GAMES) {
      st = api.newGame({ atomic: true, pw: arng() < 0.4 ? { w: atomSet(), b: atomSet() } : null, surge: arng() < 0.3, shuffle: arng() < 0.3,
        hill: arng() < 0.2, check3: arng() < 0.2, seed: g });
      stats.atomicGames = (stats.atomicGames || 0) + 1;
    } else if (g >= GAMES + DRAFT_GAMES + HILL_GAMES) {
      st = api.newGame({ check3: true, pw: crng() < 0.4 ? { w: checkSet(), b: checkSet() } : null, surge: crng() < 0.3, shuffle: crng() < 0.3,
        hill: crng() < 0.25, seed: g });
      stats.check3Games = (stats.check3Games || 0) + 1;
    } else if (g >= GAMES + DRAFT_GAMES) {
      st = api.newGame({ hill: true, pw: hrng() < 0.5 ? { w: hillSet(), b: hillSet() } : null, surge: hrng() < 0.3, shuffle: hrng() < 0.3, seed: g });
      stats.hillGames = (stats.hillGames || 0) + 1;
    } else if (g >= GAMES) {
      st = api.newGame({ pw: { w: randomSet(), b: randomSet() }, surge: drng() < 0.3, shuffle: drng() < 0.3, seed: g });
      stats.draftGames = (stats.draftGames || 0) + 1;
    }
    // a third of the games start with full power for both sides to exercise every power early
    if (g % 3 === 1) st.pw = { w: 10, b: 10 };
    // some games fill the meters again later so that Revive (which needs captured pieces) gets played
    const refill = g % 5 === 2;
    const style = g % 4;   // 0: uniform random, 1: power-biased random, 2: random vs Easy bot, 3: Easy vs Easy with random sprinkles
    let ended = 'limit';
    for (let ply = 0; ply < MAX_PLIES; ply++) {
      if (refill && ply > 0 && ply % 20 === 0) { st = JSON.parse(JSON.stringify(st)); st.pw = { w: 10, b: 10 }; }
      checkState(st);
      const acts = checkActions(st, rng);
      // deeper checks of the engine's internal make/unmake chain (used by perft and the search)
      if (ply % 9 === 4) {
        const e2 = api.perft(st, 2), r2 = refPerft(st, 2);
        check(e2 === r2, 'perft(2) with powers = ' + e2 + ', reference ' + r2, st);
        stats.perft++;
      }
      if (ply % 37 === 20) {
        const e3 = api.perft(st, 3);
        let sum = 0;
        for (const a of acts) sum += api.perft(api.apply(st, a), 2);
        check(e3 === sum, 'perft(3) = ' + e3 + ' but the sum over apply()+perft(2) = ' + sum, st);
        stats.perft++;
      }
      const stt = api.status(st);
      if (stt.over) { ended = stt.reason; break; }
      if (!acts.length) { ended = 'no actions but not over'; break; }
      let a;
      const useBot = (style === 2 && st.turn === 'b') || (style === 3 && rng() < 0.8);
      if (useBot) {
        a = api.bestAction(st, { depth: 1, timeMs: 300, noise: 150, seed: g * 1000 + ply });
        check(a && acts.some(x => aKey(x) === aKey(a)), 'bestAction (Easy) returned a legal action', st, a);
        if (!a || !acts.some(x => aKey(x) === aKey(a))) a = acts[0];
      } else {
        // pick an action TYPE uniformly first (so rare powers such as Convert, Pierce, Cannon and Swap get exercised),
        // then an action of that type; style 0 sometimes picks uniformly over all actions instead
        let pool = acts;
        if (style === 1 || rng() < 0.6) {
          const types = [...new Set(acts.map(x => x.t))];
          const ty = types[Math.floor(rng() * types.length)];
          pool = acts.filter(x => x.t === ty);
        }
        a = pool[Math.floor(rng() * pool.length)];
      }
      if (!useBot && acts.some(x => x.t === 'revive') && rng() < 0.5) a = acts.filter(x => x.t === 'revive')[0];
      stats.chosen[a.t] = (stats.chosen[a.t] || 0) + 1;
      st = api.apply(st, a);
      stats.plies++;
    }
    stats.results[ended] = (stats.results[ended] || 0) + 1;
    if (failMsgs.length >= 25) break;
  }

  /* ---------------- Phase 2: random (non-game) positions ----------------
   * Random material anywhere on the board, random power, and random but consistent castling rights and en
   * passant square. Some positions get a seeded Convert set-up (an enemy pawn diagonally next to a bishop of the
   * side to move, often on that side's 2nd or 7th rank) or a Pierce set-up (queen, screen, target on one line).
   * This reaches corners that self-play from the start rarely does: pierces over the own king, converts of a
   * checking pawn, pawns one step from promotion with Charge, stalemates, etc. */
  const RP = +(process.env.RANDOM_POSITIONS || 4000);
  let rpDone = 0;
  const rpCov = {};
  const rcv = k => { rpCov[k] = (rpCov[k] || 0) + 1; };
  function randomPosition(r) {
    const pick = arr => arr[Math.floor(r() * arr.length)];
    for (let tries = 0; tries < 200; tries++) {
      const b = new Array(64).fill('.');
      const wk = Math.floor(r() * 64);
      let bk;
      do { bk = Math.floor(r() * 64); } while (cheb(wk, bk) < 2);
      b[wk] = 'K'; b[bk] = 'k';
      const bag = 'PPPPPPNNBBRRQQ';
      const turn = r() < 0.5 ? 'w' : 'b', o = opp(turn);
      const put = (sq, side, T) => { b[sq] = side === 'w' ? T : T.toLowerCase(); };
      const pawnOk = sq => RANK(sq) !== 0 && RANK(sq) !== 7;
      for (const side of ['w', 'b']) {
        const n = Math.floor(r() * 11);
        for (let i = 0; i < n; i++) {
          const T = bag[Math.floor(r() * bag.length)];
          let sq, guard = 0;
          do { sq = Math.floor(r() * 64); guard++; } while ((b[sq] !== '.' || (T === 'P' && !pawnOk(sq))) && guard < 100);
          if (b[sq] !== '.') continue;
          put(sq, side, T);
        }
      }
      // Convert set-up: bishop of the side to move with an enemy pawn diagonally adjacent
      if (r() < 0.3) {
        const empt = [];
        for (let x = 0; x < 64; x++) if (b[x] === '.') empt.push(x);
        if (empt.length) {
          const bs = pick(empt);
          put(bs, turn, 'B');
          const cand = jumps(bs, DIAG).filter(x => b[x] === '.' && pawnOk(x));
          // prefer the mover's own 2nd / 7th rank so converted pawns double-step / promote next
          const special = cand.filter(x => RANK(x) === 1 || RANK(x) === 6);
          const ps = special.length && r() < 0.5 ? pick(special) : cand.length ? pick(cand) : -1;
          if (ps >= 0) put(ps, o, 'P');
        }
      }
      // Pierce set-up: queen of the side to move, gap, screen (any colour), gap, enemy non-king target
      if (r() < 0.3) {
        const empt = [];
        for (let x = 0; x < 64; x++) if (b[x] === '.') empt.push(x);
        if (empt.length) {
          const qs = pick(empt);
          put(qs, turn, 'Q');
          const [df, dr] = pick(ORTH.concat(DIAG));
          const line = ray(qs, df, dr).filter(x => b[x] === '.');
          if (line.length >= 2) {
            const i = Math.floor(r() * (line.length - 1)), j = i + 1 + Math.floor(r() * (line.length - 1 - i));
            const scrSide = r() < 0.5 ? turn : o, scrT = pick('PNBRQ'.split(''));
            if (scrT !== 'P' || pawnOk(line[i])) put(line[i], scrSide, scrT);
            const tT = pick('PNBRQ'.split(''));
            if (tT !== 'P' || pawnOk(line[j])) put(line[j], o, tT);
          }
        }
      }
      const st = { b: b.join(''), turn, pw: { w: Math.floor(r() * 11), b: Math.floor(r() * 11) }, cs: '', ep: -1, frz: [], wd: [],
        half: r() < 0.1 ? 100 : Math.floor(r() * 100), ply: 40 + Math.floor(r() * 40) * 2 + (turn === 'b' ? 1 : 0), caps: { w: '', b: '' }, last: null, end: null };
      // seeded set-ups are pointless without the power to use them
      if (r() < 0.5) st.pw[turn] = Math.max(st.pw[turn], 4);
      if (r() < 0.35) st.pw[turn] = MAXP;
      // captured pieces: mixed N/B/R/Q and pawns, sometimes empty, sometimes with wrong-case noise
      const capsFor = (taker) => {
        if (r() < 0.2) return '';
        const victim = opp(taker);
        let c = '';
        const n = 1 + Math.floor(r() * 6);
        for (let i = 0; i < n; i++) {
          const T = pick('PPNBRQ'.split(''));
          const wrong = r() < 0.1;
          c += (victim === 'w') !== wrong ? T : T.toLowerCase();
        }
        return c;
      };
      st.caps = { w: capsFor('w'), b: capsFor('b') };
      // castling rights only where king and rook are home
      let cs = '';
      if (b[4] === 'K' && b[7] === 'R' && r() < 0.7) cs += 'K';
      if (b[4] === 'K' && b[0] === 'R' && r() < 0.7) cs += 'Q';
      if (b[60] === 'k' && b[63] === 'r' && r() < 0.7) cs += 'k';
      if (b[60] === 'k' && b[56] === 'r' && r() < 0.7) cs += 'q';
      st.cs = cs;
      // en passant: the other side's pawn that could just have advanced two squares (normal or Charge)
      const epc = [];
      for (let x = 0; x < 64; x++) {
        if (turn === 'w' && b[x] === 'p' && RANK(x) >= 1 && RANK(x) <= 4 && b[x + 8] === '.' && b[x + 16] === '.') epc.push(x + 8);
        if (turn === 'b' && b[x] === 'P' && RANK(x) >= 3 && RANK(x) <= 6 && b[x - 8] === '.' && b[x - 16] === '.') epc.push(x - 8);
      }
      if (epc.length && r() < 0.6) st.ep = epc[Math.floor(r() * epc.length)];
      // the side that just acted must not be in check
      if (refAttacked(st.b, kingSq(st.b, o), turn)) continue;
      return st;
    }
    return null;
  }
  {
      const r2 = makeRng(SEED * 7919 + 13), r3 = makeRng(SEED * 104729 + 5), r4 = makeRng(SEED * 7 + 3), r5 = makeRng(SEED * 13 + 29);
      const r6 = makeRng(SEED * 17 + 31);
    const tp = Date.now();
    for (let i = 0; i < RP && failMsgs.length < 25; i++) {
      const st = randomPosition(r2);
      if (!st) continue;
      // half of the positions get random draft sets for both sides
      if (r3() < 0.5) {
        const set = () => { let x = ''; for (let k = 0; k < 6; k++) x += r3() < 0.5 ? 'B' : 'A'; return x.includes('B') ? x : 'BBBBBB'; };
        st.opt = { surge: false, shuffle: false, clock: null, pw: { w: set(), b: set() } };
        rcv('draft sets');
      }
      // a third of them are King of the hill positions (a king may already stand on the hill)
      if (r4() < 0.33) {
        st.opt = Object.assign(st.opt || { surge: false, shuffle: false, clock: null }, { hill: true });
        rcv('hill');
        if (HILL_SQ.includes(kingSq(st.b, 'w')) || HILL_SQ.includes(kingSq(st.b, 'b'))) rcv('a king on the hill');
        else if (refLegal(st).some(a => HILL_SQ.includes(a.to) && typeOf(st.b[a.from]) === 'K')) rcv('a king can reach the hill');
      }
      // and a third of them are Three-check positions with random counts (a side may have its three already, never both)
      if (r5() < 0.33) {
        st.opt = Object.assign(st.opt || { surge: false, shuffle: false, clock: null }, { check3: true });
        const count = () => [0, 1, 2, 2, 3][Math.floor(r5() * 5)];
        st.chk = { w: count(), b: count() };
        if (st.chk.w === 3 && st.chk.b === 3) st.chk.b = 2;
        rcv(st.chk.w === 3 || st.chk.b === 3 ? 'Three-check: three checks given' : 'Three-check');
      }
      // and a third of them are Atomic positions, some with the side to move's king put beside the other one (touching
      // kings are never in check; a king moved off its home square takes its side's castling rights)
      if (r6() < 0.33) {
        st.opt = Object.assign(st.opt || { surge: false, shuffle: false, clock: null }, { atomic: true });
        rcv('Atomic');
        if (r6() < 0.4) {
          const k = kingSq(st.b, st.turn), near = jumps(kingSq(st.b, opp(st.turn)), KINGD).filter((x) => st.b[x] === '.' && x !== st.ep);
          if (near.length) {
            const to = near[Math.floor(r6() * near.length)], b = st.b.split('');
            b[to] = b[k]; b[k] = '.';
            st.b = b.join('');
            st.cs = st.cs.replace(st.turn === 'w' ? /[KQ]/g : /[kq]/g, '');
            rcv('Atomic: the kings touch');
          }
        }
      }
      rpDone++;
      const ks = kingSq(st.b, st.turn);
      if (refAttacked(st.b, ks, opp(st.turn))) rcv('side to move in check');
      checkState(st);
      const acts = checkActions(st, r2);
      if (acts.length === 0) rcv(refAttacked(st.b, ks, opp(st.turn)) ? 'checkmate' : 'stalemate');
      if (acts.some(a => a.t === 'convert')) rcv('convert available');
      if (acts.some(a => a.t === 'pierce')) rcv('pierce available');
      if (acts.some(a => a.t === 'revive')) rcv('revive available');
      for (const t of DRAFT_TYPES) if (acts.some(a => a.t === t)) rcv(t + ' available');
      if (st.pw[st.turn] === MAXP && refRevivePool(st).length && refAttacked(st.b, ks, opp(st.turn))) rcv('in check with revive pool');
      if (i % 4 === 0) {
        const e2 = api.perft(st, 2), rr = refPerft(st, 2);
        check(e2 === rr, 'random position perft(2) = ' + e2 + ', reference ' + rr, st);
      }
      // a bot move from a random position must be legal
      if (i % 10 === 0 && acts.length) {
        const a = PowerChess().bestAction(st, { depth: 2, timeMs: 200, noise: 0 });
        check(a && acts.some(x => aKey(x) === aKey(a)), 'bestAction (depth 2) legal from a random position', st, a);
      }
    }
    console.log('random positions: ' + rpDone + ' checked in ' + ((Date.now() - tp) / 1000).toFixed(1) + 's; coverage ' + JSON.stringify(rpCov));
  }

  // resignation behaviour
  guard('resignation', () => {
    const st = api.newGame();
    check(isEmptyArr(st.frz) && isEmptyArr(st.wd), 'newGame has frz [] and wd []', st);
    const r = api.resign(st, 'w');
    check(r.end && r.end.result === '0-1' && r.ply === 1 && r.b === st.b, 'resign sets end, ply+1, board unchanged', r);
    check(api.legalActions(r).length === 0 && api.status(r).over && api.status(r).reason === 'resign', 'resigned game is over', r);
    check(api.bestAction(r, { depth: 1 }) === null, 'bestAction on resigned game is null', r);
    check(JSON.stringify(api.decode(api.encode(r))) === JSON.stringify(r), 'resigned state round-trips', r);
  });

  // Revive must actually have been exercised
  for (const k of ['revive available', 'black revive available', 'revive from a multi-type pool', 'revive blocks a check',
    'revive giving check', 'in check with a revive pool and full meter']) check(stats.cov[k] > 0, 'coverage: ' + k + ' was never reached');
  check(stats.chosen.revive > 0, 'coverage: no revive was ever played in a game');
  check(rpCov['revive available'] > 0, 'coverage: no random position with a revive');
  // and every draft power, in its corners
  for (const k of ['sidestep available', 'step available', 'step capture available', 'phase available', 'phase capture available',
    'vault available', 'vault capture available', 'rampage available', 'rampage capture available', 'blink available',
    'vault over a king', 'vault over a friendly piece', 'phase past several pieces', 'phase past a king', 'phase past a friendly piece',
    'blink with castling rights', 'blink legal while in check', 'blink into check rejected',
    'step giving check', 'phase giving check', 'vault giving check', 'rampage giving check', 'sidestep giving check']) {
    check(stats.cov[k] > 0, 'coverage: ' + k + ' was never reached');
  }
  for (const t of DRAFT_TYPES) {
    check(stats.chosen[t] > 0, 'coverage: no ' + t + ' was ever played in a game');
    check(rpCov[t + ' available'] > 0, 'coverage: no random position with a ' + t);
  }
  // Three-check: checks by moves and by powers, third checks, and games won by them
  check(stats.results.checks > 0, 'coverage: no game ended on a third check');
  for (const k of ['Three-check: a move gives check', 'Three-check: a power gives check', 'Three-check: a third check']) {
    check(stats.cov[k] > 0, 'coverage: ' + k + ' was never reached');
  }
  check(rpCov['Three-check'] > 0 && rpCov['Three-check: three checks given'] > 0, 'coverage: no random Three-check positions');
  // Atomic: blasts from moves and powers, what they take, kings blown up, captures refused for the own king, touching kings
  check(stats.results.explosion > 0, 'coverage: no game ended with a king blown up');
  for (const k of ['Atomic: a move sets off a blast', 'Atomic: a power captures without a blast', 'Atomic: a blast takes pieces around',
    'Atomic: a pawn stays beside a blast', 'Atomic: a blast takes the other king', 'Atomic: a capture that would blow up its own king rejected',
    'Atomic: the kings touch', 'Atomic: a king stands attacked beside the other king', 'Atomic: an en passant blast',
    'Atomic: a blast ends a castling right']) {
    check(stats.cov[k] > 0, 'coverage: ' + k + ' was never reached');
  }
  check(rpCov['Atomic'] > 0 && rpCov['Atomic: the kings touch'] > 0, 'coverage: no random Atomic positions');
  // and King of the hill, in its corners
  check(stats.results.hill > 0, 'coverage: no game ended on the hill');
  for (const k of ['a king on the hill', 'a king can reach the hill', 'a king can reach the hill by a capture', 'a king can reach the hill by Blink',
    'a king in check escapes onto the hill', 'bare kings play on with the hill']) check(stats.cov[k] > 0, 'coverage: ' + k + ' was never reached');
  check(rpCov['a king on the hill'] > 0 && rpCov['a king can reach the hill'] > 0, 'coverage: no random hill position with a king on or next to the hill');

  // COST table and power list (v3, and the draft powers of v4)
  guard('COST', () => {
    check(canon(api.COST) === canon(COST) && api.MAXP === MAXP, 'api.COST / MAXP match the SPEC: ' + JSON.stringify(api.COST));
    const pw = (api.POWERS || []).map(p => p.t + ':' + p.piece + ':' + p.cost + ':' + p.std).join(',');
    const want = [['charge', 'P'], ['leap', 'N'], ['convert', 'B'], ['cannon', 'R'], ['pierce', 'Q'], ['revive', 'K'],
      ['sidestep', 'P'], ['step', 'N'], ['phase', 'B'], ['vault', 'R'], ['rampage', 'Q'], ['blink', 'K']]
      .map(([t, pc], i) => t + ':' + pc + ':' + COST[t] + ':' + (i < 6)).join(',');
    check(pw === want, 'api.POWERS lists the six v3 powers, then the six draft ones, with their pieces, costs and std flags: ' + pw);
  });

  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  console.log('fuzz-engine: ' + stats.games + ' games (' + (stats.draftGames || 0) + ' with draft sets, ' + (stats.hillGames || 0) + ' King of the hill, ' +
    (stats.check3Games || 0) + ' Three-check, ' + (stats.atomicGames || 0) + ' Atomic), ' + stats.plies + ' plies, ' + stats.actionsChecked +
    ' actions cross-checked against the reference, ' + checks + ' checks, ' + secs + 's');
  console.log('  game endings: ' + JSON.stringify(stats.results));
  console.log('  actions chosen: ' + JSON.stringify(stats.chosen));
  console.log('  perft cross-checks: ' + stats.perft);
  console.log('  coverage: ' + JSON.stringify(stats.cov));
  console.log('  max legal actions in one position: ' + stats.maxActions);
  if (failures) {
    console.log('FAIL: ' + failures + ' failures. First ones:');
    for (const m of failMsgs) console.log('  - ' + m);
    process.exit(1);
  }
  console.log('PASS: no differences from the reference rules and all invariants hold');
}

if (require.main === module) main();
