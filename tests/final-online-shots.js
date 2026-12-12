/* Final screenshots after the online review fixes:
     shots/onl-final-390-dark.png   a friend joining (code typed, looking for the game), with the Live room / Saved games lines
     shots/onl-final-1280-light.png a connected game on the board (both transports up, a few moves in)
   Usage: node tests/final-online-shots.js */
'use strict';
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const { MOCK_CLAUDE } = require('./mock-claude.js');

const PAGE = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const OUT = path.resolve(__dirname, '../shots');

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
async function shot(p, name) { await p.screenshot({ path: path.join(OUT, name) }); console.log('wrote shots/' + name); }
const errors = [];
function watch(p, tag) {
  p.on('pageerror', (e) => errors.push(tag + ': ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ': ' + m.text()); });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();

  // 1. 390x844 dark: Bo has typed Ada's code and is looking for the game; the live room shows another game open
  let ctx = await ctxFor(browser, 390, 844, 'dark');
  let other = await ctx.newPage(); watch(other, 'other');
  let B = await ctx.newPage(); watch(B, 'B');
  await other.goto(PAGE + '?room=1&db=1'); await B.goto(PAGE + '?room=1&db=1');
  await openOnline(other); await other.fill('#opt-name', 'Cy'); await other.click('#on-create');
  await other.waitForFunction(() => !document.getElementById('on-live').hidden);
  const otherCode = (await other.textContent('#on-code')).trim();
  const code = otherCode === 'KXQM' ? 'KXQN' : 'KXQM';
  await openOnline(B); await B.fill('#opt-name', 'Bo'); await B.fill('#opt-code', code.toLowerCase()); await B.click('#on-join');
  await B.waitForFunction(() => /saved games: not found/.test(document.getElementById('on-msg').textContent), null, { timeout: 8000 });
  await B.waitForTimeout(300);
  // frame the joining message and both connection lines inside the (scrolling) dialog
  await B.evaluate(() => {
    const dlg = document.querySelector('#dlg-mode .dialog');
    const top = document.getElementById('on-live').offsetTop;
    const bottom = document.getElementById('on-conn').offsetTop + document.getElementById('on-conn').offsetHeight;
    dlg.scrollTop = Math.max(0, Math.min(top - 140, bottom - dlg.clientHeight + 24, dlg.scrollHeight - dlg.clientHeight));
  });
  await B.waitForTimeout(150);
  const vis = await B.evaluate(() => {
    const dlg = document.querySelector('#dlg-mode .dialog').getBoundingClientRect();
    const seen = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= dlg.top && r.bottom <= dlg.bottom; };
    return { msg: seen('on-msg'), room: seen('on-room'), db: seen('on-db'), text: document.getElementById('on-msg').textContent };
  });
  console.log('390 dark joining:', JSON.stringify(vis));
  await shot(B, 'onl-final-390-dark.png');
  await ctx.close();

  // 2. 1280x800 light: Ada and Bo connected over both transports, a few moves in, Ada's view of the board
  ctx = await ctxFor(browser, 1280, 800, 'light');
  const A = await ctx.newPage(); watch(A, 'A');
  B = await ctx.newPage(); watch(B, 'B');
  await A.goto(PAGE + '?room=1&db=1'); await B.goto(PAGE + '?room=1&db=1');
  await openOnline(A); await A.fill('#opt-name', 'Ada'); await A.click('#on-create');
  await A.waitForFunction(() => !document.getElementById('on-live').hidden);
  const c2 = (await A.textContent('#on-code')).trim();
  await A.keyboard.press('Escape');
  await openOnline(B); await B.fill('#opt-name', 'Bo'); await B.fill('#opt-code', c2); await B.click('#on-join');
  await B.waitForFunction(() => document.getElementById('st-msg').textContent === 'Waiting for Ada');
  const play = async (P, Q, from, to, want) => {
    await P.click('#sq-' + from); await P.click('#sq-' + to);
    await Q.waitForFunction((w) => document.getElementById('st-msg').textContent === w, want);
  };
  await play(A, B, 'e2', 'e4', 'Your move');
  await play(B, A, 'e7', 'e5', 'Your move');
  await play(A, B, 'g1', 'f3', 'Your move');
  await play(B, A, 'b8', 'c6', 'Your move');
  await A.waitForTimeout(500);
  console.log('1280 light connected:', await A.evaluate(() => document.getElementById('st-msg').textContent + ' | ' + document.getElementById('st-sub').textContent));
  await shot(A, 'onl-final-1280-light.png');
  await ctx.close();

  await browser.close();
  console.log(errors.length ? 'page errors: ' + errors.join(' / ') : 'no page errors');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
