// Random play with real clicks and taps: seed from SEED, for SECS seconds.
'use strict';
const { launch, NAME, E, rngOf, wait, report, summary, open } = require('./h');
const R = rngOf(Number(process.env.SEED || 1)), pick = (a) => a[Math.floor(R() * a.length)], on = (x) => R() < x;
const SECS = Number(process.env.SECS || 420), T0 = Date.now();
const C = { '3+2': { base: 180, inc: 2 }, '5+3': { base: 300, inc: 3 }, '10+5': { base: 600, inc: 5 } };
function save() {
  const o = {}; if (on(.4)) o.surge = true; if (on(.3)) o.shuffle = true; if (on(.25)) o.hill = true; if (on(.25)) o.check3 = true; if (on(.3)) o.atomic = true;
  const clock = on(.3) ? pick(Object.keys(C)) : 'off'; if (C[clock]) o.clock = C[clock];
  const L = () => Array.from({ length: 6 }, () => on(.5) ? 'A' : 'B').join(''), drafted = on(.4); if (drafted) o.pw = { w: L(), b: L() };
  o.seed = Math.floor(R() * 1e9);
  const h = [E.newGame(o)], n = pick([0, 4, 20, 50, 90, 160]);
  for (let i = 0; i < n; i++) { const s = h.at(-1), a = E.legalActions(s); if (!a.length || E.status(s).over) { h.pop(); if (h.length > 2) h.pop(); break; } const c = a.filter((x) => x.cap); h.push(E.apply(s, c.length && on(.5) ? pick(c) : pick(a))); }
  return { v: 2, mode: pick(['bot', 'bot', 'local']), settings: { diff: pick(['beginner', 'easy', 'medium']), sideChoice: pick(['w', 'b']), human: pick(['w', 'b']), flipEach: on(.6), flipped: on(.2), surge: !!o.surge, shuffle: !!o.shuffle, hill: !!o.hill, check3: !!o.check3, atomic: !!o.atomic, clock, draft: drafted, story: 3 }, history: h.slice(-12).map((x) => E.encode(x)), drafted, clock: o.clock ? { w: o.clock.base * 1000, b: o.clock.base * 1000, at: Date.now() } : null };
}
const look = () => { const t = window.__t, s = t.cur(); return { mode: t.G.mode, n: t.S.length, st: t.G.history.at(-1), can: t.canAct(), think: t.ui.thinking, dlg: t.openDlg ? t.openDlg.id : '', promo: !!t.ui.promo, sel: t.ui.sel, tgt: t.ui.tgt, fin: t.FIN.timer !== 0 || !!t.FIN.el, over: t.st().over, reason: t.st().reason, story: t.inStory(), intro: t.intro.on, msg: document.getElementById('st-msg').textContent, orient: t.ui.orient, want: t.wantOrient(), wrong: t.ui.pzWrong, clock: !!t.G.clock, undo: t.undoTarget() }; };
const rest = () => { const t = window.__t, b = t.cur().b, out = []; const els = document.querySelectorAll('#pieces .pc'), want = [...b].filter((c) => c !== '.').length;
  if (els.length !== want) out.push('pieces ' + els.length + ' of ' + want);
  const br = document.getElementById('board').getBoundingClientRect(), k = br.width / 8;
  for (let q = 0; q < 64; q++) if (b[q] !== '.') { const e = t.pieceEls.get(q); if (!e) { out.push('no piece'); continue; } const r = e.getBoundingClientRect(), d = t.sqToDisp(q), x = r.left + r.width / 2 - br.left, y = r.top + r.height / 2 - br.top; if (Math.abs(x - ((d & 7) + .5) * k) > k * .3 || Math.abs(y - ((d >> 3) + .5) * k) > k * .3) out.push('piece off its square ' + (r.width < 5 ? 'no size' : 'moved')), window.__off = { q, dx: Math.round(x - ((d & 7) + .5) * k), dy: Math.round(y - ((d >> 3) + .5) * k), w: r.width, k, cls: e.className, st: e.getAttribute('style'), an: e.getAnimations().map((a) => [a.playState, a.currentTime, a.transitionProperty]), tr: getComputedStyle(e).transform }; if (Number(getComputedStyle(e).opacity) < .99) out.push('piece see-through'); const h = e.querySelector('use').getAttribute('href'), w = '#p-' + (b[q] === b[q].toUpperCase() ? 'w' : 'b') + b[q].toUpperCase(); if (h !== w) out.push('wrong picture ' + h + ' for ' + w); }
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push('sideways scroll ' + document.documentElement.scrollWidth + ' at ' + innerWidth);
  if (t.ui.orient !== t.wantOrient()) out.push('board not turned');
  const m = (document.querySelector('main').innerText + document.querySelector('claude-header').innerText).match(/.{0,30}(undefined|NaN|\[object).{0,30}/); if (m) out.push('odd word ' + m[0]);
  if (!t.openDlg && !t.ui.promo && !t.intro.on && history.state && history.state.over) out.push('Back step left');
  return [...new Set(out)]; };
(async () => {
  const browser = await launch(); let games = 0, steps = 0; const ends = {};
  while (Date.now() - T0 < SECS * 1000) {
    const touch = on(.6), [w, h] = pick(touch ? [[390, 664], [360, 640], [430, 932], [844, 390], [768, 1024]] : [[1280, 720], [1440, 900], [1024, 768]]), s = save(), log = [w + 'x' + h + (touch ? ' touch' : ''), s.mode, E.encode(E.decode(s.history.at(-1))).slice(0, 400)];
    const still = on(.3);
    const { page, errors, ctx } = await open(browser, { save: s, ctx: { viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch && NAME !== 'firefox', reducedMotion: still ? 'reduce' : 'no-preference' } });
    page.setDefaultTimeout(6000);
    const bad = (k, x) => report(k, { x, log: log.slice(0, 3).concat(log.slice(-10)) });
    const press = async (sel) => { const e = page.locator(sel); if (touch) await e.tap(); else await e.click(); };
    const sq = (n) => '#sq-' + E.name(n);
    games++;
    try {
      for (let i = 0; i < 40 && Date.now() - T0 < SECS * 1000; i++) {
        const v = await page.evaluate(look), r = R(); steps++;
        if (v.over) ends[v.mode + ' ' + v.reason] = (ends[v.mode + ' ' + v.reason] || 0) + 1;
        if (v.intro) { log.push('end titles'); await page.keyboard.press('Escape'); await wait(600); }
        else if (v.dlg === 'dlg-confirm') { const b = pick(['#dc-ok', '#dc-cancel']); log.push(b); await press(b); }
        else if (v.dlg === 'dlg-draft') { const b = pick(['#dd-rand', '#dd-go', '#dd-go', '#dd-cancel']); log.push(b); await press(b); await wait(400); }
        else if (v.dlg) { const b = pick(['#mo-bot', '#mo-local', '#mo-puzzle', '#mo-story', 'close', 'back', 'start', 'start', 'tile']); log.push(b);
          if (b === 'close') await press('#dm-close'); else if (b === 'back') { await page.evaluate(() => history.back()); await wait(200); }
          else if (b === 'start') { for (const x of ['#start-bot', '#start-local', '#sy-start']) if (await page.isVisible(x)) { await press(x); break; } }
          else if (b === 'tile') { if (await page.isVisible('#pz-t-w1-03')) await press('#pz-t-' + pick(['w1-01', 'w2-04', 'h-03'])); }
          else await press(b); }
        else if (v.story) { const b = pick(['#sy-next', '#sy-next', '#sy-next', '#sy-skip', '#sy-auto', '#sy-again', 'tap']); log.push('story ' + b); if (b === 'tap') { if (touch) await page.touchscreen.tap(w / 2, h * .8); else await page.mouse.click(w / 2, h * .8); } else if (await page.isVisible(b)) await press(b); if (await page.isVisible('#sy-play')) { await press('#sy-play'); } await wait(pick([50, 600, 2500])); }
        else if (v.can && r < .62) {
          const now = E.decode(v.st), all = E.legalActions(now), pow = all.filter((x) => x.t !== 'move'), end = all.filter((x) => E.status(E.apply(now, x)).over), pro = all.filter((x) => x.promo || x.castle || x.ep);
          const a = pick(end.length && on(.6) ? end : pro.length && on(.6) ? pro : pow.length && on(.5) ? pow : all), to = a.to ?? a.target; log.push(E.notation(now, a));
          if (v.tgt && v.sel >= 0) { await page.keyboard.press('Escape'); }
          const v2 = await page.evaluate(look);
          const drag = !touch && a.t === 'move' && on(.3);
          if (v2.sel !== a.from && !drag) await press(sq(a.from));
          if (drag) { const A = await page.locator(sq(a.from)).boundingBox(), B = await page.locator(sq(to)).boundingBox(); await page.mouse.move(A.x + A.width / 2, A.y + A.height / 2); await page.mouse.down(); await page.mouse.move((A.x + B.x) / 2 + 20, (A.y + B.y) / 2 + 20, { steps: 3 }); await page.mouse.move(B.x + B.width / 2, B.y + B.height / 2, { steps: 3 }); await page.mouse.up(); log.push('(dragged)'); }
          else { if (a.t !== 'move') await press('#btn-use'); await wait(pick([0, 80])); await press(sq(to)); }
          if (a.promo) await press('#promo-' + a.promo);
          const v3 = await page.evaluate(look);
          if (v3.n <= v.n && !v.clock) bad('action not played by ' + (touch ? 'tap' : drag ? 'drag' : 'click'), { a, v: v2, after: v3 });
          else if (v3.n > v.n) { const got = await page.evaluate((n) => window.__t.S[n] && window.__t.S[n].last, v.n); if (got && (got.from !== a.from || (got.to ?? got.target) !== to || got.t !== a.t)) bad('played something else', { a, got }); }
        }
        else if (r < .68) { if (await page.isEnabled('#btn-undo').catch(() => false) && await page.isVisible('#btn-undo')) { log.push('undo'); await press('#btn-undo'); const x = await page.evaluate(look); if (v.undo && x.n !== v.undo && !x.think) bad('undo', { v, x }); } }
        else if (r < .72) { if (await page.isVisible('#btn-hint')) { log.push('hint'); await press('#btn-hint'); await page.waitForFunction(() => !window.__t.ui.tip || window.__t.ui.tip.a, null, { timeout: 12000 }); if (await page.isVisible('#btn-hint')) { await press('#btn-hint'); log.push('solve'); } } }
        else if (r < .75) { log.push('flip'); await press('#btn-flip'); }
        else if (r < .77) { if (await page.isEnabled('#btn-resign') && await page.isVisible('#btn-resign')) { log.push('resign'); await press('#btn-resign'); } }
        else if (r < .81) { if (await page.isVisible('#btn-again')) { log.push('again'); await press('#btn-again'); } else if (await page.isVisible('#pz-next')) { log.push('next puzzle'); await press('#pz-next'); } }
        else if (r < .85) { log.push('menu'); await press('#btn-mode'); }
        else if (r < .87) { if (await page.isVisible('#btn-learn')) { log.push('tutorial'); await press('#btn-learn'); await wait(400); } }
        else if (r < .90) { log.push('reload'); const was = v.st; await page.reload(); await page.waitForFunction(() => window.__t); const x = await page.evaluate(look); if (x.mode !== v.mode) bad('reload changed the mode', [v.mode, x.mode]); if (x.st !== was && !v.think && !v.clock && !v.wrong && x.n <= v.n) bad('reload changed the board', { was, now: x.st }); }
        else if (r < .92) { const t = page.viewportSize(); log.push('turned'); await page.setViewportSize({ width: t.height, height: t.width }); await wait(300); await page.setViewportSize(t); }
        else if (r < .95 && v.mode === 'puzzle') { const b = pick(['#pz-hint', '#pz-show', '#pz-retry']); if (await page.isVisible(b) && await page.isEnabled(b)) { log.push(b); await press(b); } }
        else { const ms = pick([100, 700, 2000]); log.push('wait ' + ms); await wait(ms); }
        for (const e of errors.splice(0)) bad('error: ' + e.split('\n')[0].slice(0, 160), e.slice(0, 700));
        if (on(.25)) {
          for (let k = 0; k < 60; k++) { const x = await page.evaluate(look); if (!x.think && !x.fin && !x.wrong && (x.orient === x.want)) break; await wait(200); if (k === 59) bad('never at rest', x); }
          await wait(still ? 100 : 1000);
          const x = await page.evaluate(look); if (!x.story && !x.think && !x.fin && !x.dlg && !x.wrong) for (const p of await page.evaluate(rest)) bad(p, { still, off: await page.evaluate(() => window.__off), later: (await wait(1500), await page.evaluate(rest)), v: { mode: x.mode, n: x.n, msg: x.msg, orient: x.orient } });
        }
      }
    } catch (x) { bad('stuck: ' + String(x.message).split('\n')[0].slice(0, 140), { x: String(x.message).slice(0, 900), v: await page.evaluate(look).catch(() => null) }); }
    await ctx.close();
  }
  await browser.close();
  console.log('games', games, 'steps', steps, JSON.stringify(ends)); summary();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
