// The checkmate finisher in real browsers: does it play, and what if something happens while it does?
'use strict';
const { launch, NAME, rngOf, wait, report, summary, open, shot } = require('./h');
const M = {
  rook: ['{"b":"R.....K..P...PPP..P...N....n...r.p..p.....p..........ppp......k.","turn":"w","pw":{"w":1,"b":0},"cs":"","ep":-1,"frz":[],"wd":[],"half":0,"ply":40,"caps":{"w":"","b":""},"last":null,"end":null}', 'a1', 'a8'],
  knight: ['{"b":"R....RK.PP...PPP..Pq........P....p..N...p.............pp......rk","turn":"w","pw":{"w":1,"b":0},"cs":"","ep":-1,"frz":[],"wd":[],"half":0,"ply":40,"caps":{"w":"","b":""},"last":null,"end":null}', 'e5', 'f7'],
  two: ['{"b":"..K....RPP...PP...P..................N....p....Bpp...p..r....rnk","turn":"w","pw":{"w":1,"b":0},"cs":"","ep":-1,"frz":[],"wd":[],"half":0,"ply":40,"caps":{"w":"","b":""},"last":null,"end":null}', 'h6', 'g7'],
  lose: ['{"b":"RNBQKBNRPPPPP..P.....P........P.....p...........pppp.ppprnbqkbnr","turn":"b","pw":{"w":1,"b":1},"cs":"KQkq","ep":-1,"frz":[],"wd":[],"half":0,"ply":3,"caps":{"w":"","b":""},"last":null,"end":null}', 'd8', 'h4']
};
const saveOf = (k, mode, set) => ({ v: 2, mode, settings: Object.assign({ diff: 'easy', sideChoice: 'w', human: 'w' }, set || {}), history: [M[k][0]] });
const state = (page) => page.evaluate(() => { const t = window.__t, f = document.querySelector('#board .fin'); return { fin: !!f, kind: f ? (f.classList.contains('fin3') ? '3D' : 'flat') : '', timer: t.FIN.timer !== 0, none: t.FIN3.none, w: f && f.querySelector('canvas') ? f.querySelector('canvas').width : 0, reason: t.st().reason, mode: t.G.mode, n: t.S.length, canv: document.querySelectorAll('canvas').length }; });
async function atRest(page, errors, name) {
  const t0 = Date.now(); let s;
  for (;;) { s = await state(page); if (!s.fin && !s.timer) break; if (Date.now() - t0 > 12000) { report('finisher never ends', { name, s }); break; } await wait(120); }
  await wait(1100);
  const r = await page.evaluate(() => { const t = window.__t, b = t.cur().b, out = []; if (t.inStory()) return out;
    const els = document.querySelectorAll('#pieces .pc'), want = [...b].filter((c) => c !== '.').length;
    if (els.length !== want) out.push('pieces ' + els.length + ' of ' + want);
    const br = document.getElementById('board').getBoundingClientRect(), q8 = br.width / 8;
    for (let q = 0; q < 64; q++) if (b[q] !== '.') { const e = t.pieceEls.get(q); if (!e) { out.push('no piece on ' + q); continue; } const r = e.getBoundingClientRect(), d = t.sqToDisp(q); const cx = r.left + r.width / 2 - br.left, cy = r.top + r.height / 2 - br.top; if (Math.abs(cx - ((d & 7) + .5) * q8) > q8 * .3 || Math.abs(cy - ((d >> 3) + .5) * q8) > q8 * .3) out.push('piece off its square ' + q); if (getComputedStyle(e).opacity !== '1') out.push('piece see-through ' + q); }
    const fell = [...t.pieceEls.values()].filter((e) => /fall-/.test(e.className)).length;
    if (fell !== (t.st().reason === 'checkmate' ? 1 : 0)) out.push('kings lying: ' + fell + ', game ' + t.st().reason);
    if (t.ui.orient !== t.wantOrient()) out.push('board not turned');
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push('sideways scroll');
    return out; });
  if (r.length) report('after the finisher', { name, r });
  for (const e of errors.splice(0)) report('error: ' + e.split('\n')[0].slice(0, 160), { name, e: e.slice(0, 600) });
}
(async () => {
  const browser = await launch({ args: NAME === 'chromium' ? ['--use-angle=' + (process.platform === 'darwin' ? 'metal' : 'swiftshader'), '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : [] });
  const mate = async (page, k) => { await page.click('#sq-' + M[k][1]); await page.click('#sq-' + M[k][2]); };
  const PHONE = { viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, hasTouch: true }, DESK = { viewport: { width: 1280, height: 800 } };
  let kinds = {};
  for (const [k, mode, set, ctx] of [['rook', 'bot', {}, PHONE], ['knight', 'local', { flipEach: true }, PHONE], ['two', 'bot', { flipped: true }, DESK], ['lose', 'local', { flipEach: true }, DESK]]) {
    const { page, errors, ctx: c } = await open(browser, { save: saveOf(k, mode, set), ctx });
    await mate(page, k);
    let kind = '', n = 0;
    for (let i = 0; i < 80; i++) { const s = await state(page); if (s.fin) { kind = s.kind; n++; if (process.env.PICS && [3, 12, 22, 34].includes(n)) await shot(page, NAME + '-' + k + '-' + n, { clip: await page.evaluate(() => { const r = document.querySelector('.frame').getBoundingClientRect(); return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: r.width, height: Math.min(r.height, innerHeight - r.top) }; }) }); } else if (n) break; await wait(90); }
    kinds[kind] = (kinds[kind] || 0) + 1;
    if (!kind) report('no finisher', { k, s: await state(page) });
    await atRest(page, errors, k + ' ' + mode);
    // play on: undo, mate again
    await page.click('#btn-undo'); await wait(300); await mate(page, k); await wait(900); await atRest(page, errors, k + ' again');
    await c.close();
  }
  console.log('kinds', JSON.stringify(kinds));
  // something happens while it plays
  const R = rngOf(7), times = [10, 60, 250, 700, 1500, 2600, 3900, 5000, 5400];
  const acts = {
    undo: async (p) => p.click('#btn-undo'), flip: async (p) => p.click('#btn-flip'), again: async (p) => p.click('#btn-again'),
    menu: async (p) => { await p.click('#btn-mode'); await wait(300); await p.keyboard.press('Escape'); },
    size: async (p) => { const v = p.viewportSize(); await p.setViewportSize({ width: v.height, height: v.width }); await wait(400); if (R() < .5) await p.setViewportSize(v); },
    theme: async (p) => p.click('#btn-theme'), tutorial: async (p) => { await p.click('#btn-learn'); await wait(500); await p.click('#sy-skip'); },
    puzzle: async (p) => { await p.click('#btn-mode'); await p.click('#mo-puzzle'); await p.click('#pz-t-w1-02'); }, reload: async (p) => { await p.reload(); await p.waitForFunction(() => window.__t); },
    still: async (p) => p.emulateMedia({ reducedMotion: 'reduce' }), back: async (p) => { await p.click('#btn-mode'); await wait(200); await p.goBack().catch(() => {}); },
    credits: async (p) => { await p.click('#btn-credits'); await wait(300); await p.keyboard.press('Escape'); }, fresh: async (p) => { await p.click('#btn-new'); if (await p.isVisible('#dc-ok')) await p.click('#dc-ok'); },
    lost: async (p) => p.evaluate(() => { const c = document.querySelector('.fin3 canvas'); const g = c && (c.getContext('webgl') || c.getContext('webgl2')); const x = g && g.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); return !!x; })
  };
  const t0 = Date.now(); let n = 0;
  for (const name of Object.keys(acts)) for (const at of times.filter(() => R() < Number(process.env.SHARE || .5))) {
    if (Date.now() - t0 > (Number(process.env.SECS) || 420) * 1000) break;
    const mode = R() < .5 ? 'local' : 'bot', k = R() < .5 ? 'rook' : 'two', set = { flipEach: R() < .5 }, ctx = R() < .5 ? PHONE : DESK, tag = [name, at, mode, k, set.flipEach, ctx === PHONE].join(' ');
    const { page, errors, ctx: c } = await open(browser, { save: saveOf(k, mode, set), ctx });
    try { await mate(page, k); await wait(at); await acts[name](page); } catch (x) { report('could not ' + name, { tag, x: String(x).slice(0, 500) }); }
    await atRest(page, errors, tag); n++;
    await c.close();
  }
  console.log('interruptions tried', n);
  // twelve mates in one page: contexts and memory
  { const { page, errors, ctx: c } = await open(browser, { save: saveOf('rook', 'local', {}), ctx: PHONE });
    for (let i = 0; i < 6; i++) { await mate(page, 'rook'); await wait(i % 2 ? 700 : 2500); await page.click('#btn-undo'); await wait(200); }
    await mate(page, 'rook'); await atRest(page, errors, 'many'); const s = await state(page); console.log('after many', JSON.stringify(s)); await c.close(); }
  await browser.close();
  summary();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
