// Pictures of ordinary games at the sizes the audit complained about.
'use strict';
const { launch, NAME, E, wait, open, shot, rngOf } = require('./h');
function game(o, plies, seed) { const R = rngOf(seed), h = [E.newGame(o)]; while (h.length <= plies) { const s = h.at(-1), a = E.legalActions(s).filter((x) => { const t = E.apply(s, x); return !E.status(t).over; }); if (!a.length) break; const c = a.filter((x) => x.cap); h.push(E.apply(s, c.length && R() < .75 ? c[Math.floor(R() * c.length)] : a[Math.floor(R() * a.length)])); } return h.map((x) => E.encode(x)); }
const C = { clock: { base: 300, inc: 3 } };
const save = (o, plies, seed, set) => ({ v: 2, mode: 'bot', settings: Object.assign({ diff: 'easy', sideChoice: 'w', human: 'w', clock: o.clock ? '5+3' : 'off', surge: !!o.surge, check3: !!o.check3, hill: !!o.hill, atomic: !!o.atomic, draft: !!o.pw, story: 1 }, set), history: game(o, plies, seed).slice(-40), drafted: !!o.pw, clock: o.clock ? { w: 280000, b: 270000, at: Date.now() } : null });
const G = { start: null, plain20: save({}, 20, 3), plain44: save({}, 44, 4), clock30: save(C, 30, 5), draft24: save({ pw: { w: 'BABBAB', b: 'BBABBA' } }, 24, 6), all40: save(Object.assign({ pw: { w: 'BBBBBB', b: 'BBBBBB' }, check3: true, hill: true, surge: true }, C), 40, 7) };
(async () => {
  const browser = await launch();
  for (const [w, h] of [[640, 360], [667, 325], [844, 390], [932, 430], [720, 360], [768, 1024], [820, 1180], [1024, 768], [360, 640], [390, 664]]) for (const [n, s] of Object.entries(G)) {
    if ((w === 1024 || w === 820 || w === 360) && !/plain44|all40/.test(n)) continue;
    const { page, ctx } = await open(browser, { save: s, fonts: true, ctx: { viewport: { width: w, height: h }, hasTouch: true, reducedMotion: 'reduce' } });
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))])); await wait(200);
    const m = await page.evaluate(() => { const st = document.getElementById('status').getBoundingClientRect(), f = document.querySelector('.frame').getBoundingClientRect(); const over = []; for (const p of ['#panel-top', '#panel-bottom']) { const q = document.querySelector(p), a = q.querySelector('.meter').getBoundingClientRect(); for (const c of q.querySelectorAll('.caps .grp, .caps .adv, .caps .none, .caps .picks')) { const b = c.getBoundingClientRect(), x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (x > 1 && y > 1) over.push(p + ' ' + c.className + ' ' + Math.round(x) + 'x' + Math.round(y)); } } return { status: [Math.round(st.top), Math.round(st.bottom)], frame: [Math.round(f.top), Math.round(f.bottom)], h: innerHeight, over, head: [...document.querySelectorAll('claude-header .lbl')].filter((l) => { const b = l.closest('button').getBoundingClientRect(), r = l.getBoundingClientRect(); return r.width && (r.right > b.right + 1 || r.left < b.left - 1); }).map((l) => l.textContent) }; });
    console.log('LOOK', NAME, n, w + 'x' + h, JSON.stringify(m)); await shot(page, NAME + ' ' + n + ' ' + w + 'x' + h); await ctx.close();
  }
  { const { page, ctx } = await open(browser, { fonts: true, ctx: { viewport: { width: 320, height: 568 }, hasTouch: true, reducedMotion: 'reduce' } }); await page.click('#btn-mode'); await wait(400); await shot(page, NAME + ' menu 320'); await ctx.close(); }
  await browser.close();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
