/* Screenshots of the online pane (ONLINE-FIX.md §3) in three states, at 390x844 dark and 1280x800 light:
   neither transport available, joining with nothing found, connected. Writes shots/onl-*.png.
   Usage: node tests/online-shots.js */
'use strict';
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const { MOCK_CLAUDE } = require('./mock-claude.js');

const PAGE = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const OUT = path.resolve(__dirname, '../shots');
const SIZES = [[390, 844, 'dark'], [1280, 800, 'light']];

async function ctxFor(browser, w, h, theme) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: theme });
  await ctx.addInitScript((t) => {
    const set = () => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); return true; } return false; };
    if (!set()) { const mo = new MutationObserver(() => { if (set()) mo.disconnect(); }); mo.observe(document, { childList: true }); }
  }, theme);
  await ctx.addInitScript({ content: MOCK_CLAUDE });
  return ctx;
}
async function openOnline(p) {
  if (await p.evaluate(() => document.getElementById('dlg-mode').hidden)) await p.click('#btn-mode');
  await p.click('#mo-online');
}
/* bring the online pane's content into view inside the dialog (the dialog scrolls on short screens) */
async function framePane(p) {
  await p.evaluate(() => {
    const dlg = document.querySelector('#dlg-mode .dialog');
    const pane = document.getElementById('pane-online');
    dlg.scrollTop = Math.max(0, Math.min(pane.offsetTop - 12, dlg.scrollHeight - dlg.clientHeight));
  });
  await p.waitForTimeout(150);
}
async function shot(p, name) { await p.screenshot({ path: path.join(OUT, name) }); console.log('wrote shots/' + name); }

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  for (const [w, h, theme] of SIZES) {
    const tag = w + '-' + theme;
    // 1. neither transport available
    let ctx = await ctxFor(browser, w, h, theme);
    let A = await ctx.newPage();
    await A.goto(PAGE + '?room=0&db=0');
    await openOnline(A);
    await A.fill('#opt-name', 'Bo');
    await A.waitForFunction(() => !document.getElementById('on-unavail').hidden);
    await framePane(A);
    await shot(A, 'onl-neither-' + tag + '.png');
    await ctx.close();

    // 2. joining, nothing found (a host with another code is in the room)
    ctx = await ctxFor(browser, w, h, theme);
    A = await ctx.newPage();
    let B = await ctx.newPage();
    await A.goto(PAGE + '?room=1&db=1'); await B.goto(PAGE + '?room=1&db=1');
    await openOnline(A); await A.fill('#opt-name', 'Ada'); await A.click('#on-create');
    await A.waitForFunction(() => !document.getElementById('on-live').hidden);
    const code = (await A.textContent('#on-code')).trim();
    const wrong = code === 'KXQM' ? 'KXQN' : 'KXQM';
    await openOnline(B); await B.fill('#opt-name', 'Bo'); await B.fill('#opt-code', wrong); await B.click('#on-join');
    await B.waitForFunction(() => /^No game/.test(document.getElementById('on-msg').textContent), null, { timeout: 15000 });
    await framePane(B);
    await shot(B, 'onl-notfound-' + tag + '.png');

    // 3. connected: B leaves the wrong code and joins the real one; then A looks at its online pane
    await B.click('#on-leave'); await B.click('#mo-online'); await B.fill('#opt-code', code); await B.click('#on-join');
    await B.waitForFunction(() => document.getElementById('st-msg').textContent === 'Waiting for Ada');
    await A.waitForFunction(() => document.querySelector('#panel-top .pn').textContent === 'Bo');
    await A.click('#sq-e2'); await A.click('#sq-e4');
    await B.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move');
    await openOnline(A);
    await framePane(A);
    await shot(A, 'onl-connected-' + tag + '.png');
    await A.keyboard.press('Escape');
    await shot(A, 'onl-connected-board-' + tag + '.png');
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
