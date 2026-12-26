# The Steam store page

What to enter under **Edit Store Page** in Steamworks, tab by tab. `npm run make-store` makes the pictures and screenshots in
`dist/steam/store/`, and `npm run make-trailer` the trailer. Run both again whenever the game's look changes, because the
screenshots and the trailer have to match the game.

## Decide first

- **The name.** Steam doesn't let you change it once the page has passed
  [review](https://partner.steamgames.com/doc/store/editing/name). The game was called Power Chess until December 2026 (Sierra sold a
  PC game of that name in 1996). Check that you may use Super Chess before you submit the page: a chess variant called
  Superchess has been sold in the Netherlands. A new name also has to go into the game and these pictures.
- **A support contact:** an email address or a website. Steam requires one.

Already settled: Super Chess is free, which you set when you create the app ([STEAM.md](STEAM.md), section 1), so there is
no price to enter. It comes out as soon as Valve allows, in the order that section gives.

## Basic Info

| Field | Enter |
|---|---|
| Name | Super Chess |
| Developer, Publisher | Two Turtles Studio, as in the game's opening titles |
| Genres | Strategy, Casual, Indie |
| Languages | English, interface only. The game has no sound or speech. |
| Players | Single-player, Shared/Split Screen PvP |
| Features | Steam Achievements, Steam Cloud |
| Controller support | Fill in the wizard after playing with a real controller ([STEAM.md](STEAM.md), section 6) |
| Legal line | © the year and your legal name |

Steam turns on Remote Play Together by itself for games with shared-screen play. Try it with a friend, or turn it off.

**Tags**, most important first; Steam describes the game by the top five: Chess, Board Game, Turn-Based Strategy, Tactical, Tabletop,
Turn-Based Tactics, Strategy, Abstract, Logic, PvP, Local Multiplayer, Top-Down, 2D, Relaxing, Replay Value, Family Friendly,
Casual, Singleplayer, Indie.

**Accessibility**, in the [feature wizard](https://partner.steamgames.com/doc/accessibility_features):

| Tick | Because |
|---|---|
| Adjustable Difficulty | Beginner, Easy, Medium and Hard bot |
| Adjustable Text Size | View > Zoom In, or Ctrl and + (Cmd and + on a Mac) |
| Color Alternatives | moves are dots, captures are rings, and check is also written out |
| Contrast Controls | light and dark theme |
| Camera Comfort | the view never moves |
| Keyboard Only, Mouse Only and Touch Only Option | each one plays the whole game |
| Playable without Quick Time Events, Playable at Your Own Pace | no clock and no timed input |

Leave out Save Anytime, which needs manual saves as well as automatic ones, and everything about sound. Leave out Narrated Game
Menus and Playable without Vision until someone has played with a real screen reader. The labels are there, but untested.

**System requirements** (minimum):

| | Windows | macOS | SteamOS + Linux |
|---|---|---|---|
| OS | Windows 10, 64-bit | macOS 13 Ventura | SteamOS 3, or a current 64-bit distribution |
| Processor | Dual-core, 64-bit | Intel or Apple silicon | Dual-core, 64-bit |
| Memory | 4 GB RAM | 4 GB RAM | 4 GB RAM |
| Graphics | Any | Any | Any |
| Storage | 400 MB | 600 MB | 400 MB |

Fill in the macOS column only if the Mac version ships: Steam needs it signed and notarized first ([STEAM.md](STEAM.md),
Not done yet).

## Description

Short description (plain text, 300 characters at most):

```text
Normal chess, except every piece has a power. Knights jump twice, rooks fire like cannons, bishops convert enemy pawns, and a king can bring back a lost piece. Moving charges your meter: spend it now, or save up for something bigger. Play a bot at four levels or a friend on the same device.
```

About This Game (with Steam's formatting codes). Valve doesn't allow links, prices or dates in it.

```text
[h2]Chess, with powers[/h2]
Super Chess is normal chess with one twist: every type of piece has a power. On your turn you either make a normal move or use one power, paid for from a meter that fills as you play. If you know how chess pieces move, you can start right away.

[h2]Six powers[/h2]
[list]
[*][b]Pawn: Charge.[/b] Run two squares straight ahead, even from the middle of the board.
[*][b]Knight: Leap.[/b] Make two knight jumps in one turn.
[*][b]Queen: Pierce.[/b] Jump over one piece and capture the enemy piece behind it.
[*][b]Bishop: Convert.[/b] Turn an enemy pawn diagonally next to it into your own.
[*][b]Rook: Cannon.[/b] Destroy an enemy piece up to four squares away without moving.
[*][b]King: Revive.[/b] Spend a full meter to bring back one of your captured pieces, next to your king.
[/list]

[h2]Strike now, or save up?[/h2]
Every normal move adds to your meter, and so does every capture. A pawn's Charge costs a single point. Bringing back a lost piece takes all ten.

Powers can't capture a king, so you still win by checkmate. But nobody escapes into a stalemate: if your opponent can't move or use a power, you win.

[h2]Ways to play[/h2]
[list]
[*]Play the bot on Beginner, Easy, Medium or Hard, as White or Black.
[*]Play a friend on the same device, with a board that can turn around after every move.
[*]See everything a power can reach before you use it, and read its rule at any time.
[*]Stuck? Ask for a hint, or have the whole move shown on the board.
[*]Take back moves whenever you like.
[*]Stop when you want: your game is saved after every move.
[*]Earn 14 achievements.
[/list]

[h2]Good to know[/h2]
There is no online play. The game runs entirely on your own computer, with no account to create, no ads and no in-game purchases.
```

## Pictures

| File in `dist/steam/store/` | Goes to |
|---|---|
| `header_capsule.png` | Header Capsule |
| `small_capsule.png` | Small Capsule |
| `main_capsule.png` | Main Capsule |
| `vertical_capsule.png` | Vertical Capsule |
| `page_background.png` | Page Background |
| `library_capsule.png` | Library Capsule |
| `library_header.png` | Library Header |
| `library_hero.png` | Library Hero |
| `library_logo.png` | Library Logo. Place it bottom left, clear of the king. |
| `shortcut_icon.png` | Shortcut Icon |
| `app_icon.jpg` | App Icon |

For the Mac version, the Mac Icon is `dist/mac-universal/Super Chess.app/Contents/Resources/icon.icns`.

Upload the **screenshots** from `dist/steam/store/screenshots/` in the order of their numbers, because Steam shows the first five in
other places too. Mark each one as gameplay and as suitable for all ages.

| File | Shows |
|---|---|
| `1_leap.png` | every square a knight can reach with Leap |
| `2_cannon.png` | a rook's Cannon firing up the board, giving check |
| `3_pierce.png` | a queen's Pierce over a pawn into a rook |
| `4_checkmate.png` | beating the bot, with a Leap as the last move |
| `5_convert.png` | the two pawns a bishop can Convert |
| `6_revive.png` | where a king can bring a piece back |
| `7_two_players.png` | a two-player game in the light theme |

## Content survey

- **General and mature content:** none. No violence beyond captured chess pieces, no language, gambling, purchases, chat or
  contact with other players.
- **AI:** Valve [asks](https://partner.steamgames.com/doc/gettingstarted/contentsurvey) about anything players see that was made with AI
  tools, and shows your answer on the store page. The app icon, achievement pictures and texts, and everything on this page were
  made with an AI coding assistant. Only you know about the rest, such as the pieces. If it was the same, enter this under
  Pre-Generated, and nothing under Live-Generated:

  ```text
  The artwork, in-game text and store page were made with the help of AI tools and checked by the developer. The bot is a classic chess engine, not generative AI. Nothing is generated while you play.
  ```

## Trailer

`npm run make-trailer` records `dist/steam/trailer/trailer.mp4` from the game itself in about 4 minutes. It needs ffmpeg
(`brew install ffmpeg` on a Mac). The mouse plays each power in turn, a win against the bot and a game for two, with a caption
beside the board for each, then the title: about 45 seconds at 1920 by 1080 and 60 frames a second. The sound track is silent,
since the game has no sound; it's there because Steam prefers AAC audio. The bit rate comes out near 2 Mbit/s, under the
5,000 kbit/s Valve suggests, because most of the picture stands still. The picture itself is close to lossless.

Under **Trailers** in the store page admin, upload it, call it "Gameplay trailer", choose **Gameplay** as its type, and leave it
marked as suitable for all ages. Keep it first: Steam shows the first two trailers before the screenshots, and makes the
6-second microtrailer for its store lists from the first one ([trailers](https://partner.steamgames.com/doc/store/trailer)).
Steam picks the thumbnail itself; to choose it, upload `dist/steam/trailer/poster.png`, a frame from the video.

Valve reviews the build only once the page has a gameplay trailer
([review process](https://partner.steamgames.com/doc/store/review_process)). The store page itself can be reviewed and go public
as "coming soon" without one.
