// Smoke test for the desktop shell, through Playwright's Electron driver.
// Runs against `electron .` (after copying the page fresh), then against the packaged app if dist/ has one for this OS.
// Run: npm test   (exits non-zero on any failure)
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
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
    darwin: 'mac-universal/Super Chess.app/Contents/MacOS/Super Chess',
    win32: 'win-unpacked/Super Chess.exe',
    linux: 'linux-unpacked/powerchess',
  }[process.platform]);
  return fs.existsSync(exe) ? exe : null;
}

// Launches the app with its own userData folder, without Steam unless target.env says otherwise, and without the opening
// titles (--no-intro) unless target.intro. Collects console errors and page errors in `errors`.
async function launch(target, userData, errors) {
  const intro = target.intro ? [] : ['--no-intro'];
  const opts = target.packaged
    ? { executablePath: target.exe, args: intro }
    : { executablePath: require('electron'), args: [...(target.args || []), ...intro, target.dir || __dirname] };
  opts.env = Object.assign({}, process.env, { POWERCHESS_USER_DATA: userData, POWERCHESS_STEAM: 'off' }, target.env);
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
const saveFile = (dir, player) => path.join(dir, 'saves', player || '', 'powerchess.json');
function readSaveFile(dir, player) { try { return JSON.parse(fs.readFileSync(saveFile(dir, player), 'utf8')); } catch (e) { return null; } }
function writeSaveFile(dir, data, player) {
  fs.mkdirSync(path.dirname(saveFile(dir, player)), { recursive: true });
  fs.writeFileSync(saveFile(dir, player), typeof data === 'string' ? data : JSON.stringify(data));
}
const stored = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
// Waits until the save file holds the page's game.
async function fileFollows(page, dir, player) {
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    const game = await stored(page), file = readSaveFile(dir, player);
    if (file && file.v === 2 && file.game === game) return true;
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

/* ---------- controller ---------- */
// Runs code in the preload's own world (Electron gives it number 999), where preload.js looks for controllers.
const inPreload = (app, code) => app.evaluate(({ BrowserWindow }, code) =>
  BrowserWindow.getAllWindows()[0].webContents.executeJavaScriptInIsolatedWorld(999, [{ code }]), code);
const connectPad = (app) => inPreload(app, `
  window.pad = { mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  window.frames3 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
  navigator.getGamepads = () => [window.pad];
  dispatchEvent(new Event('gamepadconnected'));`);
const PAD = { select: 0, back: 1, previous: 4, next: 5, menu: 9, up: 12, down: 13, left: 14, right: 15 };
// Presses a button for three frames and lets go for three.
const tap = (app, name) => inPreload(app, `(async () => { const b = pad.buttons[${PAD[name]}]; b.pressed = true; await frames3(); b.pressed = false; await frames3(); })()`);
const push = (app, axis, value) => inPreload(app, `pad.axes[${axis}] = ${value}`);
const focused = (page) => page.evaluate(() => document.activeElement.id);
// Waits for a condition on the page; key presses take a moment to arrive.
async function soon(page, fn, arg) { try { await page.waitForFunction(fn, arg, { timeout: 3000 }); return true; } catch (e) { return false; } }
const focusOn = (page, id) => soon(page, (x) => document.activeElement.id === x, id);

async function suite(target) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess-desktop-'));
  const errors = [];
  let app, page;
  try {
    await step(target.name + ': window and board', async () => {
      ({ app, page } = await launch(target, userData, errors));
      check('window title is Super Chess', (await page.title()) === 'Super Chess', await page.title());
      const winTitle = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle());
      check('BrowserWindow title is Super Chess', winTitle === 'Super Chess', winTitle);
      check('page loaded from file:// with shell=desktop, and intro=off from --no-intro', /^file:\/\/.*\/app\/index\.html\?shell=desktop&intro=off$/.test(page.url()), page.url());
      check('board renders (#sq-e2)', await page.isVisible('#sq-e2'));
      // STEAM.md's Steam Cloud paths name this folder
      if (target.packaged) {
        const name = await app.evaluate(({ app }) => app.getName());
        check('the program is called "Super Chess"', name === 'Super Chess', name);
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

    await step(target.name + ': the page reads only its own files', async () => {
      // a file outside the app: the system's hosts file, one in userData, and the app folder's neighbour
      const outside = [
        pathToFileURL(process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts') : '/etc/hosts').href,
        pathToFileURL(path.join(userData, 'secret.txt')).href,
        new URL('../package.json', page.url()).href,
        new URL('../app-other/x.txt', page.url()).href,
      ];
      fs.writeFileSync(path.join(userData, 'secret.txt'), 'secret');
      for (const url of outside) {
        const got = await page.evaluate((u) => fetch(u).then((r) => r.text()).then((t) => 'read ' + t.length + ' chars', (e) => 'refused'), url);
        const seen = (await app.evaluate(() => globalThis.__requests)).filter((r) => r.url === url);
        check('reading ' + url.replace(/^.*\//, '…/') + ' is refused by the app', got === 'refused' && seen.length >= 1 && seen.every((r) => r.error === 'net::ERR_BLOCKED_BY_CLIENT'), { got, seen });
      }
      const own = await page.evaluate(() => fetch('fonts/fonts.css').then((r) => r.text()).then((t) => t.length, () => -1));
      check('its own files still load (fonts/fonts.css)', own > 0, own);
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

    await step(target.name + ': solved puzzles follow the player', async () => {
      const PZ = 'powerchess.puzzles', solved = (ids) => JSON.stringify({ v: 1, solved: ids, mine: [] });
      const puzzles = () => page.evaluate((k) => localStorage.getItem(k), PZ);
      const progress = async () => {
        await page.click('#btn-mode');
        await page.click('#mo-puzzle');
        const t = await page.textContent('#pz-progress');
        await page.keyboard.press('Escape');
        return t;
      };
      await app.close();
      app = null;
      writeSaveFile(dir, { v: 2, game: twoPlayers('c2c4'), theme: null, puzzles: solved(['w1-01', 'w2-03']) });
      await open();
      check('the file\'s solved puzzles are in localStorage', (await puzzles()) === solved(['w1-01', 'w2-03']), await puzzles());
      const listed = await progress();
      check('the puzzle list counts them', listed === '2 of 30 solved', listed);
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [PZ, solved(['w1-01', 'w2-03', 'h-01'])]);
      const end = Date.now() + 3000;
      while (Date.now() < end && (readSaveFile(dir) || {}).puzzles !== solved(['w1-01', 'w2-03', 'h-01'])) await page.waitForTimeout(50);
      check('a newly solved puzzle goes into the file', (readSaveFile(dir) || {}).puzzles === solved(['w1-01', 'w2-03', 'h-01']), readSaveFile(dir));
      // a version 1 file (from before puzzles) says nothing about them: this computer keeps its own
      await app.close();
      app = null;
      writeSaveFile(dir, { v: 1, game: twoPlayers('c2c4', 'e7e5'), theme: null });
      await open();
      check('a version 1 file brings back its game', /black pawn/.test(await label(page, 'e5')), await label(page, 'e5'));
      check('and keeps the solved puzzles', (await puzzles()) === solved(['w1-01', 'w2-03', 'h-01']), await puzzles());
      check('the file becomes version 2 with them', await fileFollows(page, dir) && readSaveFile(dir).puzzles === solved(['w1-01', 'w2-03', 'h-01']), readSaveFile(dir));
    });

    await step(target.name + ': no console or page errors with save files', async () => {
      check('no errors', errors.length === 0, errors);
    });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Plays, uses the menu and quits with nothing but a controller.
async function controllerSuite(target) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess-pad-'));
  const errors = [];
  let app, page;
  try {
    await step(target.name + ': a controller plays a move', async () => {
      ({ app, page } = await launch(target, dir, errors));
      await connectPad(app);
      await tap(app, 'down');
      check('the first press shows where the player is: e2', await focusOn(page, 'sq-e2'), await focused(page));
      check('with a visible focus ring', await page.evaluate(() => document.activeElement.matches(':focus-visible')));
      await tap(app, 'select');
      check('select picks up the pawn', await soon(page, () => /selected/.test(document.getElementById('sq-e2').getAttribute('aria-label'))));
      await tap(app, 'up'); await tap(app, 'up');
      check('up twice: e4', await focusOn(page, 'sq-e4'), await focused(page));
      await tap(app, 'select');
      check('select plays e4, and the bot answers', await waitHist(page, 3, 8000) && /white pawn/.test(await label(page, 'e4')), await label(page, 'e4'));
      await soon(page, () => document.getElementById('st-msg').textContent === 'Your move');
    });

    await step(target.name + ': sticks and shoulder buttons', async () => {
      check('still on e4', await focusOn(page, 'sq-e4'), await focused(page));
      await push(app, 0, -0.45);
      await page.waitForTimeout(150);
      check('a slight push of the stick does nothing', (await focused(page)) === 'sq-e4', await focused(page));
      await push(app, 0, -1);
      check('a full push left: d4', await focusOn(page, 'sq-d4'), await focused(page));
      check('held, it goes on to a4 and stays there', await focusOn(page, 'sq-a4'), await focused(page));
      await push(app, 0, 0);
      await tap(app, 'next');
      check('right shoulder leaves the board', await soon(page, () => !document.activeElement.closest('#hit') && document.activeElement !== document.body), await focused(page));
      await tap(app, 'previous');
      check('left shoulder comes back to a4', await focusOn(page, 'sq-a4'), await focused(page));
      await push(app, 3, 1);
      check('right stick scrolls down to the rules', await soon(page, () => document.scrollingElement.scrollTop > 300));
      await push(app, 3, -1);
      check('and back up', await soon(page, () => document.scrollingElement.scrollTop === 0));
      await push(app, 3, 0);
    });

    await step(target.name + ': the menu and quitting', async () => {
      await tap(app, 'menu');
      check('menu opens the mode dialog on "Play the bot"', await focusOn(page, 'mo-bot'), await focused(page));
      await tap(app, 'right');
      check('a direction steps to the next choice', await focusOn(page, 'mo-local'), await focused(page));
      await tap(app, 'select');
      check('select opens the two-player settings', await soon(page, () => !document.getElementById('pane-local').hidden));
      // past the other choices (Online, Story, Puzzles), "Flip board each turn" and the game options, one control at a time
      const passed = [];
      for (let i = 0; i < 14 && (await focused(page)) !== 'start-local'; i++) {
        const was = await focused(page);
        await tap(app, 'down');
        await soon(page, (x) => document.activeElement.id !== x, was);
        passed.push(await focused(page));
      }
      check('down to "Start game", by way of the game options', await focusOn(page, 'start-local') &&
        ['mo-puzzle', 'opt-flip', 'opt-surge', 'opt-draft'].every((id) => passed.includes(id)), passed);
      await tap(app, 'select');
      check('it asks before dropping the game', await soon(page, () => !document.getElementById('dlg-confirm').hidden));
      await tap(app, 'back');
      check('back keeps the game', await soon(page, () => document.getElementById('dlg-confirm').hidden) && (await histLen(page)) === 3);
      if (await page.evaluate(() => document.getElementById('dlg-mode').hidden)) await tap(app, 'menu');
      await page.focus('#dm-close');
      await tap(app, 'up');
      check('up from the top wraps to "Quit Super Chess"', await focusOn(page, 'dm-quit'), await focused(page));
      const closed = app.waitForEvent('close', { timeout: 5000 }).then(() => true, () => false);
      tap(app, 'select').catch(() => {}); // the app may be gone before it answers
      const quit = await closed;
      check('it quits the app', quit);
      if (quit) app = null;
      const f = readSaveFile(dir);
      check('with the game saved', !!f && JSON.parse(f.game).history.length === 3, f);
    });

    await step(target.name + ': no console or page errors with a controller', async () => {
      check('no errors', errors.length === 0, errors);
    });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ---------- Steam Deck ---------- */
// What Deck Verified asks of the screen (STEAM.md, section 8) at the Deck's 1280x800, which main.js fills and zooms 1.25:
// text at least 9 pixels tall (12 advised), the game on screen, and no key or mouse named to someone holding a controller.
const DECK_ZOOM = 1.25;
const NOT_A_CONTROLLER = /\b(Esc|Escape|Enter|Shift|Ctrl|Alt|Tab|[Ss]pace ?bar|[Aa]rrow keys?|[Kk]eyboard|[Cc]lick(s|ed|ing)?|[Dd]rag(s|ged|ging)?|[Mm]ouse)\b/;
// The text a player can see: its smallest size and smallest capital letter in CSS pixels, and any words naming a key or a mouse.
const pageText = (page) => page.evaluate((words) => {
  words = new RegExp(words);
  const shown = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (e.hidden || s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false;
      if (s.clip !== 'auto' || /inset\(50%/.test(s.clipPath)) return false; // for screen readers only
    }
    return el.getClientRects().length > 0;
  };
  const ctx = document.createElement('canvas').getContext('2d'), capRatio = {};
  const capOf = (s) => {
    const font = s.fontWeight + ' 100px ' + s.fontFamily;
    if (!(font in capRatio)) { ctx.font = font; capRatio[font] = ctx.measureText('H').actualBoundingBoxAscent / 100; }
    return parseFloat(s.fontSize) * capRatio[font];
  };
  const out = { size: Infinity, capital: Infinity, smallest: '', named: [] };
  const add = (text, s) => {
    if (parseFloat(s.fontSize) < out.size) { out.size = parseFloat(s.fontSize); out.smallest = text; }
    out.capital = Math.min(out.capital, capOf(s));
    if (words.test(text)) out.named.push(text);
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const el = n.parentElement, text = n.textContent.trim();
    if (text && !/^(SCRIPT|STYLE)$/.test(el.tagName) && shown(el)) add(text, getComputedStyle(el));
  }
  for (const el of document.body.querySelectorAll('*')) for (const p of ['::before', '::after']) {
    const s = getComputedStyle(el, p), m = /^"(.+)"$/.exec(s.content);
    if (m && m[1].trim() && s.display !== 'none' && shown(el)) add(m[1], s);
  }
  return out;
}, NOT_A_CONTROLLER.source);

async function deckSuite(target) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess-deck-'));
  const errors = [];
  let app, page;
  try {
    await step(target.name + ': the Steam Deck\'s screen', async () => {
      writeSaveFile(dir, { v: 1, game: twoPlayers('e2e3', 'd7d5'), theme: null }); // the e3 pawn has a Charge
      ({ app, page } = await launch(target, dir, errors));
      await app.evaluate(({ BrowserWindow }, zoom) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setContentSize(1280, 800);
        win.webContents.setZoomFactor(zoom);
      }, DECK_ZOOM);
      check('the page gets 1024 by 640', await soon(page, () => innerWidth === 1024 && innerHeight === 640), await page.evaluate(() => [innerWidth, innerHeight]));
      await page.evaluate(() => document.fonts.ready);
      const text = await pageText(page);
      check('the smallest text is at least 12 Deck pixels', text.size * DECK_ZOOM >= 12, text);
      check('its capital letters at least 9', text.capital * DECK_ZOOM >= 9, text);
      check('no key or mouse is named', text.named.length === 0, text.named);
      const outside = await page.evaluate(() => {
        const out = [], width = document.documentElement.scrollWidth;
        if (width > innerWidth) out.push('the page is ' + width + ' wide');
        for (const id of ['frame', 'status', 'powers', 'btn-resign']) {
          const r = document.getElementById(id).getBoundingClientRect();
          if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) out.push(id + ': ' + [r.left, r.top, r.right, r.bottom].map(Math.round));
        }
        return out;
      });
      check('the board, the status, the powers and the top bar are on screen', outside.length === 0, outside);
      await page.click('#sq-e3');
      await page.click('#btn-use');
      check('aiming a Charge', await soon(page, () => !document.getElementById('btn-cancel').hidden));
      const aiming = await pageText(page);
      check('aiming names no key or mouse either', aiming.named.length === 0, aiming.named);
      check('no console or page errors', errors.length === 0, errors);
    });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ---------- opening titles ---------- */
// Launched without --no-intro, the first start goes into the tutorial, which opens like a film (SPEC §3): a controller goes
// through it with one button. Every start after that opens on the page's opening titles, which any controller button ends; the
// next press shows where on the board the player is, and a reload goes straight to the board.
async function introSuite(target) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess-intro-'));
  const errors = [];
  let app, page;
  try {
    await step(target.name + ': the first start is the tutorial', async () => {
      ({ app, page } = await launch(Object.assign({}, target, { intro: true }), dir, errors));
      check('no titles before it', !(await page.evaluate(() => document.documentElement.hasAttribute('data-intro'))) && await page.isVisible('#story'));
      await connectPad(app);
      await soon(page, () => !document.querySelector('.film .fl-card'));
      await tap(app, 'down');
      check('a controller\'s first press goes to Next', await focusOn(page, 'sy-next'), await focused(page));
      const text = await pageText(page);
      check('no key or mouse is named', text.named.length === 0, text.named);
      const line = () => page.textContent('#sy-say'), first = await line();
      for (let n = 0; n < 8 && (await line()) === first; n++) await tap(app, 'select');
      check('and the select button goes on from there', (await line()) !== first, await line());
      await page.reload();
      await page.waitForSelector('#sq-e2');
      check('a reload plays no titles, and goes on with the tutorial', !(await page.evaluate(() => document.documentElement.hasAttribute('data-intro'))) && await page.isVisible('#story'));
      await page.click('#sy-skip');
      check('Skip leads to the board', !(await page.isVisible('#story')) && await page.isVisible('#btn-mode'));
      await app.close();
      app = null;
    });

    await step(target.name + ': the opening titles at the next launch', async () => {
      ({ app, page } = await launch(Object.assign({}, target, { intro: true }), dir, errors));
      check('page loaded with shell=desktop, without intro=off', /\/app\/index\.html\?shell=desktop$/.test(page.url()), page.url());
      check('the titles open on the studio, with Skip focused', await soon(page, () => document.documentElement.hasAttribute('data-intro') &&
        !!document.querySelector('#intro .it-slide.on .it-tts')) && await focusOn(page, 'intro-skip'), await focused(page));
      check('the acknowledgements name the desktop version', await page.evaluate(() => !document.getElementById('intro-desktop').hidden));
      const text = await pageText(page);
      check('they name no key or mouse', text.named.length === 0, text.named);
      await connectPad(app);
      await tap(app, 'down');
      check('a controller button ends them', await soon(page, () => !document.documentElement.hasAttribute('data-intro')));
      await tap(app, 'down');
      check('they lead to the board; the next press shows where the player is on it', !(await page.isVisible('#story')) && await soon(page, () => /^sq-/.test(document.activeElement.id)), await focused(page));
      await page.reload();
      await page.waitForSelector('#sq-e2');
      check('a reload plays no titles', !(await page.evaluate(() => document.documentElement.hasAttribute('data-intro'))) && await page.isVisible('#btn-mode'));
      check('no console or page errors', errors.length === 0, errors);
    });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// The real Steam library loads, though Steam itself may not be there.
async function libraryLoads(target) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess-steam-'));
  let app;
  try {
    await step(target.name + ': the Steam library loads, and the game starts without Steam', async () => {
      ({ app } = await launch(Object.assign({}, target, { env: { POWERCHESS_STEAM: '' } }), dir, []));
      // load it again the way steam/client.js does: from the app's own folder
      const why = await app.evaluate(({ app }) => {
        try { process.mainModule.require('module').createRequire(app.getAppPath() + '/main.js')('@pipelab/steamworks.js'); return ''; } catch (e) { return e.message; }
      });
      check('no load error', why === '', why);
    });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Two Steam accounts on one computer, with steam/fake.js in Steam's place.
async function steamSuite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess-steam-')), log = path.join(dir, 'steam.log');
  const ADA = '76561190000000001', BOB = '76561190000000002', CY = '76561190000000003', errors = [];
  let app, page;
  const open = async (player, has = []) => {
    if (app) await app.close();
    fs.writeFileSync(log, '');
    const target = { args: ['-r', path.join(__dirname, 'steam/fake.js')], env: { POWERCHESS_STEAM: '', FAKE_STEAM_ID: player, FAKE_STEAM_HAS: has.join(','), FAKE_STEAM_LOG: log } };
    ({ app, page } = await launch(target, dir, errors));
  };
  const told = () => fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const got = () => told().filter((x) => x[0] === 'achievement').map((x) => x[1]).sort();
  const want = ['WIN_BOT', 'WIN_HARD', 'WIN_MEDIUM'];
  // White mates with Rd8 against the Hard bot. The game began 40 plies earlier, so nobody can say that no power was used.
  const rows = ['......k.', 'p....ppp', '........', '........', '........', '........', '.....PPP', '...R..K.'];
  const s = Object.assign(E.newGame(), { b: rows.slice().reverse().join(''), cs: '', ply: 40, pw: { w: 3, b: 2 } });
  const settings = { diff: 'hard', sideChoice: 'w', human: 'w' };
  const mateInOne = { v: 1, game: JSON.stringify({ v: 2, mode: 'bot', settings, history: [E.encode(s)], online: null }), theme: null };
  try {
    await step('with Steam: beating the Hard bot', async () => {
      writeSaveFile(dir, mateInOne, ADA);
      await open(ADA);
      check('her own save is on the board', /white rook/.test(await label(page, 'd1')), await label(page, 'd1'));
      const shown = [['presence', 'level', 'Hard'], ['presence', 'steam_display', '#Bot']];
      check('friends see the bot she plays', JSON.stringify(told().filter((x) => x[0] === 'presence')) === JSON.stringify(shown), told());
      check('no overlay switches for a game Steam did not start', !(await app.evaluate(({ app }) => app.commandLine.hasSwitch('in-process-gpu'))));
      check('no achievement yet', got().length === 0, got());
      await page.click('#sq-d1'); await page.click('#sq-d8');
      const end = Date.now() + 3000;
      while (got().length < want.length && Date.now() < end) await page.waitForTimeout(50);
      check('mate earns ' + want.join(', '), JSON.stringify(got()) === JSON.stringify(want), got());
      await page.click('#btn-theme'); // another save of the same game
      await fileFollows(page, dir, ADA);
      await page.waitForTimeout(700);
      check('each only once, and the presence too', got().length === want.length && told().filter((x) => x[0] === 'presence').length === shown.length, told());
    });

    await step('with Steam: another account on the same computer', async () => {
      const ada = fs.readFileSync(saveFile(dir, ADA), 'utf8');
      await page.evaluate(() => localStorage.setItem('powerchess.story', '1')); // she has had the tutorial
      await open(BOB);
      check('Bob is new here: his first start may go into the tutorial', (await page.evaluate(() => localStorage.getItem('powerchess.story'))) === null);
      check('Bob starts a new game, not Ada\'s', (await histLen(page)) === 0 && /white pawn/.test(await label(page, 'e2')) && /black king/.test(await label(page, 'e8')), await label(page, 'e8'));
      check('and has the default theme', (await page.getAttribute('html', 'data-scheme')) === null);
      await page.click('#sq-e2'); await page.click('#sq-e4');
      check('his game goes into his own file', await waitHist(page, 3, 8000) && await fileFollows(page, dir, BOB), readSaveFile(dir, BOB));
      check('Ada\'s file is untouched', fs.readFileSync(saveFile(dir, ADA), 'utf8') === ada);
      await open(ADA, want);
      check('Ada finds her finished game again', /white rook/.test(await label(page, 'd8')), await label(page, 'd8'));
      check('and what she has is not unlocked again', got().length === 0, got());
    });

    await step('with Steam: the same win after a hint earns nothing', async () => {
      writeSaveFile(dir, mateInOne, CY);
      await open(CY);
      const msg = () => page.textContent('#st-msg');
      await page.click('#btn-hint');
      check('Hint picks the rook', await soon(page, () => document.getElementById('st-msg').textContent === 'Try the rook on d1'), await msg());
      await page.click('#btn-hint');
      check('Solve shows the mate', await soon(page, () => document.getElementById('st-msg').textContent === 'Play Rd8#'), await msg());
      await page.click('#sq-d8');
      check('playing it wins', await soon(page, () => /^Checkmate — you win/.test(document.getElementById('st-msg').textContent)), await msg());
      check('the save file says a hint was used', await fileFollows(page, dir, CY) && JSON.parse(readSaveFile(dir, CY).game).hinted === true, readSaveFile(dir, CY));
      await page.waitForTimeout(1000);
      check('Steam unlocks nothing', got().length === 0, got());
    });

    await step('with Steam: no console or page errors', async () => {
      check('no errors', errors.length === 0, errors);
    });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// The app installed in a folder whose name needs escaping in a file URL ([ ] ~ %, as in "Games [SSD]"): its page, fonts
// and saves still work, and other files stay out of reach.
async function oddFolderSuite() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess-path-'));
  const dir = path.join(root, 'Games [SSD] ~50%', 'desktop');
  const userData = path.join(root, 'data');
  for (const f of ['main.js', 'preload.js', 'package.json', 'steam', 'app']) fs.cpSync(path.join(__dirname, f), path.join(dir, f), { recursive: true });
  const errors = [];
  let app, page;
  try {
    await step('folder "Games [SSD] ~50%": the page, its fonts and a save', async () => {
      ({ app, page } = await launch({ dir }, userData, errors));
      check('page loaded with shell=desktop', page.url().endsWith('/app/index.html?shell=desktop&intro=off') && await page.isVisible('#sq-e2'), page.url());
      const fonts = await page.evaluate((f) => Promise.all(f.map(async (x) => (await document.fonts.load(x)).length > 0)), FONTS);
      check('bundled fonts load', fonts.every(Boolean), fonts);
      await page.click('#sq-e2');
      await page.click('#sq-e4');
      check('e2-e4 played and saved to the file', await waitHist(page, 2) && await fileFollows(page, userData), readSaveFile(userData));
      const hosts = await page.evaluate(() => fetch('file:///etc/hosts').then(() => 'read', () => 'refused'));
      check('/etc/hosts is still refused', hosts === 'refused', hosts);
      check('no console or page errors', errors.length === 0, errors);
    });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}

(async () => {
  console.log('# copying the page');
  try { execFileSync(process.execPath, [path.join(__dirname, 'scripts/copy-page.js')], { stdio: 'inherit' }); }
  catch (e) { process.exit(1); } // copy-page printed why
  const targets = [{ name: 'electron .', packaged: false }];
  const exe = packagedApp();
  if (exe) targets.push({ name: 'packaged', packaged: true, exe });
  for (const t of targets) { await suite(t); await saveSuite(t); await controllerSuite(t); await deckSuite(t); await introSuite(t); await libraryLoads(t); }
  await oddFolderSuite();
  await steamSuite();
  if (exe) console.log('\npackaged app: ' + path.relative(__dirname, exe));
  else console.log('\n# packaged: skipped (no app under dist/; run `npm run dist`)');
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
