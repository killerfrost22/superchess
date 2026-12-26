# Super Chess

An original chess variant: normal chess, plus every piece type has one special power.
Each side fills a power meter (0–10) and spends it on powers. Play against a bot
(Beginner, Easy, Medium or Hard), two players on one device, or online with a friend, with game modes that change the rules
(Power Surge, Shuffle start, a power draft, King of the hill, Three-check, Atomic, clocks), or solve puzzles.
New to it? The first time you play, a short story shows you all six powers.

## Play

Play it at **https://killerfrost22.github.io/superchess/**, or open `index.html` in any modern
browser. It is a single self-contained file: the bot and two players on one device work anywhere.
Online play with a friend works on the GitHub Pages site and on the published claude.ai page: one
player creates a game and sends the other its 4-letter code. On GitHub Pages it goes through public
MQTT brokers (anyone can see the moves go by, nobody can play them for you); opened as a local file,
the page has no online play.

The first time you open the game it goes straight into its tutorial, *The Fall of the Queens*, a short film in ten parts: you are
the black king, and the powers wake one by one. Tap to go on, or turn on **Auto** and watch (about four minutes). It explains
the power meter and what each power costs, and leaves two moves to you: the first Revive and the last Cannon. Then the title
comes up, and **Start** begins a real match. **Skip** leaves it at any time. **Tutorial**, beside the title,
plays it again, and your own game comes back after it. It is in the mode menu too. With reduced motion turned on in your
system it tells the same story on a still board.

Stuck against the bot, or on a shared device? **Hint**, beside the turn line, picks the piece to use and says
whether to move it or use its power; **Solve** then draws the whole action on the board and says why it helps,
ready for you to play. A finished game that had a hint says so in its result. There are no hints in online games.

A checkmate ends with a finishing move: the whole board turns into a solid 3D one, the pieces giving check strike, and the
mated king is knocked over, where it then lies on its side. With reduced motion turned on in your system, the king just lies down.

The page opens in the dark theme. The sun button in the top bar switches it to light and the moon button
back to dark; the page remembers your choice.

After that the page opens straight on the board. **Credits** at the bottom of the page plays the opening titles: the studio,
references, acknowledgements and the game's title. Any key, click or tap ends them.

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

## Game modes

Turn these on under **Game options** in the mode menu, against the bot, on one device or when you create an online game.
They combine freely.

- **Power Surge**: both sides start with 1 power. Each normal move earns 2 instead of 1.
- **Shuffle start**: the back-rank pieces start in a random order, the same for both sides. No castling.
- **Power draft**: before the game each player picks, for each piece type, its standard power or a draft one. The bot
  drafts at random; on one device White picks, then passes to Black; online each player picks on their own screen.
- **King of the hill**: a king that reaches a centre square (d4, e4, d5 or e5, framed on the board) wins at once, by a
  legal step or a Blink. A lone king can still win this way, so bare kings are no draw, and running out of time loses
  even against a lone king.
- **Three-check**: give check three times to win. Any action that leaves the other king in check counts, a power's too,
  and crosses in each player's panel show the checks given. Checkmate and stalemate still win; only bare kings are a draw
  for want of material.
- **Atomic**: a capture by a normal move explodes, blowing the captured piece, the piece that took it and every piece but
  a pawn on the squares around off the board, kings too. Blow up the other king to win; a king never captures, and you may
  never blow up your own. Powers capture as usual, without a blast. While the two kings touch, neither is in check.
  Pointing at a capture, or pressing and holding it on a phone, shows what its blast would take.
- **Clocks**: 3+2, 5+3 or 10+5 (minutes each, plus seconds added after every action). Run out of time and you lose,
  unless your opponent has only its king (outside King of the hill). Online, if your friend leaves with their time run
  out, you can claim the win.

| Piece  | Draft power | Cost | Effect |
|--------|-------------|------|--------|
| Pawn   | Sidestep    | 1 | Move one square left or right onto an empty square. |
| Knight | Step        | 1 | Move one square in any direction, onto an empty square or capturing. |
| Bishop | Phase       | 2 | Move along a diagonal past at least one piece, landing on an empty square or capturing. |
| Rook   | Vault       | 2 | Jump over the piece right next to it to the square beyond, empty or an enemy to capture. |
| Queen  | Rampage     | 4 | Make two queen moves in one turn, ending where one move can't reach; the second may capture. |
| King   | Blink       | 2 | Jump to an empty square exactly two squares away, even out of check. Ends castling. |

**Puzzles** is a mode of its own: 30 positions to win in 1, 2 or 3 moves, each with a power in its solution. Only a
winning move counts, the other side defends as well as it can, and **Fresh puzzle** finds a new one in the bot's own
games. Solved puzzles are remembered.

## Project layout

| File | What it is |
|------|------------|
| `engine.js` | Rules and bot: one self-contained `PowerChess()` function (also runs in a Web Worker). |
| `finish3d.js` | The 3D checkmate scene. See the five mates in `tests/finish-demo.html` over HTTP, without changing your saved game. |
| `ui.html` | The page template; `build.js` inlines the engine and 3D scene at `/*__ENGINE__*/` and `/*__FINISH3D__*/`. |
| `index.html` | The built, playable page. |
| `build.js` | `node build.js` rebuilds `index.html` from `engine.js`, `finish3d.js` and `ui.html`. |
| `test-engine.js` | Engine tests, including perft counts for standard chess positions. |
| `tests/` | Edge-case, fuzz, bot and browser tests (the browser tests need Playwright). |
| `desktop/` | Desktop app for Steam: Electron around `index.html`, offline only. `desktop/STEAM.md` is the release checklist. |
| `AGENTS.md` | How the code fits together, how to test, and the rules for changes. |
| `SPEC.md`, `MODES.md`, `ONLINE-FIX.md` | Rules and design notes. |

## Develop

Requires Node.js. Coding agents: start with [AGENTS.md](AGENTS.md).

```sh
npm install                       # Playwright, for the browser tests, and ESLint
npx playwright install chromium
npm run build                     # rebuild index.html after editing engine.js, finish3d.js or ui.html
npm run lint                      # ESLint over the engine, the page's scripts and the tests
npm run test:engine               # fast engine tests, no browser
npm test                          # everything (about 25 minutes)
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
