# Power Chess

An original chess variant: normal chess, plus every piece type has one special power.
Each side fills a power meter (0–10) and spends it on powers. Play against a bot
(Easy, Medium or Hard), two players on one device, or online with a friend.

## Play

Play it at **https://killerfrost22.github.io/superchess/**, or open `index.html` in any modern
browser. It is a single self-contained file: the bot and two players on one device work anywhere.
Online play with a friend works on the GitHub Pages site and on the published claude.ai page: one
player creates a game and sends the other its 4-letter code. On GitHub Pages it goes through public
MQTT brokers (anyone can see the moves go by, nobody can play them for you); opened as a local file,
the page has no online play.

Stuck against the bot, or on a shared device? **Hint**, beside the turn line, picks the piece to use and says
whether to move it or use its power; **Solve** then draws the whole action on the board and says why it helps,
ready for you to play. A finished game that had a hint says so in its result. There are no hints in online games.

The page opens in the dark theme. The sun button in the top bar switches it to light and the moon button
back to dark; the page remembers your choice.

A new tab opens on short titles: the studio, references, acknowledgements and the game's title. Any key, click or tap
skips them, and **Credits** at the bottom of the page shows them again.

## Rules in short

Standard chess, with one change: on your turn you take exactly one action, either a normal
move or one power you can afford. Both sides start with 1 power. A turn spent on a normal move
earns +1 power, a turn spent on a power earns none, and every capture earns +1 more.

| Piece  | Power      | Cost | Effect |
|--------|------------|------|--------|
| Pawn   | Charge     | 1 | Move straight forward two squares from any rank other than its starting rank. |
| Knight | Leap       | 2 | Make two knight jumps in one turn; the second may capture. |
| Bishop | Convert    | 4 | A diagonally touching enemy pawn switches to your side. |
| Rook   | Cannon     | 4 | Destroy the first piece along a rank or file if it is an enemy within 4 squares. |
| Queen  | Pierce     | 3 | Jump over exactly one piece and capture the enemy piece behind it. |
| King   | Revive     | 10 | Spend a full meter to bring back one of your captured knights, bishops, rooks or queens, picked at random, next to your king. |

Powers never capture a king. Stalemating your opponent wins the game. The full rules,
including exact edge cases, are in [SPEC.md](SPEC.md).

## Project layout

| File | What it is |
|------|------------|
| `engine.js` | Rules and bot: one self-contained `PowerChess()` function (also runs in a Web Worker). |
| `ui.html` | The page template; `build.js` inlines the engine at its `/*__ENGINE__*/` marker. |
| `index.html` | The built, playable page. |
| `build.js` | `node build.js` rebuilds `index.html` from `engine.js` and `ui.html`. |
| `test-engine.js` | Engine tests, including perft counts for standard chess positions. |
| `tests/` | Edge-case, fuzz, bot and browser tests (the browser tests need Playwright). |
| `desktop/` | Desktop app for Steam: Electron around `index.html`, offline only. `desktop/STEAM.md` is the release checklist. |
| `AGENTS.md` | How the code fits together, how to test, and the rules for changes. |
| `SPEC.md`, `MODES.md`, `ONLINE-FIX.md` | Rules and design notes. |

## Develop

Requires Node.js. Coding agents: start with [AGENTS.md](AGENTS.md).

```sh
npm install                       # Playwright, for the browser tests
npx playwright install chromium
npm run build                     # rebuild index.html after editing engine.js or ui.html
npm run test:engine               # fast engine tests, no browser
npm test                          # everything (about 8–10 minutes)
```

Desktop app for Steam (Electron, offline only; not code-signed yet):

```sh
cd desktop
npm install
npm start                         # run the app
npm run dist                      # unsigned, unpacked app for this system in desktop/dist/
npm run dist:all                  # macOS, Windows and Linux builds (on a Mac)
npm run check-builds              # checks the builds in desktop/dist/
npm test                          # plays the app and tests the Steam upload scripts (uses the root's Playwright)
```
