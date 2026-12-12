'use strict';
// Play a short two-player game through the real page with mouse clicks only: Convert (Black) and a mating
// Pierce (White). Checks log text, status line, power meters, aria labels and the effect elements.
// Writes shots/v2-verify-1280-light.png and shots/v2-verify-390-dark.png (+ mid-effect frames to tests/shots/).
// Usage: node build.js && node tests/v2-verify.js
const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = path.resolve(__dirname, '..');
const URL = pathToFileURL(path.join(ROOT, 'index.html')).href;
const SCR = path.join(__dirname, 'shots');
require('fs').mkdirSync(SCR, { recursive: true });

let fails = 0;
const ok = (c, msg) => { if (!c) fails++; console.log((c ? '  ok   ' : '  FAIL ') + msg); };

async function run(browser, w, h, theme) {
  const tag = w + '-' + theme;
  console.log('\n=== ' + tag);
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: theme });
  await ctx.addInitScript(() => { window.claude = { use: async () => null }; });
  await ctx.addInitScript((t) => { const set = () => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); return true; } return false; }; if (!set()) { const mo = new MutationObserver(() => { if (set()) mo.disconnect(); }); mo.observe(document, { childList: true }); } }, theme);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(URL);
  await page.waitForSelector('#sq-e2');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);

  const status = () => page.evaluate(() => ({ msg: document.getElementById('st-msg').textContent, sub: document.getElementById('st-sub').textContent }));
  const log = () => page.evaluate(() => [...document.querySelectorAll('#moves li')].map((li) => [...li.children].map((c) => c.textContent + (c.classList.contains('pw') ? '[pw]' : '')).join(' ') || li.textContent));
  const meter = (side) => page.evaluate((s) => document.querySelector('[aria-label^="' + s + ' power"]').getAttribute('aria-label'), side);
  const label = (sq) => page.getAttribute('#sq-' + sq, 'aria-label');
  const fx = () => page.evaluate(() => [...document.querySelectorAll('#fx [class]')].map((e) => e.getAttribute('class')));
  const caps = () => page.evaluate(() => ['top', 'bottom'].map((k) => { const P = document.getElementById('panel-' + k); return P.dataset.side + ': ' + P.querySelector('.caps').textContent + ' (' + P.querySelectorAll('.caps svg').length + ' sprites)'; }).join(' | '));
  const click = async (sq) => { await page.click('#sq-' + sq); await page.waitForTimeout(60); };
  const move = async (a, b) => { await click(a); await click(b); await page.waitForTimeout(450); };

  // Two players on this device, through the mode dialog
  await page.click('#btn-mode');
  await page.click('#mo-local');
  await page.click('#start-local');
  await page.waitForTimeout(400);
  let s = await status();
  ok(s.msg === 'White to move' && /Two players/.test(s.sub), 'local game started: "' + s.msg + '" / "' + s.sub + '"');

  for (const [a, b] of [['e2', 'e4'], ['e7', 'e5'], ['f1', 'c4'], ['f8', 'c5'], ['d1', 'h5'], ['g7', 'g6'], ['h5', 'f3'], ['g8', 'f6'], ['d2', 'd4']]) await move(a, b);
  s = await status();
  ok(s.msg === 'Black to move', 'after 5. d4: "' + s.msg + '"');
  ok((await meter('Black')) === 'Black power: 5 of 10', await meter('Black'));

  // Black: Convert Bc5 -> d4 (select bishop, Use, the targets, fire)
  await click('c5');
  const use = await page.evaluate(() => ({ lbl: document.getElementById('btn-use').textContent.trim(), dis: document.getElementById('btn-use').disabled, name: document.getElementById('pp-name').textContent }));
  ok(use.name === 'Convert' && /Use Convert \(4\)/.test(use.lbl) && !use.dis, 'Powers card: ' + JSON.stringify(use));
  await page.click('#btn-use');
  await page.waitForTimeout(150);
  const cvT = await page.$$eval('#hit .sq.pt', (e) => e.map((x) => x.id.slice(3)));
  ok(JSON.stringify(cvT) === '["d4"]', 'Convert targets ' + JSON.stringify(cvT));
  ok(/Convert target/.test(await label('d4')), 'd4 label in targeting: ' + await label('d4'));
  await click('d4');
  await page.waitForTimeout(110);
  const fxc = await fx();
  ok(fxc.includes('fx-cv') && fxc.includes('fx-ring') && fxc.includes('fx-land'), 'Convert effect elements: ' + JSON.stringify(fxc));
  const ghosts = await page.evaluate(() => [...document.querySelectorAll('#pieces .pc')].length);
  await page.screenshot({ path: path.join(SCR, 'convert-mid-' + tag + '.png') });
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.join(SCR, 'convert-mid2-' + tag + '.png') });
  await page.waitForTimeout(900);
  const after = await page.evaluate(() => [...document.querySelectorAll('#pieces .pc')].length);
  ok(ghosts === after + 1, 'cross-fade ghost during Convert (' + ghosts + ' piece elements, ' + after + ' after)');
  ok((await label('d4')) === 'd4, black pawn', 'd4 after Convert: ' + await label('d4'));
  s = await status();
  ok(s.msg === 'White to move', 'status after Convert: "' + s.msg + '" / "' + s.sub + '"');
  let L = await log();
  ok(L[L.length - 1] === '5. d4 Convert Bc5→d4[pw]', 'log row: ' + L[L.length - 1]);
  ok((await meter('Black')) === 'Black power: 1 of 10' && (await meter('White')) === 'White power: 6 of 10', 'meters ' + await meter('White') + ' / ' + await meter('Black'));
  const cpc = await caps();
  ok(cpc === 'b: No captures yet+2 (0 sprites) | w: No captures yet (0 sprites)', 'lead after Convert (counted on the board): ' + cpc);
  const lastSq = await page.evaluate(() => [...document.querySelectorAll('#bg i')].map((e, i) => e.className).filter((c) => /last/.test(c)).length);
  ok(lastSq >= 2, 'last-action squares tinted: ' + lastSq);

  // White: Pierce Qf3 over the f6 knight onto f7 (mate)
  await click('f3');
  const use2 = await page.evaluate(() => ({ lbl: document.getElementById('btn-use').textContent.trim(), dis: document.getElementById('btn-use').disabled, name: document.getElementById('pp-name').textContent }));
  ok(use2.name === 'Pierce' && /Use Pierce \(3\)/.test(use2.lbl) && !use2.dis, 'Powers card: ' + JSON.stringify(use2));
  await page.click('#btn-use');
  await page.waitForTimeout(150);
  const pT = await page.$$eval('#hit .sq.pt', (e) => e.map((x) => x.id.slice(3)).sort());
  console.log('  Pierce targets: ' + JSON.stringify(pT));
  ok(pT.includes('f7'), 'f7 is a Pierce target');
  await page.hover('#sq-f7');
  await page.waitForTimeout(120);
  const scr = await page.evaluate(() => { const c = [...document.querySelectorAll('#hit .sq')]; return [...document.querySelectorAll('#bg i')].map((b, i) => (b.classList.contains('scr') ? c[i].id.slice(3) : '')).filter(Boolean); });
  ok(JSON.stringify(scr) === '["f6"]', 'screen marked while aiming at f7: ' + JSON.stringify(scr));
  ok(/Pierce target, jumping over f6/.test(await label('f7')), 'f7 label: ' + await label('f7'));
  await page.screenshot({ path: path.join(SCR, 'pierce-aim-' + tag + '.png') });
  await click('f7');
  await page.waitForTimeout(140);
  const fxp = await fx();
  ok(fxp.includes('fx-lance') && fxp.includes('fx-screen') && fxp.some((c) => /fx-burst/.test(c)), 'Pierce effect elements: ' + JSON.stringify(fxp));
  await page.screenshot({ path: path.join(SCR, 'pierce-mid-' + tag + '.png') });
  await page.waitForTimeout(330);
  await page.screenshot({ path: path.join(SCR, 'pierce-mid2-' + tag + '.png') });
  await page.waitForTimeout(1200);
  s = await status();
  ok(s.msg === 'Checkmate — White wins' && s.sub === 'Result 1–0', 'status after Pierce: "' + s.msg + '" / "' + s.sub + '"');
  L = await log();
  ok(L[L.length - 2] === '6. Pierce Qf3×f7#[pw] ' && L[L.length - 1] === '1–0 · Checkmate — White wins', 'log tail: ' + JSON.stringify(L.slice(-2)));
  console.log('  full log: ' + JSON.stringify(L));
  ok((await label('f7')) === 'f7, white queen' && (await label('f3')) === 'f3, empty' && (await label('f6')) === 'f6, black knight', 'board after Pierce: f7/f3/f6 = ' + [await label('f7'), await label('f3'), await label('f6')].join(' | '));
  ok((await meter('White')) === 'White power: 4 of 10', await meter('White'));
  const again = await page.evaluate(() => { const b = document.getElementById('btn-again'); return !!b && !b.hidden && b.offsetParent !== null; });
  ok(again, '"Play again" visible');
  const cpp = await caps();
  ok(cpp === 'b: No captures yet+1 (0 sprites) | w:  (1 sprites)', 'captures / lead after Pierce: ' + cpp);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  ok(!sideways, 'no sideways scroll');
  await page.mouse.move(2, 2);
  await page.waitForTimeout(200);
  const out = path.join(ROOT, 'shots', 'v2-verify-' + (w === 1280 ? '1280-light' : '390-dark') + '.png');
  if (w === 1280) await page.screenshot({ path: out });
  else {
    // phone: the board, status line and the move log below it
    const bottom = await page.evaluate(() => { const r = document.getElementById('moves').getBoundingClientRect(); return Math.ceil(r.bottom + scrollY + 16); });
    await page.screenshot({ path: out, fullPage: true, clip: { x: 0, y: 0, width: w, height: Math.min(bottom, 1600) } });
  }
  console.log('  wrote ' + out);
  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  await run(browser, 1280, 800, 'light');
  await run(browser, 390, 844, 'dark');
  await browser.close();
  console.log(fails ? '\n' + fails + ' FAILED' : '\nall UI checks passed');
  process.exit(fails ? 1 : 0);
})();
