# Super Chess: guide for coding agents

Super Chess (Power Chess until December 2026: the saves' keys, the relay's topics, the desktop version's data folder and app id
keep that name, so never rename those) is an original chess variant: standard chess, plus every piece type has one power that
costs energy from a 0–10 meter. It is a single self-contained web page. You can play the bot
(Beginner/Easy/Medium/Hard), two players on one device, or online with a friend, with game options (Power Surge, Shuffle start,
a power draft, King of the hill, Three-check, Atomic, clocks), solve puzzles, or learn the powers in a tutorial, a story that starts by itself on the first visit. Online play works on the claude.ai
artifact (its live room and saved games) and on any http(s) copy of the page, such as GitHub Pages, through a relay
over public MQTT brokers (SPEC.md §4 "Relay"). Opened as a local file, the page has no online play.

Read these first:
- `SPEC.md`: the rules (version 5: Power Surge starts at 1, still earns +2), the engine API, the page behaviour
  and the online protocol (`v:7`). It is the source of truth for the rules.
- `MODES.md`: the game modes (rules version 5): what was asked for, and notes on how each part was built.
- `ONLINE-FIX.md`: a finished change spec for online joining. Read it for the saved-game design.

## How the code fits together

```
engine.js    ──┐
finish3d.js  ──┼─ node build.js ──>  index.html   (the playable page; committed)
ui.html      ──┘   (inlines the two scripts at the /*__ENGINE__*/ and /*__FINISH3D__*/ markers)
```

- **`engine.js`**: all rules and the bot. It is ONE function, `PowerChess()`, which returns the API
  object. It must stay **fully self-contained**: no imports, no globals, no references to anything
  outside the function. The page ships `PowerChess.toString()` into a Blob Web Worker, where the bot
  searches. The last line, `module.exports`, is for Node tests; `build.js` strips it.
- **`finish3d.js`**: the checkmate finisher's 3D scene (SPEC.md §3 "Checkmate finisher"), plain WebGL with no library. Like
  the engine it is ONE self-contained function, `Finish3D(canvas)`: ui.html hands it a checkmate (`sceneOf`) and a time, and
  it draws that moment, so it never moves anything in the game. Returns `null` without WebGL; there, and where it is too
  slow (`keepsUp`), ui.html plays the flat `finisher`. `tests/finish-demo.html` plays it on the real page without a game first.
- **`ui.html`**: the page template, with all the other CSS, markup and UI script in one file. The piece sprites are
  original inline SVG; `tests/gen-sprites.js` regenerates them between markers in ui.html.
- **`index.html`**: build output. **Never edit it by hand.** After changing engine.js, finish3d.js or ui.html, run
  `node build.js` and commit the rebuilt index.html with your change.
- **`build.js`**: inlines the engine and the 3D scene, and refuses to build if a marker is missing or duplicated.

### Engine essentials (details in SPEC.md §2)
- Squares are 0..63 with `sq = rank*8 + file`, so a1 = 0, h1 = 7, a8 = 56.
- State is a plain JSON object treated as immutable: board string `b` (64 chars), `turn`, power `pw`,
  castling, en passant, clocks, `ply`, `last` and `end`. Callers never mutate it.
- Actions are plain objects, either moves or powers. Examples: `{t:'convert', from, target}`,
  `{t:'pierce', from, over, to, cap:true}` and `{t:'revive', from, to, piece}`.
- Game options live in `state.opt` (`surge`, `shuffle`, `clock`, `hill`, `check3`, `atomic`, `pw` for the draft), present
  only when one is on, so a standard game's state and encoding are exactly rules version 3's (`hill`, `check3`, `atomic`
  and `pw` only when on, too). Each piece type has ONE power per side (`powersOf(state, side)`); the move int's kind is 4
  bits (`kindOf`/`flagOf`), with 13 kinds.
- King of the hill (`opt.hill`, MODES.md I): a king on d4, e4, d5 or e5 has won for its side (`status()` reason `hill`,
  before every other end but `end`'s), and there is no material draw. Every hill path in the engine is behind the `hill`
  flag that `load()` sets, so the other games search exactly as before.
- Three-check (`opt.check3`, MODES.md J): `state.chk` `{w, b}` counts the checks each side has given (0..3); any action
  that leaves the other king attacked counts, and three has won (`status()` reason `checks`, after the hill's). Only bare
  kings are a material draw. The counts are part of the position's key, and like the hill every path is behind the
  `check3` flag.
- Atomic (`opt.atomic`, MODES.md K): a capture by a normal move explodes; `make()` saves what each blast takes
  (`U_XS`/`U_XP`) and `unmake()` puts it back first. Powers never explode. A blown-up king is marked in `kgone`
  (`ksq` keeps its last square), `moverExposed()` and `checked()` read that mark and the touching-kings rule, and
  `status()` reason `explosion` comes first. A finished game's board lacks that king, which `load()`, `decode` and the
  page's `validState` accept only in an Atomic game. Rules that surprise people here: a king never captures, and touching
  kings are never in check.
- Puzzles: `forcedWin(state, n)`, `defence(state, n)` and `makePuzzle(opts)`; the 30 curated puzzles are data in ui.html
  between `/*puzzles:start*/` and `/*puzzles:end*/`, written and checked by `node tests/gen-puzzles.js` (`--check`).
- Tutorial: the story of how the pieces got their powers, ten small boards as data in ui.html between `/*story:start*/` and `/*story:end*/` (SPEC.md §3
  "Tutorial"), checked by `tests/story-engine.js`. How they are filmed is data too (`cam`, `light`, `act`); the film itself (`film…`
  in ui.html) is decoration over a game that has already moved on, so whatever it plays must be safe to end at any moment
  (`filmEnd`). Its Revives go through the engine like any other: which piece comes back follows
  from the board and `ply`, so a change to a part's board, to what has fallen or to the draw itself (SPEC.md §1) can change
  it. That test then says so: pick another `ply`, never a special case in the engine or the page.
- The bot is negamax alpha-beta with iterative deepening, quiescence and an endgame mop-up term. The
  presets (depth, time, noise) are in SPEC.md.
- Rules that surprise people: stalemate is a **win** for the side that delivers it. Powers never
  capture a king. There is no threefold repetition rule. A turn spent on a power earns no power. The King's
  Revive picks its piece from the position itself (SPEC.md §1), so it is deterministic: never use `Math.random` for it.

### The page and its runtime
- **Standalone**: opened as a plain file, the page has no `window.claude`. Bot, two-player, puzzle and tutorial
  modes work; the online pane explains that online play needs the published page.
- **Served over http(s) without claude.ai** (GitHub Pages, a local server): `relay()` gives the page
  `use('room')` and `use('db')` with claude.ai's shapes, over public MQTT brokers. The rest of the online
  code doesn't know the difference. Nothing connects until online play is opened.
- **On claude.ai**: the page uses `window.claude.use('room')` (live presence) and
  `window.claude.use('db')` (saved games). Either may resolve `null`, and the page must keep working.
  Hot reload uses `window.claude?.hot`.
- **Saved state**: the current game is stored in localStorage and sessionStorage under `powerchess.v1`.
  Each tab resumes its own game and online seat from sessionStorage; new tabs start from the latest localStorage save.
  Online seat keys are also kept per game code in `powerchess.seats` (localStorage), so a seat can be taken back with Join.
  The player's theme choice, if any, is `powerchess.theme` (localStorage). Solved and generated puzzles are
  `powerchess.puzzles` (localStorage). While the tutorial is open, `powerchess.v1` keeps the game it was opened over
  (`story: {i, kept, first, auto}`), and `settings.story` counts the parts seen; `powerchess.story` (localStorage) says that it has
  started by itself once, on the first visit (`1`), or that it still will, after a friend's game that an invite link led to (`next`). A timed game saves its clocks in `powerchess.v1` (`clock: {w, b, at}`).
  The desktop version marks that it has shown the opening titles in `powerchess.intro` (sessionStorage), so a reload skips them.
- **Workers**: the bot, Hint, puzzles (`forcedWin`/`defence`) and Fresh puzzle (`makePuzzle`) each search in a Web Worker
  of their own, built from `PowerChess.toString()`, so none of them holds up another or touches the positions the bot's
  engine remembers. The message's `op` picks the call; each falls back to the main thread if its Worker fails.
- **Opening titles**: Credits in the footer plays full-screen titles over the page: Two Turtles Studio's wordmark, References,
  Acknowledgements, then the game's title. Any key, click or tap ends them. The web page opens straight on the
  board; only the desktop version (`shell=desktop` over file://) opens on them, unless the query has `intro=off` (its `--no-intro`). SPEC.md §3 "Opening titles" has the rest.
- **Untrusted values**: anything from other players (presence, saved docs) is untrusted. It counts only when signed by a
  seat of the game and following from it (see below), is validated (safeDecode, validState, cleanName) and only ever
  written with `textContent`, never as HTML.

### Online protocol (version 7)
- **Seats**: each seat has an ECDSA P-256 key pair (Web Crypto) and signs every update; each page locks its opponent's
  public key once (a host the first guest, a guest the host that seats it). Only that key, or another tab of the same
  seat, moves the game on; anyone else with the code only watches.
- **Two transports**, both carrying the same game:
  - live room presence: `{pc:{v:7, code, role:'host'|'guest', name, key, g, s, side, st, clk?, pre?, dr?, ready?, opp, sig}}`;
  - a saved-game doc at `games/<CODE>`: `{v:7, code, g, s, st, clk?, pre?, dr?, ready?, by, opp, sig, host:{name, side,
    key}, guest:{name, key}|null, t}`.
  `st` carries the game options (`opt`), `clk` a timed game's clocks, `pre` a draft, `dr` with `ready` a seat's picks in
  it; all of them are signed: `['pc', 7, code, role, side, g, s, opp, clk, pre, dr, st]`.
- **Every game of a code starts the same way on both pages**: game `g` is `newGame({...the code's options, seed: CODE +
  '/' + g, pw: each player's picks on their side})`, so a new game is accepted only if it is exactly that start.
- **Adopt rule**: from the opponent only its own updates for its own side since the state the page holds (an action, its
  resignation or its own time-out at `s + 1`, or an action and a resignation at `s + 2`), a claim of the win on this
  page's time only if this page's own clock agrees, a draft's picks, the host's build of a drafted game, or that fresh new
  game (`g + 1` or `+ 2`); from another tab of the same seat, anything newer. At the same `g`/`s`, only a crossing with
  this page's last update: a resignation beats a move, two resignations make a draw, a time-out beats a resignation, a
  claim gives way to a move or resignation, and of two new games the host's stands; or, when two tabs of the seat acted
  at once, the other tab's state once the opponent holds it or carries on from it. SPEC.md §4 has every case.
- **Versions**: change `v` whenever the wire format or the rules change, a new game option too (an older page can't read
  its games). Pages on different versions show a mismatch message instead of playing.

## Build and test

Setup (once):

```sh
npm install                       # installs Playwright and ESLint (exact versions pinned in package.json)
npx playwright install chromium   # browser used by the page tests
npx playwright install webkit     # optional: Safari's engine, for PW_BROWSER=webkit
```

| Command | What it does |
|---|---|
| `npm run build` | Rebuild index.html from engine.js, finish3d.js and ui.html. |
| `npm run lint` | ESLint's recommended rules over engine.js, finish3d.js, ui.html's scripts, the tests and `desktop/` (`eslint.config.js`). In engine.js only the language's own globals pass, which keeps it self-contained. CI runs it on every pull request. |
| `npm run test:engine` | Engine-only suites: fast, no browser. |
| `npm test` | Rebuild, then run every suite (about 25 minutes). Logs go to `test-results/`. Needs bash; on Windows use Git Bash or WSL. |
| `node tests/<suite>.js` | Run one suite. |

The suites that `npm test` runs:

| Suite | Covers |
|---|---|
| `test-engine.js` | Engine API and rules, including perft counts for standard positions. |
| `tests/edge-engine.js` | Hand-made edge cases for every power and end condition. |
| `tests/modes-engine.js` | Game options (MODES.md): `state.opt`, Power Surge, Shuffle start, `flag`, the power draft (`opt.pw`, `newGame`'s `pw`, `powersOf`, each side using only its own set, costs and gains), `isStart`, King of the hill (the win by a step, a capture or a Blink, never into check, before a stalemate and the fifty-move rule, no material draw, time-outs, decoding, `forcedWin`, and every preset taking the hill and keeping the other king off it), Three-check (checks by moves and powers counted, the third check's win, its order with mate and stalemate, the material draw, decoding, `forcedWin`, and every preset giving the third check and defending against it), and Atomic (the blast, en passant, powers without one, castling rights and Revive's pool, kings that never capture, touching kings, the explosion first, a missing king in `decode`, `forcedWin`, and every preset blowing up the king and keeping its own out of reach). |
| `tests/puzzles-engine.js` | `forcedWin` and `defence` on hand-made positions and against a plain reference search on about 1,800 positions from bot games, `makePuzzle` for fixed seeds, and every shipped puzzle (a forced win in exactly n, one first move, a power in the line, a sound position). |
| `tests/story-engine.js` | Every part of the tutorial on the real engine: a legal board, each action of Black's and White's legal, which two are the player's, the piece each Revive brings, what the texts claim (a guarded pawn, a check, a piece hiding behind another), and that the texts fit. |
| `tests/playtest-engine.js` | The games from the playtest report, replayed move by move: every action it reported, both power meters after each ply and each Revive's piece. |
| `tests/fuzz-engine.js` | Random games, standard, with random draft sets for both sides, King of the hill, Three-check and Atomic, checked against an independent reference implementation of the rules. |
| `tests/bot-engine.js` | Bot strength and speed per preset, in standard, drafted, King of the hill, Three-check and Atomic games. Its worst-case check scales Hard's time budget to the machine, so it holds on slower CPUs too. |
| `tests/smoke.js` | End to end through the real page: moves, the powers, the bot, resigning, the move log, keyboard and screen-reader labels. |
| `tests/visual.js` | Layout, contrast, sizes and accessibility at several widths, light and dark, the power effects under normal and reduced motion, and the checkmate finisher, in 3D and without WebGL. Writes `shots/`. |
| `tests/playtest-page.js` | The playtest report's page checks: Undo gives back meters and pieces, the board locks after the game ends, Undo after a resignation or a mate, reload then Undo, castling taken back and replayed. |
| `tests/release-page.js` | Every end state through the page (stalemate win, mate by a power, fifty-move and material draws, resignation), each bot level as either colour, and reload and saved-game edge cases. |
| `tests/a11y-page.js` | What screen-reader and keyboard players need over a whole game: names and roles, live announcements, focus after each action, the promotion picker, 200% zoom, forced colours. |
| `tests/back-page.js` | Back closing each dialog, the promotion picker and the titles instead of leaving the page, one press each; no step left behind when they close another way; Forward, a reload, an invite link, and the desktop version, which adds none. |
| `tests/hint-page.js` | Hint and Solve: their words and Solve's reasons (a quiet action's, also what a piece attacks by its power and a quiet reason after a check, a power that guards a piece the action leaves looking free, how the game stands where there is room), Hint taking a near-best action Solve can give a reason for over a best one it can't, Solve's arrow, that choosing its end plays exactly the hinted action (a power over a normal capture of the same square, the hinted promotion), a Revive that keeps its piece hidden, what ends a hint, a finished game's "with hints" (and the desktop version's no-achievement note), phones, and no hints online. |
| `tests/intro-page.js` | The opening titles: the web page opening on the board, the desktop version's playing them through to the board, every way to end them sooner (none reaches the board), a reload, `intro=off` and blocked storage going straight to the board, Credits playing them, the credit lines only a relay page or the desktop version shows, every slide on phones, short screens and at 200% zoom, no motion, a tap, forced colours. |
| `tests/modes-page.js` | Game options through the page: the options group, the header's summary, a shuffled start, Surge meters, clocks (display, increment, time-outs and the draw against a lone king, the bot's thinking counted, no Undo, pauses in dialogs, a reload with time passed, on Playwright's fake clock), the power draft (the panel, the bot's picks, passing the device, Their power, the draft powers' labels, effects and Solve), King of the hill (the switch, the frame, square names, the win, the bot taking the hill, Solve's reasons, no material draw, time-outs against a lone king, forced colours, phones), Three-check (the switch, the panels' check marks, "First check", the third check's result, the bot's, Solve's reasons, forced colours, phones), Atomic (the switch, the blast preview and its words, a blast, a blown-up king and a reload after it, the bot's, a king that can't capture, Solve's reasons, forced colours, phones) and none of it online. |
| `tests/puzzles-page.js` | The puzzles mode: the pane, starting a puzzle, a wrong move taken back, a winning line through the defence, Hint and Show solution, Retry and Next, reloads, Fresh puzzle (its real search, and giving up), 360 px in both themes. |
| `tests/story-page.js` | The tutorial through the page: the first visit and who isn't taken in, every part played to the end, going on by tap, key, Next and Auto (on Playwright's fake clock), what each power costs, the title and the real match behind it, a wrong action taken back, Skip, the part tiles, a reload, leaving and coming back to a game, the keyboard and names for screen readers, each part on phones, landscape and wide screens in both themes, and the film: that its stage always ends up with the board's own pieces, that a tap ends anything, that it makes way for the player's moves, and a whole run in Auto. |
| `tests/perf-page.js` | Bot reply times per level and main-thread responsiveness while Hard thinks, with the page's CPU slowed 4× and 6× (Chromium only; proves the search stays in its Web Worker), and the page's own work per picture while the tutorial's film plays. |
| `tests/online.js` | Online play and state persistence using a mock runtime. |
| `tests/online-join.js` | Joining across the room/db combinations, including failures. |
| `tests/review-online.js` | Adversarial online cases: reloads, crossings, stalls, revoked access, garbage input. |
| `tests/online-modes.js` | Online play with game options (protocol v:7): the options in Create and with the guest, clocks published and shown, the increment, a time-out on both pages, Claim the win (only after the opponent left and 5 s, refused against a clock that isn't out), crossings with time-outs and claims, New game with a fresh shuffle (and refused wrong starts), reloads, and the power draft over the live room and the saved game alone (signed picks, the host's build and the builds a guest refuses, Rematch keeping the picks, Re-draft, crossings), a cheating friend's updates (a claim right after an unseen action, a copied key, a crossing clock, seating clocks, drafts in an undrafted code, clocks that aren't presets, a long partition), and King of the hill, Three-check and Atomic (the guest taking the option, a win on the hill, by a third check or by a blast on both pages, Rematch keeping it, a new game without it refused). |
| `tests/online-relay.js` | Online play through the relay: pages over http, fake MQTT brokers in the test process (a broker one page can't reach, dropped and silent connections, a network that reaches no broker, invite links, including a host opening their own, and a host coming back to its game with the code). |

How the browser tests work:
- They open `index.html` over `file://` in Playwright's Chromium, except `online-relay.js`, which serves it over http
  from the test and routes its WebSockets to fake brokers, so no test reaches the network.
- `PW_BROWSER=webkit` runs smoke, visual, playtest-page, release-page, a11y-page, back-page and intro-page in WebKit instead (`tests/browser.js`
  picks the browser; the online suites always use Chromium). WebKit follows Safari's default keyboard mode, where plain Tab
  skips buttons, so smoke.js and visual.js press Option+Tab there, and the page must keep its own focus traps working
  with plain Tab. Playwright's Firefox doesn't start on macOS 27 ("Could not find profile folder"); `PW_BROWSER=firefox`
  works where it does.
- `tests/mock-claude.js` injects a fake `window.claude` for the online tests, configured by the page's
  query string (`room=1`, `db=1`, `dbRO=1`, `presErr=CODE` and so on; see the comment at its top).
  `__mock.injectHere(id, presence)` / `__mock.removeHere(id)` add or drop a peer that only that page sees.
- Every context opens its tabs as ones that have shown the opening titles and the first visit's tutorial (`SEEN_INTRO` from
  `tests/browser.js`), so each test meets the board at once, with `?shell=desktop` too. Only `intro-page.js` plays the titles
  and `story-page.js` a first visit; the desktop tests launch the app with `--no-intro`, except
  their opening-titles check. `SEEN_INTRO` answers the page's read of the marks rather than writing them: an init
  script that writes sessionStorage made Chromium on CI's Linux runners drop some of a tab's later writes, so reloads in the
  online and release suites restored older games.
- Many checks assert exact UI wording. If you change wording on purpose, update the matching tests in
  the same change.

`tests/live-relay.js` plays a real online game on https://killerfrost22.github.io/superchess/ through the public brokers:
host in Chromium, guest in WebKit, a third page watching, a guest reload, resignation and rematch. It needs the network,
so `npm test` doesn't run it. Run it after a push: its first check fails until GitHub Pages serves the local `index.html`.

Other scripts in `tests/` that `npm test` does not run are one-off probes and screenshot helpers from
development. They may be stale; check one before relying on it.

## Rules for changes

1. Keep `engine.js` self-contained (see above), and keep the perft tests passing. They prove the
   underlying chess moves are still correct.
2. Rule changes go in SPEC.md first (or a new spec file like MODES.md), then the engine, then tests.
3. Rebuild index.html and run `npm run lint` and `npm test` before you commit. Commit ui.html, engine.js, finish3d.js and
   index.html together.
4. The page must stay a single file with no build-time dependencies beyond `build.js`. The only
   external resources are Google Fonts (Cinzel, Alegreya Sans), which the page must work without, and the
   relay's brokers on an http(s) page without claude.ai.
5. Design:
   - colours: crimson housing `#6e0f1f`, ivory and walnut squares, and a cyan power accent (`#14b8c8`
     light, `#46e0ee` dark);
   - light and dark themes use CSS `light-dark()`. The page is dark by default, whatever the system's setting; the viewer's
     `data-theme=light` makes it light, and the theme button's `data-scheme` overrides both (SPEC.md §3);
   - no text under 13 px, and no sideways scrolling at 360 px wide.
6. Values from other players or saved docs never go into `innerHTML`.

## Publishing

The live game is a claude.ai artifact that the owner publishes through Claude. The page declares the
capabilities `room`, `db` and `ui`. Other agents cannot publish it: deliver a rebuilt, tested
`index.html` and the owner publishes it.

GitHub Pages serves the same `index.html` from `main` at https://killerfrost22.github.io/superchess/.
It has no `window.claude`, so online play goes through the relay. Every push to `main` republishes it:
push only a rebuilt, tested `index.html`. `.nojekyll` makes Pages serve the files as they are, without
running Jekyll.

## Desktop build (`desktop/`)

An Electron app around the built page, for Steam. Offline only (bot, two players on one device, puzzles, the tutorial). It has its own
`package.json` (versions pinned) and reuses the root's Playwright. `STEAM.md` is the owner's checklist for the Steamworks
partner site; keep its paths, launch options, achievements and commands in step with the code.
- **Page copy:** `scripts/copy-page.js` runs the root `build.js`, then writes `app/` (ignored by git): `index.html` with
  its Google Fonts lines pointed at the bundled fonts, `fonts/` and the window icon. `npm start`, `npm test` and every
  build run it first. It fails if the page's font lines change, so the app can't go back to the network unnoticed.
  `node fonts/fetch-fonts.js` refreshes `desktop/fonts/`.
- **Shell:** `main.js` loads that copy over `file://` with `?shell=desktop`; the page then says online play is "Not in the
  desktop version yet." With `--no-intro`, a launch option players can set in Steam, it adds `&intro=off`, which leaves out
  the opening titles and the tutorial on a first start (which otherwise goes into the tutorial's film, without the titles). The renderer is sandboxed (context isolation, no Node), every permission is denied, new windows
  are refused, links open in the system browser, and every request except `blob:`, `data:` and `file:` under `app/` is
  cancelled, so the page can't read other local files. On a
  Steam Deck and in Big Picture the window opens fullscreen, on the Deck a quarter larger so small text stays readable.
- **Save file:** `preload.js` mirrors `powerchess.v1`, `powerchess.theme` and `powerchess.puzzles` from localStorage into
  `<userData>/saves/<Steam ID>/powerchess.json` (`saves/powerchess.json` without Steam), which Steam Cloud syncs: `{ v: 2,
  game, theme, puzzles }`. At launch the file wins over localStorage, and another account's game (and `powerchess.story`, so
  that a new player gets the tutorial) is dropped from localStorage; a version 1 file (from before puzzles) leaves this computer's solved puzzles alone. A new localStorage key
  that should follow the player to another computer needs an entry in `KEYS` there and a new `v` in `main.js`.
  `POWERCHESS_USER_DATA` points userData elsewhere (the tests use it).
- **Controller:** `preload.js` reads controllers (standard mapping) and `main.js` sends real key presses, so the page only
  has to work from the keyboard. Arrow keys go to squares and radio buttons; elsewhere the directions act as Tab. Any button
  ends the opening titles.
- **Steam:** `steam/client.js` connects through `@pipelab/steamworks.js` and carries on without Steam if that fails.
  `steam/achievements.js` works out achievements and rich presence from the saved game, with `engine.js`; a win in a game
  with a hint (`hinted` in the save) earns none, and the page's result line says so. A puzzle and the tutorial earn none either, and
  rich presence says "Solving puzzles" or "Playing the tutorial". Games with options count like any other. The overlay needs two Chromium
  switches and constant redrawing, so it is only set up on Windows, for a game Steam started. With no app ID in
  `steam/steam.json`, `SteamAppId=480 SteamGameId=480 npm start` connects to Valve's test app when Steam is running; 480
  and `steam_appid.txt` must never ship. `POWERCHESS_STEAM=off` keeps the game away from Steam (the tests use it).
  The library is a fork: `steamworks.js` itself has had no release since August 2024, and its Linux file needs a newer glibc
  than Valve's runtime (sniper) has. The API is the same, so going back is a change of name and paths.
- **Builds:** `npm run dist` makes this OS's build, `npm run dist:all` (on a Mac) the universal macOS app and the x64
  Windows and Linux ones: unsigned, unpacked folders in `dist/`, the form SteamPipe uploads. `npm run check-builds` checks
  their processors, contents, Steam libraries, fuses and icons.
- **Pictures:** drawn from the pieces in `ui.html` (`scripts/art.js` has the shared parts). `npm run make-art` redraws
  `build/icon*.png` and the achievement pictures. `npm run make-store` makes the Steam store and library pictures, and takes
  the screenshots by replaying whole games (`GAMES`) in the app's page. `STORE.md` is the store page: its text, settings and
  which picture goes where. Keep it true to the game, since Valve compares the two.
- **Fuses** (`build.electronFuses` in `package.json`): running as plain Node, `NODE_OPTIONS` and code from outside
  `app.asar` are off. `--inspect` stays on, because Playwright drives the packaged app through it. Cookie encryption stays
  off: the app has no cookies, and it would touch the Keychain on macOS.
- **Tests:** `npm test` runs `test.js` (Playwright's Electron driver against `electron .` and, when `dist/` has this OS's
  build, the packaged app) and `steam/test.js` (the upload scripts with a fake `steamcmd`, achievements, rich presence).
  `steam/fake.js` stands in for Steam and `test.js` fakes the controller, so neither has been tried for real. `npm test`
  at the root runs neither file.

## Known issues and next steps

- **Atomic openings**: with Shuffle and Surge, `forcedWin` found White wins within two moves in 4 of 941 distinct starts
  (seeds 1–4000, standard powers), down from 255 (141 in one) when Surge started at 3. Even without Surge, 1. Nf3
  forces a win within three moves with White's standard powers against the 8 of 64 Black sets with Step, Convert and
  Revive. See MODES.md K. The old first-turn Pierce and Blink openings are unaffordable under rules version 5.
- **Steam release**: needs a Steamworks app and macOS signing and notarization; `desktop/STEAM.md` lists what is left. Only
  the macOS build has been run. The Windows and Linux builds are made and checked on a Mac, but have never been started.
  Nothing has run on a Steam Deck, with a real controller or against the real Steam.
- **Online clocks** (SPEC.md §4 Clocks): each page trusts the other side's published time, capped at what it had plus the
  increment, so a slow network costs the receiver. A page that comes back after a claim of the win that was too early for
  its own clock plays on, and the two pages differ until its next update crosses the claim (which gives way). A seat taken
  back through the ring still takes both clocks from its locked opponent's `clk` (the ring checks only the options). A
  seat ring saved before v:5 has no `o`, so a host coming back with it checks the friend's game against a standard start.
- **Online drafts and ties**: a guest first seated at game 2 or later in a game without drafted powers can't tell whether
  the code is drafted, so it still accepts a draft later. A page reloaded right after losing a new-game tie, before it
  rewrites the saved game, could take its own game back (the guard is in memory only).
- **Steam store page**: `desktop/STORE.md`, its screenshots and the trailer predate the game modes and puzzles.
- **Ties**: only a resignation counts as a finished game in the tie-break, so a mating or drawing move that crosses a
  resignation loses the tie (SPEC.md §4). Changing the rule needs a new protocol `v`.
- **Live room stopped for good**: when one page's live room stops for good (say its access was revoked), the other page
  sees that Ada left the live room, but cannot tell whether she is still playing until the next saved move arrives.
  Telling the two apart needs a liveness field in the saved game, which is a wire change.
