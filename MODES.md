# Power Chess — game modes (rules version 5)

**Status.** All built and tested: the options in the state (A), Power Surge (B), Shuffle start (C), the power draft (D),
timed games (E), online play with options on protocol `v:7` (F), puzzles (G), the mode dialog and header (H), King of the
hill (I), Three-check (J) and Atomic (K). The engine suites are `tests/modes-engine.js` (options, draft, `isStart`, the
hill, Three-check, Atomic), `tests/edge-engine.js` (each draft power), `tests/fuzz-engine.js` (random draft sets, hill,
Three-check and Atomic games against a reference), `tests/bot-engine.js` (the bot in drafted, hill, Three-check and Atomic
games) and `tests/puzzles-engine.js`; the page suites `tests/modes-page.js` (options, clocks, draft, the hill,
Three-check, Atomic), `tests/puzzles-page.js` and `tests/online-modes.js` (options, clocks, claims, the draft, the hill,
Three-check and Atomic online).
SPEC.md §1–4 describe what was built; the notes under each section below record the choices this file left open.

Adds eight options on top of rules v3 (SPEC.md). They combine freely (except Puzzles, a separate mode) and work in
all three ways to play: vs bot, two players on one device, online.

## A. Options carried in the game state

`state.opt` (encoded with the state, so online peers and saved games carry it):
```js
opt: {
  surge: false,          // Power Surge
  shuffle: false,        // Shuffle start (the board itself holds the shuffled setup)
  pw: { w: {P:'charge', N:'leap', B:'convert', R:'cannon', Q:'pierce', K:'revive'},   // powers per side
        b: {P:'charge', N:'leap', B:'convert', R:'cannon', Q:'pierce', K:'revive'} },
  clock: null            // or { base: 300, inc: 3 } seconds (the engine stores it, the UI runs it)
}
```
- `api.newGame(opts?)` takes `{surge, shuffle, seed, pw, clock}`; missing fields take the defaults above. A state with no
  `opt` (saved by v3) decodes to the defaults. A state with every option at its default carries no `opt` at all, so a
  standard game's encoding stays exactly v3's.
- `legalActions` uses the mover's own `opt.pw[side]` map: each piece type has exactly ONE power per side.
- `encode` must stay under 1500 bytes; encode `pw` compactly (e.g. one letter per piece type).

Built as: `opt.pw = {w: 'AABABA', b: …}` (one letter per piece type, P N B R Q K), present only when some letter is `B`; an
all-`A` `pw` decodes away. `newGame`'s `pw` also takes maps like `{P:'sidestep'}`. A start with every option on encodes in
about 300 bytes. `E.isStart(state)` tells whether a state is the start of a game with its own options.

## B. Power Surge
Both sides start with **1** power. A normal move earns **+2** instead of +1 (cap 10). A turn spent on a power still
earns nothing; the capture bonus stays +1. The old start at 3 let White open with Blink and force a hill win on move
two, or open with Pierce in Atomic (§K). Neither power is affordable on the first turn now.

## C. Shuffle start
The back-rank pieces (R N B Q K B N R) are placed in a random order on rank 1, with the two bishops on opposite-coloured
squares; Black's back rank mirrors White's file for file. Pawns as normal. **No castling** in a shuffled game (`cs = ""`);
the king's power still works. `newGame({shuffle:true, seed})` is deterministic for a seed; with no seed it is random.
The setup must never be the standard one (re-roll if it is).

## D. Power draft
Before the game each player picks, for each piece type, one of two powers. The pool (cost in brackets):

| Piece | Option A (standard) | Option B (draft) |
|---|---|---|
| Pawn | Charge (1) | **Sidestep (1)**: move one square directly left or right onto an empty square. No capture. It is a pawn move (resets the 50-move clock) but sets no en passant square. |
| Knight | Leap (2) | **Step (1)**: move one square in any of the 8 directions to an empty square, or capture an enemy non-king piece there. |
| Bishop | Convert (4) | **Phase (2)**: move any distance along one diagonal passing over pieces of either colour, landing on an empty square or capturing an enemy non-king piece on the landing square. Only landing squares that a normal bishop move could NOT reach (at least one piece passed over). |
| Rook | Cannon (4) | **Vault (2)**: jump over exactly one ORTHOGONALLY ADJACENT piece (either colour) to the square directly beyond it; that square must be empty or hold an enemy non-king piece (capture). |
| Queen | Pierce (3) | **Rampage (4)**: make two queen moves in one turn. The first must end on an empty square; the second may end on an empty square or capture an enemy non-king piece. Only final squares that one normal queen move could NOT reach, and not the start square. Action `{t:'rampage', from, mid, to, cap?}` (one action per final square). |
| King | Revive (10) | **Blink (2)**: move to an EMPTY square exactly 2 squares away (Chebyshev distance 2), not into check. No capture. Allowed while in check. Forfeits that side's castling rights. |

All general rules still hold: one action per turn, powers never capture or target a king, check is by normal attacks only,
your king must not be in check after your action, captures by any power give +1 and reset the 50-move clock.
New action shapes: `{t:'sidestep', from, to}`, `{t:'step', from, to, cap?}`, `{t:'phase', from, to, cap?}`,
`{t:'vault', from, over, to, cap?}`, `{t:'rampage', from, mid, to, cap?}`, `{t:'blink', from, to}`.
`COST` gains `{sidestep:1, step:1, phase:2, vault:2, rampage:4, blink:2}`. `POWERS` lists all 12 with `{t, piece, name, cost, text, std:true|false}`.
Notation: "Sidestep e4–d4", "Step Nf3–g4" / "Step Nf3×g4", "Phase Bc1–g5" / "Phase Bc1×g5", "Vault Ra1–a3" / "Vault Ra1×a3",
"Rampage Qd1–d4–h8" / "Rampage Qd1–d4×h8", "Blink Ke1–g1" (+ "+"/"#").

Drafting:
- vs bot: you pick your six; the bot drafts at random (seeded per game) — show its picks in its panel.
- same device: White picks, then "Pass to Black", Black picks (each player's picks are visible to both afterwards).
- online: each player picks on their own screen (see F); the game starts when both have picked.
- Quick buttons in the draft panel: "Standard set" and "Random".
- During the game, tapping an OPPONENT piece shows its power in the Powers card, read-only ("Their power").

Built as (choices this section left open):
1. Rampage's "one queen move could not reach" is judged on the current board (empty squares along the lines plus the first
   enemy non-king), pins and check aside. Its one action per final square takes the first middle square that works,
   looking up, down, right, left, up-right, up-left, down-right, down-left, nearer squares first; `isLegal` refuses
   another middle square when one is given. The queen leaving its square never changes which squares a Rampage reaches.
2. Phase may pass over enemies as well as land on them: every square beyond the first piece on the diagonal is a landing
   square, except friends and kings.
3. Vault over the enemy king can't happen in a legal position (the rook would already give check), so only the rook's own
   king can be vaulted.
4. Blink removes both of its side's castling rights wherever the king stands; the 50-move count goes on.
5. Sidestep clears an earlier en passant square, like every move; a pawn sidestepping along its starting rank keeps its
   double step.
6. A piece type with its draft power no longer has its standard one.
7. The bot drafts at random from a seed drawn per game; with Shuffle start the same seed places the back rank. On one
   device each side's last picks, and against the bot yours, are remembered (`settings.picks`).
8. "Their power" shows only in drafted games, while the player can act.

## E. Timed games
Clock presets: Off, 3+2, 5+3, 10+5 (minutes + increment seconds). Stored as `opt.clock`. The UI runs it:
- The side to move's clock runs; after each action the mover gets the increment. The bot's thinking time counts.
- A side whose clock reaches 0 loses (`reason:'time'`), unless the other side has only its king, then it is a draw.
  Engine: `api.flag(state, side)` → new state with `end` set like `resign` (result per the rule above, reason 'time');
  `status()` reports reason 'time'.
- Clocks show in each player panel as m:ss (tenths under 10s), the running one highlighted, the accent red under 20s.
- Undo is disabled in timed games. The clock pauses while a dialog (promotion, resign confirm, mode menu) is open only in
  bot and same-device games, never online.
- Persist remaining times and the moment the current turn started, so a reload continues correctly.
- Online: each client measures its own thinking time; the mover publishes its remaining time with its move. The waiting
  client shows the opponent's clock counting down from when it received the state. Only the mover's own client flags
  its own time-out (it publishes the flagged state). If the opponent has left (no presence) and their clock has run out
  locally by more than 5 s, offer "Claim the win".

Built as: `clock: {w, b, at}` in the save; a clock already out when the page opens ends the game at once. The confirm
dialogs that pause the clock (bot and two players) are the resign and new-game ones. The draws on time read "White ran out
of time — a draw, as Black has only its king". Online, see F's notes.

## F. Online with options (protocol v:7)
- Create shows the options (Power Surge, Shuffle start, Power draft, Clock) before the code is made; the host's choices
  travel in `opt` inside `st`. Presence and saved games use `v:7` (`v:6` started Surge at 3); peers with another `v`
  get the "different version" message. Seats sign and lock each other as in `v:4`
  (SPEC.md §4); the draft fields below are signed with the rest.
- Without draft: as before, the host's `st` is the game.
- With draft: the host publishes `st` with `opt` but no game yet (`pre:true` in presence), and both players see the draft
  panel. Each publishes its picks as `dr: 'AABABA'`-style (one letter per P N B R Q K, A = standard, B = draft) and
  `ready:true`. When the host sees both ready, it builds the real game (`newGame` with both `pw` maps, and the shuffle seed)
  and publishes it with `g+1` (`pre` cleared). Rematch keeps each player's picks (they follow the player when sides swap)
  and offers "Re-draft" too.
- Clock fields in presence: `clk: {w: msLeft, b: msLeft}` as of the published move.

Built as (SPEC.md §4 has every rule):
1. Every game of a code starts the same way on both pages: game `g` is `newGame({surge, shuffle, clock, seed: CODE + '/'
   + g, pw})`, the code's options never change, and each player's picks follow them to their side. So a new game
   (Rematch, or a draft's build) is accepted only if it is exactly that start: other options, another shuffle or not a
   start is refused. This also makes a Rematch pressed on both pages at once the same game.
2. The signed text grows `clk`, `pre` and the writer's `dr` once it is ready: `['pc', 7, code, role, side, g, s, opp, clk,
   pre, dr, st]`. Fields that don't apply are left out, never sent as `null` or `false`.
3. Clocks: each page times its own side; nothing runs before White's first action or, on the host's page, before the
   friend turns up; nothing pauses online. The receiver takes the other side's time from `clk`, capped at what that side
   had plus the increment, so a slow network costs the receiver, not the sender.
4. Claim the win shows once the opponent is out of the live room and its clock has been at 0 here for more than 5 s. A
   claim counts on the claimed page only if its own clock agrees; a page that comes back after a claim too early for its
   clock plays on, and its next update crosses the claim, which gives way. A claim that comes right after an action this
   page hasn't seen: a page that has been open takes the action alone and starts its own clock then (so a friend can't
   idle on their own turn and then claim), and only a page reopened from its save judges it from the saved clocks, never
   on the game's first action. A time-out of the side to move beats the other side's resignation when they cross, and
   only a page's own last update gives way in a crossing. Online, only the preset clocks are taken from peers.
5. Draft: the host's build at `g + 1` is taken only with exactly both players' published picks. The saved game holds one
   seat's picks at a time, and a ready page writes its picks back until the game is built, so a draft works without the
   live room too. A finished game of a drafted code also offers **Re-draft**; when a Rematch and a Re-draft cross, the
   host's stands, and a Rematch starts with the picks of the last game actually played. A draft is accepted only in a
   code known to be drafted.
6. The seat ring keeps each code's options (`o`) and `draft`, so a host coming back can check the friend's game.

## G. Puzzles (separate mode)
- A "Puzzles" choice in the mode dialog. Puzzles use the standard powers set, no surge, no shuffle.
- At least 30 curated puzzles, shipped inline as data: 12 "win in 1", 12 "win in 2", 6 harder "win in 2" or "win in 3".
  "Win" = checkmate OR stalemate-win (both win since v2). Every puzzle's solution must use at least one power, and the
  FIRST move must be unique (exactly one first action forces the win within n moves; verified with the engine).
  Each: `{id, n, title, hint, st: encode(state), sol: [notation of the main line]}`; titles like "Mate in 1: the cannon's reach".
- Engine API `forcedWin(state, n)` → `{win, moves}`: the side to move's first actions that force checkmate or stalemate-win
  within n of its own moves against any defence (n ≤ 3; n = 3 may be slow, only used offline to verify). The page uses
  n ≤ 2 live (in the Worker).
- Play: the player moves; any move in `forcedWin(state, remaining).moves` is accepted (not only the stored line); the bot
  then replies with the most resisting defence (longest survival, then best eval). A wrong move: "Not the winning move —
  try again" and it is taken back after 800 ms. Buttons: Hint (names the piece to use, then its power), Show solution,
  Retry, Next. Solved puzzles are ticked and saved (localStorage key `powerchess.puzzles`, try/catch).
- A puzzle list (grid of numbered tiles grouped by "Win in 1 / Win in 2 / Harder", solved ones marked) and progress "12 of 30 solved".
- "Fresh puzzle" button: generates a new win-in-1 or win-in-2 puzzle in the Worker from bot self-play positions
  (same criteria: needs a power, unique first move), with a progress note while it searches; give up after ~8 s with a
  friendly message. Generated puzzles are added to a "Your puzzles" group and saved.

Built as: 30 puzzles, ids `w1-01`…`w1-12`, `w2-01`…`w2-12` and `h-01`…`h-06` (two quiet wins in 2 and four wins in 3),
most of them positions just after a mistake in the bot's own games; all six powers appear, and six are stalemate-wins.
"Unique first move" counts by the position it leaves, so two Leap paths to one square are one move. Defence: the reply
after which the attacker needs the most moves (a draw or a win for the defender first), ties by the engine's evaluation.
`makePuzzle` returns `st` as an encoded string, like the curated ones, and usually takes 0.05–1.5 s. A puzzle finished
after Show solution isn't ticked. Hint names the piece first (with the puzzle's own hint at the start), then the power.

## H. Mode dialog and header
- Mode dialog keeps: Play the bot / Two players / Online, and adds **Puzzles**. Under the first three, a "Game options"
  group: Power Surge (switch), Shuffle start (switch), Power draft (switch), Clock (Off / 3+2 / 5+3 / 10+5). Remembered.
- The mode button in the header shows a short summary, e.g. "Medium bot · Surge · 5+3" (truncates on phones).
- New game reuses the current mode and options (with a fresh shuffle / draft prompt as applicable).
- "How the powers work" adds a "Draft powers" sub-section with the six option-B powers, and a short "Game modes" block
  explaining Surge, Shuffle, Draft, Clocks and Puzzles.

Built as: the options sit in the bot and two-player panes and the online Create a game box. The summary keeps the order
Surge · Shuffle · Draft · Hill · 3-check · Atomic · clock ("Online · KXQM · Surge · 5+3" online) and is cut with an ellipsis on
phones, where the full text stays in the button's label. In a puzzle the header reads "Puzzle 6 · Win in 2" and New game
becomes Retry.

## I. King of the hill
A switch under Game options, after Power draft: "King of the hill" ("A king that reaches a centre square (d4, e4, d5 or
e5) wins at once."). It combines freely with the other options, in all three ways to play; puzzles never use it.
- **The hill** is the four centre squares d4, e4, d5 and e5. A king that reaches one by its own side's action wins the game
  at once: `status()` → `{over: true, result: that side's win, reason: 'hill'}`.
- Only a legal action takes a king there: a step (onto an empty hill square, or taking an enemy piece on it that nothing
  defends), or with the draft a Blink onto an empty hill square; never into check, like any king move. Castling never ends
  on the hill, and no other action moves a king.
- The hill comes first: a king that reaches it wins even if the same action checkmates, stalemates or reaches the 50-move
  count (reason `hill`).
- **No draw by insufficient material**: a lone king can still win by reaching the hill, so K v K, K+B v K and K+N v K play
  on. The 50-move rule stays.
- **Time-outs**: running out of time loses, even against a lone king (it could still reach the hill).
- Engine: `newGame({hill: true})`; `state.opt.hill: true`, present only when on (`{surge, shuffle, clock, hill, pw?}`), so
  every other game's state and encoding stay as they were. The bot knows the hill: a king on it ends a search line as a
  win, a side that can put its king on it at a quiescence node has won, and the evaluation rewards a king near the hill
  and, more, one that could reach it on its next turn.
- Page: " · Hill" in the header summary, a brass frame round the four squares, square names with ", hill square", the
  result "King of the hill — White wins" with "White’s king reached e4" under it (unless the line under it names the move
  that got there), and Solve's reasons for the hill. The guide's "Game modes" block has an item on it.
- Online: `opt.hill` travels in `st` like the other options (protocol `v:7`), and every game of a code keeps it.

Built as:
1. A state with a king on the hill is over, whichever side is to move: only a hand-made state has the side to move's king
   there. Two kings never both stand on it, since its four squares all touch.
2. As after a 50-move or material draw, `legalActions` still lists actions once a king has reached the hill; the page goes
   by `status()` and locks the board.
3. Solve says "Your king reaches the hill, so this wins" for the winning action, "keeps the black king off the hill" for an
   action after which the other king can no longer reach it on its next turn (when it could have, had this side passed),
   and, as a quiet action's reason, "threatens to reach the hill" for one after which this side's king could reach it on
   its next turn.

## J. Three-check
A switch under Game options, after King of the hill: "Three-check" ("Give check three times to win."). It combines freely
with the other options, in all three ways to play; puzzles never use it.
- **A check** is an action after which the other side's king is attacked, by normal attacks as always. Any action counts,
  a power too: a Leap, Step, Phase, Vault, Rampage or Pierce that lands where it attacks the king, a Charge, a Cannon,
  Convert or Blink that opens a line, a Revive that brings back an attacker.
- Each side's checks are counted in the state, `chk: {w, b}` (the checks White and Black have given; a count stops at 3).
  A side that gives its third check wins at once: `status()` → `{over: true, result: that side's win, reason: 'checks'}`.
  It comes before checkmate, stalemate and the 50-move rule on the same action (after the hill, when both options are on).
- Checkmate and stalemate still win. **Insufficient material**: only bare kings are a draw, since a lone bishop or knight
  can still give three checks. A time-out against a lone king is still a draw: a king never gives check.
- Engine: `newGame({check3: true})`; `state.opt.check3: true` and `state.chk`, both present only when on, so every other
  game's state and encoding stay as they were. The bot knows the count: a third check ends a search line as a win, a side
  with two checks that can give check at a quiescence node has won, and the evaluation values the checks a side has
  given.
- Page: " · 3-check" in the header summary; in each panel, before the captures, three marks that light up for the checks
  that side has given ("White has given 1 of 3 checks"); "Second check — your move" (or "White to move — second check");
  the result "Third check — White wins" with "White gave a third check" under it (unless the line under it names the
  move); Solve's reasons. The guide's "Game modes" block has an item on it.
- Online: `opt.check3` travels in `st` like the other options and every game of a code keeps it; `chk` travels in `st`
  with each action, and both pages count the same checks since each works them out with the engine.

Built as:
1. `chk` comes after `caps` in the state. `decode` rejects a `chk` in a game without the option, and counts outside 0..3; a
   Three-check state without `chk` decodes with both counts 0.
2. As after the hill, `legalActions` still lists actions once a side has given its third check; the page goes by
   `status()` and locks the board.
3. Solve says "Your third check, so this wins" for the winning action, and "gives check (2 of 3)" for a check that doesn't
   end the game.

## K. Atomic
A switch under Game options, after Three-check: "Atomic" ("Normal captures explode and take the pieces around them,
except pawns. Blow up the other king to win."). It combines freely with the other options, in all three ways to play;
puzzles never use it.
- **The blast**: a capture by a normal move explodes on its capture square, where the capturing piece lands (en passant
  too: the capturing pawn's new square). The blast removes the captured piece, the capturing piece and every piece but a
  pawn on the eight squares around, of either side, kings too. Pawns around stay.
- **Powers never explode**: a power's capture takes only its target, as in every game, so a power still never takes a
  king. Otherwise White could win in two moves with 1. Nf3 and a Leap onto f7 or d7.
- **Opening balance**: with Surge's old 3-power start, White could mate with 1. Pierce Qd1×d7# against Black's Step
  draft. With Shuffle and Surge but no draft, White had a forced win within two moves in 255 of 941 distinct starts
  (141 in one). Starting at 1 cuts that to 4 of the same 941. Even without Surge, against White's standard powers,
  Black drafting Step while keeping Convert and Revive loses by force in three moves after 1. Nf3.
- **Kings**: a king never captures. A move whose blast would take your own king is illegal; one whose blast takes the
  other king wins at once: `status()` → `{over: true, result: that side's win, reason: 'explosion'}`, before everything
  else but `end`'s.
- **Check** is as always, except while the two kings stand next to each other: then neither is in check, since a capture
  of either would blow up both. A capture next to a king that would blow it up isn't check; a side may leave its king
  where one could, and loses if the other side then makes it. With Three-check, checks count the same way. A piece next
  to the other king is safe from normal captures (each would blow up the taker's own king), but not from powers.
- **Lost pieces**: every piece a blast takes is lost by its side, as if captured: it joins the other side's captures (its
  own blasts' too) and a Revive can bring it back. The capture earns +1 power once, however many pieces go, and resets the
  50-move clock. A king or rook blown off its starting square takes its castling rights with it.
- Checkmate and stalemate still win; the material draws and time-outs are as in a standard game (a lone king never
  captures, so it can't win).
- Engine: `newGame({atomic: true})`; `state.opt.atomic: true`, present only when on, so every other game's state and
  encoding stay as they were. No other new field: the board holds everything. A finished game's board lacks the king its
  last action blew up (the side to move's), which `decode` accepts only in an Atomic game. The bot plays the blasts out: a
  blown-up king ends a search line, a side that can blow up the other king at a quiescence node has won, and such
  captures are searched first.
- Page: " · Atomic" in the header summary; with a piece selected, pointing at or focusing one of its normal captures (or
  a finger held on it) frames every piece the blast would take, and the capture square's name says it ("blast takes 2 of theirs and 1 of
  yours", "blows up the black king"); an orange blast as the capturing piece lands; the result "King blown up — White
  wins" with "White blew up the black king" under it (unless the line under it names the move); Solve's reasons. The
  guide's "Game modes" block has an item on it.
- Online: `opt.atomic` travels in `st` like the other options (protocol `v:7`), and every game of a code keeps it.

Built as:
1. In `make()` the blast saves each piece it takes (square, piece) for `unmake()`, which puts them back before undoing the
   action itself; a blown-up king is marked gone, and the legality test reads that mark first.
2. `apply()` lists the captured piece under the mover first, as always, then each piece the blast takes, the capturing
   piece first and the others from a1 to h8, under its opponent; so both pages, and Revive's pool, agree.
3. A capture that promotes still asks for its piece, which the blast then takes: all four are legal actions, so the
   page keeps its picker.
4. Solve names what a normal capture's blast takes of the other side's ("blows up the queen on d8 and the rook on e8")
   and says "Blows up the black king, so this wins" for the winning move. It gives no quiet reason or power guard in an
   Atomic game: both weigh captures as in standard chess, where taking costs nothing.
