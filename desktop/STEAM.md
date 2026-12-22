# Releasing Power Chess on Steam

What to do on the [Steamworks partner site](https://partner.steamgames.com/), in order, with the settings to enter. The
builds and the upload are scripted; the partner site needs you. The Linux and Steam Deck settings come from Valve's
documentation and from other Electron games on Steam. This build has not run on Windows, Linux or a Deck yet.

## 1. Create the app

1. [Join Steamworks](https://partner.steamgames.com/steamdirect), fill in the identity and tax forms and pay the
   [app fee](https://partner.steamgames.com/doc/gettingstarted/appfee).
2. Put the app ID in `steam/steam.json` as `appId`.

Plan ahead: the store page has to be public as "coming soon" for at least two weeks before release. Valve reviews the
store page first (usually 3 to 5 business days), then the build
([release process](https://partner.steamgames.com/doc/store/releasing)).

## 2. Depots

On **SteamPipe > Depots**, make one depot per system, language "All languages", and copy the IDs into `steam/steam.json`:

| Depot | OS | In `steam.json` |
|---|---|---|
| Power Chess Windows | Windows | `depots.windows` |
| Power Chess Linux | Linux + SteamOS | `depots.linux` |
| Power Chess macOS | macOS | `depots.macos` |

Use `false` instead of an ID for a system you don't ship. Then add the depots to the Developer Comp package, and later to
the store package, on [Associated Packages & DLC](https://partner.steamgames.com/apps/associated). Without that, Steam
installs an empty folder.

## 3. Launch options

On **Installation > General**, one per system:

| OS | Executable | Arguments |
|---|---|---|
| Windows, 64-bit | `Power Chess.exe` | |
| macOS | `Power Chess.app` | |
| Linux + SteamOS, 64-bit | `powerchess` | `--no-sandbox --ozone-platform=x11` |

On **Installation > Linux Runtime**, choose **Steam Linux Runtime 3.0 (sniper)**.

- `--no-sandbox`: Steam's Linux containers can stop Chromium's own sandbox from starting, and the game would then not open.
  Every Electron game we checked ships this. The page stays without file or network access either way.
- `--ozone-platform=x11`: the Deck's Gaming Mode does not show native Wayland windows.
- Both have to be here. Set from inside the game, they come too late.

On **Application > General**, tick each system you ship. For macOS, also tick "64 Bit Binaries Included", and "App Bundles
Are Notarized" once they are (see [Not done yet](#not-done-yet)).

## 4. Steam Cloud

The game keeps its save in one file, so Steam Cloud works without code. On the
[Steam Cloud](https://partner.steamgames.com/doc/features/cloud) page set a quota of 1 MB and 10 files per user, then add:

| Root | Subdirectory | Pattern | OS | Recursive |
|---|---|---|---|---|
| `WinAppDataRoaming` | `Power Chess/saves` | `powerchess.json` | Cross-Platform | off |

and two root overrides, so one save moves between all three systems:

| OS | New root | Add/Replace Path | Replace Path |
|---|---|---|---|
| macOS | `MacAppSupport` | (empty) | off |
| Linux + SteamOS | `LinuxXdgConfigHome` | (empty) | off |

If `LinuxXdgConfigHome` isn't offered, use `LinuxHome` with `.config` as the Add/Replace Path. Leave Dynamic Cloud Sync
off: the game doesn't notice a save that changes while it is running.

## 5. Build and upload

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

## 6. Test on real devices before release

- Windows and a Linux desktop: start from Steam, play a few moves, quit, start again.
- Steam Deck: the same in Gaming Mode, then sleep and wake mid-game. Restart Steam after changing the runtime.
- Cloud: play on one system, quit, start on another; the game should be where you left it.

[Deck Verified](https://partner.steamgames.com/doc/steamhardware/compat) needs every part of the game reachable by
controller, no keyboard or mouse prompts, and text at least 9 pixels tall at 1280×800 (12 advised).

## Not done yet

- **Steamworks features:** achievements, the overlay and rich presence.
- **Controller support**, which Deck Verified needs.
- **macOS signing and notarization.** Steam [requires it](https://partner.steamgames.com/doc/store/application/platforms) for
  new Mac games. It takes an Apple Developer Program membership and a Developer ID certificate. Until then, ship Windows
  and Linux only (`"macos": false`).
- **Windows code signing.** Not required by Steam.
- **Store page:** capsule images, screenshots, trailer, description, price, age ratings.
