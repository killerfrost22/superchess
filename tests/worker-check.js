/* global PowerChess */ // added to the page by addScriptTag
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const src = fs.readFileSync(__dirname + '/../engine.js', 'utf8');
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setContent('<!doctype html><meta charset="utf-8"><title>w</title><body></body>');
  await page.addScriptTag({ content: src });
  const out = await page.evaluate(async () => {
    const code = PowerChess.toString() + '\nvar E = PowerChess();\nonmessage = function (e) { var st = E.decode(e.data.st); var t = Date.now(); var a = E.bestAction(st, e.data.opts); postMessage({ a: a, ms: Date.now() - t, note: a ? E.notation(st, a) : null }); };';
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const w = new Worker(url);
    const api = PowerChess();
    const ask = (st, opts) => new Promise(res => { w.onmessage = e => res(e.data); w.postMessage({ st: api.encode(st), opts }); });
    const results = [];
    let st = api.newGame();
    for (let i = 0; i < 12; i++) {
      const r = await ask(st, { depth: 4, timeMs: 1500, noise: 0 });
      results.push(r.note + ' ' + r.ms + 'ms legal=' + api.isLegal(st, r.a));
      st = api.apply(st, r.a);
    }
    return results;
  });
  console.log(out.join('\n'));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
