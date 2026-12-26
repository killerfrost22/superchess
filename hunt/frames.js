// Does Safari's engine on Linux stop drawing by itself? The game against an empty page with one moving box.
const H = require('./h'), fs = require('fs'), path = require('path');
const BLANK = path.resolve(__dirname, 'blank.html');
fs.writeFileSync(BLANK, '<!doctype html><meta name=viewport content="width=device-width"><div id=a style="width:40px;height:40px;background:red;transition:transform .3s"></div><script>setInterval(()=>{a.style.transform=a.style.transform?"":"translate(90px,0)"},900)</script>');
const frames = () => new Promise((r) => { let n = 0, on = true; const f = () => { n++; if (on) requestAnimationFrame(f); }; requestAnimationFrame(f); setTimeout(() => { on = false; r([n, document.visibilityState, document.hasFocus()]); }, 1000); });
(async () => {
  const b = await H.launch(), cnt = { game: [0, 0], blank: [0, 0], reload: [0, 0] }, ctxo = { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: H.NAME !== 'firefox' };
  const end = Date.now() + 1000 * (+process.env.SECS || 200);
  while (Date.now() < end) for (const kind of ['blank', 'game']) {
    let ctx, page;
    if (kind === 'game') ({ ctx, page } = await H.open(b, { ctx: ctxo })); else { ctx = await b.newContext(ctxo); page = await ctx.newPage(); await page.goto('file://' + BLANK); }
    await H.wait(300);
    let f = await page.evaluate(frames); cnt[kind][0]++; if (f[0] < 5) { cnt[kind][1]++; const g = await page.evaluate(frames); console.log('FROZEN', kind, f, 'again', g); }
    if (kind === 'game') { await page.reload(); await H.wait(300); f = await page.evaluate(frames); cnt.reload[0]++; if (f[0] < 5) { cnt.reload[1]++; console.log('FROZEN reload', f); } }
    await ctx.close();
  }
  console.log('FRAMES ' + H.NAME, JSON.stringify(cnt)); await b.close();
})();
