const { chromium } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch();
  const errs = [];
  const mk = async (opts, init) => {
    const ctx = await b.newContext(Object.assign({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }, opts || {}));
    if (init) await ctx.addInitScript(init);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await p.goto(URL);
    return [ctx, p];
  };
  // 1. reduced motion
  let [ctx, p] = await mk({ reducedMotion: 'reduce' });
  await p.click('#sq-e2'); await p.click('#sq-e4');
  const tr = await p.evaluate(() => getComputedStyle(document.querySelector('.pc')).transitionDuration);
  console.log('reduced motion transition:', tr, 'fx children:', await p.evaluate(() => document.getElementById('fx').childElementCount));
  await p.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 8000 });
  console.log('reduced motion log:', await p.textContent('#moves'));
  await ctx.close();
  // 2. hot reload API
  [ctx, p] = await mk({}, () => {
    const data = { v: 2, mode: 'local', settings: { flipEach: false, name: 'Zed' }, history: [] };
    window.claude = { hot: { ready(fn) { window.__readyCalled = true; setTimeout(() => fn({}), 0); }, snapshot(fn) { window.__snap = fn; } } };
  });
  await wait(200);
  const snap = await p.evaluate(() => window.__snap && JSON.stringify(window.__snap()));
  console.log('hot ready called:', await p.evaluate(() => window.__readyCalled), 'snapshot:', snap && snap.slice(0, 120));
  await ctx.close();
  // 3. claude.use resolves null
  [ctx, p] = await mk({}, () => { window.claude = { use: async () => null }; });
  await p.click('#btn-mode'); await p.click('#mo-online');
  console.log('use available, unavail note visible before connect:', await p.isVisible('#on-unavail'), 'create enabled:', await p.isEnabled('#on-create'));
  await wait(200);
  console.log('after room probe (null room):', 'note visible', await p.isVisible('#on-unavail'), '| create enabled', await p.isEnabled('#on-create'), '| mode', await p.textContent('#mode-label'));
  await p.keyboard.press('Escape');
  await p.click('#sq-e2');
  console.log('click while unavailable:', await p.textContent('#st-msg'));
  await ctx.close();
  // 4. keyboard play + focus trap + bot as white
  [ctx, p] = await mk();
  await p.focus('#sq-e2');
  await p.keyboard.press('Enter');
  await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp');
  console.log('focused:', await p.evaluate(() => document.activeElement.id));
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 8000 });
  console.log('keyboard log:', await p.textContent('#moves'));
  await p.click('#btn-mode');
  const seen = [];
  for (let i = 0; i < 14; i++) { await p.keyboard.press('Tab'); seen.push(await p.evaluate(() => document.activeElement.id || document.activeElement.name || document.activeElement.tagName)); }
  console.log('tab cycle:', seen.join(' '));
  console.log('focus inside dialog:', await p.evaluate(() => document.getElementById('dlg-mode').contains(document.activeElement)));
  await p.check('input[name=side][value=b]');
  await p.check('input[name=diff][value=hard]');
  await p.click('#start-bot');
  await p.click('#dc-ok');
  await wait(60);
  // main thread responsiveness while bot thinks (worker)
  const lag = await p.evaluate(() => new Promise((res) => { const t = performance.now(); let worst = 0, last = t; const id = setInterval(() => { const n = performance.now(); worst = Math.max(worst, n - last - 20); last = n; if (n - t > 1200) { clearInterval(id); res(worst); } }, 20); }));
  console.log('worst main-thread lag while Hard bot thinks (ms):', Math.round(lag));
  await p.waitForFunction(() => document.getElementById('st-msg').textContent === 'Your move', null, { timeout: 12000 });
  console.log('bot as white:', await p.textContent('#moves'), '| orient', await p.evaluate(() => document.getElementById('board').dataset.orient), '| bottom', await p.textContent('#panel-bottom .pn'));
  // undo with bot first move -> disabled
  console.log('undo disabled at first human turn as black:', await p.isDisabled('#btn-undo'));
  // reload restores
  await p.reload(); await wait(300);
  console.log('after reload:', await p.textContent('#moves'), '|', await p.textContent('#mode-label'));
  await p.click('#btn-new');
  console.log('confirm shown on new game:', await p.isVisible('#dlg-confirm'));
  await p.click('#dc-cancel');
  await ctx.close();
  console.log('errors:', errs);
  await b.close();
})();
