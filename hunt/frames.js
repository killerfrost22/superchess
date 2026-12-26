// Does Safari's engine on Linux stop drawing by itself? The game, the game's page with its scripts taken out, and an empty page.
const H = require('./h'), fs = require('fs'), path = require('path');
const BLANK = path.resolve(__dirname, 'blank.html'), DEAD = path.resolve(__dirname, 'dead.html');
const move = '<div id=zz style="position:fixed;left:0;top:0;z-index:9;width:40px;height:40px;background:red;transition:transform .3s"></div><script>setInterval(()=>{zz.style.transform=zz.style.transform?"":"translate(90px,0)"},900)</script>';
fs.writeFileSync(BLANK, '<!doctype html><meta name=viewport content="width=device-width">' + move);
fs.writeFileSync(DEAD, fs.readFileSync(H.HOOK, 'utf8').replace(/<script[\s\S]*?<\/script>/g, '') + move);
const frames = () => new Promise((r) => { let n = 0, on = true; const f = () => { n++; if (on) requestAnimationFrame(f); }; requestAnimationFrame(f); setTimeout(() => { on = false; r(n); }, 700); });
(async () => {
  const b = await H.launch(), cnt = {}, ctxo = { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: H.NAME !== 'firefox' };
  const end = Date.now() + 1000 * (+process.env.SECS || 200);
  while (Date.now() < end) for (const kind of ['blank', 'dead', 'game']) {
    const ctx = await b.newContext(ctxo); await ctx.addInitScript(H.SEEN || ''); await ctx.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
    const page = await ctx.newPage(); await page.goto('file://' + (kind === 'game' ? H.HOOK : kind === 'dead' ? DEAD : BLANK));
    await H.wait(300);
    const c = cnt[kind] = cnt[kind] || [0, 0]; c[0]++;
    if (await page.evaluate(frames) < 3) {
      c[1]++; const log = [];
      await H.wait(3000); log.push('3 s later ' + await page.evaluate(frames));
      await page.touchscreen.tap(200, 300).catch((e) => log.push(String(e).slice(0, 60))); log.push('after a tap ' + await page.evaluate(frames));
      await page.setViewportSize({ width: 664, height: 390 }); log.push('after turning ' + await page.evaluate(frames));
      const p2 = await ctx.newPage(); await p2.goto('about:blank'); log.push('another page ' + await p2.evaluate(frames)); await p2.close(); await page.bringToFront(); log.push('back ' + await page.evaluate(frames));
      console.log('FROZEN', kind, log.join(', '));
    }
    await ctx.close();
  }
  console.log('FRAMES ' + H.NAME, JSON.stringify(cnt)); await b.close();
})();
