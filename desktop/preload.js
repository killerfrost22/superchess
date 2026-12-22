// Keeps the save file (main.js: <userData>/saves/powerchess.json, which Steam Cloud syncs) in step with the page's
// localStorage. Runs before the page's scripts, sandboxed and in its own world, and exposes nothing to the page.
'use strict';
const { ipcRenderer } = require('electron');

const KEYS = { game: 'powerchess.v1', theme: 'powerchess.theme' }; // KEY and THEME_KEY in ui.html
const current = () => ({ game: localStorage.getItem(KEYS.game), theme: localStorage.getItem(KEYS.theme) });

// The file wins over localStorage: Steam Cloud may have brought a newer game from another computer.
const file = ipcRenderer.sendSync('save:read');
if (file) {
  for (const name of Object.keys(KEYS)) {
    if (file[name] === null) localStorage.removeItem(KEYS[name]);
    else localStorage.setItem(KEYS[name], file[name]);
  }
}

// A window gets no storage event for its own changes, so look twice a second.
let last = file || { game: null, theme: null };
setInterval(() => {
  const now = current();
  if (now.game === last.game && now.theme === last.theme) return;
  last = now;
  ipcRenderer.send('save:write', now);
}, 500);
// Closing, quitting or reloading: wait until the file is written, since Steam uploads it as soon as the app has exited.
addEventListener('pagehide', () => { ipcRenderer.sendSync('save:write', current()); });
