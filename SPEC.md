# Super Chess — spec (rules version 5)

Version 5 changes (from version 4): **Power Surge starts at 1** for both sides, just like a standard game. Normal moves
still earn 2. Online protocol `v:7`. The page also offers a Beginner bot below Easy.

Version 4 changes (from version 3): **game options** (MODES.md) that a game may switch on: Power Surge, Shuffle start, a
**power draft** with six more powers, King of the hill, Three-check, Atomic and clocks (§1 "Game options"); with none of them a
game is exactly version 3's, down to its encoding. Puzzles (§2, §3). Online protocol `v:6`.

Version 3 changes (from version 2): power is **earned by normal moves**: a turn spent on a power earns none (v2 gave +1 at
the start of every turn), and both sides start with 1. King Royal swap → **Revive**. Online protocol `v:4`.
Everything else unchanged.

Version 2 changes (from version 1): Bishop Ward → **Convert**; Queen Freeze → **Pierce**; **stalemate is a win** for the side
that delivers it (was a draw).

An original chess variant: normal chess, plus every piece type has one special power.
Each side spends **power** (an energy meter, 0–10) to use them. Play vs a bot, two players on one
device, or online with a friend, solve puzzles, or learn the powers in a story that plays them.

## 1. Rules

Standard chess board, setup and movement, with castling, en passant and promotion (Q/R/B/N).
White moves first. On your turn you take exactly ONE action: a normal move, OR one power.

### Power meter
- Each side has power 0..10 (cap 10). Both sides start the game with 1.
- A turn spent on a normal move earns +1 after the move. A turn spent on a power earns nothing.
- Capturing an enemy piece by any means (normal capture, en passant, Leap, Cannon, Pierce, and the draft powers Step,
  Phase, Vault and Rampage) gives the capturer +1, on top of the +1 for a normal move. So a normal capture earns +2, a
  capture by a power +1 (cap 10).
- Using a power spends its cost. You can only use a power you can afford.

### The six powers (one per piece type)
| Piece | Power | Cost | Effect |
|---|---|---|---|
| Pawn | **Charge** | 1 | Move straight forward exactly two squares from any rank other than its starting rank, if both squares are empty. Cannot capture. Promotes if it lands on the last rank. Can be taken en passant (like any two-square pawn advance). |
| Knight | **Leap** | 2 | Make two knight jumps in one turn. The first jump must land on an empty square; the second may land on an empty square or capture an enemy piece (never a king). The final square cannot be the start square. |
| Bishop | **Convert** | 4 | An enemy **pawn** on a square diagonally adjacent to the bishop (one of the 4 touching diagonal squares) switches to your side, staying on its square. The bishop does not move. It now moves as YOUR pawn (your forward direction; if it stands on your pawn starting rank it may double-step; on your 7th rank it promotes on its next step). Not a capture (no +1 power), but it is irreversible, so it resets the 50-move clock. Legal only if your king is not in check afterwards (so it can remove a checking pawn). |
| Rook | **Cannon** | 4 | The rook fires along one rank or file without moving. The first piece in that direction, if it is within 4 squares, is an enemy and is not a king, is destroyed. (If the first piece is a friend, a king, or further than 4 squares, there is no shot in that direction.) Counts as a capture (+1 power, resets the 50-move clock). |
| Queen | **Pierce** | 3 | Along any of her 8 lines, the queen passes over empty squares, then jumps over exactly ONE piece of either colour (the *screen*, any piece including a king), then over any empty squares, and captures the next piece if it is an enemy non-king, moving onto its square. No range limit. Counts as a capture (+1 power, resets the 50-move clock). |
| King | **Revive** | 10 | Needs a full meter and spends all of it. One of your captured knights, bishops, rooks or queens (never a pawn), picked at random, comes back onto an empty square next to your king that you choose. Not a capture (no +1 power), but it is irreversible, so it resets the 50-move clock. Castling rights are kept. Legal only if your king is not in check afterwards (so in check it must block the check). |

**Revive: which piece comes back.** Each captured knight, bishop, rook and queen of the mover is equally likely, but the
position decides, so both online pages and the bot always agree and an Undo can't draw again:
- the pool, in the order knights, bishops, rooks, queens: the mover's pieces among the captures of the opponent
  (`caps.b` for White's pieces, `caps.w` for Black's; pawns don't count); `n` = its size (no Revive when 0);
- `r` = the first number of `makeRng(b + ply)` (the board string, then the ply in decimal): FNV-1a 32-bit over that text,
  then one mulberry32 step, as `bestAction`'s `seed` (§2);
- the piece is `pool[floor(r * n)]`. It is the same for every target square of that position.

### Game options (rules version 5, MODES.md)
A game may switch on any of these; with none of them it is exactly the game above. Online they need protocol `v:7` (§4).
- **Power Surge**: both sides start with 1 power. A normal move earns +2 instead of +1. A power still earns
  nothing; the capture bonus stays +1.
- **Shuffle start**: the back-rank pieces start in a random order (bishops on opposite-coloured squares, the king between
  the rooks, never the standard order), Black's mirroring White's file for file. No castling.
- **Power draft**: before the game each side picks, for each piece type, its standard power or the draft power below.
  Each piece type has exactly one power per side.
- **King of the hill**: a king that reaches one of the four centre squares d4, e4, d5, e5 (the *hill*) by its own side's
  action wins at once (reason `hill`). It gets there only by a legal action: a step, onto an empty hill square or taking an
  enemy piece there, or a Blink; never into check. No draw by insufficient material, and a time-out loses even against a
  lone king, since a lone king can still reach the hill.
- **Three-check**: a side that gives check three times wins at once (reason `checks`). A check is any action, a power
  too, after which the other king is attacked; the state counts each side's checks (`chk`, §2). Only bare kings are a
  material draw, since a lone bishop or knight can still give checks.
- **Atomic**: a capture by a normal move explodes (§1 "The blast"). A king never captures, a move whose blast takes your
  own king is illegal, and one whose blast takes the other king wins at once (reason `explosion`). Powers capture as
  always, without a blast, so a power still never takes a king.
- **Clock**: each side has a time budget plus an increment per action. A side whose clock reaches 0 loses (reason
  `time`), unless the other side has only its king (and the game isn't King of the hill): then it is a draw.

### The blast (Atomic only)
- A capture by a **normal move** sets off a blast on its **capture square**, the square the capturing piece lands on (en
  passant too: the capturing pawn's new square, not the taken pawn's).
- The blast removes the captured piece, the capturing piece, and every piece **other than a pawn** on the eight squares
  around the capture square, of either side, **kings too**. Pawns there stay.
- **Powers never explode**: a capture by Leap, Cannon, Pierce, Step, Phase, Vault or Rampage takes only its target, as
  in every game, and a power never takes a king. (Every capture exploding would let a power blow up a king from afar:
  with Leap and Pierce, White could win by force in two moves from the start.)
- **A king never captures**: no king step onto an enemy piece (Blink never captures anyway).
- **Your own king**: a move whose blast would take it is illegal, whatever else the blast takes.
- **The other king**: a move whose blast takes it wins at once, reason `explosion`, even if it leaves your own king
  attacked.
- The capture earns its +1 power once, however many pieces the blast takes, and resets the 50-move clock.
- Every piece the blast takes is lost by its side, as if captured: it joins the other side's captures (`caps`, §2), so a
  side's own pieces lost in its own blast join its opponent's list, and a Revive can bring it back. Kings never join the
  lists. A king or rook blown off its starting square takes its castling rights with it.

### The draft powers
| Piece | Power | Cost | Effect |
|---|---|---|---|
| Pawn | **Sidestep** | 1 | Move one square directly left or right onto an empty square. No capture. A pawn move (it resets the 50-move clock) that sets no en passant square; a pawn sidestepping along its starting rank keeps its double step. |
| Knight | **Step** | 1 | Move one square in any of the 8 directions, onto an empty square or capturing an enemy non-king piece there. |
| Bishop | **Phase** | 2 | Move along one diagonal past at least one piece of either colour (kings included), landing on an empty square or capturing an enemy non-king piece on the landing square. Friends and kings are only passed over; enemies may be passed over or taken. So only squares a normal bishop move can't reach. |
| Rook | **Vault** | 2 | Jump over the piece orthogonally next to the rook (either colour, kings included) to the square directly beyond it, which must be empty or hold an enemy non-king piece (captured). |
| Queen | **Rampage** | 4 | Two queen moves in one turn: the first ends on an empty square, the second on an empty square or capturing an enemy non-king piece. Only final squares one normal queen move can't reach on the current board (pins and check aside), never the start square. One action per final square: its middle square is the first that works, looking up, down, right, left, up-right, up-left, down-right, down-left (towards rank 8 is up), nearer squares first. |
| King | **Blink** | 2 | Move to an EMPTY square exactly two squares away (Chebyshev distance 2), never into check, even out of check. No capture. It ends both of that side's castling rights. Not a pawn move or capture, so the 50-move count goes on. |

### Check, mate, draws
- Check is defined by normal attacks only (pawn diagonals, knight jumps, sliding lines, king adjacency).
  Powers never capture or target a king.
- Any action (move or power) that leaves your own king in check is illegal.
- **Checkmate**: side to move is in check and has no legal action, powers included. **Stalemate** (not in check, no legal action, powers included) is a **WIN for the side that delivered it** (the side NOT to move). `status()` reports `{over:true, result: winner, reason:'stalemate'}`.
- **King of the hill** (that option only): a king on a hill square has won for its side, reason `hill`. This comes before
  everything else in `status()` but a resignation or time-out (`end`): a king that reaches the hill wins even if the same
  action checkmates, stalemates or completes the 50-move count. (A king gets there only by its own side's action, and two
  kings can never both stand on the hill, whose four squares all touch.)
- **Three-check** (that option only): an action after which the other side's king is attacked is a check for the side
  that acted, whatever the action was. A side with three checks has won, reason `checks`: after the hill and before
  everything else, so a third check wins even if it also checkmates, stalemates or completes the 50-move count.
- **Atomic** (that option only): while the two kings stand next to each other, neither is in check, since a capture of
  either would blow up both: a king may step next to the other king, and stay on an attacked square there. A capture
  next to a king that would blow it up isn't check, and a side may leave its king where one could. A side whose king has
  been blown up has lost, reason `explosion`: first in `status()` after `end`'s. With Three-check, checks are counted the
  same way (never while the kings touch). Castling is as always: never from, through or onto an attacked square. A piece
  next to the other king can't be taken by a normal move (its blast would take the taker's own king), but a power may
  take it.
- **50-move rule**: 100 plies with no capture (any kind), no pawn move (incl. Charge and Sidestep), no Convert and no
  Revive → draw.
- **Insufficient material**: K v K, K+B v K, K+N v K → draw (even if a later Revive could bring a piece back). Not in a
  King of the hill game, where a lone king can still win; in a Three-check game only K v K.
- **Resignation** ends the game. Online, if both players resign at the same moment, the game is a draw.
- No threefold repetition rule.

### Timing of effects (exact)
- Turn change inside `apply()`: (1) perform the action, paying a power's cost; (2) the mover gains +1 for a capture and +1
  for a normal move (cap 10); (3) switch side. The side to move gains nothing when its turn begins.
- There are no lasting effects any more (version 2 removed Ward and Freeze). `frz` and `wd` stay in the state for
  compatibility but are always `[]`; `decode()` of an old saved state clears them.

## 2. Engine API (`engine.js`)

The whole engine is ONE self-contained function with no outside references, so its `toString()` can be
shipped into a Web Worker:

```js
function PowerChess() { /* ... */ return api; }
if (typeof module !== 'undefined') module.exports = PowerChess;
```

Squares: `0..63`, `sq = rank*8 + file`, rank 0 = White's back rank ("1"), file 0 = "a". So a1=0, h1=7, a8=56, e1=4.
`api.name(sq)` → "e4"; `api.sq("e4")` → 28.

State (plain JSON-able object, treated as immutable by callers):
```js
{
  b: string,            // 64 chars, index = sq; 'PNBRQK' white, 'pnbrqk' black, '.' empty
  turn: 'w' | 'b',
  pw: { w: number, b: number },            // power
  cs: string,           // castling rights subset of "KQkq" or ""
  ep: number,           // en passant target square or -1
  frz: [],              // always empty since version 2 (kept for compatibility)
  wd: [],               // always empty since version 2 (kept for compatibility)
  half: number,         // 50-move clock in plies
  ply: number,          // plies played
  caps: { w: string, b: string },          // pieces captured BY white / BY black, as piece letters (a Revive takes its piece back out;
                        // with Atomic every piece a blast takes is listed under its opponent, its own blasts' too)
  chk?: { w: number, b: number },          // Three-check only: checks given BY white / BY black, 0..3 (stops at 3)
  last: Action | null,  // the action that produced this state
  end: null | { result: '1-0'|'0-1'|'1/2-1/2', reason: 'resign'|'time' } // resignation ('1/2-1/2' when both resigned at
                        // once, online) or a time-out (flag)
  opt?: { surge: bool, shuffle: bool, clock: null | { base, inc }, hill?: true, check3?: true, atomic?: true,
          pw?: { w: 'AAAAAA', b: 'AAAAAA' } }
                        // game options (MODES.md); only present when one is on, keys in this order
}
```
`opt` (MODES.md A): absent in a standard game, so its state and encoding are exactly rules version 3's.
`surge`: a normal move earns +2 instead of +1 (MODES.md B). `shuffle`: the game started from a
shuffled back rank, with no castling (MODES.md C); the board itself holds the setup. `clock`: base (1..36000) and increment
(0..600) in seconds, stored for the page, which runs the clocks (MODES.md E). `pw`: the power draft (MODES.md D), one
letter per piece type in the order P N B R Q K for each side, `A` for the standard power and `B` for the draft one; present
only when some letter is `B` (an all-`A` `pw` decodes away). `hill`: King of the hill (MODES.md I), present only when on
(`hill: false` decodes away). `check3`: Three-check (MODES.md J), present only when on, and with it the state's `chk`
(a Three-check state without `chk` decodes with both counts 0; `decode` rejects a `chk` without `check3`). `atomic`:
Atomic (MODES.md K), present only when on; a finished Atomic game's board lacks the king its last action blew up, the
side to move's, and `decode` accepts a missing king only there. `decode` rejects any other key or shape.

Actions (plain objects):
```js
{ t:'move',   from, to, promo?:'Q'|'R'|'B'|'N', cap?:true, castle?:'K'|'Q', ep?:true }
{ t:'charge', from, to, promo? }
{ t:'leap',   from, mid, to, cap?:true }
{ t:'convert', from /*bishop*/, target /*enemy pawn square*/ }
{ t:'cannon', from /*rook*/,   target }
{ t:'pierce', from /*queen*/,  over /*screen square*/, to, cap:true }
{ t:'revive', from /*king*/,   to /*empty square next to it*/, piece:'N'|'B'|'R'|'Q' }
// the draft powers (opt.pw)
{ t:'sidestep', from, to }
{ t:'step',    from, to, cap?:true }
{ t:'phase',   from, to, cap?:true }
{ t:'vault',   from /*rook*/,  over /*the jumped square*/, to, cap?:true }
{ t:'rampage', from /*queen*/, mid /*the first move's square*/, to, cap?:true }
{ t:'blink',   from, to }
```
A Vault's `over` and a Rampage's `mid` follow from the board, like a Pierce's `over`: `isLegal` matches them when the
query gives them and ignores them when it leaves them out; `apply` and `notation` work them out. A Leap's `mid` is part of
the action (each path is its own action).
Promotion: `legalActions` returns one action per promotion piece (Q, R, B, N).
Revive: `piece` is the uppercase type letter for both colours (like `promo`). `apply` and `notation` take the piece from
the position (§1), whatever the action says; `isLegal` matches by t/from/to.
A saved state's `last` may still be a v2 `{ t:'swap', from, target }` (or v1 `ward` / `freeze`): `decode` accepts it and
`notation` names it ("Swap Ke1↔g1"), but it is never generated or applied.

Functions on `api`:
- `COST` = `{charge:1, leap:2, convert:4, cannon:4, pierce:3, revive:10, sidestep:1, step:1, phase:2, vault:2, rampage:4,
  blink:2}`; `MAXP` = 10
- `POWERS` = array of `{t, piece:'P'|'N'|'B'|'R'|'Q'|'K', name, cost, std, text}` — display names/rules text (short,
  plain): the six standard powers (`std: true`), then the six draft ones (`std: false`), each in the order P N B R Q K.
- `newGame(opts?)` → state. `opts = { surge, shuffle, seed, pw, hill, check3, atomic, clock }`, each optional; no opts →
  the standard game. With `check3` the state has `chk: {w: 0, b: 0}`.
  `shuffle` with a `seed` (number or string) is deterministic; without one it is random. `pw = {w, b}`: each side a
  6-letter `A`/`B` string (P N B R Q K) or a map such as `{P:'sidestep', Q:'rampage'}`; a missing piece or side gets the
  standard power. Anything else (other letters, unknown keys, a power of another piece) throws, and so does a `clock`
  that `decode` would refuse (not whole seconds, base outside 1..36000, increment outside 0..600).
- `powersOf(state, side?)` → `{P, N, B, R, Q, K}`: the `POWERS` entries of that side ('w' | 'b', default the side to move).
- `isStart(state)` → whether the state is the starting position of a game with its own `opt`: the standard back rank, or
  with `shuffle` a valid shuffled one; pawns; both meters 1, including with Surge; castling `KQkq` (none when shuffled); no en
  passant square, captures, `last` or `end`; ply and the 50-move count 0; no checks given (`chk`); White to move.
- `legalActions(state, opts?)` → Action[]; `opts.powers === false` → normal chess moves only (for perft).
- `actionsFrom(state, sq)` → legal actions whose `from === sq`
- `apply(state, action)` → new state (does not mutate input). Assumes legality. With `opt.atomic`, after a normal capture
  the captured piece joins the mover's `caps` first, then each piece the blast takes, the capturing piece first and the
  others from a1 to h8, joins its opponent's (kings never).
- `isLegal(state, action)` → bool (matches against `legalActions` by t/from/to/mid/target/promo)
- `inCheck(state, side?)` → bool (default side to move); with `opt.atomic` never while the kings touch or once a king is gone
- `status(state)` → `{ over, result: '1-0'|'0-1'|'1/2-1/2'|null, reason: 'checkmate'|'stalemate'|'explosion'|'hill'|'checks'|'fifty'|'material'|'resign'|'time'|null, check }`
  (after `end`'s reasons: `explosion` (only with `opt.atomic`), `hill` (only with `opt.hill`), `checks` (only with
  `opt.check3`), then `checkmate` or `stalemate`, `fifty`, `material` (never with `opt.hill`, only bare kings with
  `opt.check3`))
- `resign(state, side)` → new state with `end` set (ply + 1, everything else unchanged)
- `flag(state, side?)` → like `resign`, for a side whose clock ran out (default: the side to move): it loses, reason
  `'time'`, unless the other side has only its king in a game without `opt.hill`, then `'1/2-1/2'`.
- `notation(stateBefore, action)` → short text. Normal moves in SAN-like form ("e4", "Nxf7", "O-O", "exd6", "e8=Q", "+"/"#" suffix).
  Powers: "Charge e4–e6", "Leap Nb1–c3–e4", "Leap Nb1–c3×e4", "Convert Bc4→d5", "Cannon Ra1×a5", "Pierce Qd1×d7", "Revive Ke1→Nd2" (+ "+"/"#" suffix when it gives check/mate).
  Draft powers: "Sidestep e4–d4", "Step Nf3–g4" / "Step Nf3×g4", "Phase Bc1–g5" / "Phase Bc1×g5", "Vault Ra1–a3" /
  "Vault Ra1×a3", "Rampage Qd1–d4–h8" / "Rampage Qd1–d4×h8", "Blink Ke1–g1".
- `encode(state)` → compact string (JSON is fine, must stay under 1500 bytes); `decode(str)` → state. Round-trips exactly.
  `decode` refuses a malformed state, including an en passant square no two-square pawn advance leaves (ranks 2–6 with
  White to move, 3–7 with Black to move); of `last` it keeps only the fields the action's type has (shapes above).
- `perft(state, depth, opts)` → leaf count (opts forwarded to legalActions).
- `evaluate(state)` → centipawns from the side-to-move's view.
- `searchInfo()` → `{ depth, score, win, nodes, ms }` of this instance's last `bestAction`: its action's score in
  centipawns (the mover's view), the depth of that score, and `win`, the turns the mover needs to win by force, this one
  included (negative: the other side wins by force in that many; 0: neither is in sight). The score and depth are the last
  finished pass's, unless the time cut a later pass short after a move had beaten the previous best in it: then that
  move's, which is the action; such a pass never claims a forced loss, since not every action was searched. With a single
  legal action, or none (`bestAction` returns `null`), nothing is searched, so they are all 0. After a `bestAction` with
  `near`, also `near`: `[{ a, score }]`, best first.
- `bestAction(state, { depth, timeMs, noise, seed, near, nearMs, proveMs })` → Action. Negamax + alpha-beta, iterative deepening
  up to `depth` while under `timeMs` (no new iteration once the earlier ones show it couldn't finish in time; the step
  to an odd depth is assumed to grow twice as fast as the steps before it), quiescence on captures of every kind
  (normal, en passant, Leap, Cannon, Pierce, Step, Phase, Vault, Rampage; Leap and Rampage ones only in its first two
  plies, one per target square, since chains of them run long), Convert, Revive (only in its first two plies, onto the
  first square next to the king the enemy doesn't attack) and queen promotions (Charge ones too), never a Sidestep or a
  Blink, which take nothing; move ordering (MVV-LVA, promotions, Revive after the
  captures, killer/history optional). `noise` = random centipawn jitter at the root for weaker
  play; deterministic when `seed` is given. `near` (centipawns): afterwards each other action gets a search of its own at the
  depth of the best's score, with the window open above the best score less `near`; those that score that much or more go
  in `searchInfo().near` with their scores. One that scores above the best is the best from then on (the action returned),
  and the list holds what is within `near` of it. These searches have a time budget of their own (`nearMs`, else
  `timeMs`), and the actions left when it runs out aren't listed. No `near` list when a forced mate is in sight. The search
  plans every Revive with one piece, so a forced win or loss it finds may hang on which piece comes back: with `proveMs`,
  `searchInfo().win` claims one that a Revive could change only once it is proved, in at most that many ms, for every piece the
  Revive may bring back, and is 0 otherwise (the action stays the same). Must never return an
  illegal action; must return quickly on positions with a single legal action. Evaluation: material (P100 N320 B330
  R500 Q900), piece-square tables, power value (~20–30 cp per point, worth less near the cap), king safety basics, mate
  scores by distance.
  King of the hill (`opt.hill`): a node where the side that has just acted stands on the hill scores as mated for the side
  to move, and a quiescence node where the side to move can put its king on the hill (a step or a Blink, never into check)
  as its mate in one; a king's action onto the hill is searched first. The evaluation adds, for each side, a bonus for a
  king one or two steps from the hill, and for the side that has just acted about a pawn more when its king could reach
  a hill square on its next turn (a step or a Blink onto one the side to move doesn't attack), more than two pawns with
  two such squares. Bare kings are no draw there.
  Three-check (`opt.check3`): the search counts checks as it goes (each action that leaves the other king attacked), and
  the position key includes both counts. A node where the side that has just acted has three checks scores as mated for
  the side to move, and a quiescence node where the side to move has two and can give check as its mate in one. The
  evaluation adds about a pawn for the first check a side has given and three and a half for two. A lone minor piece is
  no draw there.
  Atomic (`opt.atomic`): the search plays the blasts out (make/unmake restore every piece they take). A node whose side to
  move has lost its king scores as mated, and a quiescence node where the side to move has a legal normal capture whose
  blast takes the other king as its mate in one; such captures are searched first. Check isn't extended while the kings
  touch.
  The bot must not know which piece a Revive will bring back, since the players can't see it coming: its search plans
  every Revive, either side's, with the middle piece of the pool (`pool[n >> 1]`, §1), and a Revive it returns, or lists in
  `near`, names the real one.
  The position key includes the captured pieces a Revive could bring back.
  An engine instance remembers the positions it was asked to search as one game line, and a search node equal to
  one of them inside the reversible window (no capture or pawn move since) scores as a draw, so the bot does not
  go round in circles. A root at or before a remembered ply (Undo, a new game) drops the remembered positions from
  that ply on; a root more than 2 plies after the newest one drops them all.

Bot presets (`api.PRESETS`, keyed by lowercase level name): Beginner `{depth:1, timeMs:300, noise:1200}`,
Easy `{depth:1, timeMs:300, noise:150}`, Medium `{depth:2, timeMs:700, noise:25}`, Hard `{depth:5, timeMs:1500, noise:10}`.
Beginner uses Easy's shallow search but varies its scores enough to miss even a free queen. It still takes an immediate win.
Hint and Solve use Hard with `noise:0, near:30, nearMs:750` (§3).

Puzzles (MODES.md G):
- `forcedWin(state, n)` → `{ win, moves }`: every first action of the side to move that forces checkmate or a
  stalemate-win within n of its own actions (n ≥ 1) against any defence. After each action, a side to move with no legal
  action has lost; otherwise the 50-move rule or insufficient material is a draw, which is no win. With `opt.hill` a king
  that reaches the hill has won first, with `opt.check3` a third check, and with `opt.atomic` a blown-up king (puzzles
  have none of them). A Revive brings back the real piece (§1). Two Leap paths to one square are two actions. A finished
  state gives `{ win:false, moves:[] }`.
  It takes milliseconds for n ≤ 2 and tens of milliseconds for n = 3 on positions from games.
- `defence(state, n)` → Action | null: the side to move's reply to an attacker with n actions left: the one after which
  the attacker needs the most actions to force the win (winning outright beats a draw, which beats lasting past n, which
  beats losing sooner), ties broken by the defender's quiescence evaluation, then by generation order. `null` when the
  game is over.
- `makePuzzle({ seed, timeMs = 8000, n })` → `{ n, st, sol, title, hint } | null`: the bot plays itself from the standard
  start (depth 2, noise 40, seeded), and after each turn the positions the side to move's actions would leave (all of
  them for n = 1, a seeded sample of 6 for n = 2) are tried. The first with a forced win in exactly n (no faster one), a
  single first move (by the position it leaves) and a power among the attacker's moves in the line is the puzzle: `st`
  its encoded state, `sol` the notations of the attacker's moves against `defence()`, `title` "Mate in n: …" (or "Win
  in n: …" for a stalemate-win) after the line's power, `hint` "Start with your knight." Deterministic for a seed; `null`
  once `timeMs` passes. It calls `bestAction`, so it resets that instance's remembered game line: run it in an engine of
  its own.

## 3. Page (`index.html`, one file)

Built by `node build.js`: inlines `engine.js` and `finish3d.js` into `ui.html` at `/*__ENGINE__*/` and `/*__FINISH3D__*/` and writes `index.html`.
No external requests except Google Fonts (fonts.googleapis.com / fonts.gstatic.com) and, on a page served over http(s)
without `window.claude`, the relay's MQTT brokers once online play is opened (§4 "Relay"). No other libraries.

### Platform notes (claude.ai artifact page)
- Runs in a sandboxed frame: no alert/confirm/prompt (build dialogs in-page), no downloads, no window.open.
- localStorage may throw: wrap in try/catch. Save the current game, mode and settings there.
- Hot reload: `window.claude?.hot?.snapshot(() => state)` with plain-JSON state, and boot with
  `window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {})`.
- Header: wrap the page's own top bar in `<claude-header>…</claude-header>` (the platform appends Share/Comment/People
  after the page's own tools; with no platform it is just an unknown inline element — style it `display:flex`).
- Theme: dark by default, whatever the system's prefers-color-scheme. The viewer sets `data-theme="dark"|"light"` or nothing
  on `<html>`; only `light` changes the page. All three must read well.
  Use `:root{color-scheme:dark; --x: light-dark(a,b)}` plus `:root[data-theme=light]{color-scheme:light}`.
  The player can override it with the theme button: the choice goes on `<html>` as `data-scheme="dark"|"light"`, whose
  `:root[data-scheme=…]` rules come after the `data-theme` one and win. It is saved in localStorage under `powerchess.theme`
  and applied by a small script in `<head>`, before the first paint. Picking the theme the page would show anyway (the
  viewer's, else dark) drops the choice, so the page follows the viewer and the default again.
- Must work at 360–400px wide and ~700px wide beside a chat, with no sideways scroll; html/body height 100% (not 100vh).
- Online play uses the `room` and `db` capabilities (see §4). Served over http(s) without `claude.use` (GitHub Pages, a
  local server), the page gets them from the relay (§4 "Relay"). Opened as a local file it has neither: the mode choice
  says "Requires the published page.", with no name or code fields. Offline modes still work.
  The desktop shell opens the file with the query `shell=desktop`; only then (a file:// page with no platform) the choice says
  "Not in the desktop version yet." and the online pane "Online play isn't in the desktop version yet.", the mode dialog
  ends with a "Quit Super Chess" button that closes the window, and the footer leaves online play out. Over http(s) the
  query changes nothing.
- Put the script last in body, wrap it in `{ }`, bind events in script, declare before use.
- Play must be possible with the fallback fonts while Google Fonts loads. Loading the fonts must not move the board.

### Look
An illustrated, atmospheric game "housing", not a plain web form. Own world: royal velvet and brass.
- Ground: light theme warm white `#fbf7f2` with a deep crimson `#6e0f1f` housing/frame around the board;
  dark theme ground `#140a0d` with crimson `#4a0b16` housing. Board squares: ivory `#efe2c6` / walnut `#8a5a3c`
  (dark theme slightly deeper). One sharp accent for everything "power": electric cyan `#14b8c8` (light) / `#46e0ee` (dark).
- Type: "Cinzel" 700 for the title and headings, "Alegreya Sans" for body (Google Fonts, with serif / sans-serif fallbacks).
  Title 32–44px. Body 16–17px. Nothing below 13px. Sentence-case labels. No emoji anywhere, no tracked capitals, no monospace eyebrows.
- Pieces: ORIGINAL inline SVG sprites (do not copy any existing chess font/set), drawn in one shared `<symbol>` set:
  clear classic silhouettes so players recognise them instantly, with a base, a shadow plane, a light edge
  (light from top-left) and a soft cast shadow. White = ivory with dark brown outline; black = deep ebony with a warm light edge.
- Power effects (all CSS/SVG, off under `prefers-reduced-motion`): Charge = cyan streak; Leap = arc via the mid square;
  Convert = cyan ring pulses from the bishop to the pawn and the pawn cross-fades from enemy colours to yours; Cannon = beam from rook to target and a burst;
  Pierce = cyan lance from the queen through the screen piece to the target, then the queen slides onto the target with a burst;
  Revive = a cyan ring travels from the king to the target square and the revived piece fades in there.
  Draft powers: Sidestep and Step slide with a streak; Phase runs a lance; Vault hops over the jumped piece in an arc with
  that square framed; Rampage travels by way of its middle square, marked with a node; Blink fades the king out and back
  in with rings; a capture bursts.
  Atomic: as the capturing piece lands, an orange blast flashes over the capture square and the squares around it, and
  every piece it takes fades out with the capturing piece. With reduced motion they just go.
  Pieces slide between squares (~180ms). Never animate elements that have CSS filters or blend modes.
- Checkmate finisher (off under `prefers-reduced-motion`): a beat after a checkmating action's own effect, the board and its
  frame, seen from straight above, turn into a solid model of themselves (`finish3d.js`, WebGL): the camera swings down to
  show the whole board from the side the king stands on, while every piece rises out of its square as a turned wooden one,
  with light, shadows and its reflection in the polish. The light closes in on the king. Each piece giving check draws back,
  glows and rushes him along a streak (brass, or the power's cyan when a power gave the mate; a knight leaps in an arc),
  the camera moving in with it. The blow flashes and throws up sparks and splinters, the king's square cracks, a wave runs
  out over the squares and tosses every piece on them, and the king reels and falls away from the blow to where he has room
  to lie; a piece still in his way is shoved aside. "Checkmate" slams in at the top as he lands, the camera draws back to the
  whole board and drifts round it, the pieces that struck go home, and then the camera rises, the pieces sink back into
  their squares and the model fades into the flat board. About 5.4 s. The scene is a pure function of its time, and its
  clock is the overlay's own Web Animation. It draws at up to two pixels to a CSS pixel, and smaller on a device that can't
  keep up 40 pictures a second. Its colours are the page's, in either theme.
  Without WebGL, or where the browser draws it on the processor, too slowly for this (`keepsUp`), a flat finisher plays
  instead (CSS 3D and SVG, about 3.5 s): a copy of the board tips back in perspective,
  closing in on the king, with the flat pieces standing on it, and the same strike, cracks, fall and word.
  Either is only decoration: hidden from screen readers and pointer events go through it, the status line says the result
  as usual, and any other position, a flip or turning on reduced motion ends it at once. Two players' "Flip board each turn"
  waits for the finisher that actually plays. A game that opens on a checkmate has none.
  The mated king then lies on its side the way it fell: after the finisher, at once with reduced motion, and after a reload.
- Highlights: last move (both squares tinted), selected piece, legal move dots / capture rings, power targets in cyan,
  king in check glows red. Dots and rings are dark on ivory and cream on walnut, at least 3:1 against the square; a ring on
  walnut has dark edges, which keep it visible on the last move's tint. Under forced colours (Windows High Contrast) the board keeps its two square colours and marks
  each highlight with system-colour outlines and shapes (power targets as diamonds or dashed frames), never colour alone.
- King of the hill: a brass frame, dark-edged so it shows on both square colours, round the four centre squares, under
  the pieces and over the highlights; under forced colours a CanvasText frame edged in Canvas.
- Three-check: three small crosses ("+", the sign of check) at the start of each panel's captures row, one bold in the
  check red for each check that side has given, the others thin and faint, so shape tells them apart as well as colour
  (under forced colours CanvasText and GrayText). One image to screen readers: "White has given 1 of 3 checks"; the same
  as a tooltip.
- Atomic: with a piece selected, pointing at or focusing one of its normal captures (on a touchscreen, a finger on it)
  marks every piece the blast would take, the capturing piece's own square included, with a dashed orange frame (under forced colours a double CanvasText
  frame). The capture square's name says the same: ", blast takes 2 of theirs and 1 of yours", or ", blows up the black
  king".

### Layout
- Top bar (`<claude-header>`, a `banner` landmark): title "Super Chess" (the game's name since December 2026; it was Power Chess, and the saves' keys, the relay's
  topics and the desktop version's data folder and app id keep that, so that nothing is lost), **Tutorial** (below), a theme button (a sun,
  "Switch to light theme", or in the light theme a moon, "Switch to dark theme"; on the title's row when the toolbar
  has a row of its own), buttons: How to play, New game, mode switcher, Flip, Undo (bot/local only, not in timed games),
  Resign. The mode button says **Play:** before the current game: "Play: Medium bot · Surge · Shuffle · Draft · Hill ·
  3-check · Atomic · 5+3", "Play: Two players · 3+2" (options in that order, from the state's `opt`; Draft for a drafted
  game, §3 Power draft). Long names end in an ellipsis where space is tight. The accessible name gives the full text
  followed by "Change game mode".
- First screen: the board is the picture, 50–60% of the screen on desktop, full width on phones.
  Above the board: opponent panel (name, power meter as 10 segments filled in cyan, captured pieces as small sprites, "thinking…" for the bot).
  Below: your panel. Side column on wide screens (≥ 960px), stacked below on narrow: the **Powers card** and the move log.
  Captured pieces of a kind overlap; a row that doesn't fit its panel overlaps more, and the last piece and the material lead
  after it always show whole. Black's sprites have a warm rim wherever they stand on a dark card.
  On short desktop windows (up to 710px tall) the Powers card leaves out its copy of your meter, and the move log takes the
  height that leaves.
  When stacked, the status line comes right under your panel, and whose turn it is, the other side's last move and Hint are
  on the first screen too (from 360×640 and 390×664, a phone with its browser's bars showing, up to upright tablets), as is
  Play again when a game ends, so that focusing it doesn't scroll. Phones up to 780px tall and wider stacked screens have a
  slimmer header, panels and status line for it; the board keeps its size. When stacked, the card of a selected piece takes your panel's place right under the board, its action and reason first,
  so they are on the first screen from 360×512 (a small phone with the browser's bars showing) and 320×568 up; the card
  says how much power you have while your meter is away. Selecting a piece never scrolls or moves the board: the second
  tap of a move must land where the player aimed.
  On short landscape screens the panels and status sit beside the board, one above the other, keeping all eight ranks and the
  turn visible however much a game has to show (a clock, three checks, a late game's captures). There a name stays whole and
  captures wrap to more rows, never shrinking.
- **Powers card**: when a piece of the side to move is selected, shows that piece's power: name, cost (as cyan pips), one-line rule,
  and a button "Use Charge (1)". Disabled with the reason when unaffordable or no legal targets. Pressing it switches the board
  into targeting mode with keyboard focus on the piece. Only distinct destination squares count and highlight in cyan, even
  for Leap paths and promotion choices. Tap one to fire; Esc / tap the piece again / Cancel to leave. The status says
  "Choose a Leap target" and, beneath, the target count and "Choose a highlighted square" (no colour or pointer words). The
  card's line beside Cancel names Esc only where there is likely a keyboard: not on a touchscreen or in the desktop version.
  Keep the action and its reason or target count together. Explain free opening double-steps. The idle list gives each
  power's numeric cost and only highlights playable powers. Both the list and the selected piece link to the relevant rule
  and back without losing selection. The idle hint for each side's first turn says how power is earned: "Select a piece
  to play. Each normal move earns 1 power, a capture 1 more." So does the reason on an unaffordable power ("Not enough
  power: need 4, have 1. Each normal move earns 1 power, a capture 1 more."), except on phones up to 700px tall, where
  only its first sentence fits beside the action.
- Move log: numbered pairs, scrollable, newest visible (on wide screens on the first screen, from 600px tall up), also when the
  list's height changes, unless the player has scrolled up. Where it scrolls it can take the keyboard's focus.
  Power uses shown in the accent colour. The final counter is the last move played.
  Empty, it reads "No moves yet. White starts." at the start, or "Earlier moves aren't shown here." when the page took up
  an online game in progress.
- Status line: whose turn, check, game over (with result + reason) and a "Play again" button. Its second line names the
  other side's last move ("Medium bot played Rxa1#", "White played e4" with two players), also when that move ended the game.
  After Undo it says what was taken back ("Took back Ra8+ and Leap Nh4–g6–f8+") until the next action. A king that reached
  the hill: "King of the hill — you win" (or "— Medium bot wins", "— White wins"), and, where the second line doesn't name
  the move that got it there, "White’s king reached e4" before the result. Three-check: a check names its place in the
  count ("First check — your move", "Second check — your move", "White to move — second check"), and the third ends the
  game: "Third check — you win" (or "— Medium bot wins", "— White wins"), with "White gave a third check" before the
  result where the second line doesn't name the move. Atomic: "King blown up — you win" (or "— Medium bot wins", "— White
  wins"), with "White blew up the black king" before the result where the second line doesn't name the move.
  From 40 moves each without a reset, the live status also warns "50-move draw in 20 turns", counting each side's
  action as one turn. A capture, pawn move, Convert or Revive resets the count. The warning disappears on a reset
  or when the game ends, and follows Undo and reload. Puzzles and the tutorial have no countdown.
- **Hint and Solve**: on your turn against the bot, and on every turn with two players on one device, the status line has a
  **Hint** button. Never online, where it would play the engine against your friend.
  - Hint searches with the Hard preset in a Web Worker of its own, so it neither holds up the bot nor joins the positions the
    bot's engine remembers (§2). It then selects the piece to use and says how: "Try the knight on g1", "Use its power, Leap"
    or "Make a normal move with it". A piece the player picked meanwhile stays picked.
  - Hint's action is the search's best, unless Solve would give no reason to play it (only how the game then stands, below)
    while an action the search scores at most a third of a pawn lower has one: then the best such one. So Hint suggests
    castling rather than a king walk it can't explain. A power guarding a piece (below) is no reason to play an action.
  - The button is then **Solve**: it draws the whole action as an arrow on the board (cyan for a power, brass for a normal
    move, bent at a Leap's middle square), says what it does ("Play Nxf7+", "Takes the pawn on f7 · gives check · choose f7 to
    play it") and sets it up with keyboard focus on the arrow's end, so that choosing that square plays exactly what is
    drawn; a promotion's picker then opens on the hinted piece ("choose e8, then the knight"). The page never plays it by
    itself. A Revive is shown without the piece it will bring back, which is drawn at random (§1), or anything that would
    give it away.
  - Solve gives at most two reasons, in this order: the end the action brings (checkmate, a stalemate win, "Your king
    reaches the hill, so this wins", "Your third check, so this wins", "Blows up the black king, so this wins", a draw) or
    what the search proved (the only legal action, a forced win in so many turns, a loss it can only delay; the last two only if
    they hold whichever captured piece a Revive brings back: §2 `proveMs`); what it
    takes, destroys or turns (for a normal capture in an Atomic game, what its blast takes of the other side's: "blows up
    the queen on d8 and the rook on e8", dearest first, two at most, then "and 2 more"); a promotion;
    getting out of check; keeping the other king off the hill ("keeps the black king off the hill": it could reach it on
    its next turn if this side passed, and can't after the action); giving check ("gives check (2 of 3)" in a Three-check
    game); castling. A quiet action, one with none of these but the checks and keeping the other king off the hill, then
    gives where there is room the first of these that the board shows: in a King of the hill game, it threatens to reach
    the hill (its king could reach it on its next turn); it saves the piece that moves, or protects another, from being
    lost (to a Cannon or Convert, to a cheaper piece, or with nothing to take it back), but not when it gives check, as
    the other side's next turn then goes to getting out of it; it attacks pieces the other side would lose that way, by
    the moved piece's powers too where it will have the power, naming the power ("Attacks the queen on c6 and the rook
    on e6", "Gives check · attacks the queen on d8 and the rook on h8 with Leap", "Gets out of check · attacks the knight
    on f2"); it puts a pawn a step from promoting. Where a reason is left to give and
    the search proved nothing, the next is a piece the action leaves looking free, one that didn't look so before it: the
    other side can take it and no normal move takes it back, but a power does, and the taker is worth as much or more
    ("Attacks the queen on a2 · Pierce guards the rook on a1"); the dearest such piece. Where a reason is still left to
    give, the last one is how the game stands after the action in the search's view: "keeps you ahead" (by a pawn and a
    half or more), "keeps the game level" or "your best try from behind". So a quiet action ends with it unless it has
    two reasons, or a reason and a guard, to tell of, and a capture that will be taken back says whether it still goes well
    ("Takes the rook on h7 · keeps you ahead").
    In an Atomic game there is no quiet reason and no guard: they weigh captures as in standard chess, where a capture
    doesn't cost the capturing piece.
  - While the action is set up, the button is hidden. Once the player picks something else, the arrow and the words stay
    without "choose f7 to play it", and the button, Solve again, sets the action up once more.
  - Any change of the board ends the hint and a search still running; so does Esc, once nothing is selected. When stacked, the
    status line stays right under the board while the hinted piece is selected, so Solve doesn't move away.
  - With a piece selected and no hint, Tab skips the button: it goes from the board straight to the piece's power.
  - Once a hint has shown its answer, the game's save says so (`hinted: true` in `powerchess.v1`) until a new game starts.
    Undo and reloads keep it; a save without it had no hint. The desktop version gives a game with a hint no achievement for
    winning it (`desktop/steam/achievements.js`). A finished game that had one says so after its result ("Result 1–0 · with
    hints"); in the desktop version a win against the bot adds why no achievement comes ("Result 1–0 · with hints, so the
    win earns no achievement").
- **How to play** in the toolbar (a question mark where space is tight) takes the player to the guide and
  focuses its heading. The cards' **Back to board** buttons return to the current square without losing a selection.
- Below the first screen: a finished "How the powers work" section — six cards, one per power, each with the piece sprite,
  cost pips, name and rule — then "Draft powers", the six draft powers' cards with a line on how the draft works, plus a
  short "Power meter", "Winning" and "Game modes" explainer (one item per mode; on wide screens it has a row of its own, its
  items in columns). Full width, as finished as the top. The meter explainer's capture sentence names the draft powers that
  capture (Step, Phase, Vault, Rampage) and those that take nothing (Sidestep, Blink).
- Promotion: in-page picker (Q R B N sprites) on the board, next to the promotion square, which it follows while open as
  the board turns or changes size; a size change (a window resized, a phone turned) keeps the focused choice. Canceling
  Charge dismisses its picker without spending power or moving; no picker carries over to a new game.
  A pawn turns into its new piece as it lands. Undo or another position cancels the change before it can replace a restored piece.
- **Back** (the browser's button, Android's, or the swipe from the edge of an iPhone's screen) closes what lies over the
  board, as Esc does: a dialog, the promotion picker or the opening titles. With nothing over the board it leaves the page.
  As one of them comes up, the page adds one step to the tab's history (`pushState` with `{over: true}`), and takes it out
  with `history.back()` when it closes another way, so there is never more than one and Back never needs a second press. A
  dialog that takes another's place takes its step too. Forward to a step with nothing to show goes straight back, as does a
  reload that starts on one. An invite link's dialog gets its step at the first tap, because browsers pass over a step added
  before the player touched the page. The desktop version adds none. A native `<dialog>` would do this only on Android
  (Chrome's close requests): Safari on iPhone goes back through the tab's history alone.
- Mode dialog (in-page modal, focus-trapped, Esc closes; the page moves Tab / Shift+Tab itself, so Safari's default Tab,
  which skips buttons, stays inside): five choices
  1. **Play the bot** — difficulty Beginner / Easy / Medium / Hard, play as White / Black / Random.
  2. **Two players, this device** — pass and play; option "Flip board each turn".
  3. **Online with a friend** — your name (saved), then Join a game (a friend's code), then Create a game (with the game
     options), which shows a 4-letter code to share. "Connecting…" and errors show under the button they answer.
     Leaving the pane cancels a pending Create or Join, even if it is opened again before the answer arrives. The name
     and game options take effect only when the new online game starts or the search for a code begins.
  4. **Tutorial** — "Learn the six powers." (see Tutorial below).
  5. **Puzzles** — "Find the win in 1, 2 or 3 moves." (see Puzzles below). It shares a row with Tutorial, so that the panes stay
     in view on a phone, where these two leave out their second lines.
  Ask before replacing an unfinished game with moves, including when leaving online play. **Keep playing** preserves the game.
- **Game options** (MODES.md), a group under Play the bot and Two players, and in the online pane's Create a game box (the
  host's choices are the code's for good, §4): switches "Power Surge" ("Both sides start with 1 power. Each normal move
  earns 2 instead of 1."), "Shuffle start" ("The back-rank pieces start in a random order, the same for both sides. No
  castling."), "Power draft" ("Before each game, choose each piece’s power: its standard one or a draft one."), "King of
  the hill" ("A king that reaches a centre square (d4, e4, d5 or e5) wins at once."), "Three-check" ("Give check three
  times to win.") and "Atomic" ("Normal captures explode and take the pieces around them, except pawns. Blow up the other
  king to win."), and "Clock": Off / 3+2 / 5+3 / 10+5 ("Minutes for each side, plus seconds added after every
  action."). The switches are checkboxes with `role="switch"`. The choices are remembered and take effect when a game
  starts from the dialog; New game and Play again keep the game's options, with a fresh shuffle (and draft) each time. A
  Surge game's first-turn hint and not-enough-power reason say "Each normal move earns 2 power, a capture 1 more."
- **Clocks**: in a timed game each player panel shows that side's time left after its meter: `m:ss`, with tenths under
  10 s ("0:09.7"); the running clock has a brass frame, and under 20 s its digits (and its frame, while running) turn red.
  It is a `role="timer"` with no live region: screen readers read a hidden line ("White’s clock: 3 minutes, running").
  The side to move's clock runs from the start of the game, the bot's thinking included, and the mover gets the increment
  after each action. It stops while the mode dialog, a confirm dialog or the promotion picker is open or the opening titles
  play (never online, §4 Clocks), and once the game is over. A clock reaching 0 ends the game with `E.flag`: "You ran
  out of time — Medium bot wins", "Medium bot ran out of time — you win", "Black ran out of time — White wins", or a draw
  against a lone king
  ("White ran out of time — a draw, as Black has only its king", "You ran out of time — a draw, as the bot has only its
  king"), except in a King of the hill game, where a lone king can still win. An action that arrives after the time ran
  out flags instead. A page coming back into view brings its clocks up to date at once. When stacked, the card of a
  selected piece takes your panel's place, so it shows your time too ("2:41 left", read as "White’s clock: 2 minutes 41
  seconds"), except while it shows the other side's power.
- **Power draft** (online, each player picks on their own screen and presses **Ready**: §4 Power draft): with the switch
  on, every new game opens the draft panel (a focus-trapped modal) before it starts: for each piece type a radio row of
  its two powers (name, cost as a number beside its diamonds, rule; read as "Sidestep, costs 1, draft"), side by side or
  stacked on phones, with "Standard set" and "Random" buttons and the player's last picks preselected. Against the bot
  ("Choose your powers") the player picks and the bot drafts at random from a seed drawn per game (with Shuffle start the
  same seed places the back rank). On one device White picks ("White: choose your powers", "Then pass the device to Black,
  who picks next.", **Pass to Black**), then Black ("Both sides’ picks show once the game starts.", **Start game**). The
  second click of a double click on Pass to Black is ignored, so it can't start the game before Black picks.
  Cancel (or Esc) leaves the current game, mode and settings as they were; the dialog's choices apply only once the draft
  ends; a reload during the draft keeps the previous game. A drafted game is one that began with a draft, also when both
  sides kept the standard set, whose state has no `pw` (§2): the save marks it (`drafted`), and online the code's draft
  does; a game that began without one (the draft switch off, the match that ends the tutorial) never reads as drafted.
  In a drafted game each panel says "Draft: Step, Vault" (or "Standard powers"); on phones up to 440px wide and
  wider screens up to 1100px tall, where that line would push the board, a selected piece's action, the status line or your
  own panel down, the idle Powers card says the other side's instead ("Black drafted Step
  and Vault.", "Medium bot kept the standard powers.").
  The Powers card and its list show the viewer's own set, and in a drafted game tapping an opponent's piece shows
  its power read-only ("Their power · Black knight on c6", "Only Black can use it.", no Use button; the square reads "c6,
  black knight, its power shown"; tapping it again or Esc puts it away, and so does picking a piece of your own, by a tap,
  a mouse press or a hint). Target squares say what a Vault jumps ("a3, empty, Vault target, jumping over a2") and a
  Rampage's middle square ("…, Rampage target, by way of d4"), which the
  board also marks under the pointer or focus. Solve bends a Rampage's arrow at its middle square, like a Leap's, and its
  reasons name them ("jumps over a2 and takes the …", "takes the … by way of d4", "passes over pieces and takes the …").
- **Puzzles** (MODES.md G), always with the standard powers and no other option. The pane shows "12 of 30 solved", then
  tiles under "Win in 1", "Win in 2", "Harder" (by the id prefixes `w1-`, `w2-`, `h-`) and "Your puzzles" (`u-`,
  generated). Each shows its number and its title ("3 The cannon’s reach"; under "Harder" and "Your puzzles", which mix
  lengths, with its "Mate in 3:") and is named for screen readers like "Win in 1, puzzle 3: Mate in 1: the cannon’s reach, solved" (a solved one also has a
  tick, the current one `aria-current`), and a **Fresh puzzle** button. Choosing a tile over a game in progress asks first
  ("Start puzzle"). The 30 curated puzzles ship inline in ui.html (`PUZZLES`, between `/*puzzles:start*/` and
  `/*puzzles:end*/`, written by `tests/gen-puzzles.js`): `{id, n, title, hint, st, sol}`.
  - The board is seen from the puzzle's side; the panels read "You" and "Defender". The header reads "Puzzle 6 · Win in 2"
    (or "Your puzzle 2"); New game becomes **Retry** ("Retry the puzzle"); Undo, Resign and Play again are hidden. A row
    under the status holds **Hint**, **Show solution**, **Retry** and **Next puzzle**.
  - The status says "White to move and win in 2" over the puzzle's title. An action counts only if it is in
    `forcedWin(state, moves left).moves`, so any winning move does, not only the stored line. A wrong one shows "Not the
    winning move — try again" and is taken back after 800 ms. After a right one the defender ("Black is replying…") plays
    `defence(state, moves left)`, no sooner than the bot would reply (Bot, below). Both run in a Web Worker of their own, ahead
    of the player's turn.
  - Hint first says "Try the queen on h4" with the puzzle's hint and selects the piece, then "Use its power, Pierce" or
    "Make a normal move with it"; Show solution draws and sets up the move like Solve. Both follow the stored line while
    the game does.
  - The end: "Solved — checkmate" (or "Solved — Black has no legal action left") with "13 of 30 solved". A puzzle finished
    after Show solution reads "Done with the solution shown — …" and "Not ticked: retry it without the solution to tick
    it"; it isn't ticked. If an earlier solve without the solution ticked it, that tick stays and the line reads "Still
    ticked: you solved it on your own before · 13 of 30 solved". Next puzzle goes to the next unsolved one.
  - Fresh puzzle runs `makePuzzle` (8 s; a win in 2 when the newest of Your puzzles is a win in 1, else a win in 1, so they
    come in turn) in a Worker of its own ("Looking for a win in 1 in the bot’s games… this can take a few seconds."), adds
    the result to Your puzzles (the newest 20 are kept) and starts it; when it gives up: "No puzzle turned up this time.
    Try again: each search plays new games."
  - Saves: `powerchess.v1` holds mode `'puzzle'` and `puzzle: { id, shown, done, data }` (`data`: the whole puzzle, only for
    a generated one); the moves left follow from the history, and a reload takes back a pending wrong move and plays a
    pending defence. The solved puzzles and generated ones are in localStorage `powerchess.puzzles` =
    `{ v: 1, solved: [id…], mine: [{id, n, title, hint, st, sol}…] }`, checked on every read.
- **Tutorial** (the story of how the pieces got their powers, "The Fall of the Queens"): ten short parts, each a small board on
  the black king's side, told like a film. The player watches, and makes two actions: the first Revive (part 3) and the last
  Cannon (part 10), when every piece is back. Then the game's title comes, and its button starts a real match.
  - **First visit:** the tutorial starts by itself the first time the game is played on a device: nothing is saved there yet
    (`powerchess.v1`), and `powerchess.story` in localStorage doesn't say that it has started before. A friend's invite link
    (`?join=`) leads to their game instead, and leaves it for the first visit after that with no game under way
    (`powerchess.story` is then `next`, else `1`). Where storage can't be used it would start at
    every visit, so it doesn't. The query `intro=off` (the app's `--no-intro`) opens on the board. The desktop version leaves
    out its opening titles at that first start: the film opens with the studio's name and ends on the game's.
  - **Later:** **Tutorial** on the title's row (its brass edge goes once a part has been seen; an icon on short landscape
    screens; hidden up to 349px wide and up to 739px on landscape phones; from 960 to 1139px wide Flip, Undo and Resign are
    icons to make room for its word) and "Play the tutorial"
    over "How the powers work" start it from part 1. **Tutorial** in the mode dialog has a pane with "Start the tutorial" ("Go
    on with part 4", "Play it again") and a tile per part (a seen one with a tick).
  - **The screen** is all the tutorial's, dark in either theme: the header, the log, the rules and the footer are away. From
    the top: the part's number and name, and Skip; the board; the story's words; what to do, or what was taught; one side's
    power meter; and the buttons at the bottom, in a thumb's reach: the part again, **Auto**, and **Next**. On a short
    landscape screen the board is on the left and the rest beside it. All of it is on the first screen from 360×640 up, and
    the board stays where it is through a part.
  - **Skip**, there from the first moment (the studio's name included), leaves it: the game that was on the board comes back,
    its clocks stopped meanwhile, or a new one starts against the bot. The button beside Auto plays the part again. An online
    game is left first, after the usual question, which it asks from the moment the player has a seat, before any move too.
  - **Going on:** a tap or click anywhere but on a control, **Next**, or Space, Enter or the right arrow. While something plays
    it ends that; while the words are still coming it brings them all; else it takes the next step. A double click counts
    once. Where the action is the player's, none of these does anything on the board's own screen but Next, which then reads
    **Show me** and has the page make the action. **Auto** (off at first, kept through a reload) goes on by itself after 1.1 s
    and 50 ms a character (20 characters a second), and never makes the player's two actions or presses the title's button.
    It waits while a dialog or another tab is in front. The first line says both ways: "Tap anywhere to go on, or turn on
    Auto." (or click or Space; the desktop version says "Choose Next").
  - The parts, `STORY` in ui.html between `/*story:start*/` and `/*story:end*/`: 1 The two queens (the war; a turn is one move
    or one power), 2 The spark (the power meter: what it is, what fills it, that it holds 10, that a power takes from it; a
    brass ring round the player's), 3 Reaching for her (Revive, and that its piece is random), 4 The second jump (Leap), 5 A
    quiet word (Convert), 6 The last pawns (Charge), 7 One more time (Revive with only the queen left), 8 Nothing in her way
    (Pierce), 9 The other king (White's Revive blocks a check with the rook that was taken: both sides have every power),
    10 Four squares away (White's Cannon; no power takes a king; what each of the six powers costs, over the board, each with
    its part of a power meter; the player's own Cannon, which their meter has just enough for; the title). Every lesson on a
    power says its cost, and every cost comes from the engine.
  - A part is a board (`fen`, `pw`, `ply`, fallen pieces) and its beats: `say` (the story's words), `want` (an action of
    Black's, with `show`, what the status line says before the page makes it, or `ask`, the last step of one the player makes),
    `play` (White's action, made by the page) and `tip` (what was taught); `cam`, `light` and `act` are how the film shows it.
    Whether an action is shown or the player's is only that: `show` or `ask`. Every action goes through the engine. A
    Revive's piece isn't forced: it follows from the board and `ply` (§1), so each part's is always the same.
  - **The film** (off under `prefers-reduced-motion` and forced colours): a stage over the page, drawn from the page's own board
    and piece sprites. The board lies in depth and every piece stands on it, facing the viewer. A camera moves from shot to
    shot and drifts slowly while a line is read; each mood has its light; the words come one after the other. It opens on "Two
    Turtles Studio presents" (only when it started by itself), then the war: both whole armies meet and fall until the
    part's few pieces are left. Every action plays out for 1 to 5 s, a power under its name and cost: a piece draws back,
    strikes and its enemy falls on its side; the queen's fall is slow, the light going with her; a revived piece rises in a
    pillar of light; at the white king's Revive the camera is thrown back at the black king. The words are away while an
    action plays. For the player's two actions, and the costs, the camera comes down until it matches the real board, which
    takes the stage's place. White answers by itself, a second after a move.
  - It is only decoration: hidden from screen readers, and the game underneath has always moved on already, so a tap can end
    anything. Only transforms and opacity move; nothing is drawn while the camera and the pieces stand still. It has no sound.
  - Without the film every step stands on the real board and waits: the piece to move is selected, its power aimed and an arrow
    drawn until Next makes the action; White answers after half a second.
  - In the player's own steps the line under the words says the next one: "Select your king on d8.", "Press Use Revive.",
    "Choose a square next to your king.", and what to choose has a brass ring. The Powers card stands where the words were.
    Any legal action can be made; one that isn't the beat's shows "Not this time." (or why a normal move to that square isn't
    it) and is taken back after 1.1 s, and the step comes again with the reason in front. There is no Undo, Hint or Resign.
  - One panel shows, under the words: yours, or the white king's where that side's power counts (parts 9 and 10). Under the
    name it says what the last action did to the meter: "Leap −2 · capture +1".
  - **The title** comes after the last Cannon has played: the crest, the game's name and the story's last line, over a board
    with both armies whole again. Its one button, which gets the focus, is **Start**, or "Back to your game" if one waits.
    Start begins the real match at once: the standard game against the bot, with the player as Black, as in the tutorial, so
    White moves first. Someone who was taken in on their first visit meets the Easy bot, anyone else the level they chose last.
  - Saves: `powerchess.v1` holds mode `'story'`, an empty history and `story: { i, kept, first, auto }` (the part, the save of the
    game to come back to, whether it started by itself, and Auto); a reload, or the next visit after closing the page halfway,
    starts the part again. `settings.story` counts the parts seen (0 to 10). When the player finishes parts out of order,
    `settings.storyParts` lists their ids, so only those tiles are ticked and the pane offers the first unseen part.
    A count on its own means the first that many parts, as in earlier saves. The tutorial earns no desktop achievement.
- After that first visit the page opens on the board (the desktop version behind its opening titles, below), mid-use: a fresh game vs the Medium bot with you as White
  (or the saved game if there is one), ready to move.
- Controls: 44px targets, visible focus, stable ids. A focused button that becomes disabled or hidden (Undo to the start,
  Resign, Play again) hands focus to Play again while the game is over, else the board's current square; focus elsewhere
  is left alone. Board squares are buttons with aria-labels ("e4, white knight"; in a King of the hill game the four
  centre squares say so after the piece: "d4, empty, hill square");
  arrow keys move focus across the board, Enter/Space selects. An automatic flip keeps focus on the same chess square.
  With a mouse or pen a piece can also be dragged: pressing on it selects it, and after 8px the piece follows the
  pointer. Releasing over one of its targets plays it; releasing elsewhere returns the piece to its square, still
  selected. A release less than 8px from the press is a click and never plays a
  move, even if selecting moved the board. Touch stays tap, then tap, so a finger on the board still scrolls; where the
  browser scrolls for a pen too (a stylus on a touchscreen), the pen scrolls the same way. A finger has no pointer to aim
  with, so the marks that pointing shows (an Atomic capture's blast, the piece a Pierce, Vault or Rampage target jumps)
  show while it is down, and a finger held still for 450 ms on such a square is looking, not playing: lifting it plays
  nothing and leaves the piece selected. A tap plays as before.
- Dialogs: in a dialog that scrolls (the game options, the power draft), the row with Start game / Ready stays at the
  bottom of the screen, and what the keyboard focuses scrolls into view above it. The page's `theme-color` follows the
  theme it shows, so a phone's browser bar matches the page.
  Captures announce the colour, piece type and count, with the material lead announced separately.
- Bot: run `bestAction` in a Web Worker built from a Blob of `PowerChess.toString()` + a tiny onmessage handler that `decode`s
  the encoded state. Fall back to the main thread (setTimeout) if the Worker fails. Minimum 350ms "thinking" so moves are
  visible, and no reply before the action it answers has played out on the board (a Leap takes 580ms, a Pierce 620ms, an
  Atomic capture with its blast 800ms; nothing plays under `prefers-reduced-motion`).
  The same handler answers puzzles' messages, told apart by `op`: `{id, op:'win', st, n}` (the winning moves),
  `{id, op:'defence', st, n}` and `{id, op:'puzzle', opts}` (`makePuzzle`); with no `op` it is the bot's `bestAction`.
- Undo: vs bot takes back to your previous turn; local takes back one action; none in a timed game. Keep a history array of
  encoded states.
- Persistence: save the game, settings and history under `powerchess.v1` after each action. Existing tabs resume their own
  game from sessionStorage. A fresh tab starts from the latest localStorage save. Reloading isn't a new shared save.
  A saved, unplayed Surge start from rules version 4 opens with 1 power each, including a pending draft. Games with
  moves keep their saved meters and history.
  The settings hold the game options: `surge`, `shuffle`, `draft`, `hill`, `check3`, `atomic` (booleans), `clock` (`'off'`, `'3+2'`, `'5+3'` or
  `'10+5'`) and `picks: { you, w, b }` (the last draft sets as 6-letter `A`/`B` strings: yours against the bot, and each
  side's on one device), and `story`, the parts of the tutorial seen. A game against the bot or on one device that began
  with a power draft saves `drafted: true` (§3 Power draft). A timed game also saves `clock: { w, b, at }`: each side's milliseconds left as of `at`, the
  moment the side to move's time began to run (its turn, or the end of a pause); on load the time since `at` comes off the
  side to move, so time passes while the page is closed and a clock already out ends the game on time when it opens.
  An offline game saved during a pause adds `paused: true` to `clock`: on reload it starts counting again from the
  time left at the pause. A reload updates the tab's own clock without replacing another tab's shared save.
  An online save also keeps its draft (`online.draft`, `pre`, `dr`, `oppDr`, `ready`, `oppReady`, §4 Power draft), and
  each seat in `powerchess.seats` its code's options (`o`) and `draft`.

### Opening titles
- Credits, in the footer, plays full-screen titles over the page. The web page never opens on them: a new tab shows the
  board at once. The desktop version does, once per launch, while its page loads behind them; the first start of all goes
  into the tutorial instead, which has an opening and a title of its own. They are the studio (Two Turtles Studio's pixel
  wordmark, then "presents"), References, Acknowledgements and the title (the crest, "Super Chess", "Normal chess, except
  every piece has a power"), for 3.5, 6, 6 and 3.5 seconds; then the page fades in under the title. They are dark in either
  theme and keep to the type rules above; without motion the slides change without fading or moving.
- References: the bot's piece values and square tables (Tomasz Michniewski's Simplified Evaluation Function), the Revive's
  choice of piece (mulberry32 by Tommy Ettinger, and FNV-1a by Glenn Fowler, Landon Curt Noll and Kiem-Phong Vo) and the
  perft counts that check the rules (Chess Programming Wiki). Acknowledgements: the typefaces, their designers and licence;
  on a page that uses the relay, HiveMQ's and shiftr.io's brokers; in the desktop version, Electron and steamworks.js; the
  Chess Programming Wiki.
- They are a modal dialog, "Opening titles", whose only control, Skip, has the focus; the page behind is inert. Skip, a click
  or tap anywhere, or any key but Tab, the modifier keys, shortcuts with Ctrl, Alt or Cmd, and F1–F12 ends them, a key as
  it comes up, so that it can't also press what takes the focus next. The focus then goes to a dialog that opened meanwhile
  (an invite link's), else back to Credits if they were played from there, else nowhere.
- At the desktop version's launch: before the first paint, the script in `<head>` shows them if the page is a file:// one
  with `shell=desktop`, unless the tab is marked in sessionStorage
  (`powerchess.intro`). The page marks it as they start, once its main script runs, so a reload goes straight to the board;
  it never writes sessionStorage from `<head>` (written that early, Chromium was seen to drop the tab's later writes). Where
  sessionStorage can't be used they would play at every reload, so they don't play; nor with the query `intro=off` (the
  desktop app's `--no-intro`).

## 4. Online protocol (live room + saved game)

Protocol version is `v:7` (rules version 5: both players start with 1 power even with Surge). `v:6` started Surge at 3.
The game options travel in `st`, timed games carry their clocks, and a drafted game is drafted over the wire.
(`v:5` was the same before King of the hill, Three-check and Atomic, whose games
a `v:5` page can't read; `v:4` was rules version 3 with signed seats, `v:3` the same protocol under rules version 2). A
peer or saved game with the same code but a different `v` is never adopted; the page shows "Your friend is on a
different version of the page — both of you reload it" instead.

Declared capabilities: `{ room: {}, db: {}, ui: { claims: "all" } }` (declare `db` before publishing a page that uses it).
Either transport may be missing: `claude.use('room')` / `claude.use('db')` can resolve `null` (signed out, not granted) or
reject. Each is asked for once per page load (the live room again after a passing stream failure, see below). With
neither, the online pane says why and how to get access.

### Seats
- Each seat (the host, the guest) has an ECDSA P-256 key pair, made with Web Crypto when the game is created or joined
  (online play needs Web Crypto, which every current browser has on an https page). The public key (`key`, raw,
  base64url) goes out with every update; the private key never leaves the browser: it is saved with the game
  (`powerchess.v1`) and in a ring of this browser's last 20 seats by code (`powerchess.seats`).
- Every update of a seated page is signed (`sig`, base64url) over the text
  `['pc', 7, code, role, side, g, s, opp, clk, pre, dr, st].join('|')`, where `role`/`side` are the writer's, `opp` is the
  key it has locked ('' before), `clk` is a timed game's clocks as `w + ',' + b` (`'283000,303000'`), '' in an untimed
  game, `pre` is `'pre'` in a draft ('' otherwise) and `dr` the writer's picks once it is ready in a draft (`'BBAAAA'`,
  '' otherwise). So everything that says where the game stands is signed: which game and update, the state with its
  options, the clocks, the draft and the picks.
- Each page locks its opponent's key once: a host the first guest that turns up (in the live room, or named in the
  saved game); a guest the host that seats it. From then on only that key, or another tab of the page's own seat (same
  role and key), moves the game on. Anyone else with the code only watches; their updates are ignored, and a guest told
  that the game already has two players never takes a seat in it. A key is public, so once the opponent is locked only its
  signed, seated publications say it is in the live room (and give its name): an unseated presence with its key counts for
  nothing.
- A guest whose signed update has locked the host's key turned up first: it joined while the host's page was away. So a
  host page that opens its game again (a reload, or a new tab taking the last save) takes a guest that hasn't joined yet
  only once the saved game has answered, since that may name the guest that joined meanwhile.
- A host coming back with the code to a game in which it never saw a guest (its seat has locked nobody) takes, like an
  open host, the guest that turned up meanwhile: one whose signed update (presence or saved game) has locked this host's
  key. Only with a game the host's absence allows: game `g` as both pages start it (see Creating), with at most the host's
  own first action (in any game it plays White in, since a waiting host can press New game too), then an action and a
  resignation of the guest's; or the game the host itself resigned while it waited, with or without that action, which it
  knows from its own ring, never from the guest. The ring keeps each seat's game options (`o: {surge?, shuffle?, clock?,
  hill?, check3?, atomic?}`), whether the code is drafted (`draft: true | false`, once the seat knows) and, for a host that
  resigned while it waited, that game (`res: g`). A seat taken back through the ring (coming back, or with its
  opponent locked) takes only a game with those options, and in a drafted code only the draft as game 1 (see Power
  draft). Such a host times its own side itself (Clocks).
  Until then the host is a host coming back to a game nobody joined ("Share code KXQM — waiting for your friend").
- A seat saved by an older page has no keys: it gets new ones, and each side locks the other on first sight.

### Two transports, one game
- **Live room presence** (any signed-in viewer the platform admits to the room, any access level):
  ```js
  room.presence({ pc: { v:7, code:'KXQM', role:'host'|'guest', name:'Ada', key, g:1, s:7, side:'w'|'b', st:'<encode(state)>', clk:{w, b}, pre:true, dr:'BBAAAA', ready:true, opp, sig } });
  room.onPeers(({peers}) => { ... }, (err) => { ... });   // the second callback: the stream failed
  ```
  `side`, `st`, `opp` and `sig` are sent once the page has a seat, `clk` with them when `st` has `opt.clock` (see
  Clocks), `pre: true` during a draft and `dr` with `ready: true` once this seat has chosen in it (see Power draft); each
  is left out otherwise (never `null` or `false`). Peers on this code are the opponent (other role, locked key), other
  tabs of this seat (same role and key, `!peer.sameTab`: another tab of the same person counts), or watchers.
- **Saved game** (`db`): the document `games/<CODE>` =
  `{ v:7, code, g, s, st, clk?, pre?, dr?, ready?, by, opp, sig, host:{name, side, key}, guest:{name, key}|null, t }`:
  `by` is the seat that wrote it last (its key is `host.key` or `guest.key`), `clk`, `pre`, `dr`, `ready`, `opp` and
  `sig` that seat's, as in its presence (`t` = the writer's `Date.now()`, display only). Any signed-in viewer can read it;
  writing needs Contributor ("interact") access or above. It connects a game when the live room can't, and lets a player come back later even if the opponent has gone
  ("Ada's last move was 3 min ago"). The page keeps one `onSnapshot` subscription per game code: its first answer is
  time-limited to 10 s (a late answer still counts), and after an error it subscribes again 5 s later unless the error
  is permanent. A page that opens its game again (a reload, or a new tab taking the last save) reads the saved game before
  it saves its own: it saves nothing until that first answer (not one from a cache) has been judged, or until none comes
  (10 s, or an error), so a move the other player made meanwhile isn't written over. A saved game that isn't signed by a
  seat of this game is written over by the players.

### Creating and joining
- **Create**: a random 4-letter code from `ABCDEFGHJKMNPQRSTUVWXYZ` that nobody in the live room is using (any role, any
  version) and whose saved game doesn't exist yet (read first; up to 5 codes). Create waits up to 3 s for saved games to
  connect and 2 s for the room's first list of peers. If saved games answer only later, the code is checked on their first
  answer, before anything is saved; a taken code moves the host to a fresh one ("Code KXQM was taken — your code is now
  ABCD"). The host picks a side (default White) and the game options in the Create a game box (Power Surge, Shuffle start,
  Power draft, King of the hill, Three-check, Atomic, Clock, as under the bot; remembered with the settings); `g=1, s=0`, st = game 1 of the
  code (with the power draft, its draft); it publishes and saves it. The friend's page takes the options with the game (the
  header shows them: "Online · KXQM · Surge · Shuffle · Draft · Hill · 3-check · Atomic · 5+3", Draft from the first draft on).
- **Every game of a code starts as both pages make it**: game `g` is `newGame({surge, shuffle, clock, hill, check3, atomic, seed: CODE +
  '/' + g, pw})` with the code's options (every game of a code keeps them) and each player's last picks on the side they play in
  it (none before a draft; a draft is that start with no `pw`). So a shuffled start is fresh in each game, and two pages
  that start the same new game at once hold the same state. A host whose code was taken starts its game (or draft) again
  under the new code if nobody has acted in it yet.
- **Join**: the guest types the code (uppercased, spaces dropped; I, L, O and digits stay visible with "Codes never use I,
  L, O or numbers — check the code"), publishes `{pc:{v:7, code, role:'guest', name, key, g:0, s:0}}` and subscribes to
  `games/<CODE>`. Whichever transport first shows a signed host game whose host hasn't locked another guest seats the
  guest on the other side. A seated guest adds `guest:{name, key}` to the saved game with `update` (or saves the whole
  game if the host's page couldn't). After 9 s with both transports settled and nothing found: "No game KXQM yet. Check
  the code; …" (on a relay page, where the host's page needn't be open: "No game KXQM yet. Check the code with your
  friend, and that you both have the latest version of the page: reload it."). A host that has locked another guest (in
  its signed presence or saved game, or a saved game a guest wrote): "Game KXQM already has two players".
- **Coming back**: a seat whose page let go of it (Leave, another game in that tab, the tab closed) is marked left in
  the ring; Join with its code in the same browser takes that seat back (host or guest) and picks up the game from the
  opponent or the saved game. The tab playing a seat holds a shared Web Lock `powerchess.seat.<CODE>.<key>`, which the
  browser lets go of when the tab closes or dies, so a seat whose tab was killed without pagehide (a phone closing a
  background tab) is taken back the same way. A seat still held by a tab is never taken by another tab's Join, even when
  another tab of that seat marked it left (Leave there), so two tabs of one browser can host and join each other. Without
  Web Locks, which tell whether a tab holds a seat, only a seat marked left is taken back. The ring keeps one seat per code: a seat that isn't marked left is never
  replaced by another (say a Join the game refused), so it can still be taken back once its tab dies. Another browser
  can't come back (it has no key), whatever name it uses.

### Playing
- Only the side to move may act ("Waiting for Ada" otherwise). After every local update (move, power, resign, its own
  time-out, a claim, rematch) the page publishes its presence AND, if it may write, `set`s the whole saved game: one write
  in flight at a time, and if the game changed meanwhile the latest is written when it finishes. A write that hasn't
  answered in 10 s counts as failed.
  Passing failures are retried (presence after 4 s; writes after 5 s, or at once after a time-out). A permanent refusal
  (`not_permitted`, `permission_denied`, `revoked`, `unauthenticated`) is shown in plain words with its code in brackets;
  for saved games it makes them read-only for this viewer.
- **Adopt rule** (both transports), for updates signed with the key they carry:
  - a page without a seat takes the game of its locked opponent or of another tab of its own seat; a new guest takes it
    from the first host that hasn't locked another guest;
  - another tab of the same seat moves the game on as it likes (it is this player): `g` higher, or the same `g` and `s`
    higher;
  - the opponent only by its own updates from the state this page holds, playing the side this page doesn't: `s + 1`
    for one action of its side (a move or a power), its resignation or its own time-out (`flag` of its side as the side
    to move), `s + 2` for an action and then its resignation (a channel may skip to the latest);
  - a claim of the win on this page's time (`flag` of this page's side, published by the opponent) at `s + 1` only as
    Clocks below allows; at `s + 2`, after an action of the opponent's, the action alone (Clocks);
  - a new game from the opponent (`g + 1` or `+ 2`): exactly game `g'` as both pages start it (Creating: the same options,
    the shuffle of `CODE/g'`, each player's last picks on their new side) at `s = 0`, or at most an action and a
    resignation of the opponent's side after it; or a new draft (`pre`), exactly that start with no powers, at `s = 0`.
    A timed game without `clk` is never taken, nor one whose clock isn't one of the page's presets (3+2, 5+3, 10+5: the
    only ones the page offers, so every `clk` stays within a day);
  - in a draft (Power draft below): the opponent's picks (`dr`, `ready`) at the same `g`, and from the host only, the
    game it builds at `g + 1`.
  Anything else is ignored: a board its actions don't reach, a move or resignation for this page's side (whatever side
  the update claims), two moves at once, a counter that jumps, a newer game that isn't that start (other options, another
  shuffle, not a start). To animate and log an action, find the legal action from the current state whose result matches
  (board, turn, power); an update that is an action and then the end of the game logs the action, then the end.
- **Ties**: the same `g` and `s` but another state is taken only as the crossing of this page's own last update (an update
  this page made, not one it took) with one update of the opponent's from the state before it (or as another tab's of
  this seat, below).
  - A move and a resignation crossed: the resignation stands on both pages. The page whose move was replaced says so under
    the status until the board changes: "Your Nf3 wasn't played — it crossed with Bo's resignation". So a mating or
    drawing move that crosses a resignation loses the tie (the winner is the same unless the move drew the game).
  - Two resignations crossed: the game is a draw. Each page replaces its resignation with the same drawn state (the
    resignation with `end.result` '1/2-1/2'), takes that state from the other page too, and saves and publishes it; the
    status reads "You both resigned — a draw · Result ½–½". A page that holds the draw keeps it.
  - The side to move's own time-out and the other side's resignation crossed: the time-out stands ("Your resignation
    wasn't played — it crossed with Bo's clock running out").
  - A claim crossed with a move or the resignation of the side it was made against: the claim gives way ("Your claim of
    the win wasn't played — it crossed with Bo's move", "… with Bo's resignation"). A claim and the claimed page's own
    time-out are the same state.
  - A new game and a new draft started at once (Rematch and Re-draft, the same `g`), or two new games that differ: the
    host's stands, also after a first action in the guest's; the guest takes it ("A new draft started — you play White
    now"), the host ignores the guest's, and the guest doesn't take its own replaced game back from another tab or its saved
    game (it writes the saved game over). (A draft is never followed by another state at its own `g`.) A Rematch's start
    uses the picks of the last game played, not picks chosen since in a draft, so both pages make the same one.
  - This page's claim or resignation, made on the opponent's turn, and the opponent's action from that same state with
    one more update of its own after it (a claim on this page's time, or its resignation: `s + 2` against this page's
    `s + 1`, the two pages out of touch meanwhile): this page's update gives way to the action ("Your claim of the win
    wasn't played — it crossed with Bo's move"), and the opponent's second update is judged from there as usual (a
    resignation stands; a claim, as Clocks allows). Without the second update (both at `s + 1`) the rules above apply, so a
    resignation still beats a move.
  Both pages must apply the same rule, so changing it needs a new `v`.
- **Two tabs of one seat** that act at the same moment hold different states at the same `g` and `s`, and the opponent
  takes whichever reaches it first. Neither tab takes the other's, but each remembers the other's state (signed by the
  seat, so the opponent can't make one up): an update of the opponent's that holds it, or follows from it by the
  opponent's own updates (`s + 1`, `s + 2`), is taken, with this tab's own update (an action or its resignation) replaced:
  "Your d4 wasn't played — your other tab acted first". So the game goes on in the tab that is left when the other closes.
  The opponent's page plays as before.
- A page that finds the saved game behind it (lower `g`/`s`, or holding the state that lost a tie) saves its own. A page
  that adopts a game from the live room saves it too, so the saved game stays current when the other page can't write.
  A saved game at this page's `g` (and `s`) with a state this page didn't take is written over once, not again each time
  that same saved game comes back, so two pages that disagree there never write over each other for good.
- **Rematch**: `g+1`, `s=0`, game `g+1` as both pages start it (the same options, a fresh shuffle from `CODE/g+1`, each
  player's picks kept on their new side); the sender swaps sides, and the receiver, on seeing the higher `g`, takes the
  side opposite the sender's. If both press Rematch at once, both pages hold the same new game with each side swapped
  once, so they agree. A newer game arriving closes an open "New game?" or "Resign?" question (it was about the old game)
  and notes "A new game started — you play Black now". In a drafted code a finished game also offers **Re-draft**: a new
  draft at `g+1` instead (sides swapped the same way; "A new draft started — you play Black now").
- **Leave**: presence is cleared (`pc: null`, sent again until taken), the subscription closed, nothing more is written (but this
  page's own last update, if the saved game hasn't been sent it yet because another save was under way, still goes out once
  that one is through: a friend who comes back later must see that this player moved or resigned),
  and the seat is marked left in the ring. The warning says the seat can be taken back from this browser with the code,
  while the friend or the saved game still has the game.

### Clocks (a timed game, `st.opt.clock`)
- `clk: {w, b}` (whole milliseconds, at most a day each) is each side's time left when the game reached `st`: at `s = 0`
  both `base × 1000`. It goes with every publication of a timed game (presence and saved game) and is signed with it. Only
  the preset clocks (3+2, 5+3, 10+5) are played online.
- Each page measures its own side's time. No clock runs before the game's first action (White's first move takes no time,
  and gets the increment like every action) or, on the host's page, before the friend has turned up; then the side to
  move's clock runs. Nothing pauses online (no dialog stops it). The turn begins on a page when it makes its own action
  or takes the opponent's, so the waiting page shows the opponent's clock running down from its own action.
- The mover publishes, with its action, its time left minus its thinking time plus the increment, and the other side's
  as it was. A resignation, a time-out or a claim stops the running clock where it is (no increment).
- Taking the opponent's update, a page takes the opponent's side's time from `clk`, at most what that side had plus the
  increment (in a new game, at most the start plus the increment), and keeps its own side's from its own clock: as it
  reads now, full in a new game, 0 when it takes a claim against itself. When the opponent's update replaces one of this
  page's own (a crossing), both are held to the clocks as they stood before this page's update (the save keeps them as
  `clock.was`). Another tab of this seat, and a seat taken back with its opponent locked, take both from `clk`; but a seat taken
  back to the very position it was left in (the same `g`, `s` and state) goes on from the clocks this browser kept with the
  seat, the time away included, as after a reload: leaving and coming back never gives a turn's time back. A page
  seated fresh (a new guest, or a host coming back to a game it never saw a friend in) times its own side itself: the
  start, plus the increment if its own first action (which takes no time) is in the game; the opponent's side from
  `clk`, at most the start plus the increment.
- **Time-out**: only the page of the side to move calls its own (`E.flag(state, side)`, at once when its clock reads 0,
  also when an action or a resignation comes too late), and sends it as the next update (`s + 1`). The opponent takes it
  like a resignation: "You ran out of time — Bo wins" / "Ada ran out of time — you win" (a draw if the other side has only
  its king).
- **Claim the win**: when the opponent's clock has been at 0 on this page for more than 5 s and the opponent isn't in the
  live room (it left, or there is no live room), the status reads "Bo's time ran out" / "Claim the win, or wait for Bo to
  come back", with a **Claim the win** button next to it. Pressing it sends `E.flag(state, opponent's side)` as the next
  update. A page takes a claim against its own side only if its own clock for that side has run out by its own measure,
  right after the state it holds (`s + 1`). An action of the opponent's and a claim at once (`s + 2`): the page takes the
  action alone (`s + 1`), and its own clock starts as it gets it; the claim then counts only once that clock runs out (it
  is then the page's own time-out, the same state), and the page's next action crosses it, and it gives way (Ties). So a
  friend who sits on their own turn can't make it look as if this page's time ran. Only a page reopened from its save
  (closed during the opponent's turn) that finds the action and the claim as its first update judges the claim at
  `s + 2`: counting from when that action was made (when the opponent's turn began on this page, plus the opponent's
  thinking time as its `clk` gives it: what it had plus the increment, minus what it has now), and never after the game's
  first action, which takes no time. Any other claim is ignored.
- **Reload**: the save keeps the clocks (`clock: {w, b, at}`, as in §3), so a reloaded page goes on from where its clocks
  were, the time it was closed included; a page whose own clock ran out meanwhile calls its time-out when it opens.

### Power draft (a code created with the Power draft switch on)
- **The draft**: game `g` with `pre: true`: its `st` is the start of the code's game `g` with no `pw` (the options and the
  shuffled setup, `s = 0`). An update with `pre` whose state isn't such a start (`E.isStart`, no `pw`, `s = 0`) is ignored.
  Only a drafted code has drafts, and a drafted code's game 1 is always its draft: a page that knows which kind of code it
  plays (the host from Create, a seat from its ring's `draft`, a guest from the first game it is seated in: a draft or
  drafted powers say drafted, a game 1 without a draft says not) ignores a draft in a code without the draft, and a game
  1 that isn't the draft in a drafted one.
  Nobody can act, resign or start a new game in a draft; the clocks don't run.
- **Picking**: each player picks on their own screen in the draft panel ("Choose your powers", "Bo picks on their own
  screen; the game starts once you have both chosen.", **Ready**; Cancel or Esc closes it, and the status line's **Choose
  your powers** button opens it again). The player's last picks are preselected (`settings.picks.you`, which Ready
  updates). A guest seated into a draft gets the panel at once; so does a player who presses Re-draft. Ready publishes
  `dr` (one letter per P N B R Q K, `A` standard, `B` draft) with `ready: true`, signed with the rest; a choice is final for
  that draft. The status reads "Choose your powers" / "Waiting for Bo to choose" / "Waiting for Ada to start the game",
  under it "Bo is choosing their powers" or "Bo has chosen"; a host still waiting for a friend: "You can choose your powers
  meanwhile" / "Your powers are chosen". A tap on the board: "Choose your powers first" / "Waiting for Bo to choose".
- **The game**: once the host's page has both players ready (its own and the guest's published `dr`), it builds game
  `g + 1`: the draft's start with `opt.pw = {host's side: host's dr, guest's side: guest's dr}` (no `pw` if both are all
  `A`), `s = 0`, and publishes and saves it; both pages note "You have both chosen — the game starts". The guest takes a
  game at `g + 1` from the host only while it is ready itself, and only if it is exactly the draft's start with the
  guest's own picks on its side and the host's on the host's (as the host published them, when the guest saw them), with
  at most an action and a resignation of the host's after it. Another tab of a seat takes its picks and the game as its own.
- **Saved games** hold one seat's `dr` at a time: a page that is ready in a draft writes the saved game again whenever it
  holds the draft without its own picks (unless it is the host and has the guest's: it builds instead), so both picks
  meet there even without the live room.
- **Rematch** keeps each player's picks of the last game played on their new side (game `g + 1` as both pages start it;
  the page keeps them as `online.play: {me, opp}`, apart from a draft's picks since); **Re-draft** starts a new draft. A
  save keeps the draft (`online.draft`, `draftKnown`, `pre`, `dr`, `oppDr`, `ready`, `oppReady`, `play`), so a reload in a
  draft carries on.

### Connection trouble
- `room.connected()` false for more than 2 s: "Reconnecting…". Share the latest position when the connection returns.
- The peers stream fails: with a permanent code the live room stops for this page load (the page says what to do); with
  any other code the page says "Reconnecting…", asks for the room again 5 s later and opens a new stream, as often as it
  takes, then publishes its game again. Moves made meanwhile go out through the saved game, or once the room is back.
- Access lost while the page is open (`revoked`, `unauthenticated`): the page says what to do (ask whoever shared the page
  to share it again, or sign in), then reload.

### Relay (a page served without claude.ai)
A page served over http(s) without `window.claude` (https://killerfrost22.github.io/superchess/, or a local server) gets
`use('room')` and `use('db')` with the same shapes from a relay over public MQTT 3.1.1 brokers (WebSockets, `RELAY` in
ui.html: broker.hivemq.com and shiftr.io's public instance). Nothing connects until online play is opened.
- The page connects to every broker at once and sends everything to each, so two pages meet on any broker both reach. A
  broker that drops is dialled again with back-off (1 s up to 30 s) and subscribed again; meanwhile `connected()` is false.
- Topics live under `powerchess/<host><path>` (`powerchess/killerfrost22.github.io/superchess`), so every site has its
  own room and saved games.
- **Live room**: topic `…/room`, not retained. A page says `{t:'hello', id, n, p}` when a broker takes it (everyone answers
  with their `state`), sends `{t:'state', id, n, p}` (its presence, at most 4 KiB) on every change and every 20 s, and
  `{t:'bye', id, n}` on pagehide. `id` is random per page load; `n` counts up, so the second broker's copy and anything
  older are dropped. A page not heard from for 75 s has gone.
- **Saved games**: a document is the retained message on `…/doc/<path>`, `{d: data, v, by}`. `v` is the writer's clock,
  always past every `v` it has seen; the highest `(v, by)` wins on every page, and a `v` more than a day ahead is dropped.
  A save is QoS 1 to every connected broker and counts once one confirms it (9 s, then `timeout`); a connection that
  doesn't confirm it in 9 s is dead even if still open, so it is cut and dialled again. A document's first
  answer waits 1.5 s after the subscription is confirmed, for the retained copy; a broker whose copy is behind is sent the
  latest.
- When the page comes back into view or back online, and on Create or Join, it pings every broker it holds and cuts one
  that doesn't answer in 4 s; a broker waiting to be dialled again is dialled at once. On a relay page a failed save shows
  in the status line, since the live room's messages are never confirmed.
- The live room and saved games share the brokers. While none is connected, the pane's live room and saved games lines
  read "reconnecting…", and the page says moves still go to the saved game only once the saved game holds this game (its
  save went through, or a broker brought it back unchanged). Create and Join count a broker only once it has answered
  since the press (an open connection may be dead). If none has within 10 s, the pane says "Can't reach the online
  service from this network. Try another one, such as mobile data." and no game starts: no code, no search.
- Anyone can publish to a public broker, so the relay is as untrusted as any other player: updates count only when signed
  by a seat of the game, as on claude.ai. Someone can still flood or block the topics; then online play stalls, it can't
  be cheated.

### What the page shows
- Status: "Share code KXQM — waiting for your friend", "Playing Ada (online)", "Playing Ada through the saved game",
  "Ada left the live room — moves wait here until they return", "Ada's last move was 3 min ago". When saved games can
  still take moves, say so instead of implying both players must wait for the live room.
- The tab title reads "Your move · Super Chess" while it is this player's turn in an online game with a friend, and
  "Super Chess" otherwise.
- On a relay page, before either player shares a name, the form asks for an optional nickname and explains that anyone
  can see the nickname, code and moves through the public relays. A Claude room doesn't use those relays.
- On a relay page the host's pane has **Copy link**, which copies the page's address with `?join=CODE`. A page opened with
  `?join=CODE` (and online play) opens the online pane with the code filled in, then drops `join` from the address; it
  does nothing if that tab already plays that game. If the tab has another online game, it leaves it first (asking "Leave
  game KXQM?" if that game has moves and isn't over, as in §3; Keep playing keeps it). If another tab of this browser plays that game right now
  (its seat is in the ring and its lock is held), the link doesn't offer Join, which would seat this tab as the opponent
  and lock the friend out. For the host's seat it says "You already play game KXQM in another tab of this browser. The
  link is for your friend; if they use this browser too, they can type the code.", for a guest's "Game KXQM is already
  open in another tab of this browser."; in the pane, or in the status line under the board if this tab has an online
  game of its own (its pane shows that game; the line stays through that game's moves from the other player, until this
  player acts). This tab's game stays. Join with a code the link filled in checks again,
  since the host's tab may have come back since the link opened. A typed code is never refused this way, so a friend who
  shares the browser can still join. The help line reads "Send your friend the code or the link. They can join now or
  later." It shows with the form and for a host still waiting for a friend, never for a guest or once the friend is there.
- The online pane has a line per transport: live room "connected · 2 people have this page open" / "connecting… 4s" /
  "reconnecting…" / "not available here"; saved games "on" / "read-only for you — …" / "not available here"; and the last
  refusal in plain words with its code in brackets. ONLINE-FIX.md has the full wording and its reasons.
- Everything from other players (presence, saved games) is untrusted: it counts only if signed by a seat of this game,
  states are decoded and validated and must follow from the game as above, names cleaned (max 24 characters), counters
  bounded, and text only ever written with `textContent`, never as HTML.
- The game is saved in localStorage and sessionStorage (`powerchess.v1`). An online seat belongs to its tab
  (sessionStorage), so a reloaded tab keeps its seat and never takes another tab's.

## 5. Files
- `engine.js` — engine (+ `module.exports`)
- `test-engine.js` — node tests: perft (powers off) from start = 20, 400, 8902, 197281 (depth 4 may be slow; ≤ 60s),
  Kiwipete depth 1–3 = 48, 2039, 97862; unit tests for each power, timing rules, check/mate with powers, encode/decode, bot legality.
- `finish3d.js` — checkmate scene, drawn with WebGL
- `ui.html` — page template with `/*__ENGINE__*/` and `/*__FINISH3D__*/` markers
- `build.js` — writes `index.html`
- `index.html` — the built page (published)
