# Power Chess: guide for coding agents

Power Chess is an original chess variant: standard chess, plus every piece type has one power that
costs energy from a 0–10 meter. It is a single self-contained web page. You can play the bot
(Easy/Medium/Hard), two players on one device, or online with a friend. Online play only works when the
page runs as a claude.ai artifact.

Read these first:
- `SPEC.md`: the rules (version 2), the engine API, the page behaviour and the online protocol. It is
  the source of truth for the rules.
- `MODES.md`: the next planned feature (game modes, rules version 3). **Not started.**
- `ONLINE-FIX.md`: a finished change spec for online joining. Read it for the saved-game design.

## How the code fits together

```
engine.js  ──┐
             ├─ node build.js ──>  index.html   (the playable page; committed)
ui.html    ──┘   (inlines engine.js at the /*__ENGINE__*/ marker)
```

- **`engine.js`**: all rules and the bot. It is ONE function, `PowerChess()`, which returns the API
  object. It must stay **fully self-contained**: no imports, no globals, no references to anything
  outside the function. The page ships `PowerChess.toString()` into a Blob Web Worker, where the bot
  searches. The last line, `module.exports`, is for Node tests; `build.js` strips it.
- **`ui.html`**: the page template, with all CSS, markup and UI script in one file. The piece sprites are
  original inline SVG; `tests/gen-sprites.js` regenerates them between markers in ui.html.
- **`index.html`**: build output. **Never edit it by hand.** After changing engine.js or ui.html, run
  `node build.js` and commit the rebuilt index.html with your change.
- **`build.js`**: inlines the engine and refuses to build if the marker is missing or duplicated.

### Engine essentials (details in SPEC.md §2)
- Squares are 0..63 with `sq = rank*8 + file`, so a1 = 0, h1 = 7, a8 = 56.
- State is a plain JSON object treated as immutable: board string `b` (64 chars), `turn`, power `pw`,
  castling, en passant, clocks, `ply`, `last` and `end`. Callers never mutate it.
- Actions are plain objects, either moves or powers. Examples: `{t:'convert', from, target}` and
  `{t:'pierce', from, over, to, cap:true}`.
- The bot is negamax alpha-beta with iterative deepening, quiescence and an endgame mop-up term. The
  presets (depth, time, noise) are in SPEC.md.
- Rules that surprise people: stalemate is a **win** for the side that delivers it. Powers never
  capture a king. There is no threefold repetition rule.

### The page and its runtime
- **Standalone**: opened as a plain file, the page has no `window.claude`. Bot and two-player modes
  work; the online pane explains that online play needs the published page.
- **On claude.ai**: the page uses `window.claude.use('room')` (live presence) and
  `window.claude.use('db')` (saved games). Either may resolve `null`, and the page must keep working.
  Hot reload uses `window.claude?.hot`.
- **Saved state**: the current game is stored in localStorage and sessionStorage under `powerchess.v1`.
  sessionStorage keeps an online seat with its own tab.
- **Untrusted values**: anything from other players (presence, saved docs) is untrusted. It is
  validated (safeDecode, validState, cleanName) and only ever written with `textContent`, never as HTML.

### Online protocol (version 2)
- **Two transports**, both carrying the same game:
  - live room presence: `{pc:{v:2, code, role:'host'|'guest', side, name, g, s, st}}`;
  - a saved-game doc at `games/<CODE>`: `{v:2, code, g, s, st, host:{name, side}, guest:{name}|null, t}`.
- **Adopt rule**: take a candidate state with a higher game number `g`, or the same `g` and a higher
  step `s`. At the same `g`/`s`, a finished game wins, otherwise the larger encoded state.
- **Versions**: change `v` whenever the wire format or the rules change. Pages on different versions
  show a mismatch message instead of playing. MODES.md plans `v:3`.
- **Doc gap**: SPEC.md §4 still describes only the room transport. ONLINE-FIX.md and ui.html describe
  the saved-game doc.

## Build and test

Setup (once):

```sh
npm install                       # installs Playwright (exact version pinned in package.json)
npx playwright install chromium   # browser used by the page tests
```

| Command | What it does |
|---|---|
| `npm run build` | Rebuild index.html from engine.js and ui.html. |
| `npm run test:engine` | Engine-only suites: fast, no browser. |
| `npm test` | Rebuild, then run every suite (about 8–10 minutes). Logs go to `test-results/`. Needs bash; on Windows use Git Bash or WSL. |
| `node tests/<suite>.js` | Run one suite. |

The suites that `npm test` runs:

| Suite | Covers |
|---|---|
| `test-engine.js` | Engine API and rules, including perft counts for standard positions. |
| `tests/edge-engine.js` | Hand-made edge cases for every power and end condition. |
| `tests/fuzz-engine.js` | Random games checked against an independent reference implementation of the rules. |
| `tests/bot-engine.js` | Bot strength and speed per preset. Timing-sensitive: a slow machine may need longer limits. |
| `tests/smoke.js` | End to end through the real page: moves, the powers, the bot, resigning, the move log, keyboard and screen-reader labels. |
| `tests/visual.js` | Layout, contrast, sizes and accessibility at several widths, light and dark. Writes `shots/`. |
| `tests/online.js` | Online play and state persistence using a mock runtime. |
| `tests/online-join.js` | Joining across the room/db combinations, including failures. |
| `tests/review-online.js` | Adversarial online cases: reloads, crossings, stalls, revoked access, garbage input. |

How the browser tests work:
- They open `index.html` over `file://` in Playwright's Chromium.
- `tests/mock-claude.js` injects a fake `window.claude` for the online tests, configured by the page's
  query string (`room=1`, `db=1`, `dbRO=1`, `presErr=CODE` and so on; see the comment at its top).
- Many checks assert exact UI wording. If you change wording on purpose, update the matching tests in
  the same change.

Other scripts in `tests/` that `npm test` does not run are one-off probes and screenshot helpers from
development. They may be stale; check one before relying on it.

## Rules for changes

1. Keep `engine.js` self-contained (see above), and keep the perft tests passing. They prove the
   underlying chess moves are still correct.
2. Rule changes go in SPEC.md first (or a new spec file like MODES.md), then the engine, then tests.
3. Rebuild index.html and run `npm test` before you commit. Commit ui.html, engine.js and index.html
   together.
4. The page must stay a single file with no build-time dependencies beyond `build.js`. The only
   external resource is Google Fonts (Cinzel, Alegreya Sans), and the page must still work without it.
5. Design:
   - colours: crimson housing `#6e0f1f`, ivory and walnut squares, and a cyan power accent (`#14b8c8`
     light, `#46e0ee` dark);
   - light and dark themes use CSS `light-dark()`;
   - no text under 13 px, and no sideways scrolling at 360 px wide.
6. Values from other players or saved docs never go into `innerHTML`.

## Publishing

The live game is a claude.ai artifact that the owner publishes through Claude. The page declares the
capabilities `room`, `db` and `ui`. Other agents cannot publish it: deliver a rebuilt, tested
`index.html` and the owner publishes it.

## Known issues and next steps

- **Game modes (MODES.md)**: Power Surge, timed games, shuffled start, power draft and puzzles. These
  are specified but not built, and they need online protocol `v:3`.
- **SPEC.md §4** does not yet describe the saved-game doc.
- **Rematch**: if both players press Rematch at the same moment, the race resolves as before the
  saved-game change; it is not specially handled.
- **Crossing actions**: when a move and a resignation cross, the losing page's last action is replaced
  with no message saying why.
- **Room stream**: a live room stream that fails mid-game is not reconnected. The page continues
  through saved games if it has them.
- **Windows paths**: the browser tests build `file://` URLs from paths, which may need
  `url.pathToFileURL` on Windows.
