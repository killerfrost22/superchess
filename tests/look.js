const pw = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const name = process.argv[2], root = path.join(__dirname, '..');
const srv = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { if (e) { r.statusCode = 404; r.end(); } else { r.setHeader('content-type', f.endsWith('.html') ? 'text/html' : 'text/plain'); r.end(f.endsWith('finish-demo.html') && /open/.test(q.url) ? String(d).replace(' sandbox="allow-scripts"', '') : f.endsWith('index.html') ? String(d).replace('return performance.now() - t < 45;', 'const took = performance.now() - t; console.log("TRIAL " + took); return took < 45;') : d); } }); });
const show = (id, buf) => { const b = buf.toString('base64'); console.log('PIC ' + id + ' ' + b.length); for (let i = 0; i < b.length; i += 6000) console.log('P|' + id + '|' + b.slice(i, i + 6000)); };
(async () => {
  await new Promise((r) => srv.listen(8123, r));
  const br = await pw[name].launch(process.platform === 'darwin' && name === 'chromium' ? { channel: 'chromium', args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu'] } : {});
  const go = async (mate, vp, dpr, opts = {}) => {
    const { open: _, ...rest } = opts, ctx = await br.newContext({ viewport: vp, deviceScaleFactor: dpr, ...rest }), p = await ctx.newPage();
    p.on('console', (m) => { if (!/preconnected|GPU stall/.test(m.text())) console.log('CONSOLE', m.type(), m.text().slice(0, 300)); }); p.on('pageerror', (e) => console.log('ERROR', e.message));
    await p.goto('http://localhost:8123/tests/finish-demo.html?mate=' + mate + (opts.open ? '&open' : ''));
    return { ctx, p };
  };
  for (const open of [false, true]) { const { ctx, p } = await go(0, { width: 390, height: 844 }, 2, { open });
    console.log('SANDBOX', !open, await p.evaluate(() => document.getElementById('page').hasAttribute('sandbox')));
    console.log('GL', await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl'); if (!g) return 'none'; const e = g.getExtension('WEBGL_debug_renderer_info'); return [g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER), g.getParameter(g.VERSION), 'samples ' + g.getParameter(g.SAMPLES)].join(' / '); }));
    for (const [m, w, h] of [[0, 390, 844], [2, 390, 844], [2, 1280, 800], [2, 1280, 800]]) {
      await p.setViewportSize({ width: w, height: h });
      await p.locator('nav button').nth(m).click();
      await p.waitForFunction(() => document.getElementById('said').textContent === '', null, { timeout: 20000 }).catch(() => {});
      await p.waitForFunction(() => document.getElementById('said').textContent, null, { timeout: 30000 }).catch(() => {});
      console.log('RUN', w + 'x' + h, 'mate', m, await p.locator('#said').textContent());
    }
    await ctx.close(); }
  const at = async (mate, t, vp, dpr, opts) => {
    const { ctx, p } = await go(mate, vp, dpr, opts);
    const fr = await (await p.$('#page')).contentFrame();
    await fr.waitForSelector('#board .fin', { state: 'attached', timeout: 20000 });
    await fr.evaluate((t) => new Promise((r) => { const e = document.querySelector('#board .fin'); for (const a of e.getAnimations({ subtree: true })) { a.pause(); a.currentTime = t; } requestAnimationFrame(() => requestAnimationFrame(r)); }), t);
    const box = await fr.locator('.frame').boundingBox();
    show([name, mate, t, vp.width].join('-'), await p.screenshot({ type: 'jpeg', quality: 62, clip: { x: box.x, y: box.y, width: box.width, height: box.height } }));
    await ctx.close();
  };
  if (true) { await br.close(); srv.close(); return; }
  const phone = { width: 390, height: 844 };
  for (const [m, t] of [[0, 120], [0, 5180], [1, 1650]]) { try { await at(m, t, phone, 2); } catch (e) { console.log('FAILED', m, t, e.message.slice(0, 200)); } }
  try { await at(2, 1300, { width: 1280, height: 860 }, 1); await at(3, 3000, { width: 1280, height: 860 }, 1, { colorScheme: 'light' }); } catch (e) { console.log('FAILED', e.message.slice(0, 200)); }
  await br.close(); srv.close();
})().catch((e) => { console.log('FATAL', e.stack); process.exit(1); });
