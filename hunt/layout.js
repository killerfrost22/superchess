// What does not fit, at many sizes: controls covered or cut, text cut, sideways scroll.
'use strict';
const { launch, NAME, E, wait, report, summary, open, shot } = require('./h');
const SIZES = [[320, 568], [360, 640], [375, 667], [390, 664], [390, 844], [430, 932], [844, 390], [667, 375], [768, 1024], [1024, 768], [1280, 720], [1440, 900]];
function audit() {
  const out = [], vis = (e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > .05 && r.width > 1 && r.height > 1 && !e.closest('[hidden],[inert],.vh'); };
  const id = (e) => (e.id ? '#' + e.id : e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : e.tagName) + ' "' + (e.textContent || '').trim().slice(0, 30) + '"';
  const dlg = [...document.querySelectorAll('.scrim')].find((d) => !d.hidden), root = dlg || document.body;
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push(['sideways scroll', document.documentElement.scrollWidth + ' > ' + innerWidth]);
  if (dlg) { const d = dlg.querySelector('.dialog'); if (d.scrollWidth > d.clientWidth + 1) out.push(['dialog scrolls sideways', id(d).slice(0, 40)]); }
  for (const e of root.querySelectorAll('button:not(.sq), input, label.switch, .seg-row label')) {
    if (!vis(e)) continue;
    let r = e.getBoundingClientRect();
    if (e.closest('.dialog') || r.top < 0 || r.bottom > innerHeight) { e.scrollIntoView({ block: 'center' }); r = e.getBoundingClientRect(); }
    if (r.left < -1 || r.right > innerWidth + 1) out.push(['control off the side', id(e)]);
    const hit = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
    if (hit && !e.contains(hit) && !hit.contains(e) && !(hit.closest('label') && hit.closest('label').contains(e))) out.push(['control covered', id(e) + ' by ' + id(hit)]);
    if (e.tagName === 'BUTTON' && (r.height < 32 || r.width < 32)) out.push(['small control', id(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)]);
  }
  // text that runs out of its box, or is cut without an ellipsis
  const seen = new Set();
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (!n.textContent.trim()) continue;
    const e = n.parentElement; if (!e || !vis(e) || e.closest('svg,script,style,.intro') || (dlg && !dlg.contains(e))) continue;
    const rg = document.createRange(); rg.selectNodeContents(n); const t = rg.getBoundingClientRect(); if (!t.width) continue;
    for (let b = e; b && b !== document.body; b = b.parentElement) {
      const s = getComputedStyle(b), r = b.getBoundingClientRect();
      const clipX = /hidden|clip/.test(s.overflowX), clipY = /hidden|clip/.test(s.overflowY), box = s.borderTopWidth !== '0px' || (s.backgroundColor !== 'rgba(0, 0, 0, 0)');
      if (clipX && t.right > r.right + 1.5 && s.textOverflow !== 'ellipsis') { const k = 'cut' + id(b); if (!seen.has(k)) { seen.add(k); out.push(['text cut at the side', id(e) + ' in ' + id(b).slice(0, 40)]); } }
      if (clipY && t.bottom > r.bottom + 3 && !/auto|scroll/.test(s.overflowY)) { const k = 'cuty' + id(b); if (!seen.has(k)) { seen.add(k); out.push(['text cut below', id(e) + ' in ' + id(b).slice(0, 40)]); } }
      if (box && !clipX && (t.right > r.right + 1.5 || t.left < r.left - 1.5) && !/auto|scroll/.test(s.overflowX)) { const k = 'out' + id(b); if (!seen.has(k)) { seen.add(k); out.push(['text outside its box', id(e) + ' of ' + id(b).slice(0, 40)]); } }
      if (box || clipX) break;
    }
  }
  // the board and the lines next to it must not lie over each other
  const rect = (s) => { const e = document.querySelector(s); return e && vis(e) ? e.getBoundingClientRect() : null; };
  if (!dlg) { window.scrollTo(0, 0); const P = [['frame', rect('.frame')], ['top panel', rect('#panel-top')], ['your panel', rect('#panel-bottom')], ['status', rect('#status')], ['powers', rect('#powers')], ['moves', rect('.log')], ['header', rect('claude-header')]].filter((x) => x[1]);
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const a = P[i][1], b = P[j][1], x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (x > 2 && y > 2) out.push(['parts overlap', P[i][0] + ' and ' + P[j][0] + ' by ' + Math.round(y)]); }
    const f = rect('.frame'); if (f && (f.bottom > innerHeight + 1)) out.push(['board not whole on the first screen', Math.round(f.bottom) + ' > ' + innerHeight]);
    // panel content in the panel
    for (const p of ['#panel-top', '#panel-bottom']) { const q = document.querySelector(p); if (!q || !vis(q)) continue; const r = q.getBoundingClientRect(); for (const c of q.querySelectorAll('.pn,.ps,.caps .grp,.adv,.picks,.meter,.clock')) if (vis(c)) { const x = c.getBoundingClientRect(); if (x.right > r.right + 1 || x.left < r.left - 1 || x.bottom > r.bottom + 1 || x.top < r.top - 1) out.push(['panel content outside', id(c) + ' in ' + p]); }
      const m = q.querySelector('.meter'), k = q.querySelector('.clock'), c = q.querySelector('.caps'); for (const [a, b, n] of [[m, c, 'meter and captures'], [k, c, 'clock and captures'], [m, k, 'meter and clock'], [m, q.querySelector('.nm'), 'meter and name'], [k, q.querySelector('.nm'), 'clock and name']]) if (a && b && vis(a) && vis(b)) { const kids = [...b.children].filter(vis); for (const y of kids.length ? kids : [b]) { const s = a.getBoundingClientRect(), t = y.getBoundingClientRect(); if (Math.min(s.right, t.right) - Math.max(s.left, t.left) > 1.5 && Math.min(s.bottom, t.bottom) - Math.max(s.top, t.top) > 1.5) { out.push(['panel parts overlap', n + ' in ' + p]); break; } } } } }
  return out;
}
const enc = (o) => JSON.stringify(Object.assign({ b: '', turn: 'w', pw: { w: 7, b: 9 }, cs: '', ep: -1, frz: [], wd: [], half: 0, ply: 60, caps: { w: '', b: '' }, last: null, end: null }, o));
const full = { surge: false, shuffle: false, clock: { base: 600, inc: 5 }, pw: { w: 'BBBBBB', b: 'BBBBBB' }, hill: true, check3: true, atomic: true };
let big = E.newGame({ surge: true, shuffle: true, hill: true, check3: true, atomic: true, clock: { base: 600, inc: 5 }, pw: { w: 'BBBBBB', b: 'BBBBBB' }, seed: 5 });
const bigSave = (mode, extra) => { const s = JSON.parse(E.encode(big)); s.b = put({ c1: 'K', a2: 'P', f2: 'P', h3: 'R', d5: 'P', h5: 'q', g6: 'p', b7: 'p', f8: 'k', h8: 'r' }); s.caps = { w: 'ppppppnnbbrq', b: 'PPPPPPNNBBRQ' }; s.ply = 88; s.half = 84; s.cs = ''; s.pw = { w: 10, b: 10 }; s.chk = { w: 2, b: 2 }; s.last = null; return Object.assign({ v: 2, mode, settings: Object.assign({ diff: 'beginner', sideChoice: 'w', human: 'w', surge: true, shuffle: true, hill: true, check3: true, atomic: true, clock: '10+5', draft: true, story: 1 }, extra), history: [JSON.stringify(s)], drafted: true, clock: { w: 599000, b: 599000, at: Date.now() } }); };
const put = (o) => { const a = Array(64).fill('.'); for (const [k, v] of Object.entries(o)) a[E.sq ? E.sq(k) : (k.charCodeAt(0) - 97) + 8 * (Number(k[1]) - 1)] = v; return a.join(''); };
const prom = (mode, b, turn) => ({ v: 2, mode, settings: { diff: 'easy', human: turn, sideChoice: turn }, history: [enc({ b, turn })] });
const click = async (p, ...ids) => { for (const i of ids) await p.click(i); };
const STATES = {
  start: [null, async () => {}],
  picked: [null, async (p) => click(p, '#sq-g1')],
  aimed: [{ v: 2, mode: 'local', settings: {}, history: [enc({ b: E.newGame().b, ply: 2, pw: { w: 5, b: 5 } })] }, async (p) => click(p, '#sq-g1', '#btn-use')],
  everything: [bigSave('bot'), async () => {}],
  'everything, picked': [bigSave('local', { flipEach: true }), async (p) => click(p, '#sq-h3')],
  'everything, theirs': [bigSave('local', {}), async (p) => click(p, '#sq-h5')],
  'promotion a8': [prom('local', put({ e1: 'K', a7: 'P', h5: 'k' }), 'w'), async (p) => click(p, '#sq-a7', '#sq-a8')],
  'promotion h1 black': [prom('bot', put({ a1: 'K', h2: 'p', e8: 'k' }), 'b'), async (p) => click(p, '#sq-h2', '#sq-h1')],
  menu: [null, async (p) => click(p, '#btn-mode')],
  'menu local': [null, async (p) => click(p, '#btn-mode', '#mo-local')],
  'menu story': [null, async (p) => click(p, '#btn-mode', '#mo-story')],
  'menu puzzles': [null, async (p) => click(p, '#btn-mode', '#mo-puzzle')],
  'menu online': [null, async (p) => click(p, '#btn-mode', '#mo-online')],
  draft: [null, async (p) => { await click(p, '#btn-mode'); await p.evaluate(() => { document.getElementById('opt-draft').checked = true; }); await click(p, '#start-bot'); }],
  resign: [null, async (p) => click(p, '#btn-resign')],
  puzzle: [null, async (p) => { await click(p, '#btn-mode', '#mo-puzzle', '#pz-t-h-06'); await p.click('#pz-show'); await wait(1500); }],
  'puzzle solved': [null, async (p) => { await click(p, '#btn-mode', '#mo-puzzle', '#pz-t-w1-02'); await wait(300); await click(p, '#sq-f4', '#btn-use', '#sq-g7'); await wait(4300); }],
  solve: [{ v: 2, mode: 'local', settings: {}, history: [enc({ b: E.newGame().b, ply: 20, pw: { w: 5, b: 5 } })] }, async (p) => { await p.click('#btn-hint'); await p.waitForFunction(() => window.__t.ui.tip && window.__t.ui.tip.a, null, { timeout: 15000 }); await p.click('#btn-hint'); await wait(300); }],
  over: [bigSave('bot'), async (p) => { await click(p, '#btn-resign', '#dc-ok'); }],
  'moves': ['long', async () => {}],
};
(async () => {
  const browser = await launch();
  let n = 0;
  // a long game for the move list
  const h = [E.newGame()]; let i = 3; while (h.length < 90) { const a = E.legalActions(h.at(-1)); if (!a.length || E.status(h.at(-1)).over) break; i = (i * 7919 + 13) % 104729; h.push(E.apply(h.at(-1), a[i % a.length])); }
  if (E.status(h.at(-1)).over) h.pop();
  STATES.moves[0] = { v: 2, mode: 'local', settings: {}, history: h.map((s) => E.encode(s)) };
  const sizes = SIZES.filter((_, k) => k % Number(process.env.OF || 1) === Number(process.env.PART || 0));
  for (const [w, hh] of sizes) for (const light of [false, true]) for (const [name, [save, go]] of Object.entries(STATES)) {
    if (light && !['everything', 'picked', 'solve', 'puzzle solved'].includes(name)) continue;
    const touch = w < 900 || hh < 500;
    const { page, errors, ctx } = await open(browser, { save, light, fonts: true, ctx: { viewport: { width: w, height: hh }, hasTouch: touch, reducedMotion: 'reduce' } });
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]));
    const tag = name + ' ' + w + 'x' + hh + (light ? ' light' : '');
    try { await go(page); await wait(80); } catch (x) { report('could not reach', { tag, x: String(x).slice(0, 600) }); await ctx.close(); continue; }
    if (process.env.PICS && !light && [320, 390, 844, 1280].includes(w) && hh !== 844 && ['everything', 'everything, picked', 'solve', 'over'].includes(name)) await shot(page, NAME + ' ' + tag);
    for (const [k, x] of await page.evaluate(audit)) report(k + ' | ' + name + ' | ' + x, { tag });
    for (const e of errors) report('error ' + e.slice(0, 140), { tag, e: e.slice(0, 500) });
    n++;
    await ctx.close();
  }
  console.log('looked at', n);
  await browser.close();
  summary();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
