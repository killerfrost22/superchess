// Steam's part of the running game: achievements, rich presence and the overlay. Without Steam (not installed, not running, or
// its library doesn't load on this system) the game plays the same, only without them.
'use strict';
const { app } = require('electron');
const { appId } = require('./steam.json');
const { earned, presence } = require('./achievements.js');
const E = require('../app/engine.js')();

// Steam draws its overlay (Shift+Tab, F12 screenshots) into the game's own frames, which in Electron only works on Windows.
// The Deck's Gaming Mode draws its own. Steam sets these variables for the games it starts. If the overlay causes trouble on
// someone's PC, the launch option --no-steam-overlay turns it off.
const FROM_STEAM = !!(process.env.SteamGameId || process.env.SteamOverlayGameId);
const OVERLAY = process.platform === 'win32' && FROM_STEAM && !app.commandLine.hasSwitch('no-steam-overlay');

let steam = null;
let shown = ''; // the rich presence Steam has
const given = new Set(); // achievements Steam has

// Connects to Steam and returns the player's Steam ID, '' without Steam. Call before Electron is ready, for the switches.
function connect() {
  if (process.env.POWERCHESS_STEAM === 'off') return ''; // tests: never the developer's own Steam account
  try {
    steam = require('@pipelab/steamworks.js').init(appId || undefined); // without an ID, SteamAppId or steam_appid.txt decides
  } catch (e) {
    console.log('playing without Steam: ' + e.message);
    return '';
  }
  if (OVERLAY) {
    // The library's own helper leaves out the second switch, and then the window stays gray.
    app.commandLine.appendSwitch('in-process-gpu');
    app.commandLine.appendSwitch('disable-direct-composition');
  }
  return String(steam.localplayer.getSteamId().steamId64);
}

// The overlay only moves when the game draws, so the window has to keep drawing. Call once for the new window.
function attach(win) {
  if (!steam || !OVERLAY) return;
  const timer = setInterval(() => { if (win.isVisible() && !win.isMinimized()) win.webContents.invalidate(); }, 1000 / 60);
  win.on('closed', () => clearInterval(timer));
}

// Tells Steam about the page's saved game (null: none yet). Called at launch and whenever the save changes.
function update(game) {
  if (!steam) return;
  let save = null, ids = [];
  try {
    save = JSON.parse(game);
    ids = earned(E, save);
  } catch (e) { /* a game this version can't read: the page starts a new one */ }
  // Steam limits how often achievements may be stored, so ask before unlocking
  for (const id of ids) if (!given.has(id) && (steam.achievement.isActivated(id) || steam.achievement.activate(id))) given.add(id);
  const now = presence(save), text = JSON.stringify(now);
  if (text === shown) return;
  for (const [key, value] of Object.entries(now)) steam.localplayer.setRichPresence(key, value);
  shown = text;
}

module.exports = { connect, attach, update };
