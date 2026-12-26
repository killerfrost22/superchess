// Page performance probe: bot reply time, main-thread responsiveness and the tutorial's film under CPU throttling (Chromium only).
// Run: node tests/perf-page.js   (exits non-zero only when a limit below is broken)
//
// What it measures, in the real page opened over file://, at CPU throttling 1x, 4x and 6x
// (CDP Emulation.setCPUThrottlingRate):
//  - reply: from the human's move (a2-a3, clicked) to the bot's reply committed on the board (saved and the square
//    labels updated; the piece's slide animation comes after), for all four levels, from three middlegames that
//    test-engine.js times too ('Hard timings': kiwipete, qgd, sicilian), each loaded as a saved game with White to move.
//    Each run reloads the page, so it includes starting the bot's Web Worker.
//  - while Hard thinks (from the first frame after the human's move to the reply): the longest gap between
//    requestAnimationFrame callbacks, the longest long task, and a real square click (sent by Playwright) until the
//    status shows "Wait — the bot is thinking". These show the search stays off the main thread (SPEC §3 "Bot": it runs
//    in a Web Worker); a search on the main thread blocks for as long as it runs. Hard reaches its depth 5 well before
//    its timeMs in these positions, so the probe also times each Hard search in Node and prints whether it is long
//    enough, at 4x, for a main-thread search to break the 200 ms limit (kiwipete and qgd are, on a current Mac).
//  - every bot reply starts one Web Worker (one page load per reply), so none fell back to the main thread.
//  - the tutorial's film (SPEC §3 "Tutorial") on a phone's screen, at 1x and 4x: its busiest quarter of a minute (the studio's
//    name, the war with all 32 pieces, the two queens), played with Auto on. The page's own work per picture (script, style and
//    layout, from CDP's Performance.getMetrics), how many pictures a second it asked for, and its longest long task. How fast the
//    pictures are then drawn depends on the graphics chip, which CI's machines don't have, so that is not judged here.
//
// Limits (generous: other jobs may load the machine; checked at 1x and 4x only, 6x is reported):
//  - reply <= preset timeMs + 350 ms minimum thinking time + 1000 ms slack  (Beginner/Easy 1650, Medium 2050, Hard 2850 ms);
//  - while Hard thinks: longest frame gap < 200 ms, longest long task < 200 ms, click feedback < 200 ms;
//  - the film: under 8 ms of the page's own work per picture (half of what 60 a second leave), no long task of 200 ms or more.
//
// Caveat: Chromium throttles only the page's main thread. CDP refuses the throttle on a worker target ("Operation is
// only supported for pages, not workers"), so the search itself runs at host speed and its depth is not that of a slow
// device; the throttled part is everything the page does on the main thread (input, rendering, timers, the commit).
// Timings are indicative: re-run on an idle machine before reading anything into small differences.
'use strict';
const { launch, NAME, SEEN_INTRO, SEEN_TITLES } = require('./browser');
const path = require('path');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();

if (NAME !== 'chromium') {
  console.log('perf-page: needs Chromium (CDP CPU throttling); PW_BROWSER=' + NAME + ' is not supported, nothing run.');
  process.exit(0);
}

const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const KEY = 'powerchess.v1';
const STUB = () => { window.claude = { use: async () => null }; };
const PRESETS = E.PRESETS;
const RATES = [1, 4, 6];
const CHECKED = new Set([1, 4]);
const SLACK = 1000, MIN_THINK = 350, MAIN_LIMIT = 200;
const POSITIONS = [
  ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -', { w: 10, b: 10 }],
  ['qgd', 'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 8', { w: 8, b: 7 }],
  ['sicilian', 'r2q1rk1/1b2bppp/p2ppn2/1p6/3NP3/1BN1B3/PPP1QPPP/R4RK1 w - - 0 12', { w: 10, b: 10 }]
];

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
function saveData(diff, st) {
  return JSON.stringify({ v: 2, mode: 'bot', settings: { diff, sideChoice: 'w', human: 'w', flipEach: false, flipped: false }, history: [E.encode(st)], online: null });
}

// In the page: play from-to by clicks, then record until the bot's reply is saved (history grows by 2).
function playAndTime({ from, to, key }) {
  const hist = () => { try { return JSON.parse(localStorage.getItem(key)).history.length; } catch (e) { return 0; } };
  const n0 = hist();
  const longs = [];
  const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) longs.push(e); });
  po.observe({ type: 'longtask' });
  const out = { maxGap: 0, frames: 0, click: null };
  // a click while the bot thinks: pointerdown time -> status shows the wait message
  let down = 0;
  const onDown = (e) => { if (/^sq-/.test(e.target.id)) down = e.timeStamp; };
  document.addEventListener('pointerdown', onDown, true);
  const msg = document.getElementById('st-msg');
  const mmo = new MutationObserver(() => { if (down && out.click === null && /bot is thinking/.test(msg.textContent) && /^Wait/.test(msg.textContent)) out.click = performance.now() - down; });
  mmo.observe(msg, { childList: true, characterData: true, subtree: true });
  window.__perf = new Promise((resolve) => {
    let tMove = 0, tStart = 0, tReply = 0, last = 0, done = false;
    const frame = (t) => {
      if (done) return;
      if (!tStart) tStart = t; // skip the frame that paints the human's move
      else { out.maxGap = Math.max(out.maxGap, t - last); out.frames++; }
      last = t;
      requestAnimationFrame(frame);
    };
    const mo = new MutationObserver(() => {
      if (done || hist() < n0 + 2) return;
      done = true; tReply = performance.now();
      if (last) out.maxGap = Math.max(out.maxGap, tReply - last); // a block that ends with the reply has no frame after it
      mo.disconnect();
      setTimeout(() => {
        for (const e of po.takeRecords()) longs.push(e);
        po.disconnect(); mmo.disconnect();
        document.removeEventListener('pointerdown', onDown, true);
        const inside = longs.filter((e) => e.startTime >= tStart && e.startTime < tReply);
        out.longest = inside.reduce((m, e) => Math.max(m, e.duration), 0);
        out.reply = tReply - tMove;
        resolve(out);
      }, 250);
    });
    mo.observe(document.getElementById('hit'), { attributes: true, childList: true, subtree: true });
    document.getElementById('sq-' + from).click();
    tMove = performance.now();
    document.getElementById('sq-' + to).click();
    requestAnimationFrame(frame);
  });
  return n0;
}

(async () => {
  const browser = await launch();
  console.log('browser: ' + NAME + ' ' + browser.version());
  const reply = {}; // reply[rate][diff][pos]
  const resp = []; // [rate, pos, gap, longest, click]
  let workers = 0;
  for (const rate of RATES) {
    reply[rate] = {};
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(STUB);
    await ctx.addInitScript(SEEN_INTRO);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('worker', () => workers++);
    const cdp = await ctx.newCDPSession(page);
    await page.goto(URL);
    await page.waitForSelector('#sq-e2');
    for (const diff of Object.keys(PRESETS)) {
      reply[rate][diff] = {};
      for (const [label, fen, pw] of POSITIONS) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        await page.evaluate(([k, v]) => { sessionStorage.removeItem(k); localStorage.setItem(k, v); }, [KEY, saveData(diff, E.fromFEN(fen, pw))]);
        await page.reload();
        await page.waitForSelector('#sq-a2');
        await page.waitForTimeout(300);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        const box = await page.locator('#sq-h5').boundingBox();
        const n0 = await page.evaluate(playAndTime, { from: 'a2', to: 'a3', key: KEY });
        if (n0 !== 1) throw new Error(label + ': seeded game not loaded (history ' + n0 + ')');
        // the bot thinks from the human's move on, for at least 350 ms: click an empty square while it searches
        if (diff === 'hard') { await page.waitForTimeout(120); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); }
        const r = await page.evaluate(() => window.__perf);
        reply[rate][diff][label] = Math.round(r.reply);
        if (diff === 'hard') resp.push([rate, label, Math.round(r.maxGap), Math.round(r.longest), r.click === null ? null : Math.round(r.click), r.frames]);
        process.stdout.write('.');
      }
    }
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    if (errors.length) check(rate + 'x: no page errors', false, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }
  // the film: a first visit, on a phone's screen
  const film = [];
  for (const rate of [1, 4]) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, reducedMotion: 'no-preference' });
    await ctx.addInitScript(STUB);
    await ctx.addInitScript(SEEN_TITLES);
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Performance.enable');
    await page.goto(URL);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    await page.evaluate(() => {
      const f = window.__film = { n: 0, gap: 0, long: 0, t: performance.now() };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) f.long = Math.max(f.long, e.duration); }).observe({ entryTypes: ['longtask'] });
      let last = 0;
      requestAnimationFrame(function go(t) { if (last) f.gap = Math.max(f.gap, t - last); last = t; f.n++; requestAnimationFrame(go); });
      document.getElementById('sy-auto').click();
    });
    const m0 = await read();
    await page.waitForTimeout(15000);
    const m1 = await read(), f = await page.evaluate(() => Object.assign(window.__film, { s: (performance.now() - window.__film.t) / 1000, on: !!document.querySelector('.film .fl-pc'), at: document.getElementById('sy-say').textContent }));
    const own = (k) => (m1[k] - m0[k]) * 1000 / f.n;
    film.push({ rate, on: f.on, at: f.at, fps: f.n / f.s, script: own('ScriptDuration'), style: own('RecalcStyleDuration') + own('LayoutDuration'), all: own('TaskDuration'), gap: Math.round(f.gap), long: Math.round(f.long), errors });
    await ctx.close();
  }

  await browser.close();
  console.log('');

  /* ---------- tables ---------- */
  const pad = (s, n) => String(s).padStart(n);
  const names = POSITIONS.map((p) => p[0]);
  console.log('\n# Bot reply after the human move (ms, move to reply on the board)');
  console.log('  ' + ['rate', 'bot', ...names, 'limit'].map((s, i) => i < 2 ? String(s).padEnd(7) : pad(s, 9)).join(''));
  for (const rate of RATES) for (const diff of Object.keys(PRESETS)) {
    const lim = PRESETS[diff].timeMs + MIN_THINK + SLACK;
    console.log('  ' + (rate + 'x').padEnd(7) + diff.padEnd(7) + names.map((n) => pad(reply[rate][diff][n], 9)).join('') + pad(CHECKED.has(rate) ? lim : '(info)', 9));
  }
  console.log('\n# Main thread while Hard thinks (ms)');
  console.log('  ' + ['rate', 'position'].map((s) => s.padEnd(10)).join('') + ['frame gap', 'long task', 'click', 'frames'].map((s) => pad(s, 11)).join(''));
  for (const [rate, label, gap, lt, click, frames] of resp) {
    console.log('  ' + (rate + 'x').padEnd(10) + label.padEnd(10) + [gap, lt, click === null ? 'n/a' : click, frames].map((s) => pad(s, 11)).join(''));
  }
  const runs = RATES.length * Object.keys(PRESETS).length * POSITIONS.length;
  const node = POSITIONS.map(([label, fen, pw]) => {
    const s = E.apply(E.fromFEN(fen, pw), { t: 'move', from: E.sq('a2'), to: E.sq('a3') });
    const t0 = Date.now();
    E.bestAction(s, { ...PRESETS.hard, noise: 0 });
    return [label, Date.now() - t0];
  });
  console.log('  Hard search in Node (host speed): ' + node.map(([l, ms]) => l + ' ' + ms + ' ms').join(', ') +
    '; on the main thread at 4x this would block ~' + node.map(([l, ms]) => l + ' ' + ms * 4 + ' ms').join(', '));
  if (!node.some(([, ms]) => ms * 4 >= MAIN_LIMIT)) console.log('  note: every Hard search here is too short for the 4x main-thread limits to tell a worker from the main thread');

  console.log('\n# The tutorial\'s film, its first 15 s on a 390x844 screen (ms per picture)');
  console.log('  ' + 'rate'.padEnd(7) + ['script', 'style', 'all tasks', 'pictures/s', 'worst gap', 'long task'].map((s) => pad(s, 11)).join(''));
  for (const f of film) console.log('  ' + (f.rate + 'x').padEnd(7) + [f.script.toFixed(2), f.style.toFixed(2), f.all.toFixed(2), f.fps.toFixed(0), f.gap, f.long].map((s) => pad(s, 11)).join(''));

  /* ---------- limits ---------- */
  console.log('\n# Limits (1x and 4x)');
  check('every bot reply ran in a Web Worker (' + runs + ' replies, ' + workers + ' workers started)', workers === runs, workers);
  for (const rate of RATES) {
    if (!CHECKED.has(rate)) continue;
    for (const diff of Object.keys(PRESETS)) {
      const lim = PRESETS[diff].timeMs + MIN_THINK + SLACK;
      const worst = Math.max(...names.map((n) => reply[rate][diff][n]));
      check(rate + 'x ' + diff + ': bot replies within ' + lim + ' ms (worst ' + worst + ')', worst <= lim, reply[rate][diff]);
      check(rate + 'x ' + diff + ': bot takes at least the 350 ms minimum thinking time', Math.min(...names.map((n) => reply[rate][diff][n])) >= MIN_THINK - 5, reply[rate][diff]);
    }
    const rows = resp.filter((r) => r[0] === rate);
    check(rate + 'x Hard thinking: longest frame gap < ' + MAIN_LIMIT + ' ms', rows.every((r) => r[2] < MAIN_LIMIT), rows.map((r) => r[1] + ' ' + r[2]).join(', '));
    check(rate + 'x Hard thinking: longest long task < ' + MAIN_LIMIT + ' ms', rows.every((r) => r[3] < MAIN_LIMIT), rows.map((r) => r[1] + ' ' + r[3]).join(', '));
    check(rate + 'x Hard thinking: a square click shows "Wait — the bot is thinking" within ' + MAIN_LIMIT + ' ms', rows.every((r) => r[4] !== null && r[4] < MAIN_LIMIT), rows.map((r) => r[1] + ' ' + r[4]).join(', '));
  }

  for (const f of film) {
    check('film ' + f.rate + 'x: it was playing all along, without errors', f.on && !f.errors.length, [f.at, f.errors.slice(0, 3)]);
    check('film ' + f.rate + 'x: under 8 ms of the page\'s own work per picture (' + (f.script + f.style).toFixed(1) + ')', f.script + f.style < 8, f);
    check('film ' + f.rate + 'x: no long task of ' + MAIN_LIMIT + ' ms or more (' + f.long + ')', f.long < MAIN_LIMIT, f);
  }

  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
