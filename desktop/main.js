// Power Chess desktop shell: one window around the built single-file page (app/index.html).
// Offline only: the page runs over file:// with ?shell=desktop, so it shows no online play, and its fonts are bundled
// (scripts/copy-page.js), so the app makes no network request.
'use strict';
const { app, BrowserWindow, Menu, ipcMain, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

// Tests point userData at a temp folder. Set before the single-instance lock, which lives in userData.
if (process.env.POWERCHESS_USER_DATA) app.setPath('userData', process.env.POWERCHESS_USER_DATA);

const PAGE = path.join(__dirname, 'app', 'index.html');
const PAGE_URL = pathToFileURL(PAGE).href; // no query or hash
const isMac = process.platform === 'darwin';
// What the page may load; every other request is cancelled.
const LOCAL = new Set(app.isPackaged ? ['file:', 'blob:', 'data:'] : ['file:', 'blob:', 'data:', 'devtools:']);

// Steam sets these on a Steam Deck and in Big Picture: the game fills the screen there.
const BIG_SCREEN = process.env.SteamDeck === '1' || process.env.SteamTenfoot === '1';

let win = null;

function parse(url) {
  try { return new URL(url); } catch (e) { return null; }
}
function isWeb(u) { return !!u && (u.protocol === 'http:' || u.protocol === 'https:'); }
function isAppPage(u) { return !!u && u.protocol === 'file:' && u.href.split(/[?#]/)[0] === PAGE_URL; }
function openOutside(url) {
  const u = parse(url);
  if (isWeb(u)) shell.openExternal(u.href);
}

function allowRequest(url) {
  const u = parse(url);
  return !!u && LOCAL.has(u.protocol);
}

/* ---------- save file ---------- */
// preload.js mirrors the page's localStorage into this file, which Steam Cloud syncs (STEAM.md). At launch the file wins
// over localStorage, since Steam may have put a newer game there. Format: { v: 1, game, theme }, the two localStorage
// strings (null: not set).
const SAVE = path.join(app.getPath('userData'), 'saves', 'powerchess.json');
const pack = (s) => JSON.stringify({ v: 1, game: s.game, theme: s.theme });
let saved = null; // the latest { game, theme }; null until the file or the page gives one
let onDisk = pack({ game: null, theme: null }); // the file's content; no file means nothing saved

function readSave() {
  try {
    const text = fs.readFileSync(SAVE, 'utf8');
    const d = JSON.parse(text);
    const ok = (x) => x === null || typeof x === 'string';
    if (!d || d.v !== 1 || !ok(d.game) || !ok(d.theme)) throw new Error('not a version 1 save');
    saved = { game: d.game, theme: d.theme };
    onDisk = text;
  } catch (e) {
    if (e.code === 'ENOENT') return;
    console.error('save file not usable, setting it aside as powerchess.json.bad: ' + e.message);
    try { fs.renameSync(SAVE, SAVE + '.bad'); } catch (e2) { console.error('could not set it aside: ' + e2.message); }
  }
}
function writeSave(next) {
  saved = next;
  const text = pack(next);
  if (text === onDisk) return;
  try {
    fs.mkdirSync(path.dirname(SAVE), { recursive: true });
    // temp file, then rename: a crash or power cut leaves the old file or the new one, never half of one
    fs.writeFileSync(SAVE + '.tmp', text, { flush: true });
    fs.renameSync(SAVE + '.tmp', SAVE);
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
    title: 'Power Chess',
    width: 1280,
    height: 860,
    minWidth: 360,
    minHeight: 600,
    backgroundColor: '#140a0d',
    // Windows and macOS take the icon from the program file; a Linux program file has none.
    ...(process.platform === 'linux' && { icon: path.join(__dirname, 'app', 'icon.png') }),
    ...(BIG_SCREEN && { fullscreen: true }), // left out otherwise: an explicit false disables macOS's fullscreen button
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false, // on Windows and Linux it would download dictionaries
      devTools: !app.isPackaged,
    },
  });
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

  win.loadFile(PAGE, { query: { shell: 'desktop' } });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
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
    ipcMain.on('save:read', (e) => { e.returnValue = saved; });
    ipcMain.on('save:write', (e, next) => { writeSave(next); e.returnValue = null; });
    buildMenu();
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
