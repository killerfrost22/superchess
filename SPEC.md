# Power Chess — spec (rules version 2)

Version 2 changes (from version 1): Bishop Ward → **Convert**; Queen Freeze → **Pierce**; **stalemate is a win** for the side
that delivers it (was a draw). Everything else unchanged.

An original chess variant: normal chess, plus every piece type has one special power.
Each side spends **power** (an energy meter, 0–10) to use them. Play vs a bot, two players on one
device, or online with a friend.

## 1. Rules

Standard chess board, setup and movement, with castling, en passant and promotion (Q/R/B/N).
White moves first. On your turn you take exactly ONE action: a normal move, OR one power.

### Power meter
- Each side has power 0..10 (cap 10).
- At the start of each of your turns you gain +1. White starts the game with 1 (its first turn's gain);
  Black starts with 0 and gains +1 when its first turn begins.
- Capturing an enemy piece by any means (normal capture, en passant, Leap, Cannon) gives the capturer +1 (cap 10).
- Using a power spends its cost. You can only use a power you can afford.

### The six powers (one per piece type)
| Piece | Power | Cost | Effect |
|---|---|---|---|
| Pawn | **Charge** | 1 | Move straight forward exactly two squares from any rank other than its starting rank, if both squares are empty. Cannot capture. Promotes if it lands on the last rank. Can be taken en passant (like any two-square pawn advance). |
| Knight | **Leap** | 2 | Make two knight jumps in one turn. The first jump must land on an empty square; the second may land on an empty square or capture an enemy piece (never a king). The final square cannot be the start square. |
| Bishop | **Convert** | 4 | An enemy **pawn** on a square diagonally adjacent to the bishop (one of the 4 touching diagonal squares) switches to your side, staying on its square. The bishop does not move. It now moves as YOUR pawn (your forward direction; if it stands on your pawn starting rank it may double-step; on your 7th rank it promotes on its next step). Not a capture (no +1 power), but it is irreversible, so it resets the 50-move clock. Legal only if your king is not in check afterwards (so it can remove a checking pawn). |
| Rook | **Cannon** | 4 | The rook fires along one rank or file without moving. The first piece in that direction, if it is within 4 squares, is an enemy and is not a king, is destroyed. (If the first piece is a friend, a king, or further than 4 squares, there is no shot in that direction.) Counts as a capture (+1 power, resets the 50-move clock). |
| Queen | **Pierce** | 3 | Along any of her 8 lines, the queen passes over empty squares, then jumps over exactly ONE piece of either colour (the *screen*, any piece including a king), then over any empty squares, and captures the next piece if it is an enemy non-king, moving onto its square. No range limit. Counts as a capture (+1 power, resets the 50-move clock). |
| King | **Royal swap** | 3 | The king swaps squares with a friendly piece that is not a pawn, within 2 squares (Chebyshev ≤ 2). Allowed while in check. Using it forfeits all of that side's castling rights. |

### Check, mate, draws
- Check is defined by normal attacks only (pawn diagonals, knight jumps, sliding lines, king adjacency).
  Powers never capture or target a king.
- Any action (move or power) that leaves your own king in check is illegal.
- **Checkmate**: side to move is in check and has no legal action, powers included. **Stalemate** (not in check, no legal action, powers included) is a **WIN for the side that delivered it** (the side NOT to move). `status()` reports `{over:true, result: winner, reason:'stalemate'}`.
- **50-move rule**: 100 plies with no capture (any kind) and no pawn move (incl. Charge) → draw.
- **Insufficient material**: K v K, K+B v K, K+N v K → draw.
- **Resignation** ends the game.
- No threefold repetition rule.

### Timing of effects (exact)
- Turn change inside `apply()`: (1) perform the action; (2) switch side; (3) new side-to-move gains +1 power (cap 10).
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
  caps: { w: string, b: string },          // pieces captured BY white / BY black, as piece letters
  last: Action | null,  // the action that produced this state
  end: null | { result: '1-0'|'0-1'|'1/2-1/2', reason: 'resign' } // only for resignation
}
```

Actions (plain objects):
```js
{ t:'move',   from, to, promo?:'Q'|'R'|'B'|'N', cap?:true, castle?:'K'|'Q', ep?:true }
{ t:'charge', from, to, promo? }
{ t:'leap',   from, mid, to, cap?:true }
{ t:'convert', from /*bishop*/, target /*enemy pawn square*/ }
{ t:'cannon', from /*rook*/,   target }
{ t:'pierce', from /*queen*/,  over /*screen square*/, to, cap:true }
{ t:'swap',   from /*king*/,   target }
```
Promotion: `legalActions` returns one action per promotion piece (Q, R, B, N).

Functions on `api`:
- `COST` = `{charge:1, leap:2, convert:4, cannon:4, pierce:3, swap:3}`; `MAXP` = 10
- `POWERS` = array of `{t, piece:'P'|'N'|'B'|'R'|'Q'|'K', name, cost, text}` — display names/rules text (short, plain).
- `newGame()` → state
- `legalActions(state, opts?)` → Action[]; `opts.powers === false` → normal chess moves only (for perft).
- `actionsFrom(state, sq)` → legal actions whose `from === sq`
- `apply(state, action)` → new state (does not mutate input). Assumes legality.
- `isLegal(state, action)` → bool (matches against `legalActions` by t/from/to/mid/target/promo)
- `inCheck(state, side?)` → bool (default side to move)
- `status(state)` → `{ over, result: '1-0'|'0-1'|'1/2-1/2'|null, reason: 'checkmate'|'stalemate'|'fifty'|'material'|'resign'|null, check }`
- `resign(state, side)` → new state with `end` set (ply + 1, everything else unchanged)
- `notation(stateBefore, action)` → short text. Normal moves in SAN-like form ("e4", "Nxf7", "O-O", "exd6", "e8=Q", "+"/"#" suffix).
  Powers: "Charge e4–e6", "Leap Nb1–c3–e4", "Leap Nb1–c3×e4", "Convert Bc4→d5", "Cannon Ra1×a5", "Pierce Qd1×d7", "Swap Ke1↔g1" (+ "+"/"#" suffix when it gives check/mate).
- `encode(state)` → compact string (JSON is fine, must stay under 1500 bytes); `decode(str)` → state. Round-trips exactly.
- `perft(state, depth, opts)` → leaf count (opts forwarded to legalActions).
- `evaluate(state)` → centipawns from the side-to-move's view.
- `bestAction(state, { depth, timeMs, noise, seed })` → Action. Negamax + alpha-beta, iterative deepening
  up to `depth` while under `timeMs`, quiescence on captures (normal captures + cannon), move ordering
  (MVV-LVA, promotions, killer/history optional). `noise` = random centipawn jitter at the root for weaker
  play; deterministic when `seed` is given. Must never return an illegal action; must return quickly on
  positions with a single legal action. Evaluation: material (P100 N320 B330 R500 Q900), piece-square
  tables, power value (~20–30 cp per point, worth less near the cap), king safety basics, mate scores by distance.

Bot presets (used by the UI): Easy `{depth:1, timeMs:300, noise:150}`, Medium `{depth:2, timeMs:700, noise:25}`,
Hard `{depth:4, timeMs:1500, noise:0}`.

## 3. Page (`index.html`, one file)

Built by `node build.js`: inlines `engine.js` into `ui.html` at the marker `/*__ENGINE__*/` and writes `index.html`.
No external requests except Google Fonts (fonts.googleapis.com / fonts.gstatic.com). No other libraries.

### Platform notes (claude.ai artifact page)
- Runs in a sandboxed frame: no alert/confirm/prompt (build dialogs in-page), no downloads, no window.open.
- localStorage may throw: wrap in try/catch. Save the current game, mode and settings there.
- Hot reload: `window.claude?.hot?.snapshot(() => state)` with plain-JSON state, and boot with
  `window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {})`.
- Header: wrap the page's own top bar in `<claude-header>…</claude-header>` (the platform appends Share/Comment/People
  after the page's own tools; with no platform it is just an unknown inline element — style it `display:flex`).
- Theme: the viewer sets `data-theme="dark"|"light"` or nothing (then prefers-color-scheme decides) on `<html>`. All three must read well.
  Use `:root{color-scheme:light dark; --x: light-dark(a,b)}` plus `:root[data-theme=light]{color-scheme:light}` and `:root[data-theme=dark]{color-scheme:dark}`.
- Must work at 360–400px wide and ~700px wide beside a chat, with no sideways scroll; html/body height 100% (not 100vh).
- Online play uses the `room` capability (see §4). `claude.use` may be missing entirely (opened as a local file) —
  then online mode shows "Online play works on the published page" and everything else still works.
- Put the script last in body, wrap it in `{ }`, bind events in script, declare before use.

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
  Pierce = cyan lance from the queen through the screen piece to the target, then the queen slides onto the target with a burst; Swap = both pieces cross-fade.
  Pieces slide between squares (~180ms). Never animate elements that have CSS filters or blend modes.
- Highlights: last move (both squares tinted), selected piece, legal move dots / capture rings, power targets in cyan,
  king in check glows red.

### Layout
- Top bar (`<claude-header>`): title "Power Chess", buttons: New game, mode switcher, Flip, Undo (bot/local only), Resign.
- First screen: the board is the picture, 50–60% of the screen on desktop, full width on phones.
  Above the board: opponent panel (name, power meter as 10 segments filled in cyan, captured pieces as small sprites, "thinking…" for the bot).
  Below: your panel. Side column on wide screens (≥ 960px), stacked below on narrow: the **Powers card** and the move log.
- **Powers card**: when a piece of the side to move is selected, shows that piece's power: name, cost (as cyan pips), one-line rule,
  and a button "Use Charge (1)". Disabled with the reason when unaffordable or no legal targets. Pressing it switches the board
  into targeting mode: only that power's targets highlight in cyan; tap one to fire; Esc / tap the piece again / Cancel to leave.
  With no piece selected, it shows a short hint and your current power.
- Move log: numbered pairs, scrollable, newest visible. Power uses shown in the accent colour.
- Status line: whose turn, check, game over (with result + reason) and a "Play again" button.
- Below the first screen: a finished "How the powers work" section — six cards, one per power, each with the piece sprite,
  cost pips, name and rule — plus a short "Power meter" and "Winning" explainer. Full width, as finished as the top.
- Promotion: in-page picker (Q R B N sprites) anchored near the board.
- Mode dialog (in-page modal, focus-trapped, Esc closes): three choices
  1. **Play the bot** — difficulty Easy / Medium / Hard, play as White / Black / Random.
  2. **Two players, this device** — pass and play; option "Flip board each turn".
  3. **Online with a friend** — your name (saved), Create game → shows a 4-letter code to share; or Join with a code.
- The page opens mid-use: a fresh game vs the Medium bot with you as White (or the saved game if there is one), ready to move.
- Controls: 44px targets, visible focus, stable ids. Board squares are buttons with aria-labels ("e4, white knight");
  arrow keys move focus across the board, Enter/Space selects.
- Bot: run `bestAction` in a Web Worker built from a Blob of `PowerChess.toString()` + a tiny onmessage handler that `decode`s
  the encoded state. Fall back to the main thread (setTimeout) if the Worker fails. Minimum 350ms "thinking" so moves are visible.
- Undo: vs bot takes back to your previous turn; local takes back one action. Keep a history array of encoded states.
- Persistence: save `{mode, settings, history}` to localStorage key `powerchess.v1` after each action; restore on load.

## 4. Online protocol (room presence)

Protocol version is `v:2` (rules version 2). A peer with the same code but a different `v` is not adopted; show
"Your friend is on a different version of the page — both of you reload it" instead.

Declared capability: `{ room: {}, ui: { claims: "all" } }`. Uses ONLY presence (any viewer may set presence; event topics
would need Contributor access), in the lobby room.

```js
const room = await window.claude?.use?.('room'); // null => online unavailable
room.presence({ pc: { v:2, code:'KXQM', role:'host'|'guest', side:'w'|'b', name:'Ada', g:1, s:7, st:'<encode(state)>' } });
room.onPeers(({peers}) => { ... });
```
- Create: random 4-letter code from `ABCDEFGHJKMNPQRSTUVWXYZ`; host picks side (default White); `g=1, s=0`, st = new game.
- Join: enter code; guest sets `{pc:{v:2, code, role:'guest', name, g:0, s:0}}`; when a peer with that code and role host appears,
  guest takes the other side and adopts the host's `st`, `g`, `s`.
- Opponent = a peer whose `presence.pc.code === myCode`, other role, and `!peer.sameTab` (another tab of the same person counts, for testing).
- Adopt rule: if `opp.g > my.g || (opp.g === my.g && opp.s > my.s)` → adopt `decode(opp.st)`, `g`, `s`. To animate/log it, find the
  legal action from the current state whose `apply` result encodes identically (compare board+turn+pw); if none, just adopt.
- Making a move: apply locally, `s++`, publish presence. Only the side to move may act; ignore clicks otherwise ("Waiting for Ada").
- Resign: `resign()`, `s++`, publish. Rematch: `g++`, `s=0`, new game, the rematch sender swaps sides; the receiver, on seeing a higher `g`,
  takes the side opposite the sender's `side`.
- Treat everything from peers as untrusted text (textContent only, names max 24 chars). Validate decoded state shape; ignore garbage.
- Show status: "Share code KXQM — waiting for your friend", "Playing Ada (online)", "Ada left — the game stays here until they return".
- The friend needs the page shared with them and must open it while you have it open. Say so in the online dialog in one line.
- If `room.connected()` is false for > 2s, show "Reconnecting…".

## 5. Files
- `engine.js` — engine (+ `module.exports`)
- `test-engine.js` — node tests: perft (powers off) from start = 20, 400, 8902, 197281 (depth 4 may be slow; ≤ 60s),
  Kiwipete depth 1–3 = 48, 2039, 97862; unit tests for each power, timing rules, check/mate with powers, encode/decode, bot legality.
- `ui.html` — page template with `/*__ENGINE__*/` marker
- `build.js` — writes `index.html`
- `index.html` — the built page (published)
