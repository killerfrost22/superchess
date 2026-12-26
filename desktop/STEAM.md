# Releasing Super Chess on Steam

What to do on the [Steamworks partner site](https://partner.steamgames.com/), in order, with the settings to enter. The
builds and the upload are scripted; the partner site needs you. The Linux and Steam Deck settings come from Valve's
documentation and from other Electron games on Steam. The unpacked game has run on Windows outside Steam. Linux and
Steam Deck still need a first run, and Steam features have only been tested against a stand-in for Steam.

## 1. Create the app

1. [Join Steamworks](https://partner.steamgames.com/steamdirect), fill in the identity and tax forms and pay the
   [app fee](https://partner.steamgames.com/doc/gettingstarted/appfee). Valve takes 15 to 30 days to check the forms, and
   Steamworks opens once it has.
2. Create the app with the app credit, signed in as the Steam account that paid the fee: no other account can use it.
   Under Options, tick **This is a free product**. Steam then asks for no price and lists the store package as free.
   Making a paid app free later takes a [support ticket](https://partner.steamgames.com/doc/store/freetoplay#switching)
   and a week's notice to players.
3. Put the app ID in `steam/steam.json` as `appId`. The upload and the game itself both use it.

### Release as soon as Valve allows

Super Chess can come out once 21 days have passed since you paid the fee, the store page has been public as "coming soon"
for two weeks, and Valve has approved the build ([Steam Direct](https://partner.steamgames.com/steamdirect),
[release process](https://partner.steamgames.com/doc/store/releasing)). To get there soonest:

1. The day Steamworks opens, fill in the store page from [STORE.md](STORE.md), trailer included. Settle the name first:
   Steam doesn't let you change it after the review.
2. Set the release date on the app's landing page: an exact date, which players don't see, three weeks from then, shown
   as "Coming Soon" or as its month. It can be changed until two weeks before it
   ([release dates](https://partner.steamgames.com/doc/store/release_dates)).
3. Press **Mark as ready for review**. Valve takes 3 to 5 business days.
4. Meanwhile, work through sections 2 to 7, set the build live on the `default` branch and mark it ready for review too.
   Valve takes the build only once the page has been submitted with its trailer.
5. When the page is approved, press **Post as Coming Soon** the same day. The two weeks start then.
6. Once they are up, the build is approved and section 8's tests pass, press **Release App**. Steam never releases a game
   by itself. Posting the page and releasing both need the "Manage pricing and discounts" permission, so use your own
   account for them, not the upload account from section 7.

## 2. Depots

On **SteamPipe > Depots**, make one depot per system, language "All languages", and copy the IDs into `steam/steam.json`:

| Depot | OS | In `steam.json` |
|---|---|---|
| Super Chess Windows | Windows | `depots.windows` |
| Super Chess Linux | Linux + SteamOS | `depots.linux` |
| Super Chess macOS | macOS | `depots.macos` |

Use `false` instead of an ID for a system you don't ship. Then add the depots to the Developer Comp package, and later to
the store package, on [Associated Packages & DLC](https://partner.steamgames.com/apps/associated). Without that, Steam
installs an empty folder.

## 3. Launch options

On **Installation > General**, one per system:

| OS | Executable | Arguments |
|---|---|---|
| Windows, 64-bit | `Super Chess.exe` | |
| macOS | `Super Chess.app` | |
| Linux + SteamOS, 64-bit | `powerchess` | `--no-sandbox --ozone-platform=x11` |

On **Installation > Linux Runtime**, choose **Steam Linux Runtime 3.0 (sniper)**.

- `--no-sandbox`: with Chromium's own sandbox on, Steam's Linux containers can keep the game from opening, and Steam's
  overlay [crashed an Electron game at every start](https://github.com/ValveSoftware/steam-for-linux/issues/13552). All six
  Electron games we checked use this. The page stays without file or network access either way.
- `--ozone-platform=x11`: the Deck's Gaming Mode does not show native Wayland windows.
- Both have to be here. Set from inside the game, they come too late.
- Leave `--no-intro` out. Players who would rather skip the opening titles can add it themselves, under Properties >
  General > Launch Options in their library. It also leaves out the tutorial that a first start goes into.

On **Installation > Redistributables**, tick Visual C++ for Windows. The Steam library needs it. On a PC without it the game
still runs, but without achievements, the overlay or per-account saves, so Steam Cloud would find nothing to sync.

On **Application > General**, tick each system you ship. For macOS, also tick "64 Bit Binaries Included", and "App Bundles
Are Notarized" once they are (see [Not done yet](#not-done-yet)).

## 4. Steam Cloud

The game keeps each Steam account's save in one file (the game in progress, the theme and the solved puzzles), so Steam
Cloud works without code. On the [Steam Cloud](https://partner.steamgames.com/doc/features/cloud) page set a quota of 1 MB
and 10 files per user, then add:

| Root | Subdirectory | Pattern | OS | Recursive |
|---|---|---|---|---|
| `WinAppDataRoaming` | `Power Chess/saves/{64BitSteamID}` | `powerchess.json` | Cross-Platform | off |

(the folder keeps the game's first name, so that no save is lost; `main.js` sets it) and two root overrides, so one save
moves between all three systems:

| OS | New root | Add/Replace Path | Replace Path |
|---|---|---|---|
| macOS | `MacAppSupport` | (empty) | off |
| Linux + SteamOS | `LinuxXdgConfigHome` | (empty) | off |

If `LinuxXdgConfigHome` isn't offered, use `LinuxHome` with `.config` as the Add/Replace Path. Leave Dynamic Cloud Sync
off: the game doesn't notice a save that changes while it is running. Don't change these paths after release: players
would lose sight of their cloud saves.

## 5. Achievements and rich presence

On **Stats & Achievements > Achievements**, add these, each set by the client. The API names have to match exactly. Then
publish: until you do, the game can't unlock any. On the store page, tick Steam Achievements as a supported feature.

| API name | Name | Description |
|---|---|---|
| `WIN_BOT` | First Win | Beat the bot without a hint. |
| `WIN_MEDIUM` | Stepping Up | Beat the Medium or Hard bot without a hint. |
| `WIN_HARD` | Giant Slayer | Beat the Hard bot without a hint. |
| `WIN_NO_POWERS` | Old School | Beat the bot without using a power or a hint. |
| `WIN_POWER_MATE` | Final Strike | Checkmate the bot with a power, without a hint. |
| `WIN_STALEMATE` | No Way Out | Beat the bot by leaving it no legal action, without a hint. |
| `USE_CHARGE` | Charge! | Use a pawn's Charge against the bot. |
| `USE_LEAP` | Double Jump | Use a knight's Leap against the bot. |
| `USE_CONVERT` | Changing Sides | Use a bishop's Convert against the bot. |
| `USE_CANNON` | Long Shot | Use a rook's Cannon against the bot. |
| `USE_PIERCE` | Right Through | Use a queen's Pierce against the bot. |
| `USE_REVIVE` | Back from the Box | Use the king's Revive against the bot. |
| `USE_ALL` | Full Set | Use all six powers in one game against the bot. |
| `TWO_PLAYERS` | Over the Board | Play a two-player game to the end. |

`npm run make-art` draws both pictures each one needs, earned and not yet earned (`_locked`), in `dist/steam/achievements/`.
To change a name or text, change it in `steam/achievements.js` too.

A solved puzzle earns no achievement, not even Over the Board, and neither does the tutorial.

For rich presence, what friends see next to the player's name ("Playing against the Hard bot", "Playing with two players
on one device", "Solving puzzles", "Playing the tutorial"), upload `steam/rich_presence_english.vdf` under **Community > Rich Presence**.
[Valve's test page](https://steamcommunity.com/dev/testrichpresence) shows the result.

## 6. Controllers

On **Application > Steam Input**, opt in every controller type except Xbox and choose the **Gamepad** template as the
default. The game reads Xbox controllers itself, and the template makes the others look like one.

| On the controller | In the game |
|---|---|
| D-pad, left stick | move on the board or through the controls |
| Bottom button (A) | select |
| Right button (B) | cancel, close |
| Shoulder buttons | next or previous control, on and off the board |
| Menu button | game menu, with "Quit Super Chess" |
| Right stick | scroll |

Claim controller support on the store page once you have played and quit a game with a real controller.

## 7. Build and upload

On Windows, install Playwright at the project root with `npm install`. In `desktop/`, run `npm ci`, then
`npm run dist:win`, `npm run check-builds` and `npm test`. The last command
plays both the development app and `dist/win-unpacked/Super Chess.exe` with separate test saves. This does not upload
the game or test the Steam overlay.

On a Mac, which can make all three builds:

```sh
cd desktop
npm install
npm run dist:all          # macOS, Windows and Linux builds in dist/
npm run check-builds      # right processors, whole game, fuses, icons
npm test                  # plays the game in this Mac's build
STEAM_BUILD_USER=<account> npm run steam:upload -- --preview   # trial run, uploads nothing
STEAM_BUILD_USER=<account> npm run steam:upload
```

- `STEAM_BUILD_USER` is the Steam account that uploads. Valve recommends a separate one with only the "Edit App Metadata"
  and "Publish App Changes To Steam" permissions.
- The first run asks for its password and Steam Guard code. If `steamcmd` is missing, the script says how to install it.
- An uploaded build is not live. Set it live on a branch under **SteamPipe > Builds**, or name a test branch in
  `steam.json` as `setLive`. Steam only lets you set the `default` branch live on the site.

## 8. Test on real devices before release

- Windows and a Linux desktop: start from Steam, play a few moves, quit, start again.
- Windows on a clean PC, or one without Visual C++: achievements still work, so the redistributable gets installed.
- Windows overlay: Shift+Tab opens it, F12 takes a screenshot, and single clicks still work in the game. If it causes
  trouble, the launch argument `--no-steam-overlay` turns it off. After F11, Alt+Tab may list the game twice on Windows 11.
- Steam Deck: play and quit in Gaming Mode with only the buttons, then sleep and wake mid-game. Restart Steam after
  changing the runtime.
- Achievements: use a power and win a game. To take one back, open `steam://open/console` and enter
  `achievement_clear <app ID> <API name>`.
- Cloud: play on one system, quit, start on another; the game should be where you left it.

[Deck Verified](https://partner.steamgames.com/doc/steamhardware/compat) needs every part of the game reachable by
controller, no keyboard or mouse prompts, and text at least 9 pixels tall at 1280×800 (12 advised). `npm test` checks the
text, the wording and that the game fits the Deck's screen, and plays with a stand-in controller; a real Deck has the last word.

## Not done yet

- **The overlay on macOS and desktop Linux.** The game sets it up on Windows, and the Deck's Gaming Mode draws its own; both
  still need the tests above. On [macOS](https://github.com/ceifa/steamworks.js/issues/50) it doesn't appear in Electron games,
  and on [desktop Linux](https://github.com/ValveSoftware/steam-for-linux/issues/13552) it takes no input, so don't count on
  Shift+Tab or F12 there.
- **macOS signing and notarization.** Steam [requires it](https://partner.steamgames.com/doc/store/application/platforms) for
  new Mac games. It takes an Apple Developer Program membership and a Developer ID certificate. Until then, ship Windows
  and Linux only (`"macos": false`).
- **Windows code signing.** Not required by Steam.
- **Store page:** [STORE.md](STORE.md) has everything but a support contact, and the name still needs checking.
