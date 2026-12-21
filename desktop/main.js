// Power Chess desktop shell: one window around the built single-file page (app/index.html).
// Offline modes only: the page runs over file:// with ?shell=desktop, so it shows no online play.
'use strict';
const { app, BrowserWindow, Menu, session, shell } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

// Tests point userData at a temp folder. Set before the single-instance lock, which lives in userData.
if (process.env.POWERCHESS_USER_DATA) app.setPath('userData', process.env.POWERCHESS_USER_DATA);

const PAGE = path.join(__dirname, 'app', 'index.html');
const PAGE_URL = pathToFileURL(PAGE).href; // no query or hash
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const isMac = process.platform === 'darwin';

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
  if (!u) return false;
  if (['file:', 'blob:', 'data:', 'devtools:'].includes(u.protocol)) return true;
  return u.protocol === 'https:' && FONT_HOSTS.has(u.hostname);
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
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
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
    buildMenu();
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
