// Runs before the page's scripts, sandboxed and in its own world, and exposes nothing to the page. It keeps the save file in
// step with the page's localStorage, and lets a controller play through the keys the page already answers to.
'use strict';
const { ipcRenderer } = require('electron');

/* ---------- save file ---------- */
// main.js keeps the file in <userData>/saves/, where Steam Cloud syncs it.
// KEY, THEME_KEY and PZ_KEY (the solved puzzles) in ui.html
const KEYS = { game: 'powerchess.v1', theme: 'powerchess.theme', puzzles: 'powerchess.puzzles' };
const PLAYER = 'powerchess.player'; // whose game localStorage holds: a Steam ID, or '' without Steam
const NAMES = Object.keys(KEYS);
const NOTHING = { game: null, theme: null, puzzles: null };
const current = () => Object.fromEntries(NAMES.map((name) => [name, localStorage.getItem(KEYS[name])]));
// A version 1 file has no puzzles (it was written before them): this computer keeps its own.
function put(save) {
  for (const name of NAMES) {
    if (save[name] === undefined) continue;
    if (save[name] === null) localStorage.removeItem(KEYS[name]);
    else localStorage.setItem(KEYS[name], save[name]);
  }
}

const { player, file } = ipcRenderer.sendSync('save:read');
// Another Steam account played last on this computer: that game isn't this player's, and a new player gets the tutorial.
if ((localStorage.getItem(PLAYER) || '') !== player) {
  put(NOTHING);
  localStorage.removeItem('powerchess.story'); // STORY_KEY in ui.html
}
localStorage.setItem(PLAYER, player);
// The file wins over localStorage: Steam Cloud may have brought a newer game from another computer.
if (file) put(file);

// A window gets no storage event for its own changes, so look twice a second.
let last = file || NOTHING;
setInterval(() => {
  const now = current();
  if (NAMES.every((name) => now[name] === last[name])) return;
  last = now;
  ipcRenderer.send('save:write', now);
}, 500);
// Closing, quitting or reloading: wait until the file is written, since Steam uploads it as soon as the app has exited.
addEventListener('pagehide', () => { ipcRenderer.sendSync('save:write', current()); });

/* ---------- controller ---------- */
// main.js sends real key presses, because events made in a page can't press buttons or move the focus. The numbers are the
// standard layout's, which goes by position: the bottom button selects on every make of controller.
const BUTTONS = { 0: 'select', 1: 'back', 4: 'previous', 5: 'next', 9: 'menu', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
const ARROWS = { up: 'Up', down: 'Down', left: 'Left', right: 'Right' };
const WAIT = 400, REPEAT = 110; // ms until a held direction repeats, and between repeats
const PUSH = 0.5, LET_GO = 0.35; // how far the left stick has to go to count, and how far back to stop counting

const key = (code, shift) => ipcRenderer.send('controller:key', code, !!shift);
const dialog = () => document.querySelector('.scrim:not([hidden]) .dialog');

function act(name) {
  const at = document.activeElement, open = dialog();
  if (document.documentElement.hasAttribute('data-intro')) key('Escape'); // the opening titles: any button ends them
  else if (name === 'back') key('Escape');
  else if (name === 'menu') { if (open) key('Escape'); else document.getElementById('btn-mode').click(); }
  // nothing has the focus yet: first show where on the board the player is, or, while the tutorial plays over it, the button
  // that goes on
  else if (at === document.body && !open) {
    const covered = document.getElementById('hit').inert;
    const first = document.querySelector(!covered ? '#hit .sq[tabindex="0"]' : document.getElementById('sy-end').hidden ? '#sy-next' : '#sy-play');
    first.focus();
    if (document.activeElement !== first) key('Space'); // the studio's name is on, before the buttons: any button ends it
  }
  else if (name === 'select') key('Space');
  else if (name === 'previous') key('Tab', true);
  else if (name === 'next') key('Tab');
  // squares and radio buttons use the arrow keys themselves; everywhere else the directions step through the controls
  else if (at.closest('#hit') || (at.type === 'radio' && (name === 'left' || name === 'right'))) key(ARROWS[name]);
  else key('Tab', name === 'up' || name === 'left');
}

let held = new Set(), stick = '', repeatAt = 0, before = 0, polling = false;
function poll(t) {
  // All controllers play as one, so one that Steam shows twice (itself and a virtual copy) still acts once.
  const pads = navigator.getGamepads().filter((p) => p && p.mapping === 'standard'), down = new Set();
  let x = 0, y = 0, scroll = 0;
  for (const p of pads) {
    for (const i of Object.keys(BUTTONS)) if (p.buttons[i] && p.buttons[i].pressed) down.add(BUTTONS[i]);
    if (Math.hypot(p.axes[0], p.axes[1]) > Math.hypot(x, y)) [x, y] = p.axes;
    if (Math.abs(p.axes[3]) > Math.abs(scroll)) scroll = p.axes[3];
  }
  const far = Math.max(Math.abs(x), Math.abs(y));
  if (far >= PUSH) stick = Math.abs(x) > Math.abs(y) ? (x < 0 ? 'left' : 'right') : (y < 0 ? 'up' : 'down');
  else if (far < LET_GO) stick = '';
  if (stick) down.add(stick);
  if (document.hasFocus()) {
    for (const name of down) {
      if (!held.has(name)) { repeatAt = t + WAIT; act(name); }
      else if (ARROWS[name] && t >= repeatAt) { repeatAt = t + REPEAT; act(name); }
    }
    // the right stick scrolls to the rules below the board, or a long dialog
    if (Math.abs(scroll) > 0.2) (dialog() || document.scrollingElement).scrollBy({ top: scroll * Math.min(t - before, 50) * 1.2, behavior: 'instant' });
  }
  held = down;
  before = t;
  polling = pads.length > 0;
  if (polling) requestAnimationFrame(poll);
}
// Fires at a controller's first press. Without a controller nothing runs.
addEventListener('gamepadconnected', () => { if (!polling) { polling = true; requestAnimationFrame(poll); } });
