// Smoke test for the desktop shell, through Playwright's Electron driver.
// Runs against `electron .` (after copying the page fresh), then against the packaged app if dist/ has one for this OS.
// Run: npm test   (exits non-zero on any failure)
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
// Reuse the root's Playwright (pinned in ../package.json) instead of installing a second copy.
const { _electron } = require(path.resolve(__dirname, '../node_modules/playwright'));
const E = require('../engine.js')();

const KEY = 'powerchess.v1';
const HINT = 'Not in the desktop version yet.';
const UNAVAIL = "Online play isn't in the desktop version yet.";
const BLOCKED_HOSTS = ['example.org', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const FONTS = ['400 17px "Alegreya Sans"', '500 17px "Alegreya Sans"', '700 17px "Alegreya Sans"', '700 17px Cinzel'];

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
async function step(name, fn) {
  console.log('\n# ' + name);
  try { await fn(); } catch (e) { failures++; console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

// The build `npm run dist` makes on this OS.
function packagedApp() {
  const exe = path.join(__dirname, 'dist', {
    darwin: 'mac-universal/Power Chess.app/Contents/MacOS/Power Chess',
    win32: 'win-unpacked/Power Chess.exe',
    linux: 'linux-unpacked/powerchess',
  }[process.platform]);
  return fs.existsSync(exe) ? exe : null;
}

// Launches the app with its own userData folder. Collects console errors and page errors in `errors`.
async function launch(target, userData, errors) {
  const opts = target.packaged
    ? { executablePath: target.exe, args: [] }
    : { executablePath: require('electron'), args: [__dirname] };
  opts.env = Object.assign({}, process.env, { POWERCHESS_USER_DATA: userData });
  const app = await _electron.launch(opts);
  // Record external opens instead of starting the system browser.
  await app.evaluate(({ shell }) => {
    globalThis.__opened = [];
    shell.openExternal = async (url) => { globalThis.__opened.push(url); };
  });
  const page = await app.firstWindow();
  // Every request from here on, finished or refused.
  await app.evaluate(({ session }) => {
    globalThis.__requests = [];
    const log = (d) => { globalThis.__requests.push({ url: d.url, error: d.error || '' }); };
    session.defaultSession.webRequest.onCompleted(log);
    session.defaultSession.webRequest.onErrorOccurred(log);
  });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (BLOCKED_HOSTS.some((h) => t.includes(h)) || /ERR_BLOCKED_BY_CLIENT/.test(t)) return; // our own blocked fetches
    errors.push('console: ' + t);
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.waitForSelector('#sq-e2');
  return { app, page };
}
async function readSave(page) { return page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, KEY); }
async function histLen(page) { const d = await readSave(page); return d && d.history ? d.history.length : 0; }
async function waitHist(page, n, timeout) {
  const end = Date.now() + (timeout || 4000);
  while (Date.now() < end) { if ((await histLen(page)) >= n) return true; await page.waitForTimeout(50); }
  return false;
}
const label = (page, sq) => page.getAttribute('#sq-' + sq, 'aria-label');

/* ---------- save file ---------- */
const saveFile = (dir) => path.join(dir, 'saves', 'powerchess.json');
function readSaveFile(dir) { try { return JSON.parse(fs.readFileSync(saveFile(dir), 'utf8')); } catch (e) { return null; } }
function writeSaveFile(dir, data) {
  fs.mkdirSync(path.dirname(saveFile(dir)), { recursive: true });
  fs.writeFileSync(saveFile(dir), typeof data === 'string' ? data : JSON.stringify(data));
}
const stored = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
// Waits until the save file holds the page's game.
async function fileFollows(page, dir) {
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    const game = await stored(page), file = readSaveFile(dir);
    if (file && file.v === 1 && file.game === game) return true;
    await page.waitForTimeout(50);
  }
  return false;
}
// A two-player game after these moves, as the page stores it.
function twoPlayers(...moves) {
  const states = [E.newGame()];
  for (const m of moves) {
    const s = states[states.length - 1];
    states.push(E.apply(s, E.actionsFrom(s, E.sq(m.slice(0, 2))).find((a) => a.t === 'move' && a.to === E.sq(m.slice(2)))));
  }
  return JSON.stringify({ v: 2, mode: 'local', settings: {}, history: states.map((s) => E.encode(s)), online: null });
}

async function suite(target) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess-desktop-'));
  const errors = [];
  let app, page;
  try {
    await step(target.name + ': window and board', async () => {
      ({ app, page } = await launch(target, userData, errors));
      check('window title is Power Chess', (await page.title()) === 'Power Chess', await page.title());
      const winTitle = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle());
      check('BrowserWindow title is Power Chess', winTitle === 'Power Chess', winTitle);
      check('page loaded from file:// with shell=desktop', /^file:\/\/.*\/app\/index\.html\?shell=desktop$/.test(page.url()), page.url());
      check('board renders (#sq-e2)', await page.isVisible('#sq-e2'));
      // STEAM.md's Steam Cloud paths name this folder
      if (target.packaged) {
        const name = await app.evaluate(({ app }) => app.getName());
        check('its data folder is called "Power Chess"', name === 'Power Chess', name);
      }
    });

    await step(target.name + ': bundled fonts, nothing from the network', async () => {
      await page.reload();
      await page.waitForSelector('#sq-e2');
      await page.waitForFunction(() => document.fonts.size > 0);
      const loaded = await page.evaluate((fonts) => Promise.all(fonts.map(async (f) => {
        const faces = await document.fonts.load(f);
        return faces.length > 0 && faces.every((x) => x.status === 'loaded');
      })), FONTS);
      check('Alegreya Sans 400, 500, 700 and Cinzel 700 load', loaded.every(Boolean), loaded);
      const urls = (await app.evaluate(() => globalThis.__requests)).map((r) => r.url);
      check('they come from app/fonts/', urls.some((u) => u.endsWith('/app/fonts/fonts.css')) &&
        urls.filter((u) => /\/app\/fonts\/[\w-]+\.woff2$/.test(u)).length >= FONTS.length, urls);
      const outside = urls.filter((u) => !/^(file|blob|data):/.test(u));
      check('every request is local', outside.length === 0, outside);
    });

    await step(target.name + ': e2-e4 by clicks, Medium bot replies', async () => {
      check('mode is Medium bot', (await page.textContent('#mode-label')) === 'Medium bot', await page.textContent('#mode-label'));
      await page.click('#sq-e2');
      await page.click('#sq-e4');
      check('e4 played', await waitHist(page, 2) && /white pawn/.test(await label(page, 'e4')), await label(page, 'e4'));
      check('bot replied', await waitHist(page, 3, 8000), await histLen(page));
      await page.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 4000 });
      check('status back to Your move', (await page.textContent('#st-msg')) === 'Your move');
      check('saves/powerchess.json holds the game', await fileFollows(page, userData), readSaveFile(userData));
    });

    await step(target.name + ': online shown as unavailable (desktop wording)', async () => {
      await page.click('#btn-mode');
      await page.waitForSelector('#dlg-mode:not([hidden])');
      const hint = (await page.textContent('#online-hint')).trim();
      check('online hint reads "' + HINT + '"', hint === HINT, hint);
      await page.click('#mo-online');
      const shown = await page.isVisible('#on-unavail');
      const note = (await page.textContent('#on-unavail')).trim();
      check('online pane note reads "' + UNAVAIL + '"', shown && note === UNAVAIL, { shown, note });
      await page.click('#dm-close');
      await page.waitForSelector('#dlg-mode', { state: 'hidden' });
      check('closing the dialog keeps the game', (await histLen(page)) === 3, await histLen(page));
    });

    await step(target.name + ': window.open opens no window', async () => {
      await page.evaluate(() => { window.open('https://example.com'); });
      await page.waitForTimeout(500);
      const count = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
      check('still one window', count === 1 && app.windows().length === 1, count);
      const opened = await app.evaluate(() => globalThis.__opened.slice());
      check('the https URL went to the system browser', opened.length === 1 && /^https:\/\/example\.com\/?$/.test(opened[0]), opened);
    });

    await step(target.name + ': navigation away is blocked', async () => {
      await page.evaluate(() => { location.href = 'https://example.com/'; });
      await page.waitForTimeout(800);
      check('page stays on file://', page.url().startsWith('file://') && /\/app\/index\.html/.test(page.url()), page.url());
      check('board still there', await page.isVisible('#sq-e2'));
      const opened = await app.evaluate(() => globalThis.__opened.slice());
      check('the navigation target went to the system browser', opened.length === 2 && /^https:\/\/example\.com\/?$/.test(opened[1]), opened);
    });

    await step(target.name + ': the network is blocked', async () => {
      for (const host of BLOCKED_HOSTS) {
        const url = 'https://' + host + '/';
        await page.evaluate((u) => fetch(u, { mode: 'no-cors', cache: 'no-store' }).catch(() => {}), url);
        const seen = (await app.evaluate(() => globalThis.__requests)).filter((r) => r.url === url);
        check('a request to ' + host + ' is refused by the app', seen.length === 1 && seen[0].error === 'net::ERR_BLOCKED_BY_CLIENT', seen);
      }
    });

    await step(target.name + ': renderer is sandboxed', async () => {
      const r = await page.evaluate(() => ({ require: typeof require, process: typeof process, module: typeof module }));
      check('no require, process or module in the page', r.require === 'undefined' && r.process === 'undefined' && r.module === 'undefined', r);
    });

    await step(target.name + ': saved game survives a relaunch', async () => {
      const before = await readSave(page);
      await app.close();
      app = null;
      ({ app, page } = await launch(target, userData, errors));
      const after = await readSave(page);
      check('same saved history after relaunch', !!after && JSON.stringify(after.history) === JSON.stringify(before.history) && after.history.length === 3,
        after && after.history && after.history.length);
      check('board shows e4 after relaunch', /white pawn/.test(await label(page, 'e4')) && !/pawn/.test(await label(page, 'e2')), await label(page, 'e4'));
    });

    await step(target.name + ': no console or page errors', async () => {
      check('no errors', errors.length === 0, errors);
    });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
  }
}

// Steam Cloud's side: it puts saves/powerchess.json in place before launch and uploads it once the app has exited.
async function saveSuite(target) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess-saves-'));
  const errors = [];
  let app, page;
  const open = async () => { ({ app, page } = await launch(target, dir, errors)); };
  try {
    await step(target.name + ': a save file alone brings back the game and the theme', async () => {
      writeSaveFile(dir, { v: 1, game: twoPlayers('e2e4', 'e7e5'), theme: 'light' });
      await open();
      check('1.e4 e5 is on the board', /white pawn/.test(await label(page, 'e4')) && /black pawn/.test(await label(page, 'e5')), await label(page, 'e4'));
      check('the light theme is on', (await page.getAttribute('html', 'data-scheme')) === 'light');
    });

    await step(target.name + ': a move right before quitting is in the file', async () => {
      const closed = app.waitForEvent('close');
      // Move and quit in one go, so the twice-a-second check has no time to see the move.
      await app.evaluate(async ({ app, BrowserWindow }) => {
        await BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(
          "document.getElementById('sq-g1').click(); document.getElementById('sq-f3').click();");
        app.quit();
      }).catch(() => {}); // the app may be gone before it answers
      await closed;
      app = null;
      const f = readSaveFile(dir);
      check('2.Nf3 is saved, with the theme', !!f && JSON.parse(f.game).history.length === 4 && f.theme === 'light', f);
    });

    await step(target.name + ': the file wins over what this computer had', async () => {
      const synced = twoPlayers('d2d4');
      writeSaveFile(dir, { v: 1, game: synced, theme: null });
      await open();
      check('the synced 1.d4 is on the board', /white pawn/.test(await label(page, 'd4')) && /white pawn/.test(await label(page, 'e2')), await label(page, 'd4'));
      check('localStorage holds it too', (await stored(page)) === synced);
      check('no theme choice, as in the file', (await page.getAttribute('html', 'data-scheme')) === null);
    });

    if (process.platform !== 'win32') { // needs POSIX permissions
      await step(target.name + ': a folder it cannot write to does not stop the game', async () => {
        const saves = path.dirname(saveFile(dir)), before = readSaveFile(dir);
        fs.chmodSync(saves, 0o500);
        try {
          await page.click('#sq-d7'); await page.click('#sq-d5');
          await page.waitForTimeout(1200); // two rounds of the twice-a-second check
          check('1...d5 is on the board', /black pawn/.test(await label(page, 'd5')), await label(page, 'd5'));
          check('the file still holds the last good save', JSON.stringify(readSaveFile(dir)) === JSON.stringify(before), readSaveFile(dir));
        } finally { fs.chmodSync(saves, 0o700); }
        await page.click('#sq-g1'); await page.click('#sq-f3');
        check('the next move is saved again', await fileFollows(page, dir), readSaveFile(dir));
      });
    }

    await step(target.name + ': a damaged file is set aside and this computer keeps its game', async () => {
      const before = await stored(page), damaged = '{"v":1,"game":"';
      await app.close();
      app = null;
      writeSaveFile(dir, damaged);
      await open();
      check('the same game is on the board', (await stored(page)) === before && /white pawn/.test(await label(page, 'd4')), await label(page, 'd4'));
      check('the damaged file is kept as powerchess.json.bad', fs.readFileSync(saveFile(dir) + '.bad', 'utf8') === damaged);
      check('a good file takes its place', await fileFollows(page, dir), readSaveFile(dir));
    });

    await step(target.name + ': no console or page errors with save files', async () => {
      check('no errors', errors.length === 0, errors);
    });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

(async () => {
  console.log('# copying the page');
  try { execFileSync(process.execPath, [path.join(__dirname, 'scripts/copy-page.js')], { stdio: 'inherit' }); }
  catch (e) { process.exit(1); } // copy-page printed why
  const targets = [{ name: 'electron .', packaged: false }];
  const exe = packagedApp();
  if (exe) targets.push({ name: 'packaged', packaged: true, exe });
  for (const t of targets) { await suite(t); await saveSuite(t); }
  if (exe) console.log('\npackaged app: ' + path.relative(__dirname, exe));
  else console.log('\n# packaged: skipped (no app under dist/; run `npm run dist`)');
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
