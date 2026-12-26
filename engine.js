function PowerChess() {
  'use strict';

  /* ================================================================
   * Super Chess engine. Self-contained: no references outside this
   * function, so PowerChess.toString() can be shipped to a Web Worker.
   * ================================================================ */

  // Rules version 3: a turn spent on a power earns no power; the King's Revive replaces v2's Royal swap.
  // Game options (MODES.md, rules version 4, engine part): state.opt carries Power Surge, Shuffle start, the clock, King of
  // the hill (opt.hill), Three-check (opt.check3, with the checks each side has given in state.chk), Atomic (opt.atomic:
  // a capture by a normal move explodes) and the power draft (opt.pw: one letter per piece type P N B R Q K and side, A =
  // the standard power, B = the draft one).
  // (Version 2: Bishop Convert and Queen Pierce replaced v1's Ward and Freeze; stalemate wins.)
  // Rules version 5: every game starts at 1, including Power Surge.
  var STARTP = 1, MAXP = 10;
  var COST = { charge: 1, leap: 2, convert: 4, cannon: 4, pierce: 3, revive: MAXP,   // Revive takes a full meter
    sidestep: 1, step: 1, phase: 2, vault: 2, rampage: 4, blink: 2 };
  // the six standard powers (std), then the six draft ones, each list in the order P N B R Q K
  var POWERS = [
    { t: 'charge', piece: 'P', name: 'Charge', cost: 1, std: true,
      text: 'Move a pawn two squares straight ahead from any rank but its first. Both squares must be empty; no capture.' },
    { t: 'leap', piece: 'N', name: 'Leap', cost: 2, std: true,
      text: 'Make two knight jumps in one turn. The first lands on an empty square; the second may capture.' },
    { t: 'convert', piece: 'B', name: 'Convert', cost: 4, std: true,
      text: 'An enemy pawn diagonally next to the bishop becomes your pawn, on its square. The bishop stays put.' },
    { t: 'cannon', piece: 'R', name: 'Cannon', cost: 4, std: true,
      text: 'Fire along a rank or file without moving. Destroys the first piece within 4 squares if it is an enemy (never a king).' },
    { t: 'pierce', piece: 'Q', name: 'Pierce', cost: 3, std: true,
      text: 'The queen jumps over exactly one piece in her line and captures the next piece beyond it, if it is an enemy (never a king).' },
    { t: 'revive', piece: 'K', name: 'Revive', cost: MAXP, std: true,
      text: 'Spend a full meter to bring back one of your captured knights, bishops, rooks or queens, picked at random, on an empty square next to the king.' },
    { t: 'sidestep', piece: 'P', name: 'Sidestep', cost: 1, std: false,
      text: 'Move a pawn one square straight to the left or right, onto an empty square. No capture.' },
    { t: 'step', piece: 'N', name: 'Step', cost: 1, std: false,
      text: 'Move the knight one square in any direction, onto an empty square or capturing an enemy piece (never a king).' },
    { t: 'phase', piece: 'B', name: 'Phase', cost: 2, std: false,
      text: 'Move the bishop along a diagonal over one or more pieces of either colour, to an empty square or an enemy to capture (never a king).' },
    { t: 'vault', piece: 'R', name: 'Vault', cost: 2, std: false,
      text: 'The rook jumps over the piece right next to it on its rank or file, to an empty square or an enemy to capture (never a king).' },
    { t: 'rampage', piece: 'Q', name: 'Rampage', cost: 4, std: false,
      text: 'Make two queen moves in one turn. The first ends on an empty square; the second may capture. Only squares one move cannot reach.' },
    { t: 'blink', piece: 'K', name: 'Blink', cost: 2, std: false,
      text: 'The king jumps to an empty square exactly two squares away, even out of check but never into it. No capture. Ends castling.' }
  ];

  var FILES = 'abcdefgh';
  var PCH = '.PNBRQK..pnbrqk';      // piece code -> board char
  var LET = ' PNBRQK';              // piece type -> letter
  var CODE = {};
  (function () { for (var i = 1; i < 15; i++) if (PCH.charAt(i) !== '.') CODE[PCH.charAt(i)] = i; })();

  // action kinds (internal move encoding)
  var K_MOVE = 0, K_CHARGE = 1, K_LEAP = 2, K_CONVERT = 3, K_CANNON = 4, K_PIERCE = 5, K_REVIVE = 6;
  var K_SIDESTEP = 7, K_STEP = 8, K_PHASE = 9, K_VAULT = 10, K_RAMPAGE = 11, K_BLINK = 12;   // the draft powers
  var KIND_NAME = ['move', 'charge', 'leap', 'convert', 'cannon', 'pierce', 'revive',
    'sidestep', 'step', 'phase', 'vault', 'rampage', 'blink'];
  var KCOST = [0, 1, 2, 4, 4, 3, MAXP, 1, 1, 2, 2, 4, 2];   // COST by kind
  var LEGACY = ['ward', 'freeze', 'swap'];  // v1 / v2 action types: accepted in saved states (last) and by notation() only
  var F_EP = 1, F_CASTLE = 2;
  var G_POW = 2, G_CAPS = 4, G_QFIRST = 8;
  var QFIRST = 2;                             // quiescence plies that still look at capturing Leaps, Rampages and Revives
  var LSEEN = new Int32Array(64), lstamp = 0; // Leap / Rampage targets already listed for the current piece
  // move int: from 0-5 | to 6-11 | mid 12-17 (leap / rampage mid, pierce screen, vault's jumped square) | promo 18-20
  // (or the piece a Revive brings back) | kind 21-24 | flag 25-26
  var KS = 21, FS = 25;
  function kindOf(m) { return (m >> KS) & 15; }
  function flagOf(m) { return (m >> FS) & 3; }
  function midOf(m) { return (m >> 12) & 63; }
  function promoOf(m) { return (m >> 18) & 7; }
  // the draft (opt.pw): per side, bit 1 << type (1 pawn .. 6 king) set when that piece type has its draft power
  var DRAFT = [0, 0];
  var PW_PIECES = 'PNBRQK';

  var MAXPLY = 64;
  var MBSIZE = MAXPLY * 2048;
  var USIZE = 256;

  /* ---------------- geometry tables ---------------- */
  var KN = new Array(64), KG = new Array(64), DG = new Array(64), K2 = new Array(64);   // K2: Chebyshev distance 2
  var RAY = [[], [], [], [], [], [], [], []];
  var DF = [0, 0, 1, -1, 1, -1, 1, -1];
  var DR = [1, -1, 0, 0, 1, 1, -1, -1];
  (function () {
    var KD = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
    for (var sq = 0; sq < 64; sq++) {
      var f = sq & 7, r = sq >> 3, kn = [], kg = [], i, ff, rr;
      for (i = 0; i < 8; i++) {
        ff = f + KD[i][0]; rr = r + KD[i][1];
        if (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) kn.push(rr * 8 + ff);
      }
      for (var dr = -1; dr <= 1; dr++) {
        for (var df = -1; df <= 1; df++) {
          if (!df && !dr) continue;
          ff = f + df; rr = r + dr;
          if (ff >= 0 && ff <= 7 && rr >= 0 && rr <= 7) kg.push(rr * 8 + ff);
        }
      }
      KN[sq] = kn; KG[sq] = kg;
      var k2 = [];
      for (rr = r - 2; rr <= r + 2; rr++) {
        for (ff = f - 2; ff <= f + 2; ff++) {
          if (ff >= 0 && ff < 8 && rr >= 0 && rr < 8 && (Math.abs(ff - f) === 2 || Math.abs(rr - r) === 2)) k2.push(rr * 8 + ff);
        }
      }
      K2[sq] = k2;
      var dg = [];
      for (var d = 0; d < 8; d++) {
        var ray = [];
        ff = f + DF[d]; rr = r + DR[d];
        while (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) { ray.push(rr * 8 + ff); ff += DF[d]; rr += DR[d]; }
        RAY[d][sq] = ray;
        if (d >= 4 && ray.length) dg.push(ray[0]);   // the (up to 4) diagonally touching squares
      }
      DG[sq] = dg;
    }
  })();

  // King of the hill (state.opt.hill): the hill's four squares, and each square's king distance to the nearest of them
  var HILLSQ = [27, 28, 35, 36];   // d4 e4 d5 e5
  var HILLD = new Int8Array(64);
  (function () {
    for (var sq = 0; sq < 64; sq++) {
      var f = sq & 7, r = sq >> 3, df = f < 3 ? 3 - f : f > 4 ? f - 4 : 0, dr = r < 3 ? 3 - r : r > 4 ? r - 4 : 0;
      HILLD[sq] = df > dr ? df : dr;
    }
  })();
  function cheb(a, b) {
    var df = (a & 7) - (b & 7), dr = (a >> 3) - (b >> 3);
    if (df < 0) df = -df;
    if (dr < 0) dr = -dr;
    return df > dr ? df : dr;
  }

  // castling-rights masks (K=1 Q=2 k=4 q=8)
  var CSM = new Int8Array(64);
  (function () {
    for (var i = 0; i < 64; i++) CSM[i] = 15;
    CSM[0] = 13; CSM[7] = 14; CSM[4] = 12; CSM[56] = 7; CSM[63] = 11; CSM[60] = 3;
  })();

  /* ---------------- zobrist ---------------- */
  var rs = 0x2545F491;
  function rnd32() { rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5; return rs | 0; }
  function ztab(n) { var a = new Int32Array(n); for (var i = 0; i < n; i++) a[i] = rnd32(); return a; }
  var ZL = ztab(15 * 64), ZH = ztab(15 * 64);
  var ZCL = ztab(16), ZCH = ztab(16), ZEL = ztab(65), ZEH = ztab(65);
  var ZP0L = ztab(11), ZP0H = ztab(11), ZP1L = ztab(11), ZP1H = ztab(11);
  var ZSL = rnd32(), ZSH = rnd32();
  var ZDL = ztab(256), ZDH = ztab(256);   // captured knights .. queens: piece code * 16 + how many
  var ZKL = ztab(16), ZKH = ztab(16);     // Three-check: the checks White and Black have given, white * 4 + black

  /* ---------------- position (single shared mutable instance) ---------------- */
  var bd = new Int8Array(64);
  var side = 0, cs = 0, ep = -1, half = 0, ply = 0;
  var pw = [0, 0];
  var surge = 0;                  // Power Surge (state.opt.surge): a normal move earns +2 instead of +1
  var hill = 0;                   // King of the hill (state.opt.hill): a king on a centre square wins
  var check3 = 0;                 // Three-check (state.opt.check3): a side's third check wins
  var chk = [0, 0];               // Three-check: the checks White and Black have given (state.chk)
  var atomic = 0;                 // Atomic (state.opt.atomic): a capture by a normal move explodes
  var kgone = 0;                  // Atomic: the kings a blast has taken, 1 White's, 2 Black's (ksq keeps their last square)
  var ksq = [4, 60];
  var DEAD = new Int8Array(16);   // captured pieces by piece code: what a Revive can bring back
  var hlo = 0, hhi = 0;

  var MB = new Int32Array(MBSIZE);   // move stack
  var SB = new Int32Array(MBSIZE);   // ordering scores
  var msp = 0;

  var U_M = new Int32Array(USIZE), U_PC = new Int32Array(USIZE), U_CS = new Int32Array(USIZE);
  var U_EP = new Int32Array(USIZE), U_HALF = new Int32Array(USIZE), U_P0 = new Int32Array(USIZE);
  var U_P1 = new Int32Array(USIZE), U_HL = new Int32Array(USIZE), U_HH = new Int32Array(USIZE);
  var U_CAP = new Int32Array(USIZE), U_CSQ = new Int32Array(USIZE);
  var U_GC = new Int8Array(USIZE);   // Three-check: the action gave check (and counted it)
  // Atomic: the pieces each action's blast took (up to 9: the capture square, then the squares around), and kgone before it
  var U_XN = new Int8Array(USIZE), U_XS = new Int8Array(USIZE * 9), U_XP = new Int8Array(USIZE * 9), U_KG = new Int8Array(USIZE);
  var usp = 0;

  function put(sq, pc) { bd[sq] = pc; var z = pc * 64 + sq; hlo ^= ZL[z]; hhi ^= ZH[z]; }
  function del(sq) { var z = bd[sq] * 64 + sq; hlo ^= ZL[z]; hhi ^= ZH[z]; bd[sq] = 0; }

  var KEYL = 0, KEYH = 0;
  function computeKey() {
    var kl = hlo ^ ZCL[cs] ^ ZEL[ep + 1] ^ ZP0L[pw[0]] ^ ZP1L[pw[1]];
    var kh = hhi ^ ZCH[cs] ^ ZEH[ep + 1] ^ ZP0H[pw[0]] ^ ZP1H[pw[1]];
    // the captured knights, bishops, rooks and queens of both sides: what a Revive can bring back
    for (var t = 2; t <= 5; t++) {
      var zw = (t << 4) | (DEAD[t] & 15), zb = ((t + 8) << 4) | (DEAD[t + 8] & 15);
      kl ^= ZDL[zw] ^ ZDL[zb]; kh ^= ZDH[zw] ^ ZDH[zb];
    }
    if (check3) { var zk = (chk[0] << 2) | chk[1]; kl ^= ZKL[zk]; kh ^= ZKH[zk]; }   // Three-check: the checks given so far
    if (side) { kl ^= ZSL; kh ^= ZSH; }
    KEYL = kl; KEYH = kh;
  }

  /* ---------------- attacks ---------------- */
  // Is square sq attacked by side `by`? (normal attacks only: powers never give check)
  function attacked(sq, by) {
    var f = sq & 7, i, p, ray, d, lst;
    if (by === 0) {
      if (f > 0 && sq >= 9 && bd[sq - 9] === 1) return true;
      if (f < 7 && sq >= 7 && bd[sq - 7] === 1) return true;
    } else {
      if (f > 0 && sq <= 56 && bd[sq + 7] === 9) return true;
      if (f < 7 && sq <= 54 && bd[sq + 9] === 9) return true;
    }
    var base = by << 3;
    var nC = base + 2, bC = base + 3, rC = base + 4, qC = base + 5, kC = base + 6;
    lst = KN[sq];
    for (i = 0; i < lst.length; i++) if (bd[lst[i]] === nC) return true;
    lst = KG[sq];
    for (i = 0; i < lst.length; i++) if (bd[lst[i]] === kC) return true;
    for (d = 0; d < 4; d++) {
      ray = RAY[d][sq];
      for (i = 0; i < ray.length; i++) {
        p = bd[ray[i]];
        if (p !== 0) { if (p === rC || p === qC) return true; break; }
      }
    }
    for (d = 4; d < 8; d++) {
      ray = RAY[d][sq];
      for (i = 0; i < ray.length; i++) {
        p = bd[ray[i]];
        if (p !== 0) { if (p === bC || p === qC) return true; break; }
      }
    }
    return false;
  }

  /* ---------------- pseudo-legal generation ---------------- */
  function addPromo(n, base, qOnly) {
    MB[n++] = base | (5 << 18);
    if (!qOnly) { MB[n++] = base | (4 << 18); MB[n++] = base | (3 << 18); MB[n++] = base | (2 << 18); }
    return n;
  }

  function pawnCap(n, from, t, s, dir, promR, caps) {
    var q = bd[t];
    if (q !== 0) {
      if ((q >> 3) !== s && (q & 7) !== 6) {
        if ((t >> 3) === promR) n = addPromo(n, from | (t << 6), caps);
        else MB[n++] = from | (t << 6);
      }
    } else if (t === ep) {
      if (bd[t - dir] === (((s ^ 1) << 3) | 1)) MB[n++] = from | (t << 6) | (F_EP << FS);
    }
    return n;
  }

  function slides(n, sq, d0, d1, o, caps) {
    for (var d = d0; d < d1; d++) {
      var ray = RAY[d][sq];
      for (var i = 0; i < ray.length; i++) {
        var t = ray[i], q = bd[t];
        if (q === 0) { if (!caps) MB[n++] = sq | (t << 6); }
        else {
          if ((q >> 3) === o && (q & 7) !== 6) MB[n++] = sq | (t << 6);
          break;
        }
      }
    }
    return n;
  }

  // FNV-1a over the characters of str, carrying on from hash a (2166136261 to start)
  function fnv(a, str) { for (var i = 0; i < str.length; i++) a = Math.imul(a ^ str.charCodeAt(i), 16777619); return a; }
  // the seeded generator (mulberry32): the number in [0, 1) for its next state a
  function mb32(a) {
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // Revive: the piece type (2 knight .. 5 queen) that a Revive by the side to move brings back; 0 if none of its
  // knights, bishops, rooks and queens has been captured. Each captured one is equally likely: r = makeRng(b + ply)()
  // (the board string, then the ply in decimal) picks number floor(r * n) of the list knights, bishops, rooks, queens.
  // The position decides, so every engine (both online pages, the bot's Worker) brings back the same piece, and an
  // Undo cannot draw again.
  // The players don't see the draw coming, so the bot mustn't either: while it plans, a Revive brings back the middle
  // piece of the list.
  var planning = false;
  function revivePiece() {
    var base = side << 3, n = DEAD[base + 2] + DEAD[base + 3] + DEAD[base + 4] + DEAD[base + 5];
    if (n <= 0) return 0;
    var a = 2166136261, i, t, k = n >> 1;
    if (!planning) {
      for (i = 0; i < 64; i++) a = Math.imul(a ^ PCH.charCodeAt(bd[i]), 16777619);
      a = fnv(a, '' + ply) >>> 0;
      k = Math.floor(mb32((a + 0x6D2B79F5) | 0) * n);
    }
    for (t = 2; t < 5; t++) { k -= DEAD[base + t]; if (k < 0) return t; }
    return 5;
  }

  // mode: G_POW -> include powers (the mover's own: DRAFT[side]); G_CAPS -> captures (Cannon, Pierce, Step, Phase and
  // Vault ones too, Leap and Rampage ones with G_QFIRST), Convert, Revive (with G_QFIRST) and queen promotions (by Charge
  // too) only. A Sidestep or a Blink never captures, so quiescence never sees one.
  function gen(n, mode) {
    var s = side, o = s ^ 1, p = pw[s], dft = DRAFT[s];
    var powers = (mode & G_POW) !== 0, caps = (mode & G_CAPS) !== 0;
    var dir = s === 0 ? 8 : -8, startR = s === 0 ? 1 : 6, promR = s === 0 ? 7 : 0;
    var sq, pc, i, j, t, q, d, lst, lst2, m2, ray, lim, scr;
    for (sq = 0; sq < 64; sq++) {
      pc = bd[sq];
      if (pc === 0 || (pc >> 3) !== s) continue;
      switch (pc & 7) {
        case 1: { // pawn
          var r = sq >> 3, f = sq & 7, t1 = sq + dir;
          if (t1 < 0 || t1 > 63) break;
          if (bd[t1] === 0) {
            if ((t1 >> 3) === promR) n = addPromo(n, sq | (t1 << 6), caps);
            else if (!caps) {
              MB[n++] = sq | (t1 << 6);
              if (r === startR && bd[t1 + dir] === 0) MB[n++] = sq | ((t1 + dir) << 6);
            }
            if (powers && p >= 1 && r !== startR && (dft & 2) === 0) {
              var t2 = t1 + dir;
              if (t2 >= 0 && t2 < 64 && bd[t2] === 0) {
                if ((t2 >> 3) === promR) n = addPromo(n, sq | (t2 << 6) | (K_CHARGE << KS), caps);
                else if (!caps) MB[n++] = sq | (t2 << 6) | (K_CHARGE << KS);
              }
            }
          }
          if (f > 0) n = pawnCap(n, sq, t1 - 1, s, dir, promR, caps);
          if (f < 7) n = pawnCap(n, sq, t1 + 1, s, dir, promR, caps);
          // Sidestep: one square left or right onto an empty square
          if (powers && p >= 1 && (dft & 2) !== 0 && !caps) {
            if (f > 0 && bd[sq - 1] === 0) MB[n++] = sq | ((sq - 1) << 6) | (K_SIDESTEP << KS);
            if (f < 7 && bd[sq + 1] === 0) MB[n++] = sq | ((sq + 1) << 6) | (K_SIDESTEP << KS);
          }
          break;
        }
        case 2: { // knight
          lst = KN[sq];
          for (i = 0; i < lst.length; i++) {
            t = lst[i]; q = bd[t];
            if (q === 0) { if (!caps) MB[n++] = sq | (t << 6); }
            else if ((q >> 3) === o && (q & 7) !== 6) MB[n++] = sq | (t << 6);
          }
          // Step: one square in any direction, to an empty square or capturing an enemy non-king
          if (powers && (dft & 4) !== 0) {
            if (p >= 1) {
              lst = KG[sq];
              for (i = 0; i < lst.length; i++) {
                t = lst[i]; q = bd[t];
                if (q === 0) { if (!caps) MB[n++] = sq | (t << 6) | (K_STEP << KS); }
                else if ((q >> 3) === o && (q & 7) !== 6) MB[n++] = sq | (t << 6) | (K_STEP << KS);
              }
            }
            break;
          }
          // Leaps. In quiescence (caps) only capturing ones, each target once (the middle square doesn't change
          // the position), and only in its first plies (G_QFIRST): a capturing Leap costs only 1 net (+1 for the
          // capture), so chains of them run long.
          if (powers && p >= 2 && (!caps || (mode & G_QFIRST) !== 0)) {
            if (caps) lstamp++;
            for (i = 0; i < lst.length; i++) {
              m2 = lst[i];
              if (bd[m2] !== 0) continue;
              lst2 = KN[m2];
              for (j = 0; j < lst2.length; j++) {
                t = lst2[j];
                if (t === sq) continue;
                q = bd[t];
                if (q === 0 ? !caps : ((q >> 3) === o && (q & 7) !== 6)) {
                  if (caps) { if (LSEEN[t] === lstamp) continue; LSEEN[t] = lstamp; }
                  MB[n++] = sq | (t << 6) | (m2 << 12) | (K_LEAP << KS);
                }
              }
            }
          }
          break;
        }
        case 3: { // bishop
          n = slides(n, sq, 4, 8, o, caps);
          // Phase: along a diagonal past at least one piece (either colour, kings too), onto an empty square or an
          // enemy non-king; friends and kings are only passed over, enemies may be passed over or taken
          if (powers && (dft & 8) !== 0) {
            if (p >= 2) {
              for (d = 4; d < 8; d++) {
                ray = RAY[d][sq]; scr = 0;
                for (i = 0; i < ray.length; i++) {
                  t = ray[i]; q = bd[t];
                  if (q === 0) { if (scr && !caps) MB[n++] = sq | (t << 6) | (K_PHASE << KS); }
                  else {
                    if (scr && (q >> 3) === o && (q & 7) !== 6) MB[n++] = sq | (t << 6) | (K_PHASE << KS);
                    scr = 1;
                  }
                }
              }
            }
            break;
          }
          // Convert: an enemy pawn on a diagonally touching square becomes ours (kept in quiescence too:
          // it swings material like a capture)
          if (powers && p >= 4) {
            lst = DG[sq]; q = (o << 3) | 1;
            for (i = 0; i < lst.length; i++) if (bd[lst[i]] === q) MB[n++] = sq | (lst[i] << 6) | (K_CONVERT << KS);
          }
          break;
        }
        case 4: { // rook
          n = slides(n, sq, 0, 4, o, caps);
          // Vault: over the orthogonally touching piece (either colour, kings too) to the square just beyond it
          if (powers && (dft & 16) !== 0) {
            if (p >= 2) {
              for (d = 0; d < 4; d++) {
                ray = RAY[d][sq];
                if (ray.length < 2 || bd[ray[0]] === 0) continue;
                t = ray[1]; q = bd[t];
                if (q === 0) { if (!caps) MB[n++] = sq | (t << 6) | (ray[0] << 12) | (K_VAULT << KS); }
                else if ((q >> 3) === o && (q & 7) !== 6) MB[n++] = sq | (t << 6) | (ray[0] << 12) | (K_VAULT << KS);
              }
            }
            break;
          }
          if (powers && p >= 4) {
            for (d = 0; d < 4; d++) {
              ray = RAY[d][sq]; lim = ray.length < 4 ? ray.length : 4;
              for (i = 0; i < lim; i++) {
                t = ray[i]; q = bd[t];
                if (q !== 0) {
                  if ((q >> 3) === o && (q & 7) !== 6) MB[n++] = sq | (t << 6) | (K_CANNON << KS);
                  break;
                }
              }
            }
          }
          break;
        }
        case 5: { // queen
          n = slides(n, sq, 0, 8, o, caps);
          // Rampage: two queen moves, the first onto an empty square; only final squares one queen move can't reach,
          // never the start square, each once, with the first middle square found (directions in RAY order, nearer
          // squares first). The queen is off its start square while the second move slides. In quiescence only
          // capturing ones, in its first plies (G_QFIRST), like a Leap.
          if (powers && (dft & 32) !== 0) {
            if (p >= 4 && (!caps || (mode & G_QFIRST) !== 0)) {
              lstamp++;
              LSEEN[sq] = lstamp;
              for (d = 0; d < 8; d++) {
                ray = RAY[d][sq];
                for (i = 0; i < ray.length; i++) {
                  t = ray[i]; q = bd[t];
                  if (q === 0) LSEEN[t] = lstamp;
                  else { if ((q >> 3) === o && (q & 7) !== 6) LSEEN[t] = lstamp; break; }
                }
              }
              bd[sq] = 0;
              for (d = 0; d < 8; d++) {
                ray = RAY[d][sq];
                for (i = 0; i < ray.length; i++) {
                  m2 = ray[i];
                  if (bd[m2] !== 0) break;
                  for (var d2 = 0; d2 < 8; d2++) {
                    lst2 = RAY[d2][m2];
                    for (j = 0; j < lst2.length; j++) {
                      t = lst2[j]; q = bd[t];
                      if (q === 0) {
                        if (!caps && LSEEN[t] !== lstamp) { LSEEN[t] = lstamp; MB[n++] = sq | (t << 6) | (m2 << 12) | (K_RAMPAGE << KS); }
                      } else {
                        if ((q >> 3) === o && (q & 7) !== 6 && LSEEN[t] !== lstamp) {
                          LSEEN[t] = lstamp; MB[n++] = sq | (t << 6) | (m2 << 12) | (K_RAMPAGE << KS);
                        }
                        break;
                      }
                    }
                  }
                }
              }
              bd[sq] = pc;
            }
            break;
          }
          // Pierce: over empties, over exactly one screen (any piece, kings included), over empties,
          // capture the next piece if it is an enemy non-king. Always a capture, so also in quiescence.
          if (powers && p >= 3) {
            for (d = 0; d < 8; d++) {
              ray = RAY[d][sq]; lim = ray.length; scr = -1;
              for (i = 0; i < lim; i++) {
                t = ray[i]; q = bd[t];
                if (q === 0) continue;
                if (scr < 0) { scr = t; continue; }
                if ((q >> 3) === o && (q & 7) !== 6) MB[n++] = sq | (t << 6) | (scr << 12) | (K_PIERCE << KS);
                break;
              }
            }
          }
          break;
        }
        case 6: { // king
          lst = KG[sq];
          for (i = 0; i < lst.length; i++) {
            t = lst[i]; q = bd[t];
            if (q === 0) { if (!caps) MB[n++] = sq | (t << 6); }
            else if ((q >> 3) === o && (q & 7) !== 6 && !atomic) MB[n++] = sq | (t << 6);   // Atomic: a king never captures
          }
          if (!caps) {
            if (s === 0 && sq === 4) {
              if ((cs & 1) && bd[5] === 0 && bd[6] === 0 && bd[7] === 4 &&
                  !attacked(4, 1) && !attacked(5, 1) && !attacked(6, 1)) MB[n++] = 4 | (6 << 6) | (F_CASTLE << FS);
              if ((cs & 2) && bd[3] === 0 && bd[2] === 0 && bd[1] === 0 && bd[0] === 4 &&
                  !attacked(4, 1) && !attacked(3, 1) && !attacked(2, 1)) MB[n++] = 4 | (2 << 6) | (F_CASTLE << FS);
            } else if (s === 1 && sq === 60) {
              if ((cs & 4) && bd[61] === 0 && bd[62] === 0 && bd[63] === 12 &&
                  !attacked(60, 0) && !attacked(61, 0) && !attacked(62, 0)) MB[n++] = 60 | (62 << 6) | (F_CASTLE << FS);
              if ((cs & 8) && bd[59] === 0 && bd[58] === 0 && bd[57] === 0 && bd[56] === 12 &&
                  !attacked(60, 0) && !attacked(59, 0) && !attacked(58, 0)) MB[n++] = 60 | (58 << 6) | (F_CASTLE << FS);
            }
          }
          // Blink: to an empty square at distance exactly 2 (the search drops the ones into check, like any move)
          if (powers && (dft & 64) !== 0) {
            if (p >= 2 && !caps) {
              lst = K2[sq];
              for (i = 0; i < lst.length; i++) if (bd[lst[i]] === 0) MB[n++] = sq | (lst[i] << 6) | (K_BLINK << KS);
            }
            break;
          }
          // Revive: a full meter brings back the captured piece revivePiece() picks, onto an empty square next to
          // the king. Kept in quiescence too, since it swings material like a capture, but there only in its first
          // plies (G_QFIRST) and onto the first square the enemy doesn't attack: one such square tells what the piece
          // is worth, and up to eight of them at every node where a side holds a full meter would swamp the search.
          if (powers && p >= MAXP && (!caps || (mode & G_QFIRST) !== 0)) {
            q = revivePiece();
            if (q) {
              for (i = 0; i < lst.length; i++) {
                t = lst[i];
                if (bd[t] !== 0) continue;
                if (!caps) MB[n++] = sq | (t << 6) | (q << 18) | (K_REVIVE << KS);
                else if (!attacked(t, o)) { MB[n++] = sq | (t << 6) | (q << 18) | (K_REVIVE << KS); break; }
              }
            }
          }
          break;
        }
      }
    }
    return n;
  }

  /* ---------------- make / unmake ---------------- */
  function make(m) {
    var k = usp++;
    var from = m & 63, to = (m >> 6) & 63, kind = kindOf(m);
    var s = side, o = s ^ 1, pc = bd[from], promo, q;
    U_M[k] = m; U_PC[k] = pc; U_CS[k] = cs; U_EP[k] = ep; U_HALF[k] = half;
    U_P0[k] = pw[0]; U_P1[k] = pw[1]; U_HL[k] = hlo; U_HH[k] = hhi;
    var cap = 0, capSq = -1, nep = -1, nh = half + 1;
    switch (kind) {
      case K_MOVE: {
        var flag = flagOf(m);
        if (flag === F_EP) { capSq = s === 0 ? to - 8 : to + 8; cap = bd[capSq]; del(capSq); }
        else if (bd[to] !== 0) { capSq = to; cap = bd[to]; del(to); }
        del(from);
        promo = promoOf(m);
        put(to, promo ? ((s << 3) | promo) : pc);
        if (flag === F_CASTLE) {
          if (to > from) { q = bd[from + 3]; del(from + 3); put(from + 1, q); }
          else { q = bd[from - 4]; del(from - 4); put(from - 1, q); }
        }
        var ty = pc & 7;
        if (ty === 1) { nh = 0; if (to - from === 16 || from - to === 16) nep = (from + to) >> 1; }
        else if (ty === 6) ksq[s] = to;
        cs &= CSM[from] & CSM[to];
        break;
      }
      case K_CHARGE:
        pw[s] -= 1;
        del(from);
        promo = promoOf(m);
        put(to, promo ? ((s << 3) | promo) : pc);
        nh = 0; nep = (from + to) >> 1;
        break;
      case K_SIDESTEP:
        // a pawn move (the clock resets) that sets no en passant square
        pw[s] -= 1;
        del(from); put(to, pc); nh = 0;
        cs &= CSM[from] & CSM[to];
        break;
      case K_STEP: case K_PHASE: case K_VAULT: case K_RAMPAGE:
        // the piece ends on `to`, taking what stands there (the squares it passes stay as they are)
        pw[s] -= KCOST[kind];
        if (bd[to] !== 0) { capSq = to; cap = bd[to]; del(to); }
        del(from); put(to, pc);
        cs &= CSM[from] & CSM[to];
        break;
      case K_BLINK:
        // the king gives up both its castling rights
        pw[s] -= 2;
        del(from); put(to, pc); ksq[s] = to;
        cs &= CSM[from] & CSM[to] & (s ? 3 : 12);
        break;
      case K_LEAP:
        pw[s] -= 2;
        if (bd[to] !== 0) { capSq = to; cap = bd[to]; del(to); }
        del(from); put(to, pc);
        cs &= CSM[from] & CSM[to];
        break;
      case K_CONVERT:
        // the enemy pawn on `to` changes colour in place; not a capture, but irreversible: clock resets
        pw[s] -= 4; del(to); put(to, (s << 3) | 1); nh = 0;
        break;
      case K_CANNON:
        pw[s] -= 4; capSq = to; cap = bd[to]; del(to);
        cs &= CSM[to];
        break;
      case K_PIERCE:
        pw[s] -= 3; capSq = to; cap = bd[to]; del(to);
        del(from); put(to, pc);
        cs &= CSM[from] & CSM[to];
        break;
      case K_REVIVE:
        // a full meter brings the captured piece back onto the empty square `to`: irreversible, so the clock resets
        pw[s] -= MAXP; q = (s << 3) | promoOf(m); DEAD[q]--; put(to, q); nh = 0;
        cs &= CSM[to];
        break;
    }
    if (cap !== 0) { DEAD[cap]++; nh = 0; }
    U_CAP[k] = cap; U_CSQ[k] = capSq;
    // Atomic: a normal move's capture explodes on `to`, where the capturing piece landed (en passant too); a power's
    // capture takes only its target, as in every game
    U_XN[k] = 0; U_KG[k] = kgone;
    if (atomic && cap !== 0 && kind === K_MOVE) blast(k, to);
    // Three-check: an action, whatever it was, that leaves the other king attacked is a check for the mover (the count
    // stops at 3, which has won)
    U_GC[k] = 0;
    if (check3 && chk[s] < 3 && checked(o)) { chk[s]++; U_GC[k] = 1; }
    // (2) the mover gains +1 for a capture, and +1 for a turn spent on a normal move (a power earns none), (3) switch side
    // (Power Surge: +2 for a normal move)
    var gain = (cap !== 0 ? 1 : 0) + (kind === K_MOVE ? 1 + surge : 0);
    if (gain) pw[s] = pw[s] + gain >= MAXP ? MAXP : pw[s] + gain;
    side = o; ep = nep; half = nh; ply++;
  }

  function unmake() {
    var k = --usp;
    var m = U_M[k], from = m & 63, to = (m >> 6) & 63, kind = kindOf(m);
    side ^= 1;
    var s = side, pc = U_PC[k], cap = U_CAP[k];
    // Atomic: the blast's pieces go back first, so the action itself is undone from the board it left before the blast
    if (U_XN[k] !== 0) {
      for (var x = k * 9 + U_XN[k] - 1; x >= k * 9; x--) {
        var xp = U_XP[x];
        bd[U_XS[x]] = xp;
        if ((xp & 7) !== 6) DEAD[xp]--;
      }
      kgone = U_KG[k];
    }
    switch (kind) {
      case K_MOVE: {
        bd[to] = 0; bd[from] = pc;
        var flag = flagOf(m);
        if (flag === F_CASTLE) {
          if (to > from) { bd[from + 3] = bd[from + 1]; bd[from + 1] = 0; }
          else { bd[from - 4] = bd[from - 1]; bd[from - 1] = 0; }
        }
        if (cap !== 0) bd[U_CSQ[k]] = cap;
        if ((pc & 7) === 6) ksq[s] = from;
        break;
      }
      case K_CHARGE: case K_SIDESTEP: bd[to] = 0; bd[from] = pc; break;
      case K_LEAP: case K_PIERCE: case K_STEP: case K_PHASE: case K_VAULT: case K_RAMPAGE: bd[to] = cap; bd[from] = pc; break;
      case K_CONVERT: bd[to] = ((s ^ 1) << 3) | 1; break;
      case K_CANNON: bd[to] = cap; break;
      case K_REVIVE: bd[to] = 0; DEAD[(s << 3) | promoOf(m)]++; break;
      case K_BLINK: bd[to] = 0; bd[from] = pc; ksq[s] = from; break;
    }
    if (cap !== 0) DEAD[cap]--;
    if (U_GC[k]) chk[s]--;
    cs = U_CS[k]; ep = U_EP[k]; half = U_HALF[k]; pw[0] = U_P0[k]; pw[1] = U_P1[k];
    hlo = U_HL[k]; hhi = U_HH[k]; ply--;
  }

  // Atomic: the blast on c takes the capturing piece standing there and every piece but a pawn on the squares around, kings
  // too. Each is lost by its side (a Revive can bring it back), and a king or rook takes its castling rights with it.
  // make() keeps them for unmake() in U_XS / U_XP.
  function blast(k, c) {
    var x = k * 9, lst = KG[c], i, t, q;
    if (bd[c] !== 0) { U_XS[x] = c; U_XP[x] = bd[c]; x++; boom(c); }
    for (i = 0; i < lst.length; i++) {
      t = lst[i]; q = bd[t];
      if (q !== 0 && (q & 7) !== 1) { U_XS[x] = t; U_XP[x] = q; x++; boom(t); }
    }
    U_XN[k] = x - k * 9;
  }
  function boom(t) {
    var q = bd[t];
    if ((q & 7) === 6) kgone |= 1 << (q >> 3); else DEAD[q]++;
    cs &= CSM[t];
    del(t);
  }

  // Is side s in check? Its king is attacked by normal attacks; in an Atomic game never while the kings touch (a capture
  // of either would blow up both) or once a king is gone.
  function checked(s) {
    if (atomic !== 0 && (kgone !== 0 || cheb(ksq[0], ksq[1]) === 1)) return false;
    return attacked(ksq[s], s ^ 1);
  }

  // after make(): did the mover leave its own king attacked? In an Atomic game: did its blast take its own king (always
  // illegal), else the other one (a win, whatever else stands); touching kings are never in check.
  function moverExposed() {
    var s = side ^ 1;
    if (atomic !== 0) {
      if (kgone !== 0) return ((kgone >> s) & 1) !== 0;
      if (cheb(ksq[0], ksq[1]) === 1) return false;
    }
    return attacked(ksq[s], side);
  }

  function legalList(mode) {
    var start = msp, end = gen(start, mode), out = [];
    msp = end;
    for (var i = start; i < end; i++) {
      make(MB[i]);
      if (!moverExposed()) out.push(MB[i]);
      unmake();
    }
    msp = start;
    return out;
  }

  function hasLegal() {
    var start = msp, end = gen(start, G_POW), ok = false;
    msp = end;
    for (var i = start; i < end && !ok; i++) {
      make(MB[i]);
      if (!moverExposed()) ok = true;
      unmake();
    }
    msp = start;
    return ok;
  }

  // Cheap "the side to move has a legal action" test for search frontier nodes that are NOT in check
  // (a stalemate loses since v2, and quiescence cannot see it). Not in check, no enemy line runs through
  // the king, so attacked() with the king still in place is exact for its steps. Then a one-square
  // pawn push, checked for pins with make/unmake; else the full test.
  // Atomic: a king beside the other king may stand attacked without being in check, and never captures.
  function mobile() {
    var s = side, o = s ^ 1, lst = KG[ksq[s]], i, t, q, sq, m, ok;
    if (atomic !== 0 && attacked(ksq[s], o)) return hasLegal();
    for (i = 0; i < lst.length; i++) {
      t = lst[i]; q = bd[t];
      if ((q === 0 || (atomic === 0 && (q >> 3) === o && (q & 7) !== 6)) && !attacked(t, o)) return true;
    }
    var pawn = (s << 3) | 1, dir = s ? -8 : 8, promR = s ? 0 : 7;
    for (sq = 0; sq < 64; sq++) {
      if (bd[sq] !== pawn || bd[sq + dir] !== 0) continue;
      m = sq | ((sq + dir) << 6);
      if (((sq + dir) >> 3) === promR) m |= 5 << 18;
      make(m); ok = !moverExposed(); unmake();
      if (ok) return true;
    }
    return hasLegal();
  }

  // K v K, K+B v K, K+N v K (exits early on a normal board, so the search can call it at every node). Never in a King of
  // the hill game, where a lone king can still win; in a Three-check game only K v K, since a lone bishop or knight can
  // still give checks.
  function insufficient() {
    if (hill) return false;
    var n = 0;
    for (var sq = 0; sq < 64; sq++) {
      var t = bd[sq] & 7;
      if (t === 0 || t === 6) continue;
      if (t === 1 || t === 4 || t === 5 || ++n > 1 || check3) return false;
    }
    return true;
  }

  /* ---------------- King of the hill, Three-check and Atomic (MODES.md I, J, K) ---------------- */
  // the side that has just acted has won by a game option: its blast took the other king, its king is on the hill, or it
  // has given its third check
  function optionWon() {
    var s = side ^ 1;
    return (atomic !== 0 && ((kgone >> side) & 1) !== 0) || (hill !== 0 && HILLD[ksq[s]] === 0) || (check3 !== 0 && chk[s] >= 3);
  }
  // the game is over by a game option, whichever side won it (only a hand-made state has the side to move's king on the hill)
  function optionOver() {
    return (atomic !== 0 && kgone !== 0) || (hill !== 0 && (HILLD[ksq[0]] === 0 || HILLD[ksq[1]] === 0)) ||
      (check3 !== 0 && (chk[0] >= 3 || chk[1] >= 3));
  }

  // Atomic: can the side to move blow up the other king now? A legal capture by a normal move on a square next to it (a
  // piece of the other side there, or the en passant square). The caller has checked `atomic`.
  function blastReach() {
    var ek = ksq[side ^ 1], lst = KG[ek], i, q, near = false;
    for (i = 0; i < lst.length && !near; i++) {
      q = bd[lst[i]];
      near = (q !== 0 && (q >> 3) !== side) || lst[i] === ep;
    }
    if (!near) return false;
    var start = msp, end = gen(start, G_CAPS), ok = false;
    msp = end;
    for (i = start; i < end && !ok; i++) {
      if (cheb((MB[i] >> 6) & 63, ek) !== 1) continue;
      make(MB[i]);
      ok = ((kgone >> side) & 1) !== 0 && !moverExposed();
      unmake();
    }
    msp = start;
    return ok;
  }

  // Three-check: can the side to move give check now? Any legal action after which the other king is attacked (make()
  // counts it). The caller has checked `check3`.
  function checkReach() {
    var start = msp, end = gen(start, G_POW), ok = false;
    msp = end;
    for (var i = start; i < end && !ok; i++) {
      make(MB[i]);
      ok = U_GC[usp - 1] === 1 && !moverExposed();
      unmake();
    }
    msp = start;
    return ok;
  }

  // Can the side to move put its king on the hill now? A step onto a hill square that is empty or holds an enemy piece
  // other than the king, or with the draft a Blink onto an empty one; never into check (tried with make/unmake, so pins
  // and checks count). The caller has checked `hill`.
  function hillReach() {
    var s = side, k = ksq[s], blink = (DRAFT[s] & 64) !== 0 && pw[s] >= 2, i, h, q, d, m, ok;
    if (HILLD[k] > (blink ? 2 : 1)) return false;
    for (i = 0; i < 4; i++) {
      h = HILLSQ[i]; q = bd[h]; d = cheb(k, h);
      if (d === 1 && (q === 0 || ((q >> 3) !== s && (q & 7) !== 6))) m = k | (h << 6);
      else if (d === 2 && blink && q === 0) m = k | (h << 6) | (K_BLINK << KS);
      else continue;
      make(m); ok = !moverExposed(); unmake();
      if (ok) return true;
    }
    return false;
  }

  // For the evaluation: the hill squares side s, which has just acted (so it isn't in check, and attacked() is exact with
  // its king in place), could put its king on next turn: a step or a Blink as in hillReach, onto a square the side to move
  // doesn't attack (in an Atomic game only an empty one: a king never captures there).
  function hillThreats(s) {
    var k = ksq[s], blink = (DRAFT[s] & 64) !== 0 && pw[s] >= 2, n = 0, i, h, q, d;
    if (HILLD[k] > (blink ? 2 : 1)) return 0;
    for (i = 0; i < 4; i++) {
      h = HILLSQ[i]; q = bd[h]; d = cheb(k, h);
      if (d === 1 ? q !== 0 && (atomic !== 0 || (q >> 3) === s || (q & 7) === 6) : d !== 2 || !blink || q !== 0) continue;
      if (!attacked(h, s ^ 1)) n++;
    }
    return n;
  }

  /* ---------------- state <-> internal ---------------- */
  function clampP(v) { v = v | 0; return v < 0 ? 0 : v > MAXP ? MAXP : v; }
  function csBits(str) {
    var c = 0; str = str || '';
    if (str.indexOf('K') >= 0) c |= 1;
    if (str.indexOf('Q') >= 0) c |= 2;
    if (str.indexOf('k') >= 0) c |= 4;
    if (str.indexOf('q') >= 0) c |= 8;
    return c;
  }
  function csStr(c) { return (c & 1 ? 'K' : '') + (c & 2 ? 'Q' : '') + (c & 4 ? 'k' : '') + (c & 8 ? 'q' : ''); }
  // Three-check: a state's checks given, each 0..3 (none or a missing count: 0)
  function chkOf(st) {
    var c = st && st.chk, w = c ? c.w | 0 : 0, b = c ? c.b | 0 : 0;
    return { w: w < 0 ? 0 : w > 3 ? 3 : w, b: b < 0 ? 0 : b > 3 ? 3 : b };
  }

  function load(st) {
    var b = st.b, sq, c;
    ksq[0] = -1; ksq[1] = -1; hlo = 0; hhi = 0;
    for (sq = 0; sq < 64; sq++) {
      c = CODE[b.charAt(sq)] || 0;
      bd[sq] = c;
      if (c) {
        hlo ^= ZL[c * 64 + sq]; hhi ^= ZH[c * 64 + sq];
        if (c === 6) ksq[0] = sq; else if (c === 14) ksq[1] = sq;
      }
    }
    side = st.turn === 'b' ? 1 : 0;
    atomic = st.opt && st.opt.atomic ? 1 : 0;
    kgone = 0;
    if (ksq[0] < 0 || ksq[1] < 0) {
      // Atomic: the other side's last action may have blown up the side to move's king (the game is over)
      if (!atomic || ksq[side ^ 1] < 0 || ksq[side] >= 0) throw new Error('PowerChess: both kings are required');
      kgone = 1 << side; ksq[side] = ksq[side ^ 1];
    }
    // the pieces each side has lost (a Revive brings one back): White's in caps.b (taken by Black), Black's in caps.w
    DEAD.fill(0);
    var cw = (st.caps && st.caps.w) || '', cb = (st.caps && st.caps.b) || '';
    for (sq = 0; sq < cw.length; sq++) { c = CODE[cw.charAt(sq)] | 0; if (c > 8) DEAD[c]++; }
    for (sq = 0; sq < cb.length; sq++) { c = CODE[cb.charAt(sq)] | 0; if (c > 0 && c < 8) DEAD[c]++; }
    pw[0] = clampP(st.pw && st.pw.w); pw[1] = clampP(st.pw && st.pw.b);
    surge = st.opt && st.opt.surge ? 1 : 0;
    hill = st.opt && st.opt.hill ? 1 : 0;
    check3 = st.opt && st.opt.check3 ? 1 : 0;
    var cc = chkOf(check3 ? st : null);
    chk[0] = cc.w; chk[1] = cc.b;
    DRAFT[0] = draftBits(st.opt && st.opt.pw && st.opt.pw.w);
    DRAFT[1] = draftBits(st.opt && st.opt.pw && st.opt.pw.b);
    cs = csBits(st.cs);
    ep = (typeof st.ep === 'number' && st.ep >= 0 && st.ep < 64) ? st.ep : -1;
    // st.frz / st.wd (v1 Freeze / Ward) are ignored: rules version 2 has no lasting effects
    half = st.half | 0; ply = st.ply | 0;
    usp = 0; msp = 0;
  }

  function boardStr() {
    var a = new Array(64);
    for (var sq = 0; sq < 64; sq++) a[sq] = PCH.charAt(bd[sq]);
    return a.join('');
  }

  // the loaded position as a state; with Three-check its checks given (`chk`) come after the captures
  function exportState(caps, last, end, opt) {
    var o = {
      b: boardStr(), turn: side ? 'b' : 'w', pw: { w: pw[0], b: pw[1] }, cs: csStr(cs), ep: ep,
      frz: [], wd: [], half: half, ply: ply,
      caps: { w: caps.w, b: caps.b }
    };
    if (opt && opt.check3) o.chk = { w: chk[0], b: chk[1] };
    o.last = last; o.end = end;
    if (opt) o.opt = opt;
    return o;
  }

  /* ---------------- game options (MODES.md A) ----------------
   * A state carries `opt` only when some option is on, so a standard game's state, and its encoding, are exactly
   * what rules version 3 had. normOpt() returns a fresh, normalised copy, or null for the defaults. */
  var STD_BACK = 'RNBQKBNR', STD_PW = 'AAAAAA';
  // opt.pw keeps one letter per piece type (P N B R Q K) and side, and only when some letter is a B; opt.hill,
  // opt.check3 and opt.atomic are there only when on
  function normOpt(o) {
    if (!o || typeof o !== 'object') return null;
    var clock = o.clock && typeof o.clock === 'object' ? { base: o.clock.base, inc: o.clock.inc } : null;
    var p = o.pw && typeof o.pw === 'object' ? o.pw : null;
    var pwOn = !!p && ((typeof p.w === 'string' && p.w.indexOf('B') >= 0) || (typeof p.b === 'string' && p.b.indexOf('B') >= 0));
    if (!o.surge && !o.shuffle && !clock && !pwOn && !o.hill && !o.check3 && !o.atomic) return null;
    var r = { surge: !!o.surge, shuffle: !!o.shuffle, clock: clock };
    if (o.hill) r.hill = true;
    if (o.check3) r.check3 = true;
    if (o.atomic) r.atomic = true;
    if (pwOn) r.pw = { w: typeof p.w === 'string' ? p.w : STD_PW, b: typeof p.b === 'string' ? p.b : STD_PW };
    return r;
  }
  // 'AABAAB' -> DRAFT bits (1 << type for each B)
  function draftBits(str) {
    var bits = 0;
    if (typeof str === 'string') for (var i = 0; i < 6; i++) if (str.charAt(i) === 'B') bits |= 2 << i;
    return bits;
  }
  // newGame's pw for one side: a 6-letter A/B string, or a map {P:'charge'|'sidestep', N:'leap'|'step', ...} (a missing
  // piece, or a missing side, has its standard power). Anything else throws.
  function pwLetters(v) {
    if (v === undefined || v === null) return STD_PW;
    if (typeof v === 'string') {
      if (!/^[AB]{6}$/.test(v)) throw new Error('PowerChess: bad pw ' + JSON.stringify(v));
      return v;
    }
    if (typeof v !== 'object' || Array.isArray(v)) throw new Error('PowerChess: bad pw');
    var out = STD_PW.split(''), k, i;
    for (k in v) {
      if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
      i = PW_PIECES.indexOf(k);
      if (k.length !== 1 || i < 0) throw new Error('PowerChess: bad pw piece ' + JSON.stringify(k));
      if (v[k] === POWERS[i].t) out[i] = 'A';
      else if (v[k] === POWERS[i + 6].t) out[i] = 'B';
      else throw new Error('PowerChess: bad pw power ' + JSON.stringify(v[k]) + ' for ' + k);
    }
    return out.join('');
  }

  // A shuffled back rank (MODES.md C): bishops on opposite-coloured squares, never the standard setup. rng() is in [0, 1).
  function shuffleBack(rng) {
    for (;;) {
      var r = new Array(8), free = [], i;
      r[Math.floor(rng() * 4) * 2] = 'B';          // a dark square: a1, c1, e1, g1
      r[Math.floor(rng() * 4) * 2 + 1] = 'B';      // a light square: b1, d1, f1, h1
      var place = function (ch) {
        free = [];
        for (i = 0; i < 8; i++) if (!r[i]) free.push(i);
        r[free[Math.floor(rng() * free.length)]] = ch;
      };
      place('Q'); place('N'); place('N');
      free = [];
      for (i = 0; i < 8; i++) if (!r[i]) free.push(i);
      r[free[0]] = 'R'; r[free[1]] = 'K'; r[free[2]] = 'R';   // the king between the rooks, as in any chess setup
      var back = r.join('');
      if (back !== STD_BACK) return back;
    }
  }

  // internal move -> public action (uses the board BEFORE the move)
  function toAction(m) {
    var from = m & 63, to = (m >> 6) & 63, kind = kindOf(m), promo = promoOf(m), a;
    if (kind === K_MOVE) {
      var flag = flagOf(m);
      a = { t: 'move', from: from, to: to };
      if (promo) a.promo = LET.charAt(promo);
      if (flag === F_EP || bd[to] !== 0) a.cap = true;
      if (flag === F_CASTLE) a.castle = to > from ? 'K' : 'Q';
      if (flag === F_EP) a.ep = true;
      return a;
    }
    if (kind === K_CHARGE) {
      a = { t: 'charge', from: from, to: to };
      if (promo) a.promo = LET.charAt(promo);
      return a;
    }
    if (kind === K_LEAP || kind === K_RAMPAGE) {
      a = { t: KIND_NAME[kind], from: from, mid: midOf(m), to: to };
      if (bd[to] !== 0) a.cap = true;
      return a;
    }
    if (kind === K_PIERCE) return { t: 'pierce', from: from, over: midOf(m), to: to, cap: true };
    if (kind === K_REVIVE) return { t: 'revive', from: from, to: to, piece: LET.charAt(promo) };
    if (kind === K_VAULT) {
      a = { t: 'vault', from: from, over: midOf(m), to: to };
      if (bd[to] !== 0) a.cap = true;
      return a;
    }
    if (kind === K_STEP || kind === K_PHASE) {
      a = { t: KIND_NAME[kind], from: from, to: to };
      if (bd[to] !== 0) a.cap = true;
      return a;
    }
    if (kind === K_SIDESTEP || kind === K_BLINK) return { t: KIND_NAME[kind], from: from, to: to };
    return { t: KIND_NAME[kind], from: from, target: to };
  }

  // the canonical middle square of a Rampage by the queen on `from` to `to`, as gen() lists it: the first empty square
  // one queen move away (directions in RAY order, nearer squares first) from which a second queen move, with the start
  // square empty, reaches `to`; -1 if there is none
  function rampageMid(from, to) {
    var pc = bd[from], d, i, d2, j, m2, ray, r2, found = -1;
    bd[from] = 0;
    for (d = 0; d < 8 && found < 0; d++) {
      ray = RAY[d][from];
      for (i = 0; i < ray.length && found < 0; i++) {
        m2 = ray[i];
        if (bd[m2] !== 0) break;
        for (d2 = 0; d2 < 8 && found < 0; d2++) {
          r2 = RAY[d2][m2];
          for (j = 0; j < r2.length; j++) {
            if (r2[j] === to) { found = m2; break; }
            if (bd[r2[j]] !== 0) break;
          }
        }
      }
    }
    bd[from] = pc;
    return found;
  }

  // the screen square of a Pierce from `from` to `to`: the first piece strictly between them (-1 if none)
  function pierceScreen(from, to) {
    for (var d = 0; d < 8; d++) {
      var ray = RAY[d][from], idx = ray.indexOf(to);
      if (idx < 0) continue;
      for (var i = 0; i < idx; i++) if (bd[ray[i]] !== 0) return ray[i];
      return -1;
    }
    return -1;
  }

  // public action -> internal move (uses the loaded board to derive flags)
  function fromAction(a) {
    if (!a || typeof a !== 'object') throw new Error('PowerChess: bad action');
    var kind = KIND_NAME.indexOf(a.t);
    if (kind < 0) throw new Error('PowerChess: bad action type');
    var from = a.from & 63;
    if (kind === K_MOVE || kind === K_CHARGE) {
      var to = a.to & 63, pc = bd[from], promo = 0, flag = 0;
      var lastRank = (to >> 3) === 7 || (to >> 3) === 0;
      if ((pc & 7) === 1 && lastRank) {
        promo = a.promo ? LET.indexOf(String(a.promo).toUpperCase()) : 5;
        if (promo < 2 || promo > 5) promo = 5;
      }
      if (kind === K_MOVE) {
        if ((pc & 7) === 6 && (to - from === 2 || from - to === 2)) flag = F_CASTLE;
        else if ((pc & 7) === 1 && (to & 7) !== (from & 7) && bd[to] === 0) flag = F_EP;
      }
      return from | (to << 6) | (promo << 18) | (kind << KS) | (flag << FS);
    }
    if (kind === K_LEAP) return from | ((a.to & 63) << 6) | ((a.mid & 63) << 12) | (K_LEAP << KS);
    if (kind === K_PIERCE) {
      // the screen follows from the board (so `over` may be omitted); fall back to a.over only off-line
      var pto = a.to & 63, over = pierceScreen(from, pto);
      if (over < 0) over = isInt(a.over, 0, 63) ? a.over : 0;
      return from | (pto << 6) | (over << 12) | (K_PIERCE << KS);
    }
    // the piece that comes back follows from the position, whatever the action names
    if (kind === K_REVIVE) return from | ((a.to & 63) << 6) | (revivePiece() << 18) | (K_REVIVE << KS);
    // a Vault jumps the square between its two ends; a Rampage's middle square is the canonical one (rampageMid)
    if (kind === K_VAULT) return from | ((a.to & 63) << 6) | ((((a.to & 63) + from) >> 1) << 12) | (K_VAULT << KS);
    if (kind === K_RAMPAGE) {
      var rto = a.to & 63, mid = rampageMid(from, rto);
      if (mid < 0) mid = isInt(a.mid, 0, 63) ? a.mid : 0;
      return from | (rto << 6) | (mid << 12) | (K_RAMPAGE << KS);
    }
    if (kind === K_SIDESTEP || kind === K_STEP || kind === K_PHASE || kind === K_BLINK) {
      return from | ((a.to & 63) << 6) | (kind << KS);
    }
    return from | ((a.target & 63) << 6) | (kind << KS);
  }

  /* ---------------- evaluation ---------------- */
  var VAL = [0, 100, 320, 330, 500, 900, 0];
  var PV = [0, 28, 55, 81, 106, 130, 152, 172, 189, 203, 214]; // power value, worth less near the cap
  // piece-square tables, written rank 8 first (white's view)
  var T_P = [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
    5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0,
    5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5,
    0, 0, 0, 0, 0, 0, 0, 0];
  var T_PE = [
    0, 0, 0, 0, 0, 0, 0, 0,
    90, 90, 90, 90, 90, 90, 90, 90,
    55, 55, 55, 55, 55, 55, 55, 55,
    32, 32, 32, 32, 32, 32, 32, 32,
    18, 18, 18, 18, 18, 18, 18, 18,
    8, 8, 8, 8, 8, 8, 8, 8,
    0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0];
  var T_N = [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -30, 0, 10, 15, 15, 10, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30,
    -30, 5, 10, 15, 15, 10, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50];
  var T_B = [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 5, 0, 0, 0, 0, 5, -10,
    -20, -10, -10, -10, -10, -10, -10, -20];
  var T_R = [
    0, 0, 0, 0, 0, 0, 0, 0,
    5, 10, 10, 10, 10, 10, 10, 5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    0, 0, 0, 5, 5, 0, 0, 0];
  var T_Q = [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5,
    -10, 5, 5, 5, 5, 5, 0, -10,
    -10, 0, 5, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20];
  var T_KM = [
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20,
    20, 30, 10, 0, 0, 10, 30, 20];
  var T_KE = [
    -50, -40, -30, -20, -20, -30, -40, -50,
    -30, -20, -10, 0, 0, -10, -20, -30,
    -30, -10, 20, 30, 30, 20, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30,
    -30, -10, 20, 30, 30, 20, -10, -30,
    -30, -30, 0, 0, 0, 0, -30, -30,
    -50, -30, -30, -30, -30, -30, -30, -50];
  var PSM = new Int32Array(15 * 64), PSE = new Int32Array(15 * 64);
  var PHW = new Int32Array(15);
  (function () {
    var tm = [null, T_P, T_N, T_B, T_R, T_Q, T_KM];
    var te = [null, T_PE, T_N, T_B, T_R, T_Q, T_KE];
    var ph = [0, 0, 1, 1, 2, 4, 0];
    for (var ty = 1; ty <= 6; ty++) {
      PHW[ty] = ph[ty]; PHW[8 + ty] = ph[ty];
      for (var sq = 0; sq < 64; sq++) {
        var r = sq >> 3, f = sq & 7, iw = (7 - r) * 8 + f, ib = r * 8 + f;
        PSM[ty * 64 + sq] = VAL[ty] + tm[ty][iw];
        PSE[ty * 64 + sq] = VAL[ty] + te[ty][iw];
        PSM[(8 + ty) * 64 + sq] = -(VAL[ty] + tm[ty][ib]);
        PSE[(8 + ty) * 64 + sq] = -(VAL[ty] + te[ty][ib]);
      }
    }
  })();

  // Manhattan distance from the centre (0 on d4/e4/d5/e5 .. 6 in a corner), for the mop-up term
  var CMD = new Int8Array(64);
  (function () {
    for (var sq = 0; sq < 64; sq++) {
      var f = sq & 7, r = sq >> 3;
      CMD[sq] = (f < 4 ? 3 - f : f - 4) + (r < 4 ? 3 - r : r - 4);
    }
  })();
  var MOPC = 24, MOPK = 10, MOPM = 10;   // per step of centre distance / king closeness / squares taken away
  // King of the hill: a king one or two steps from the hill (HILLW by distance), and the side that has just acted when its
  // king could reach one or more hill squares next turn (HILLT by how many)
  var HILLW = [0, 40, 15, 0], HILLT = [0, 90, 240, 240, 240];
  // Three-check: the checks a side has given (a third one ends the game before any evaluation)
  var CHKV = [0, 110, 350, 350];

  function shield(s) {
    var k = ksq[s], f = k & 7, r = k >> 3, pawn = s ? 9 : 1, dir = s ? -8 : 8, sc = 0;
    if (s === 0 ? r > 1 : r < 6) return -15;
    for (var df = -1; df <= 1; df++) {
      var ff = f + df;
      if (ff < 0 || ff > 7) continue;
      var s1 = k + dir + df;
      if (bd[s1] === pawn) sc += 12;
      else if (bd[s1 + dir] === pawn) sc += 6;
      else sc -= 10;
    }
    return sc;
  }

  // Material + piece-square tables + power + king shield + endgame mop-up. Rules v2 has no lasting effects
  // to score (v1's frozen / warded terms are gone); a Convert is scored by material itself (a pawn lost by
  // one side and gained by the other: about 2 pawns) and is searched like a capture, as is a Pierce.
  function evaluate() {
    var mg = 0, eg = 0, ph = 0, n = 0, heavy = 0, b0 = 0, b1 = 0, sq, pc, z, t;
    var m0 = 0, m1 = 0, q0 = 0, q1 = 0;   // material, and piece material without pawns, per side
    for (sq = 0; sq < 64; sq++) {
      pc = bd[sq];
      if (pc === 0) continue;
      z = pc * 64 + sq; mg += PSM[z]; eg += PSE[z]; ph += PHW[pc];
      t = pc & 7;
      if (t !== 6) {
        n++;
        if (pc < 8) { m0 += VAL[t]; if (t !== 1) q0 += VAL[t]; } else { m1 += VAL[t]; if (t !== 1) q1 += VAL[t]; }
        if (t === 1 || t === 4 || t === 5) heavy++;
        else if (t === 3) { if (pc === 3) b0++; else b1++; }
      }
    }
    // a lone king can still win on the hill, and a lone bishop or knight can give checks
    if (!hill && (n === 0 || (n === 1 && heavy === 0 && !check3))) return 0;
    if (ph > 24) ph = 24;
    var sc = ((mg * ph + eg * (24 - ph)) / 24) | 0;
    if (b0 >= 2) sc += 30;
    if (b1 >= 2) sc -= 30;
    sc += PV[pw[0]] - PV[pw[1]];
    if (ph > 6) sc += (((shield(0) - shield(1)) * ph) / 24) | 0;
    // Mop-up: a side a rook or more ahead in pieces (not just pawns) in an endgame drives the losing king
    // to the edge, brings its own king closer and takes squares away from the losing king, so the win
    // (mate, or stalemate: also a win since v2) comes before the 50-move rule.
    var dm = m0 - m1, dq = q0 - q1;
    if (ph <= 14 && ((dm >= 400 && dq >= 400) || (dm <= -400 && dq <= -400))) {
      var up = dm > 0 ? 0 : 1, wk = ksq[up ^ 1], sk = ksq[up], wpc = bd[wk], lst = KG[wk], free = 0, i, q;
      var kd = Math.abs((wk & 7) - (sk & 7)) + Math.abs((wk >> 3) - (sk >> 3));
      bd[wk] = 0;   // lift the losing king so a line through its square counts as covering the square behind
      for (i = 0; i < lst.length; i++) {
        q = bd[lst[i]];
        if ((q === 0 || (q >> 3) === up) && !attacked(lst[i], up)) free++;
      }
      bd[wk] = wpc;
      var mu = MOPC * CMD[wk] + MOPK * (14 - kd) + MOPM * (8 - free);
      sc += up === 0 ? mu : -mu;
    }
    if (hill) {
      var hw = HILLW[HILLD[ksq[0]]] - HILLW[HILLD[ksq[1]]], ht = HILLT[hillThreats(side ^ 1)];
      sc += hw + (side === 0 ? -ht : ht);
    }
    if (check3) sc += CHKV[chk[0]] - CHKV[chk[1]];
    if (half > 0) sc = (sc * (200 - (half > 100 ? 100 : half)) / 200) | 0;  // progress matters as the 50-move draw nears
    return side === 0 ? sc : -sc;
  }

  /* ---------------- search ---------------- */
  var MATE = 100000, INF = 10000000;
  var TTN = 1 << 18, TTM = TTN - 1;
  var ttK1 = null, ttK2, ttMv, ttSc, ttDp, ttFl;
  var KIL = new Int32Array(MAXPLY * 2);
  var HIST = new Int32Array(16 * 4096);   // by kind and from/to
  var nodes = 0, deadline = 0, stopS = false;
  var PK1 = new Int32Array(MAXPLY + 8), PK2 = new Int32Array(MAXPLY + 8);  // keys along the search path
  // Positions this instance was asked to search before (the game history as the bot saw it: one line, plies
  // increasing). A search node equal to one of them, inside the current reversible window, is scored as a draw.
  var MEMN = 512, memK1 = new Int32Array(MEMN), memK2 = new Int32Array(MEMN), memPly = new Int32Array(MEMN);
  var memCount = 0, memPos = 0;
  var repN = 0, repK1 = new Int32Array(MEMN), repK2 = new Int32Array(MEMN), repPly = new Int32Array(MEMN);

  function ttReset() {
    if (!ttK1) {
      ttK1 = new Int32Array(TTN); ttK2 = new Int32Array(TTN); ttMv = new Int32Array(TTN);
      ttSc = new Int32Array(TTN); ttDp = new Int8Array(TTN); ttFl = new Int8Array(TTN);
    } else {
      ttFl.fill(0);
    }
  }

  function scoreMoves(start, end, ttm, pl) {
    var k1 = KIL[pl * 2], k2 = KIL[pl * 2 + 1];
    for (var i = start; i < end; i++) {
      var m = MB[i];
      if (m === ttm) { SB[i] = 30000000; continue; }
      var kind = kindOf(m), to = (m >> 6) & 63, from = m & 63, promo = promoOf(m), sc, v;
      // King of the hill: the king's step or Blink onto the hill wins at once
      if (hill && HILLD[to] === 0 && (kind === K_MOVE || kind === K_BLINK) && (bd[from] & 7) === 6) { SB[i] = 29000000; continue; }
      // Atomic: a normal capture next to the other king blows it up (unless it takes the mover's own too)
      if (atomic && kind === K_MOVE && cheb(to, ksq[side ^ 1]) === 1 && (bd[to] !== 0 || flagOf(m) === F_EP)) { SB[i] = 29000000; continue; }
      if (kind === K_MOVE) {
        v = flagOf(m) === F_EP ? 1 : (bd[to] & 7);
        if (v) sc = 20000000 + VAL[v] * 16 - (bd[from] & 7) + (promo === 5 ? 8000 : 0);
        else if (promo) sc = promo === 5 ? 19000000 : -1000000 + promo;
        else if (m === k1) sc = 18000000;
        else if (m === k2) sc = 17900000;
        else sc = HIST[m & 4095];
      } else if (kind === K_CANNON) {
        sc = 20000000 + VAL[bd[to] & 7] * 16 - 1;
      } else if (kind === K_PIERCE) {
        sc = 20000000 + VAL[bd[to] & 7] * 16 - 5;           // a capture by the queen (MVV-LVA)
      } else if (kind === K_CONVERT) {
        sc = 20000000 + VAL[1] * 32 - 3;                     // a pawn won twice over: theirs gone, ours gained
      } else if (kind === K_REVIVE) {
        sc = 19500000 + VAL[promo];                          // a piece back: after the captures (a full meter keeps), before quiet moves
      } else if (kind === K_LEAP && bd[to] !== 0) {
        sc = 20000000 + VAL[bd[to] & 7] * 16 - 4;
      } else if ((kind === K_STEP || kind === K_PHASE || kind === K_VAULT || kind === K_RAMPAGE) && bd[to] !== 0) {
        sc = 20000000 + VAL[bd[to] & 7] * 16 - (bd[from] & 7);   // a capture by the piece itself (MVV-LVA)
      } else if (kind === K_CHARGE && promo) {
        sc = promo === 5 ? 18990000 : -1000000 + promo;
      } else if (m === k1) sc = 18000000;
      else if (m === k2) sc = 17900000;
      else sc = HIST[(kind << 12) | (m & 4095)] - 1;
      SB[i] = sc;
    }
  }

  function pick(i, end) {
    var bi = i, bs = SB[i];
    for (var j = i + 1; j < end; j++) if (SB[j] > bs) { bs = SB[j]; bi = j; }
    if (bi !== i) {
      var tm = MB[i]; MB[i] = MB[bi]; MB[bi] = tm;
      var ts = SB[i]; SB[i] = SB[bi]; SB[bi] = ts;
    }
    return MB[i];
  }

  function isQuiet(m) {
    var kind = kindOf(m);
    if (kind === K_CANNON || kind === K_PIERCE || kind === K_CONVERT || kind === K_REVIVE) return false;
    if (kind === K_MOVE) return bd[(m >> 6) & 63] === 0 && flagOf(m) !== F_EP && promoOf(m) === 0;
    if (kind === K_LEAP || kind === K_STEP || kind === K_PHASE || kind === K_VAULT || kind === K_RAMPAGE) return bd[(m >> 6) & 63] === 0;
    if (kind === K_CHARGE) return promoOf(m) === 0;
    return true;   // Sidestep, Blink
  }

  function qsearch(alpha, beta, pl, qd) {
    if ((++nodes & 1023) === 0 && Date.now() >= deadline) stopS = true;
    if (stopS) return 0;
    // King of the hill, Three-check and Atomic: the side that has just acted has won, or the side to move wins now (its
    // king onto the hill, its third check, or a blast that takes the other king)
    if (hill || check3 || atomic) {
      if (optionWon()) return -MATE + pl;
      if ((hill && hillReach()) || (check3 && chk[side] >= 2 && checkReach()) || (atomic && blastReach())) return MATE - pl - 1;
    }
    var stand = evaluate();
    if (stand >= beta || pl >= MAXPLY - 4) return stand;
    if (stand > alpha) alpha = stand;
    var start = msp, end = gen(start, G_POW | G_CAPS | (qd < QFIRST ? G_QFIRST : 0));
    msp = end;
    scoreMoves(start, end, 0, pl);
    var best = stand;
    for (var i = start; i < end; i++) {
      var m = pick(i, end);
      make(m);
      if (moverExposed()) { unmake(); continue; }
      var sc = -qsearch(-beta, -alpha, pl + 1, qd + 1);
      unmake();
      if (stopS) { msp = start; return 0; }
      if (sc > best) {
        best = sc;
        if (sc > alpha) { alpha = sc; if (sc >= beta) break; }
      }
    }
    msp = start;
    return best;
  }

  function search(depth, alpha, beta, pl) {
    if ((++nodes & 1023) === 0 && Date.now() >= deadline) stopS = true;
    if (stopS) return 0;
    // the side that has just acted won by the hill, a third check or a blast that took the other king
    if ((hill || check3 || atomic) && optionWon()) return -MATE + pl;
    var inChk = checked(side);
    if (inChk && pl < MAXPLY - 8) depth++;
    // repetition inside the search line: no rule ends the game, but such a cycle can only end in a
    // 50-move draw, so score it as a draw (lets the side ahead avoid perpetual-check loops)
    computeKey();
    var k1 = KEYL, k2 = KEYH;
    PK1[pl] = k1; PK2[pl] = k2;
    for (var r = pl - 2; r >= 0 && r >= pl - half; r -= 2) if (PK1[r] === k1 && PK2[r] === k2) return 0;
    for (r = 0; r < repN; r++) {
      if (repK1[r] === k1 && repK2[r] === k2 && repPly[r] < ply && repPly[r] >= ply - half) return 0;
    }
    // status() order: no legal action (checkmate, or stalemate: both lose for the side to move) beats
    // the 50-move and insufficient-material draws, so search scores those nodes the same way
    if (half >= 100 || insufficient()) return hasLegal() ? 0 : -MATE + pl;
    if (depth <= 0) {
      // frontier: a node in check was extended above, so only stalemate needs a look before quiescence
      if (!inChk && !mobile()) return -MATE + pl;
      return qsearch(alpha, beta, pl, 0);
    }
    if (pl >= MAXPLY - 4) return evaluate();

    var ti = k1 & TTM, ttm = 0;
    if (ttFl[ti] !== 0 && ttK1[ti] === k1 && ttK2[ti] === k2) {
      ttm = ttMv[ti];
      if (ttDp[ti] >= depth) {
        var ts = ttSc[ti], fl = ttFl[ti];
        if (ts > MATE - 1000) ts -= pl; else if (ts < -MATE + 1000) ts += pl;
        if (fl === 1) return ts;
        if (fl === 2 && ts >= beta) return ts;
        if (fl === 3 && ts <= alpha) return ts;
      }
    }

    var start = msp, end = gen(start, G_POW);
    msp = end;
    scoreMoves(start, end, ttm, pl);
    var best = -INF, bestM = 0, legal = 0, a0 = alpha;
    for (var i = start; i < end; i++) {
      var m = pick(i, end);
      var quiet = isQuiet(m);
      make(m);
      if (moverExposed()) { unmake(); continue; }
      legal++;
      var sc;
      if (legal === 1) sc = -search(depth - 1, -beta, -alpha, pl + 1);
      else {
        sc = -search(depth - 1, -alpha - 1, -alpha, pl + 1);
        if (sc > alpha && sc < beta && !stopS) sc = -search(depth - 1, -beta, -alpha, pl + 1);
      }
      unmake();
      if (stopS) { msp = start; return 0; }
      if (sc > best) {
        best = sc; bestM = m;
        if (sc > alpha) {
          alpha = sc;
          if (sc >= beta) {
            if (quiet) {
              if (KIL[pl * 2] !== m) { KIL[pl * 2 + 1] = KIL[pl * 2]; KIL[pl * 2] = m; }
              var hi = (kindOf(m) << 12) | (m & 4095);
              HIST[hi] += depth * depth;
              if (HIST[hi] > 1000000) for (var h = 0; h < HIST.length; h++) HIST[h] >>= 1;
            }
            break;
          }
        }
      }
    }
    msp = start;
    // no legal action: checkmate AND stalemate both lose for the side to move (rules version 2)
    if (legal === 0) return -MATE + pl;
    var flag = best >= beta ? 2 : (best > a0 ? 1 : 3);
    var ss = best;
    if (ss > MATE - 1000) ss += pl; else if (ss < -MATE + 1000) ss -= pl;
    ttK1[ti] = k1; ttK2[ti] = k2; ttMv[ti] = bestM; ttSc[ti] = ss;
    ttDp[ti] = depth > 127 ? 127 : depth; ttFl[ti] = flag;
    return best;
  }

  function makeRng(seed) {
    if (seed === undefined || seed === null) return Math.random;
    var a = typeof seed === 'number' ? Math.floor(seed) >>> 0 : fnv(2166136261, String(seed)) >>> 0;
    return function () { a = (a + 0x6D2B79F5) | 0; return mb32(a); };
  }

  var lastInfo = null;

  // A root score as a forced win in sight: the turns it takes the mover, this one included; negative when it is the
  // other side that wins; 0 when neither does.
  function winIn(sc) { return sc > MATE - 1000 ? (MATE - sc + 1) >> 1 : sc < 1000 - MATE ? -((MATE + sc) >> 1) : 0; }

  function bestAction(st, opts) {
    lastInfo = { depth: 0, score: 0, win: 0, nodes: 0, ms: 0 }; // nothing searched, unless plan() says otherwise
    if (!st || st.end) return null;
    var a, k, near;
    planning = true;
    try { a = plan(st, opts || {}); } finally { planning = false; }
    // the piece a Revive really brings back (st is still loaded)
    if (a && a.t === 'revive') a.piece = LET.charAt(revivePiece());
    near = lastInfo.near || [];
    for (k = 0; k < near.length; k++) if (near[k].a.t === 'revive') near[k].a.piece = LET.charAt(revivePiece());
    return a;
  }

  // The bot's choice in st, which stays loaded; a Revive in it, or in the near list, still names the piece it was
  // planned with. Its score and depth come from the last pass that finished, unless the time cut a later pass short
  // after a move had beaten the previous best in it: then from that move, whose score there is exact.
  // opts.near (a margin, 100 = a pawn): searchInfo().near also lists the other actions that score at most that much below
  // the best at the same depth, best first, each as { a, score }. Each gets a search of its own with the window open above
  // the margin, in a time budget of their own (opts.nearMs, else timeMs); those left when it runs out aren't listed. One
  // that scores above the best is the best from then on. Without a near list when a forced mate is in sight.
  // opts.proveMs: a forced win or loss that a Revive could change is claimed (searchInfo().win) only if it is proved in that
  // many ms for every piece the Revive may bring back (fwProve).
  function plan(st, opts) {
    var t0 = Date.now();
    var maxD = (opts.depth | 0) > 0 ? Math.min(opts.depth | 0, 30) : 1;
    var tms = +opts.timeMs > 0 ? +opts.timeMs : 1000;
    var noise = +opts.noise > 0 ? +opts.noise : 0;
    load(st);
    computeKey(); PK1[0] = KEYL; PK2[0] = KEYH;
    // Remember this root. Entries at its ply or later belong to a line that was taken back (Undo) or to an
    // earlier game, so they go; a root more than 2 plies past the newest entry (the bot acts every other ply)
    // is no continuation of it, so the memory starts afresh.
    while (memCount && memPly[(memPos + MEMN - 1) % MEMN] >= ply) { memPos = (memPos + MEMN - 1) % MEMN; memCount--; }
    if (memCount && ply - memPly[(memPos + MEMN - 1) % MEMN] > 2) memCount = 0;
    memK1[memPos] = KEYL; memK2[memPos] = KEYH; memPly[memPos] = ply;
    memPos = (memPos + 1) % MEMN; if (memCount < MEMN) memCount++;
    // earlier roots inside the reversible window, newest first
    repN = 0;
    for (j = 2; j <= memCount; j++) {
      i = (memPos + MEMN - j) % MEMN;
      if (memPly[i] < ply - half) break;
      repK1[repN] = memK1[i]; repK2[repN] = memK2[i]; repPly[repN] = memPly[i]; repN++;
    }
    var rm = legalList(G_POW), n = rm.length, i, j;
    if (n === 0) return null;
    if (n === 1) { lastInfo = { depth: 0, score: 0, win: 0, nodes: 0, ms: Date.now() - t0 }; return toAction(rm[0]); }
    var rng = makeRng(opts.seed);
    var jit = new Array(n), order = new Array(n), rsc = new Array(n);
    for (i = 0; i < n; i++) jit[i] = noise ? Math.round((rng() * 2 - 1) * noise) : 0;
    ttReset(); KIL.fill(0); HIST.fill(0);
    for (i = 0; i < n; i++) MB[i] = rm[i];
    scoreMoves(0, n, 0, 0);
    for (i = 0; i < n; i++) { order[i] = i; rsc[i] = SB[i]; }
    order.sort(function (x, y) { return rsc[y] - rsc[x]; });
    msp = 0;
    deadline = t0 + tms; stopS = false; nodes = 0;
    var bestIdx = order[0], bestScore = 0, bestDepth = 0, cut = false, tLast = 0, tLast2 = 0;
    for (var d = 1; d <= maxD; d++) {
      var alpha = -INF, iterBest = -1;
      for (j = 0; j < n; j++) {
        i = order[j];
        var jt = jit[i], a0 = alpha - jt, sc;
        make(rm[i]);
        if (j === 0) sc = -search(d - 1, -INF, -a0, 1);
        else {
          sc = -search(d - 1, -a0 - 1, -a0, 1);
          if (!stopS && sc > a0) sc = -search(d - 1, -INF, -a0, 1);
        }
        unmake();
        if (stopS) break;
        sc += jt;
        rsc[i] = sc;
        if (sc > alpha) { alpha = sc; iterBest = i; }
      }
      if (stopS) {
        // the first move searched is the previous best: a pass cut short counts only through a move that beat it there
        if (iterBest >= 0 && iterBest !== order[0]) { bestIdx = iterBest; bestScore = alpha; bestDepth = d; cut = true; }
        break;
      }
      bestIdx = iterBest; bestScore = alpha; bestDepth = d;
      if (alpha - jit[bestIdx] >= MATE - 1000) break;   // forced mate found: shortest one is final
      // Start the next iteration only if it can finish: it costs at least as much again as everything so far (so
      // past 45% of the time it can't), and more when the last iterations grew faster (ratios of the times they
      // finished at, floored at 10 ms so that tiny early iterations don't count).
      var el = Date.now() - t0, grow = 2;
      if (d >= 2) grow = Math.max(grow, el / Math.max(tLast, 10));
      if (d >= 3) grow = Math.max(grow, tLast / Math.max(tLast2, 10));
      // alpha-beta's odd/even effect: the step to an odd depth grows the tree more than the shallow steps before it
      // show (they are mostly quiescence), so allow twice as much
      if (d % 2 === 0) grow *= 2;
      if (el > tms * 0.45 || el * grow > tms) break;
      tLast2 = tLast; tLast = el;
      var bI = bestIdx;
      order.sort(function (x, y) { return x === bI ? -1 : y === bI ? 1 : rsc[y] - rsc[x]; });
    }
    var near = null, margin = +opts.near > 0 ? +opts.near : 0;
    if (margin && bestDepth > 0 && Math.abs(bestScore - jit[bestIdx]) < MATE - 1000) {
      var first = bestIdx;
      near = [];
      deadline = Date.now() + (+opts.nearMs > 0 ? +opts.nearMs : tms); stopS = false;
      for (j = 0; j < n; j++) {
        i = order[j];
        if (i === first) continue;
        // a root action scores at least `floor` when its reply scores at most -floor: search the reply with beta just
        // above that, so that a score inside the window is exact
        var floor = bestScore - margin;
        make(rm[i]);
        var ns = -search(bestDepth - 1, -INF, 1 - (floor - jit[i]), 1) + jit[i];
        unmake();
        if (stopS) break;
        if (ns > bestScore) { near.push({ i: bestIdx, score: bestScore }); bestIdx = i; bestScore = ns; }
        else if (ns >= floor) near.push({ i: i, score: ns });
      }
      near = near.filter(function (x) { return x.score >= bestScore - margin; });
      near.sort(function (x, y) { return y.score - x.score; });
      if (Math.abs(bestScore - jit[bestIdx]) >= MATE - 1000) near = null; // a forced mate came in sight
    }
    load(st);
    // a forced loss only when every action has been searched to that depth
    var win = winIn(bestScore - jit[bestIdx]);
    if (cut && win < 0) win = 0;
    if (win && +opts.proveMs > 0 && !fwProve(rm[bestIdx], win, +opts.proveMs)) win = 0;
    lastInfo = { depth: bestDepth, score: bestScore, win: win, nodes: nodes, ms: Date.now() - t0 };
    if (near) lastInfo.near = near.map(function (x) { return { a: toAction(rm[x.i]), score: x.score }; });
    return toAction(rm[bestIdx]);
  }

  /* ---------------- puzzles (MODES.md G) ----------------
   * forcedWin, defence and makePuzzle: an AND-OR search on the loaded position with make/unmake. The attacker needs one
   * action that wins against every reply. After each action the side to move with no legal action has lost (checkmate,
   * or stalemate: a win since v2); otherwise the 50-move rule or insufficient material is a draw, which is no win.
   * planning is off here, so a Revive brings back the real piece. Move ints are only compared, never taken apart: a
   * power is told from a move by toAction(m).t. */
  var FWK = new Int32Array(16);                         // per ply from the root: the last refutation / win found there
  var fwStop = Infinity, fwAbort = false, fwNodes = 0;   // makePuzzle's deadline, or a proof's
  var fwAny = false;                                     // a proof: a Revive may bring back any captured piece (fwProve)

  // the side to move has lost: the other side won by a blast, the hill or its third check, or the side to move has no
  // legal action (mobile() is exact only when not in check)
  function noAction() { return optionWon() || (checked(side) ? !hasLegal() : !mobile()); }
  function drawn() { return half >= 100 || insufficient(); }
  // the loaded position is over: won by a blast, the hill or a third check, no legal action, or a draw
  function fwOver() { return optionOver() || !hasLegal() || drawn(); }

  // does `test` pass with m made? In a proof (fwAny) a Revive must pass with each piece it may bring back
  function fwMade(m, test) {
    var b = side << 3, t, r;
    if (!fwAny || kindOf(m) !== K_REVIVE) { make(m); r = test(); unmake(); return r; }
    for (t = 2; t <= 5; t++) {
      if (DEAD[b + t] === 0) continue;
      make((m & ~(7 << 18)) | (t << 18)); r = test(); unmake();
      if (!r) return false;
    }
    return true;
  }

  // The search plans every Revive with one piece, but nobody knows which one it will bring back. So does the win (or loss,
  // win < 0) it found for the root action m hold whichever piece that is? True at once when no meter can be full in time;
  // else proved within ms, or false.
  function fwProve(m, win, ms) {
    var k = Math.abs(win), most = k * (2 + surge), ok;
    if (!(pw[0] + most >= MAXP && (DRAFT[0] & 64) === 0) && !(pw[1] + most >= MAXP && (DRAFT[1] & 64) === 0)) return true;
    if (k > 7) return false; // FWK's plies
    fwAny = true; fwStop = Date.now() + ms; fwAbort = false;
    FWK.fill(0); msp = 0;
    ok = win > 0 ? fwMade(m, function () { return fwAfter(k - 1, 1); }) : fwDef(k, 0);
    ok = ok && !fwAbort;
    fwAny = false; fwStop = Infinity; fwAbort = false;
    return ok;
  }

  // the attacker to move with k actions left: does one of them force the win?
  function fwAtt(k, pl) {
    if ((++fwNodes & 255) === 0 && Date.now() > fwStop) fwAbort = true;
    if (fwAbort) return false;
    var start = msp, end = gen(start, G_POW), kil = FWK[pl], ok = false, i, m = 0;
    msp = end;
    if (kil) for (i = start; i < end; i++) if (MB[i] === kil) { MB[i] = MB[start]; MB[start] = kil; break; }
    for (i = start; i < end && !ok; i++) {
      m = MB[i];
      ok = fwMade(m, function () { return !moverExposed() && fwAfter(k - 1, pl + 1); });
    }
    msp = start;
    if (ok) FWK[pl] = m;
    return ok && !fwAbort;
  }

  // the attacker has just acted and has k more actions, the defender to move: has the attacker won by force?
  function fwAfter(k, pl) {
    if (noAction()) return true;
    if (k <= 0 || drawn()) return false;
    return fwDef(k, pl);
  }

  // the defender to move, the attacker k actions after it: true iff every reply loses. Replies that refute fast come
  // first: the last refutation at this ply, then checks, then captures (and Convert, Revive, promotions).
  function fwDef(k, pl) {
    var start = msp, end = gen(start, G_POW), kil = FWK[pl], ok = true, i, m, q;
    msp = end;
    for (i = start; i < end; i++) {
      m = MB[i]; q = isQuiet(m);
      make(m);
      SB[i] = moverExposed() ? -1 : m === kil ? 8 : (checked(side) ? 4 : 0) + (q ? 0 : 2);
      unmake();
    }
    for (i = start; i < end; i++) {
      m = pick(i, end);
      if (SB[i] < 0) break;
      if (!fwMade(m, function () { return !noAction() && !drawn() && fwAtt(k, pl + 1); })) { ok = false; FWK[pl] = m; break; }
    }
    msp = start;
    return ok && !fwAbort;
  }

  // the legal actions (move ints) of the side to move that win within k; only the first one found when `one`
  function fwRoot(k, one) {
    var lst = legalList(G_POW), out = [];
    FWK.fill(0);
    for (var i = 0; i < lst.length && !fwAbort; i++) {
      make(lst[i]);
      var w = fwAfter(k - 1, 1);
      unmake();
      if (w && !fwAbort) { out.push(lst[i]); if (one) break; }
    }
    return out;
  }

  // forcedWin(state, n) -> { win, moves }: every first action of the side to move that forces checkmate or a
  // stalemate-win within n of its own actions, whatever the defence. A finished state: { win: false, moves: [] }.
  function forcedWin(st, n) {
    var res = { win: false, moves: [] };
    if (!st || st.end) return res;
    n = Math.max(1, n | 0);
    load(st);
    if (fwOver()) return res;
    var lst = fwRoot(n, false);
    for (var i = 0; i < lst.length; i++) res.moves.push(toAction(lst[i]));
    res.win = lst.length > 0;
    return res;
  }

  // the attacker to move: the actions it needs to force the win, 1..n; n + 1 when it can't within n, n + 2 when the
  // game is drawn, n + 3 when the attacker has already lost
  function fwNeed(n) {
    if (noAction()) return n + 3;
    if (drawn()) return n + 2;
    for (var k = 1; k <= n; k++) if (fwAtt(k, 0)) return k;
    return n + 1;
  }

  // defence(state, n) -> Action | null: the side to move's reply to an attacker with n actions left: the legal action
  // after which the attacker needs the most actions to force the win, ties broken by the evaluation (quiescence) for
  // the defender, then by generation order
  function defence(st, n) {
    if (!st || st.end) return null;
    n = Math.max(0, n | 0);
    load(st);
    if (fwOver()) return null;
    var lst = legalList(G_POW), best = 0, bk = -1, be = 0, i, k, e;
    deadline = Infinity; stopS = false;
    FWK.fill(0);
    for (i = 0; i < lst.length; i++) {
      make(lst[i]);
      k = fwNeed(n);
      e = k > n + 1 ? 0 : -qsearch(-INF, INF, 1, 0);
      unmake();
      if (k > bk || (k === bk && e > be)) { bk = k; be = e; best = i; }
    }
    return toAction(lst[best]);
  }

  var PZ_PIECE = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
  var PZ_THEME = { charge: 'the pawn\u2019s charge', leap: 'the double leap', convert: 'a pawn changes sides',
    cannon: 'the cannon\u2019s reach', pierce: 'through the screen', revive: 'back from the fallen' };

  // The loaded position as a puzzle in exactly n, or null: a forced win in n and none faster, one first action (by
  // the position it leaves: two Leap paths to one square count once), and a main line where the attacker uses a power.
  function puzzleAt(st, n) {
    load(st);
    if (fwOver()) return null;
    if (n > 1 && fwRoot(n - 1, true).length) return null;
    var wins = fwRoot(n, false);
    if (!wins.length || fwAbort) return null;
    var i, k1 = 0, k2 = 0;
    for (i = 0; i < wins.length; i++) {
      make(wins[i]); computeKey(); unmake();
      if (i === 0) { k1 = KEYL; k2 = KEYH; } else if (KEYL !== k1 || KEYH !== k2) return null;
    }
    var cur = st, sol = [], power = null, first = null, a, j, w, r;
    for (r = n; r >= 1; r--) {
      if (r === n) { load(st); a = toAction(wins[0]); }
      else {
        // any winning action does; a power shows the puzzle's theme better
        w = forcedWin(cur, r).moves;
        if (!w.length || fwAbort) return null;
        a = w[0];
        for (j = 0; j < w.length; j++) if (w[j].t !== 'move') { a = w[j]; break; }
      }
      if (!first) first = a;
      if (!power && a.t !== 'move') power = a.t;
      sol.push(notation(cur, a)); cur = apply(cur, a);
      if (r > 1) {
        a = defence(cur, r - 1);
        if (!a) break;
        sol.push(notation(cur, a)); cur = apply(cur, a);
      }
    }
    var s = status(cur);
    if (!power || !s.over || s.result !== (st.turn === 'w' ? '1-0' : '0-1')) return null;
    var pn = POWERS.filter(function (p) { return p.t === power; })[0];
    var theme = PZ_THEME[power] || 'the ' + (pn ? pn.name.toLowerCase() : power);
    return {
      n: n, st: encode(st), sol: sol,
      title: (s.reason === 'checkmate' ? 'Mate in ' : 'Win in ') + n + ': ' + theme,
      hint: 'Start with your ' + PZ_PIECE[CODE[st.b.charAt(first.from)] & 7] + '.'
    };
  }

  // makePuzzle({seed, timeMs, n}) -> { n, st, sol, title, hint } | null. Self-play by the bot (depth 2 with noise,
  // seeded) from the standard start; at each turn a seeded sample of the side to move's actions (all of them for
  // n = 1) gives the candidates: the positions they leave, the other side to move. The first candidate that is a
  // puzzle in exactly n (n = 1 or 2) wins. Deterministic for a seed given enough time; null after timeMs.
  function makePuzzle(o) {
    o = o || {};
    var n = (o.n | 0) === 2 ? 2 : 1;
    var tms = +o.timeMs > 0 ? +o.timeMs : 8000;
    var seed = o.seed === undefined || o.seed === null ? Math.floor(Math.random() * 4294967296) : o.seed;
    var rng = makeRng(seed), st = newGame(), res = null, i, j, t, acts, idx;
    fwStop = Date.now() + tms; fwAbort = false;
    try {
      while (!res && !fwAbort && Date.now() < fwStop) {
        if (st.ply >= 160 || status(st).over) st = newGame();
        acts = legalActions(st);
        idx = [];
        for (i = 0; i < acts.length; i++) idx.push(i);
        for (i = idx.length - 1; i > 0; i--) { j = Math.floor(rng() * (i + 1)); t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
        if (n > 1 && idx.length > 6) idx.length = 6;
        for (i = 0; i < idx.length && !res && !fwAbort && Date.now() < fwStop; i++) {
          res = puzzleAt(apply(st, acts[idx[i]]), n);
        }
        if (res || fwAbort || Date.now() >= fwStop) break;
        st = apply(st, bestAction(st, { depth: 2, timeMs: 1e6, noise: 40, seed: Math.floor(rng() * 4294967296) }));
      }
    } finally { fwStop = Infinity; fwAbort = false; }
    return res;
  }

  /* ---------------- public API ---------------- */
  function name(sq) { return FILES.charAt(sq & 7) + ((sq >> 3) + 1); }
  function sqOf(s) {
    s = String(s || '').toLowerCase();
    var f = FILES.indexOf(s.charAt(0)), r = parseInt(s.charAt(1), 10) - 1;
    if (f < 0 || !(r >= 0 && r < 8) || s.length !== 2) return -1;
    return r * 8 + f;
  }

  // newGame(opts?): opts = { surge, shuffle, seed, pw, hill, check3, atomic, clock: null | {base, inc} } (MODES.md A-E,
  // I-K). No opts: the standard game. pw = {w, b}: each side's powers, 'AABAAB' (P N B R Q K; A standard, B draft) or
  // {P: 'sidestep', ...}. With check3 the state counts the checks each side gives (chk). A clock that decode() would
  // refuse (whole seconds, base 1..36000, inc 0..600) throws: newGame makes no such state.
  function newGame(opts) {
    if (opts && opts.clock && !validOpt({ clock: opts.clock })) throw new Error('PowerChess: invalid clock');
    var pwIn = opts && opts.pw !== undefined && opts.pw !== null ? opts.pw : null;
    if (pwIn !== null && (typeof pwIn !== 'object' || Array.isArray(pwIn))) throw new Error('PowerChess: bad pw');
    var opt = normOpt(opts && {
      surge: opts.surge, shuffle: opts.shuffle, clock: opts.clock, hill: opts.hill, check3: opts.check3, atomic: opts.atomic,
      pw: pwIn ? { w: pwLetters(pwIn.w), b: pwLetters(pwIn.b) } : null
    });
    var back = STD_BACK;
    if (opt && opt.shuffle) {
      var seed = opts.seed;   // a number or a string; none: a random setup
      if (seed === undefined || seed === null) seed = Math.floor(Math.random() * 4294967296);
      back = shuffleBack(makeRng(seed));
    }
    var st = {
      b: back + 'PPPPPPPP................................pppppppp' + back.toLowerCase(),
      turn: 'w', pw: { w: STARTP, b: STARTP }, cs: back === STD_BACK ? 'KQkq' : '', ep: -1,
      frz: [], wd: [], half: 0, ply: 0,
      caps: { w: '', b: '' }
    };
    if (opt && opt.check3) st.chk = { w: 0, b: 0 };
    st.last = null; st.end = null;
    if (opt) st.opt = opt;
    return st;
  }

  function legalActions(st, opts) {
    if (st.end) return [];
    load(st);
    var lst = legalList(opts && opts.powers === false ? 0 : G_POW);
    var out = new Array(lst.length);
    for (var i = 0; i < lst.length; i++) out[i] = toAction(lst[i]);
    return out;
  }

  function actionsFrom(st, sq) {
    return legalActions(st).filter(function (a) { return a.from === sq; });
  }

  function nz(v) { return v === undefined || v === null ? null : v; }
  // a = a legal action, b = the query. A Pierce's or a Vault's `over` and a Rampage's `mid` follow from its from/to, so
  // they may be left out of the query; when given they must match.
  function sameAction(a, b) {
    return a.t === b.t && nz(a.from) === nz(b.from) && nz(a.to) === nz(b.to) &&
      (nz(a.mid) === nz(b.mid) || (a.t === 'rampage' && nz(b.mid) === null)) &&
      nz(a.target) === nz(b.target) && nz(a.promo) === nz(b.promo) &&
      (nz(b.over) === null || nz(a.over) === nz(b.over));
  }

  function isLegal(st, a) {
    if (!a || typeof a !== 'object') return false;
    var lst = legalActions(st);
    for (var i = 0; i < lst.length; i++) if (sameAction(lst[i], a)) return true;
    return false;
  }

  function apply(st, a) {
    load(st);
    var m = fromAction(a);
    var act = toAction(m);
    var mover = side;
    make(m);
    var k = usp - 1, cap = U_CAP[k], x, q;
    var caps = { w: (st.caps && st.caps.w) || '', b: (st.caps && st.caps.b) || '' };
    if (cap) { if (mover === 0) caps.w += PCH.charAt(cap); else caps.b += PCH.charAt(cap); }
    // Atomic: each piece the blast took (the capturing piece first, then from a1 to h8) is lost by its side: it joins the
    // other side's captures, kings never
    for (x = k * 9; x < k * 9 + U_XN[k]; x++) {
      q = U_XP[x];
      if ((q & 7) !== 6) { if (q < 8) caps.b += PCH.charAt(q); else caps.w += PCH.charAt(q); }
    }
    if (act.t === 'revive') {
      // the piece is back on the board, so it leaves the opponent's captures
      var ck = mover === 0 ? 'b' : 'w', ch = mover === 0 ? act.piece : act.piece.toLowerCase(), ci = caps[ck].lastIndexOf(ch);
      if (ci >= 0) caps[ck] = caps[ck].slice(0, ci) + caps[ck].slice(ci + 1);
    }
    return exportState(caps, act, null, normOpt(st.opt));
  }

  function inCheck(st, s) {
    load(st);
    var who = s === undefined || s === null ? side : (s === 'b' || s === 1 ? 1 : 0);
    return checked(who);
  }

  function status(st) {
    load(st);
    var check = checked(side);
    if (st.end) return { over: true, result: st.end.result, reason: st.end.reason === 'time' ? 'time' : 'resign', check: check };
    // Atomic: a blast took the side to move's king, before anything else
    if (atomic && kgone) return { over: true, result: kgone & 1 ? '0-1' : '1-0', reason: 'explosion', check: false };
    // King of the hill: a king on it has won for its side (it got there by its own action), before anything else
    if (hill && (HILLD[ksq[0]] === 0 || HILLD[ksq[1]] === 0)) {
      return { over: true, result: HILLD[ksq[0]] === 0 ? '1-0' : '0-1', reason: 'hill', check: check };
    }
    // Three-check: a side's third check has won, before checkmate, stalemate and the draws
    if (check3 && (chk[0] >= 3 || chk[1] >= 3)) return { over: true, result: chk[0] >= 3 ? '1-0' : '0-1', reason: 'checks', check: check };
    if (!hasLegal()) {
      // the side to move loses: checkmate, or stalemate (a win for the side that delivered it since v2)
      return { over: true, result: side ? '1-0' : '0-1', reason: check ? 'checkmate' : 'stalemate', check: check };
    }
    if (half >= 100) return { over: true, result: '1/2-1/2', reason: 'fifty', check: check };
    if (insufficient()) return { over: true, result: '1/2-1/2', reason: 'material', check: check };
    return { over: false, result: null, reason: null, check: check };
  }

  function cloneState(st) {
    var o = {
      b: st.b, turn: st.turn, pw: { w: st.pw.w, b: st.pw.b }, cs: st.cs, ep: st.ep,
      frz: [], wd: [], half: st.half, ply: st.ply,   // always empty since rules version 2
      caps: { w: st.caps.w, b: st.caps.b }
    };
    var opt = normOpt(st.opt);
    if (opt && opt.check3) o.chk = chkOf(st);   // Three-check: the checks given, after the captures
    o.last = st.last ? normAction(st.last) : null;
    o.end = st.end ? { result: st.end.result, reason: st.end.reason } : null;
    if (opt) o.opt = opt;
    return o;
  }

  // powersOf(state, side?): the POWERS entry of each piece type for side 'w' | 'b' (default: the side to move)
  function powersOf(st, s) {
    var who = s === undefined || s === null ? st.turn : (s === 'b' || s === 1 ? 'b' : 'w');
    var p = st.opt && st.opt.pw && typeof st.opt.pw[who] === 'string' ? st.opt.pw[who] : STD_PW, out = {};
    for (var i = 0; i < 6; i++) out[PW_PIECES.charAt(i)] = POWERS[p.charAt(i) === 'B' ? i + 6 : i];
    return out;
  }

  // isStart(state): is it the starting position of a game with its own options, as newGame with that opt (and some seed)
  // returns it?
  function isStart(st) {
    if (!validState(st)) return false;
    var opt = normOpt(st.opt), back = st.b.slice(0, 8);
    if (opt && opt.shuffle) {
      if (back === STD_BACK || back.split('').sort().join('') !== 'BBKNNQRR') return false;
      var b1 = back.indexOf('B'), b2 = back.lastIndexOf('B'), k = back.indexOf('K');
      if ((b1 & 1) === (b2 & 1) || !(back.indexOf('R') < k && back.lastIndexOf('R') > k)) return false;
      if (st.cs !== '') return false;
    } else if (back !== STD_BACK || st.cs !== 'KQkq') return false;
    if (st.b !== back + 'PPPPPPPP................................pppppppp' + back.toLowerCase()) return false;
    if (st.turn !== 'w' || st.pw.w !== STARTP || st.pw.b !== STARTP || st.ep !== -1 || st.half !== 0 || st.ply !== 0) return false;
    if ((st.frz && st.frz.length) || (st.wd && st.wd.length)) return false;
    if (st.chk && (st.chk.w || st.chk.b)) return false;   // Three-check: no check given yet
    return st.caps.w === '' && st.caps.b === '' && !st.last && !st.end;
  }

  function resign(st, s) {
    var who = s === undefined || s === null ? st.turn : (s === 'b' || s === 1 ? 'b' : 'w');
    var n = cloneState(st);
    n.ply = st.ply + 1;
    n.end = { result: who === 'w' ? '0-1' : '1-0', reason: 'resign' };
    return n;
  }

  // flag(state, side): side's clock ran out (MODES.md E). It loses, unless the other side has only its king: then a draw.
  // In a King of the hill game a lone king can still win, so it loses then too.
  function flag(st, s) {
    var who = s === undefined || s === null ? st.turn : (s === 'b' || s === 1 ? 'b' : 'w');
    var other = who === 'w' ? /[pnbrq]/ : /[PNBRQ]/;
    var n = cloneState(st);
    n.ply = st.ply + 1;
    var lone = !other.test(st.b) && !(st.opt && st.opt.hill);
    n.end = { result: lone ? '1/2-1/2' : who === 'w' ? '0-1' : '1-0', reason: 'time' };
    return n;
  }

  function notation(st, a) {
    // v1 / v2 actions (in a saved game's history) are only named, never applied
    if (a && a.t === 'ward') return 'Ward B' + name(a.from & 63) + '\u2192' + name(a.target & 63);
    if (a && a.t === 'freeze') return 'Freeze Q' + name(a.from & 63) + '\u2192' + name(a.target & 63);
    if (a && a.t === 'swap') return 'Swap K' + name(a.from & 63) + '\u2194' + name(a.target & 63);
    load(st);
    var m = fromAction(a);
    var kind = kindOf(m), from = m & 63, to = (m >> 6) & 63, promo = promoOf(m);
    var pc = bd[from], ty = pc & 7, txt;
    var DASH = '\u2013', TIMES = '\u00d7', ARROW = '\u2192';
    if (kind === K_MOVE) {
      var flag = flagOf(m), capt = flag === F_EP || bd[to] !== 0;
      if (flag === F_CASTLE) txt = to > from ? 'O-O' : 'O-O-O';
      else if (ty === 1) {
        txt = (capt ? FILES.charAt(from & 7) + 'x' : '') + name(to) + (promo ? '=' + LET.charAt(promo) : '');
      } else {
        var lst = legalList(0), amb = false, sameF = false, sameR = false;
        for (var i = 0; i < lst.length; i++) {
          var om = lst[i], of = om & 63;
          if (of !== from && ((om >> 6) & 63) === to && bd[of] === pc) {
            amb = true;
            if ((of & 7) === (from & 7)) sameF = true;
            if ((of >> 3) === (from >> 3)) sameR = true;
          }
        }
        var dis = '';
        if (amb) dis = !sameF ? FILES.charAt(from & 7) : (!sameR ? String((from >> 3) + 1) : name(from));
        txt = LET.charAt(ty) + dis + (capt ? 'x' : '') + name(to);
      }
    } else if (kind === K_CHARGE) {
      txt = 'Charge ' + name(from) + DASH + name(to) + (promo ? '=' + LET.charAt(promo) : '');
    } else if (kind === K_LEAP) {
      txt = 'Leap N' + name(from) + DASH + name(midOf(m)) + (bd[to] !== 0 ? TIMES : DASH) + name(to);
    } else if (kind === K_RAMPAGE) {
      txt = 'Rampage Q' + name(from) + DASH + name(midOf(m)) + (bd[to] !== 0 ? TIMES : DASH) + name(to);
    } else if (kind === K_SIDESTEP) txt = 'Sidestep ' + name(from) + DASH + name(to);
    else if (kind === K_STEP || kind === K_PHASE || kind === K_VAULT || kind === K_BLINK) {
      txt = POWERS[kind - 1].name + ' ' + LET.charAt(ty) + name(from) + (bd[to] !== 0 ? TIMES : DASH) + name(to);
    } else if (kind === K_CONVERT) txt = 'Convert B' + name(from) + ARROW + name(to);
    else if (kind === K_CANNON) txt = 'Cannon R' + name(from) + TIMES + name(to);
    else if (kind === K_PIERCE) txt = 'Pierce Q' + name(from) + TIMES + name(to);
    else txt = 'Revive K' + name(from) + ARROW + LET.charAt(promo) + name(to);
    var after = apply(st, a);
    var s2 = status(after);
    if (s2.reason === 'checkmate') txt += '#';
    else if (s2.check) txt += '+';
    return txt;
  }

  // only the fields its type has (SPEC section 2's shapes), in this order, which encode() keeps
  function normAction(a) {
    var t = a.t, o = { t: t, from: a.from }, move = t === 'move', moves = move || t === 'charge';
    var viaMid = t === 'leap' || t === 'rampage', viaOver = t === 'pierce' || t === 'vault';
    if (viaMid) o.mid = a.mid;
    if (viaOver) o.over = a.over;
    // Convert, Cannon and the v1 / v2 powers name a target; every other action a square it goes to
    if (t === 'convert' || t === 'cannon' || LEGACY.indexOf(t) >= 0) o.target = a.target;
    else o.to = a.to;
    if (moves && a.promo) o.promo = a.promo;
    if (t === 'revive' && a.piece) o.piece = a.piece;
    if (a.cap && (move || viaMid || viaOver || t === 'step' || t === 'phase')) o.cap = true;
    if (move && a.castle) o.castle = a.castle;
    if (move && a.ep) o.ep = true;
    return o;
  }

  function encode(st) { return JSON.stringify(cloneState(st)); }

  function isInt(v, lo, hi) { return typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi; }
  // `last` of a saved state; v1 'ward' / 'freeze' and v2 'swap' actions are still accepted there
  function validAction(a) {
    if (!a || typeof a !== 'object' || !isInt(a.from, 0, 63)) return false;
    if (KIND_NAME.indexOf(a.t) < 0 && LEGACY.indexOf(a.t) < 0) return false;
    if (a.t === 'move' || a.t === 'charge') {
      if (!isInt(a.to, 0, 63)) return false;
      if (a.promo !== undefined && !(typeof a.promo === 'string' && a.promo.length === 1 && 'QRBN'.indexOf(a.promo) >= 0)) return false;
      if (a.castle !== undefined && a.castle !== 'K' && a.castle !== 'Q') return false;
    } else if (a.t === 'leap' || a.t === 'rampage') {
      if (!isInt(a.to, 0, 63) || !isInt(a.mid, 0, 63)) return false;
    } else if (a.t === 'pierce' || a.t === 'vault') {
      if (!isInt(a.to, 0, 63) || !isInt(a.over, 0, 63)) return false;
    } else if (a.t === 'sidestep' || a.t === 'step' || a.t === 'phase' || a.t === 'blink') {
      if (!isInt(a.to, 0, 63)) return false;
    } else if (a.t === 'revive') {
      if (!isInt(a.to, 0, 63)) return false;
      if (a.piece !== undefined && !(typeof a.piece === 'string' && a.piece.length === 1 && 'NBRQ'.indexOf(a.piece) >= 0)) return false;
    } else if (!isInt(a.target, 0, 63)) return false;
    return true;
  }
  // state.opt: booleans surge / shuffle / hill / check3 / atomic, clock null or {base: 1..36000 s, inc: 0..600 s}, pw {w, b}
  // of 6 A/B letters each; nothing else
  function validOpt(o) {
    if (typeof o !== 'object' || Array.isArray(o)) return false;
    for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k) && ['surge', 'shuffle', 'clock', 'hill', 'check3', 'atomic', 'pw'].indexOf(k) < 0) return false;
    if (o.pw !== undefined && o.pw !== null) {
      if (typeof o.pw !== 'object' || Array.isArray(o.pw)) return false;
      for (k in o.pw) if (Object.prototype.hasOwnProperty.call(o.pw, k) && k !== 'w' && k !== 'b') return false;
      if (typeof o.pw.w !== 'string' || typeof o.pw.b !== 'string' || !/^[AB]{6}$/.test(o.pw.w) || !/^[AB]{6}$/.test(o.pw.b)) return false;
    }
    if (o.surge !== undefined && typeof o.surge !== 'boolean') return false;
    if (o.shuffle !== undefined && typeof o.shuffle !== 'boolean') return false;
    if (o.hill !== undefined && typeof o.hill !== 'boolean') return false;
    if (o.check3 !== undefined && typeof o.check3 !== 'boolean') return false;
    if (o.atomic !== undefined && typeof o.atomic !== 'boolean') return false;
    if (o.clock !== undefined && o.clock !== null &&
      (typeof o.clock !== 'object' || !isInt(o.clock.base, 1, 36000) || !isInt(o.clock.inc, 0, 600))) return false;
    return true;
  }
  function validState(o) {
    if (!o || typeof o !== 'object') return false;
    if (typeof o.b !== 'string' || o.b.length !== 64 || !/^[.PNBRQKpnbrqk]{64}$/.test(o.b)) return false;
    var wk = o.b.split('K').length - 1, bk = o.b.split('k').length - 1;
    if (wk > 1 || bk > 1) return false;
    // Atomic: a finished game lacks the king the last action blew up, the side to move's
    if (wk + bk < 2 && !(wk + bk === 1 && o.opt && o.opt.atomic === true && (o.turn === 'w' ? wk : bk) === 0)) return false;
    if (/[Pp]/.test(o.b.slice(0, 8)) || /[Pp]/.test(o.b.slice(56))) return false;
    if (o.turn !== 'w' && o.turn !== 'b') return false;
    if (!o.pw || !isInt(o.pw.w, 0, MAXP) || !isInt(o.pw.b, 0, MAXP)) return false;
    if (typeof o.cs !== 'string' || !/^K?Q?k?q?$/.test(o.cs)) return false;
    if (!isInt(o.ep, -1, 63)) return false;
    // the square a pawn just passed over moving two squares (by Charge too, even onto the last rank): with White to move,
    // ranks 2..6 (1..5 counted from 0); with Black to move, ranks 3..7
    if (o.ep >= 0 && (o.turn === 'w' ? (o.ep >> 3) < 1 || (o.ep >> 3) > 5 : (o.ep >> 3) < 2 || (o.ep >> 3) > 6)) return false;
    // frz / wd: always [] since rules version 2. A v1 save may hold frozen / warded squares: they are
    // checked for shape like before (garbage is still rejected) and then cleared by cloneState().
    var frz = o.frz === undefined ? [] : o.frz, wd = o.wd === undefined ? [] : o.wd, i;
    if (!Array.isArray(frz) || !Array.isArray(wd) || frz.length > 8 || wd.length > 8) return false;
    for (i = 0; i < frz.length; i++) if (!isInt(frz[i], 0, 63) || 'Kk'.indexOf(o.b.charAt(frz[i])) >= 0) return false;
    for (i = 0; i < wd.length; i++) if (!isInt(wd[i], 0, 63) || 'Kk'.indexOf(o.b.charAt(wd[i])) >= 0) return false;
    if (!isInt(o.half, 0, 100000) || !isInt(o.ply, 0, 1000000)) return false;
    if (!o.caps || typeof o.caps.w !== 'string' || typeof o.caps.b !== 'string') return false;
    if (!/^[PNBRQpnbrq]{0,40}$/.test(o.caps.w) || !/^[PNBRQpnbrq]{0,40}$/.test(o.caps.b)) return false;
    if (o.last !== null && o.last !== undefined && !validAction(o.last)) return false;
    if (o.end !== null && o.end !== undefined) {
      if (typeof o.end !== 'object' || ['1-0', '0-1', '1/2-1/2'].indexOf(o.end.result) < 0) return false;
      if (o.end.reason !== 'resign' && o.end.reason !== 'time') return false;
    }
    if (o.opt !== null && o.opt !== undefined && !validOpt(o.opt)) return false;
    // Three-check's count of the checks each side has given: 0..3, and only in a Three-check game
    if (o.chk !== null && o.chk !== undefined) {
      if (typeof o.chk !== 'object' || !isInt(o.chk.w, 0, 3) || !isInt(o.chk.b, 0, 3)) return false;
      if (!o.opt || o.opt.check3 !== true) return false;
    }
    return true;
  }

  function decode(str) {
    var o = typeof str === 'string' ? JSON.parse(str) : str;
    if (!validState(o)) throw new Error('PowerChess: invalid state');
    if (o.last === undefined) o.last = null;
    if (o.end === undefined) o.end = null;
    return cloneState(o);
  }

  function perftRec(depth, mode) {
    var start = msp, end = gen(start, mode), cnt = 0;
    msp = end;
    for (var i = start; i < end; i++) {
      make(MB[i]);
      if (!moverExposed()) cnt += depth <= 1 ? 1 : perftRec(depth - 1, mode);
      unmake();
    }
    msp = start;
    return cnt;
  }

  function perft(st, depth, opts) {
    load(st);
    if (depth <= 0) return 1;
    return perftRec(depth, opts && opts.powers === false ? 0 : G_POW);
  }

  function evaluateState(st) { load(st); return evaluate(); }

  function fromFEN(fen, p) {
    var parts = String(fen).trim().split(/\s+/);
    var rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('PowerChess: bad FEN');
    var b = new Array(64);
    for (var i = 0; i < 64; i++) b[i] = '.';
    for (var r = 0; r < 8; r++) {
      var rank = 7 - r, f = 0, row = rows[r];
      for (var j = 0; j < row.length; j++) {
        var ch = row.charAt(j);
        if (ch >= '1' && ch <= '8') f += ch.charCodeAt(0) - 48;
        else { if (f < 8) b[rank * 8 + f] = ch; f++; }
      }
    }
    var turn = parts[1] === 'b' ? 'b' : 'w';
    var c = parts[2] && parts[2] !== '-' ? csStr(csBits(parts[2])) : '';
    var e = parts[3] && parts[3] !== '-' ? sqOf(parts[3]) : -1;
    var hm = parseInt(parts[4], 10) || 0, fm = parseInt(parts[5], 10) || 1;
    p = p || {};
    return {
      b: b.join(''), turn: turn, pw: { w: clampP(p.w), b: clampP(p.b) }, cs: c, ep: e, frz: [], wd: [],
      half: hm, ply: (fm - 1) * 2 + (turn === 'b' ? 1 : 0), caps: { w: '', b: '' }, last: null, end: null
    };
  }

  function toFEN(st) {
    var rows = [];
    for (var r = 7; r >= 0; r--) {
      var row = '', e = 0;
      for (var f = 0; f < 8; f++) {
        var ch = st.b.charAt(r * 8 + f);
        if (ch === '.') e++;
        else { if (e) { row += e; e = 0; } row += ch; }
      }
      if (e) row += e;
      rows.push(row);
    }
    return rows.join('/') + ' ' + st.turn + ' ' + (st.cs || '-') + ' ' + (st.ep >= 0 ? name(st.ep) : '-') +
      ' ' + st.half + ' ' + (Math.floor(st.ply / 2) + 1);
  }

  var api = {
    COST: COST, MAXP: MAXP, POWERS: POWERS,
    PRESETS: {
      beginner: { depth: 1, timeMs: 300, noise: 1200 },
      easy: { depth: 1, timeMs: 300, noise: 150 },
      medium: { depth: 2, timeMs: 700, noise: 25 },
      hard: { depth: 5, timeMs: 1500, noise: 10 }
    },
    name: name, sq: sqOf,
    newGame: newGame,
    legalActions: legalActions,
    actionsFrom: actionsFrom,
    apply: apply,
    isLegal: isLegal,
    inCheck: inCheck,
    status: status,
    resign: resign,
    flag: flag,
    powersOf: powersOf,
    isStart: isStart,
    notation: notation,
    encode: encode,
    decode: decode,
    perft: perft,
    evaluate: evaluateState,
    bestAction: bestAction,
    fromFEN: fromFEN,
    toFEN: toFEN,
    searchInfo: function () { return lastInfo; },
    forcedWin: forcedWin,
    defence: defence,
    makePuzzle: makePuzzle
  };
  return api;
}
if (typeof module !== 'undefined') module.exports = PowerChess;
