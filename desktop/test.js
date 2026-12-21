// Smoke test for the desktop shell, through Playwright's Electron driver.
// Runs against `electron .` (after copying the page fresh), then against the packaged app if dist/ has one.
// Run: npm test   (exits non-zero on any failure)
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
// Reuse the root's Playwright (pinned in ../package.json) instead of installing a second copy.
const { _electron } = require(path.resolve(__dirname, '../node_modules/playwright'));

const KEY = 'powerchess.v1';
const HINT = 'Not in the desktop version yet.';
const UNAVAIL = "Online play isn't in the desktop version yet.";
const BLOCKED_HOST = 'example.org';

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
async function step(name, fn) {
  console.log('\n# ' + name);
  try { await fn(); } catch (e) { failures++; console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

function packagedApp() {
  const dist = path.join(__dirname, 'dist');
  if (!fs.existsSync(dist)) return null;
  for (const dir of fs.readdirSync(dist)) {
    const base = path.join(dist, dir);
    const candidates = process.platform === 'darwin' ? [path.join(base, 'Power Chess.app/Contents/MacOS/Power Chess')]
      : process.platform === 'win32' ? [path.join(base, 'Power Chess.exe')]
      : [path.join(base, 'power-chess-desktop'), path.join(base, 'Power Chess')];
    for (const c of candidates) if (fs.existsSync(c)) return c;
  }
  return null;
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
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.includes(BLOCKED_HOST) || /ERR_BLOCKED_BY_CLIENT/.test(t)) return; // our own blocked fetch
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
    });

    await step(target.name + ': e2-e4 by clicks, Medium bot replies', async () => {
      check('mode is Medium bot', (await page.textContent('#mode-label')) === 'Medium bot', await page.textContent('#mode-label'));
      await page.click('#sq-e2');
      await page.click('#sq-e4');
      check('e4 played', await waitHist(page, 2) && /white pawn/.test(await label(page, 'e4')), await label(page, 'e4'));
      check('bot replied', await waitHist(page, 3, 8000), await histLen(page));
      await page.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 4000 });
      check('status back to Your move', (await page.textContent('#st-msg')) === 'Your move');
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

    await step(target.name + ': network outside Google Fonts is blocked', async () => {
      const res = await page.evaluate(async (host) => {
        try { await fetch('https://' + host + '/', { mode: 'no-cors', cache: 'no-store' }); return 'loaded'; }
        catch (e) { return 'blocked'; }
      }, BLOCKED_HOST);
      check('fetch to ' + BLOCKED_HOST + ' is blocked', res === 'blocked', res);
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

(async () => {
  console.log('# copying the page');
  try { execFileSync(process.execPath, [path.join(__dirname, 'scripts/copy-page.js')], { stdio: 'inherit' }); }
  catch (e) { process.exit(1); } // copy-page printed why
  await suite({ name: 'electron .', packaged: false });
  const exe = packagedApp();
  if (exe) await suite({ name: 'packaged', packaged: true, exe });
  else console.log('\n# packaged: skipped (no app under dist/; run `npm run dist`)');
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
