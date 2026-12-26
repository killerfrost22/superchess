// Super Chess desktop shell: one window around the built single-file page (app/index.html).
// Offline only: the page runs over file:// with ?shell=desktop, so it shows no online play, and its fonts are bundled
// (scripts/copy-page.js), so the app makes no network request.
'use strict';
const { app, BrowserWindow, Menu, ipcMain, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const steam = require('./steam/client.js');

// Tests point userData at a temp folder. Set before the single-instance lock, which lives in userData.
// Otherwise the installed game keeps its data in the folder it has always had, named after the game's first name, so that no
// save is lost (Steam Cloud looks there too).
if (process.env.POWERCHESS_USER_DATA) app.setPath('userData', process.env.POWERCHESS_USER_DATA);
else if (app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'Power Chess'));

const PAGE = path.join(__dirname, 'app', 'index.html');
const isMac = process.platform === 'darwin';
// Windows paths ignore case (c:\ and C:\ are the same folder), so file URLs are compared without it there.
const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
// The page is loaded from PAGE_URL itself (createWindow), so its requests use the same escapes ([ ] ~ % in a folder name).
const PAGE_URL = fold(pathToFileURL(PAGE).href); // no query or hash
const APP_URL = fold(pathToFileURL(path.dirname(PAGE)).href + '/'); // the page may read files under app/ and nowhere else
// What the page may load; every other request is cancelled.
const LOCAL = new Set(app.isPackaged ? ['file:', 'blob:', 'data:'] : ['file:', 'blob:', 'data:', 'devtools:']);

// Steam sets these on a Steam Deck and in Big Picture: the game fills the screen there.
const DECK = process.env.SteamDeck === '1';
const BIG_SCREEN = DECK || process.env.SteamTenfoot === '1';
// --no-intro (a launch option players can set in Steam; the tests use it): the page leaves out its opening titles.
const NO_INTRO = app.commandLine.hasSwitch('no-intro');

let win = null;

function parse(url) {
  try { return new URL(url); } catch (e) { return null; }
}
function isWeb(u) { return !!u && (u.protocol === 'http:' || u.protocol === 'https:'); }
function isAppPage(u) { return !!u && u.protocol === 'file:' && fold(u.href.split(/[?#]/)[0]) === PAGE_URL; }
function openOutside(url) {
  const u = parse(url);
  if (isWeb(u)) shell.openExternal(u.href);
}

function allowRequest(url) {
  const u = parse(url);
  return !!u && LOCAL.has(u.protocol) && (u.protocol !== 'file:' || fold(u.href).startsWith(APP_URL));
}

/* ---------- save file ---------- */
// preload.js mirrors the page's localStorage into this file, which Steam Cloud syncs (STEAM.md). At launch the file wins
// over localStorage, since Steam may have put a newer game there. Format: { v: 2, game, theme, puzzles }, the three
// localStorage strings (null: not set): the game, the theme and the solved puzzles. A version 1 file, from before puzzles,
// has no `puzzles`, and preload.js leaves that computer's own alone. Each Steam account has its own:
// saves/<Steam ID>/powerchess.json, or saves/powerchess.json without Steam.
let player = '', savePath = '';
const pack = (s) => JSON.stringify({ v: 2, game: s.game, theme: s.theme, puzzles: s.puzzles });
let saved = null; // the latest { game, theme, puzzles }; null until the file or the page gives one
let onDisk = pack({ game: null, theme: null, puzzles: null }); // the file's content; no file means nothing saved

function readSave() {
  try {
    const text = fs.readFileSync(savePath, 'utf8');
    const d = JSON.parse(text);
    const ok = (x) => x === null || typeof x === 'string';
    if (!d || (d.v !== 1 && d.v !== 2) || !ok(d.game) || !ok(d.theme) || (d.v === 2 && !ok(d.puzzles))) throw new Error('not a version 1 or 2 save');
    saved = d.v === 2 ? { game: d.game, theme: d.theme, puzzles: d.puzzles } : { game: d.game, theme: d.theme };
    onDisk = text;
  } catch (e) {
    if (e.code === 'ENOENT') return;
    console.error('save file not usable, setting it aside as powerchess.json.bad: ' + e.message);
    try { fs.renameSync(savePath, savePath + '.bad'); } catch (e2) { console.error('could not set it aside: ' + e2.message); }
  }
}
function writeSave(next) {
  saved = next;
  const text = pack(next);
  if (text === onDisk) return;
  steam.update(next.game);
  try {
    fs.mkdirSync(path.dirname(savePath), { recursive: true });
    // temp file, then rename: a crash or power cut leaves the old file or the new one, never half of one
    fs.writeFileSync(savePath + '.tmp', text, { flush: true });
    fs.renameSync(savePath + '.tmp', savePath);
    onDisk = text;
  } catch (e) {
    console.error('save file not written, trying again at the next change: ' + e.message); // localStorage still has it
  }
}

function buildMenu() {
  const template = [];
  if (isMac) template.push({ role: 'appMenu' });
  template.push({ role: 'editMenu' });
  const view = [
    { role: 'reload' },
    { type: 'separator' },
    { role: 'togglefullscreen', accelerator: 'F11' },
  ];
  // macOS also takes its usual Ctrl+Cmd+F; a menu item holds one accelerator, so a hidden twin carries it.
  if (isMac) view.push({ role: 'togglefullscreen', accelerator: 'Ctrl+Cmd+F', visible: false, acceleratorWorksWhenHidden: true });
  view.push(
    { type: 'separator' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { role: 'resetZoom' },
  );
  if (!app.isPackaged) view.push({ type: 'separator' }, { role: 'toggleDevTools' });
  template.push({ label: 'View', submenu: view });
  if (isMac) template.push({ role: 'windowMenu' });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  win = new BrowserWindow({
    title: 'Super Chess',
    width: 1280,
    height: 860,
    minWidth: 360,
    minHeight: 600,
    backgroundColor: '#140a0d',
    autoHideMenuBar: true, // Windows and Linux: Alt shows it
    // Windows and macOS take the icon from the program file; a Linux program file has none.
    ...(process.platform === 'linux' && { icon: path.join(__dirname, 'app', 'icon.png') }),
    ...(BIG_SCREEN && { fullscreen: true }), // left out otherwise: an explicit false disables macOS's fullscreen button
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // The Deck's screen is small: a quarter larger keeps the smallest text above the 9 pixels Deck Verified asks for.
      ...(DECK && { zoomFactor: 1.25 }),
      spellcheck: false, // on Windows and Linux it would download dictionaries
      devTools: !app.isPackaged,
    },
  });
  steam.attach(win);
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    const u = parse(url);
    if (isAppPage(u)) return;
    event.preventDefault();
    openOutside(url);
  });

  win.loadURL(pathToFileURL(PAGE).href + '?shell=desktop' + (NO_INTRO ? '&intro=off' : ''));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  player = steam.connect();
  savePath = path.join(app.getPath('userData'), 'saves', player, 'powerchess.json');

  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.whenReady().then(() => {
    const ses = session.defaultSession;
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !allowRequest(details.url) }));
    readSave();
    steam.update(saved && saved.game);
    ipcMain.on('save:read', (e) => { e.returnValue = { player, file: saved }; });
    ipcMain.on('save:write', (e, next) => { writeSave(next); e.returnValue = null; });
    // preload.js turns a controller into these key presses.
    ipcMain.on('controller:key', (e, keyCode, shift) => {
      for (const type of ['keyDown', 'keyUp']) e.sender.sendInputEvent({ type, keyCode, modifiers: shift ? ['shift'] : [] });
    });
    buildMenu();
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
