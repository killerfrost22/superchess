// Records the Steam trailer, dist/steam/trailer/trailer.mp4 (STORE.md says how to upload it): the game itself, played with
// the mouse through each power, a win against the bot and a game for two on one device, with captions beside the board and
// the title at the end. The game's clock and animations advance one frame at a time, so the video doesn't depend on how
// fast the computer is.
// Run: npm run make-trailer   (it refreshes app/ first; needs ffmpeg)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { spawn, execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const { chromium, html, TITLE_CSS, measureTitle, title, wide } = require('./art.js');
const { E, save } = require('./games.js');

const DESKTOP = path.resolve(__dirname, '..');
const OUT = path.join(DESKTOP, 'dist/steam/trailer');
const APP = pathToFileURL(path.join(DESKTOP, 'app/index.html')).href + '?shell=desktop';
const FPS = 60;
// A frame is a 1536 by 864 px page drawn a quarter larger, 1920 by 1080: the captions take the left 400 px and the game the
// other 1136, as wide as its board and side column need (the board is as large as in a 1536 px wide window).
const W = 1536, H = 864, SCALE = 1.25, COL = 400;
const MARGIN = 14; // px of the game around the board and its player once the view has closed in
const END = 3.6; // seconds of title at the end

/* ---------- captions ---------- */
const NAME = { P: 'Pawn', N: 'Knight', B: 'Bishop', R: 'Rook', Q: 'Queen', K: 'King' };
const ROW = 'PNBRQK'; // the row of pieces under the caption; each caption lights the ones it is about
const power = (t, text) => {
  const p = E.POWERS.find((x) => x.t === t);
  return { piece: p.piece, kicker: `${NAME[p.piece]} power · costs ${p.cost}`, title: p.name, cost: p.cost, text, lit: p.piece };
};
const CAPTIONS = {
  intro: { kicker: 'Normal chess, except', title: 'every piece has a power', lit: ROW, long: true },
  leap: power('leap', 'Make two knight jumps in one turn.'),
  cannon: power('cannon', 'Destroy a piece up to four squares away, without moving.'),
  pierce: power('pierce', 'Jump over one piece and capture the one behind it.'),
  charge: power('charge', 'Run two squares straight ahead, from anywhere.'),
  convert: power('convert', 'Turn an enemy pawn into your own.'),
  revive: power('revive', 'Save up a full meter to bring back a lost piece.'),
  mate: { kicker: 'Checkmate', title: 'Beat the bot', text: 'Beginner, Easy, Medium or Hard.', lit: '' },
  friends: { kicker: 'Two players', title: 'Pass and play', text: 'Play a friend on the same device.', lit: '' },
};

/* ---------- clips ---------- */
// In order: the game (games.js) as the page saved it (save() options), its caption, and what to click, each with how many
// seconds pass until the next click starts. `cold`: that many clicks happen before the clip's first frame, so it opens in
// the middle of the action. The cursor heads for the next click soon after one, unless the click has `stay` (the board
// turns around first), and fades after the last. A click's options: `zoom`, the view closes in until the board and its
// player fill the height; `unzoom`, it opens out again this many seconds later; `caption`, it replaces the clip's from
// then on, or [caption, this many seconds later]; `poster`, poster.png is the frame this many seconds after the click.
// `expect`: what the status line says at the end.
const CLIPS = [
  { game: 'leap', mode: 'local', caption: 'intro', cold: 2, expect: 'Leap',
    clicks: [['#sq-d4', 0], ['#btn-use', 1.5, { zoom: true, poster: .5, caption: ['leap', 1.2] }], ['#sq-d6', 1.6]] },
  { game: 'cannon', mode: 'local', caption: 'cannon', expect: 'Cannon', clicks: [['#sq-e3', .3], ['#btn-use', .75, { zoom: true }], ['#sq-e7', 1.5]] },
  { game: 'pierce', mode: 'local', caption: 'pierce', expect: 'Pierce', clicks: [['#sq-e4', .3], ['#btn-use', .8, { zoom: true }], ['#sq-e8', 1.5]] },
  { game: 'charge', mode: 'local', caption: 'charge', expect: 'Charge', clicks: [['#sq-e5', .3], ['#btn-use', .7, { zoom: true }], ['#sq-e7', 1.5]] },
  { game: 'convert', mode: 'local', caption: 'convert', expect: 'Convert', clicks: [['#sq-c4', .3], ['#btn-use', .75, { zoom: true }], ['#sq-d5', 1.5]] },
  { game: 'revive', mode: 'local', caption: 'revive', expect: 'Revive', clicks: [['#sq-d2', .3], ['#btn-use', .8, { zoom: true }], ['#sq-c3', 1.6]] },
  { game: 'mate', drop: 1, level: 'medium', caption: 'mate', expect: 'heckmate',
    clicks: [['#sq-f7', .3], ['#btn-use', .75, { zoom: true }], ['#sq-e6', 2.6, { unzoom: .9 }]] },
  { game: 'friends', mode: 'local', flip: true, caption: 'friends', expect: 'Black played Convert',
    clicks: [['#sq-e5', .3], ['#btn-use', .5], ['#sq-f6', 1.2, { stay: true }], ['#sq-e7', .25], ['#btn-use', .5], ['#sq-f6', .9]] },
];

/* ---------- the page around the game ---------- */
const sans = (weight) => `@font-face{font-family:'Alegreya Sans';font-weight:${weight};src:url(data:font/woff2;base64,${fs.readFileSync(path.join(DESKTOP, `fonts/alegreya-sans-${weight}-latin.woff2`), 'base64')})}`;
const LOGO = 200;
const CSS = TITLE_CSS + sans(500) + sans(700) + `
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#14090c}
#col{position:absolute;left:0;top:0;width:${COL}px;height:${H}px;background:radial-gradient(460px 340px at 28% 26%,rgb(161 40 61 / .3),transparent 72%),linear-gradient(#2a0711,#18050a 58%,#14090c);box-shadow:inset -1px 0 0 rgb(236 211 148 / .3)}
#view{position:absolute;left:${COL}px;top:0;width:${W - COL}px;height:${H}px;overflow:hidden}
#game{position:absolute;left:0;top:0;width:${W - COL}px;height:${H}px;border:0;display:block;transform-origin:0 0}
#veil{position:absolute}
.cap{position:absolute;left:40px;top:132px;width:${COL - 80}px;opacity:0}
.cap .ic{display:block;width:96px;height:96px;margin:0 0 10px -8px;filter:drop-shadow(0 0 16px rgb(70 224 238 / .6))}
.k{margin:0;font:700 18px/1.25 'Alegreya Sans';letter-spacing:.14em;text-transform:uppercase;color:#46e0ee}
.plain .k{color:#ecd394}
.t{margin:6px 0 14px;font:700 68px/1.04 Cinzel;color:#f6e3ae;text-shadow:0 3px 12px rgb(0 0 0 / .55);overflow-wrap:normal}
.long .t{font-size:54px;line-height:1.08}
.pips{display:flex;gap:4px;margin:0 0 16px}
.pips i{width:22px;height:9px;border-radius:3px;background:rgb(255 255 255 / .14)}
.pips i.on{background:#46e0ee;box-shadow:0 0 8px rgb(70 224 238 / .7)}
.x{margin:0;font:500 32px/1.2 'Alegreya Sans';color:#f1e4d6;text-wrap:balance}
#row{position:absolute;left:40px;top:560px;display:flex;gap:8.8px}
#row svg{width:46px;height:46px}
#logo{position:absolute;left:40px;bottom:50px}
#veil,#end,#cur{pointer-events:none}
#end{position:absolute;inset:0;opacity:0;z-index:2}
#end img{display:block;width:${W}px;height:${H}px}
#cur{position:absolute;left:0;top:0;width:26px;height:38px;transform-origin:3px 2px;filter:drop-shadow(0 2px 3px rgb(0 0 0 / .5));z-index:3}`;
// fit(): a title word wider than the column gets smaller letters. show(state): the frame's captions, row of pieces, zoom
// with the veil around the board, cursor and title card, as Node works them out for each frame.
const SHOW = `const caps = [...document.querySelectorAll('.cap')], row = [...document.querySelectorAll('#row svg')];
const [game, veil, cur, end] = ['game', 'veil', 'cur', 'end'].map((id) => document.getElementById(id));
window.fit = () => { for (const t of document.querySelectorAll('.t')) for (let s = parseFloat(getComputedStyle(t).fontSize); t.scrollWidth > t.clientWidth; ) t.style.fontSize = --s + 'px'; };
window.show = (s) => {
  for (const c of caps) { const v = s.caps[c.dataset.key]; c.style.opacity = v ? v[0] : 0; c.style.transform = v ? 'translateY(' + v[1] + 'px)' : 'none'; }
  row.forEach((e, i) => { const l = s.row[i]; e.style.opacity = .36 + .64 * l; e.style.filter = l > 0 ? 'drop-shadow(0 0 ' + 12 * l + 'px rgb(70 224 238 / ' + .75 * l + '))' : 'none'; });
  game.style.transform = s.z === 1 ? 'none' : 'translate(' + (1 - s.z) * s.zx + 'px,' + (1 - s.z) * s.zy + 'px) scale(' + s.z + ')';
  const v = s.veil;
  Object.assign(veil.style, v ? { left: v[0] + 'px', top: v[1] + 'px', width: v[2] + 'px', height: v[3] + 'px', borderRadius: v[4], boxShadow: '0 0 0 3000px rgb(20 10 13 / ' + v[5] + ')' } : { boxShadow: 'none' });
  cur.style.transform = 'translate(' + (s.x - 3) + 'px,' + (s.y - 2) + 'px) scale(' + (s.down ? .86 : 1) + ')';
  cur.style.opacity = s.cur;
  end.style.opacity = s.end;
};`;

function framePage(card) {
  const icon = (p, cls = '') => `<svg class="${cls}" viewBox="0 0 100 100"><use href="#p-w${p}" width="100" height="100"/></svg>`;
  // a power's cost as the game shows it, lit segments of a full meter
  const pips = (cost) => `<div class="pips">${Array.from({ length: E.MAXP }, (_, i) => `<i${i < cost ? ' class="on"' : ''}></i>`).join('')}</div>`;
  const caps = Object.entries(CAPTIONS).map(([key, c]) => `<div class="cap${c.long ? ' long' : ''}${c.piece ? '' : ' plain'}" data-key="${key}">` +
    `${c.piece ? icon(c.piece, 'ic') : ''}<p class="k">${c.kicker}</p><p class="t">${c.title}</p>${c.cost ? pips(c.cost) : ''}${c.text ? `<p class="x">${c.text}</p>` : ''}</div>`).join('');
  const logo = title(0, 0, LOGO), lh = Math.ceil(logo.height);
  return html(`<div id="col">${caps}<div id="row">${[...ROW].map((p) => icon(p)).join('')}</div>` +
    `<svg id="logo" width="${LOGO}" height="${lh}" viewBox="0 0 ${LOGO} ${lh}" overflow="visible">${logo.svg}</svg></div>
  <div id="view"><iframe id="game" title="Power Chess"></iframe><div id="veil"></div></div>
  <div id="end"><img src="data:image/png;base64,${card}" alt=""></div>
  <svg id="cur" viewBox="0 0 26 38"><path d="M3 2v28.5l7-6.4 4.4 10.4 4.6-2-4.3-10.1h9.6z" fill="#fff" stroke="#111" stroke-width="1.8" stroke-linejoin="round"/></svg>
  <script>${SHOW}</script>`, CSS);
}

// The title card at the end, as large as the frame is in pixels.
async function drawCard(browser) {
  const w = W * SCALE, h = H * SCALE;
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await measureTitle(page);
  await page.setContent(html(`<svg style="display:block" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${wide(w, h, 'Chess, with powers')}</svg>`, TITLE_CSS));
  await page.evaluate(() => document.fonts.load('700 100px Cinzel'));
  const png = await page.screenshot();
  await page.close();
  return png.toString('base64');
}

/* ---------- recording ---------- */
// Runs in the game: puts each animation where it would be at the page's time, counting from the frame it first showed up
// in. `settle` ends the ones that end, for the first frame of a clip.
function step(settle) {
  const now = performance.now(), born = window.trailerBorn || (window.trailerBorn = new WeakMap());
  for (const a of document.getAnimations()) {
    let b = born.get(a);
    if (!b) born.set(a, (b = { at: now }));
    if (b.done) continue;
    const end = a.effect ? a.effect.getComputedTiming().endTime : 0;
    if (end !== Infinity && (settle || now - b.at >= end)) { a.finish(); b.done = true; continue; }
    a.pause();
    a.currentTime = now - b.at;
  }
}

// ffmpeg, taking PNG frames: H.264 in BT.709 colours, which Steam prefers, with a silent stereo track (the game has no sound)
function encoder(file) {
  const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
    '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000', '-map', '0:v', '-map', '1:a', '-shortest',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-profile:v', 'high', '-level:v', '4.2',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', file], { stdio: ['pipe', 'ignore', 'pipe'] });
  let said = '';
  ff.stderr.on('data', (d) => { said += d; });
  ff.stdin.on('error', () => {}); // ffmpeg stopped early: `done` says why
  const done = new Promise((resolve, reject) => {
    ff.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('make-trailer needs ffmpeg (on a Mac: brew install ffmpeg)') : e));
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error('ffmpeg failed: ' + said.trim()))));
  });
  return {
    write: async (png) => { if (!ff.stdin.write(png)) await Promise.race([once(ff.stdin, 'drain'), done]); },
    end: () => { ff.stdin.end(); return done; },
  };
}

const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function record(browser, card) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'power-chess-trailer-'));
  try {
    fs.writeFileSync(path.join(work, 'frame.html'), framePage(card));
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
    // the game a clip starts from, saved where the page saves it (the frame keeps its sessionStorage from clip to clip); the
    // game's address says which clip (?clip=)
    await ctx.addInitScript((clips) => {
      const c = clips[new URLSearchParams(location.search).get('clip')];
      if (!c || !location.pathname.endsWith('/app/index.html')) return;
      localStorage.setItem('powerchess.v1', c);
      sessionStorage.setItem('powerchess.v1', c);
      sessionStorage.setItem('powerchess.intro', '1'); // no opening titles
      localStorage.removeItem('powerchess.theme');
    }, CLIPS.map((c) => save(c.game, c)));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.install({ time: new Date('2026-01-01T12:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T12:00:01Z'));
    await page.goto(pathToFileURL(path.join(work, 'frame.html')).href);
    await page.evaluate(() => Promise.all([...document.fonts].map((f) => f.load())));
    await page.evaluate(() => window.fit());
    const game = await (await page.$('#game')).contentFrame();
    const cdp = await ctx.newCDPSession(page);
    const ff = encoder(path.join(OUT, 'trailer.mp4'));

    // the cursor as drawn (`mouse`; the real one leaves the game while the drawn one is faded), and when it last appeared and faded
    let n = 0, mouse = [COL + 720, 600], down = false, shown = 0, faded = Infinity, endAt = Infinity, posterAt = -1;
    // zoom, once it starts: { at, out: frames it closes in and opens out again, z, x, y: the point of the game that stays
    // put, hole: [x, y, width, height, top corners' radius, bottom ones'], what the veil leaves visible }
    let cap = { now: CLIPS[0].caption, was: '', at: -FPS }, zoom = null;
    const zoomAt = (f) => {
      const t = zoom ? ease(clamp01((f - zoom.at) / (.6 * FPS))) * (1 - ease(clamp01((f - zoom.out) / (.6 * FPS)))) : 0;
      return { t, z: zoom ? 1 + (zoom.z - 1) * t : 1 };
    };
    // a point of the game where it is on screen at frame `f`
    const onScreen = ([x, y], f = n) => {
      const { z } = zoomAt(f);
      return zoom ? [COL + (1 - z) * zoom.x + z * x, (1 - z) * zoom.y + z * y] : [COL + x, y];
    };
    const captions = () => {
      const m = clamp01((n - cap.at) / (.36 * FPS));
      const out = ease(Math.max(0, 1 - m / .5)), inn = ease(Math.max(0, (m - .3) / .7));
      const caps = { [cap.now]: [inn, 14 * (1 - inn)] };
      if (cap.was && out > 0) caps[cap.was] = [out, -12 * (1 - out)];
      const lit = (key) => [...ROW].map((p) => (CAPTIONS[key].lit.includes(p) ? 1 : 0));
      const to = lit(cap.now), from = cap.was ? lit(cap.was) : to;
      return { caps, row: to.map((v, i) => from[i] + (v - from[i]) * ease(m)) };
    };
    // `k` frames: the clock moves on a frame, the animations follow it, and the frame goes to ffmpeg
    const shoot = async (k = 1) => {
      for (let i = 0; i < k; i++, n++) {
        await page.clock.runFor(Math.round((n + 1) * 1000 / FPS) - Math.round(n * 1000 / FPS));
        const { t, z } = zoomAt(n);
        let veil = null; // everything around the board and its player darkens as the view closes in
        if (zoom) {
          const [hx, hy, hw, hh, r1, r2] = zoom.hole, [x, y] = onScreen([hx, hy]);
          veil = [x - COL, y, z * hw, z * hh, `${z * r1}px ${z * r1}px ${z * r2}px ${z * r2}px`, t];
        }
        await page.evaluate((s) => window.show(s), {
          ...captions(), z, zx: zoom ? zoom.x : 0, zy: zoom ? zoom.y : 0, veil,
          x: mouse[0], y: mouse[1], down, cur: ease(clamp01((n - shown) / (.2 * FPS))) * (1 - ease(clamp01((n - faded) / (.18 * FPS)))),
          end: ease(clamp01((n - endAt) / (.5 * FPS))),
        });
        await game.evaluate(step, false);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { x: 0, y: 0, width: W, height: H, scale: SCALE } });
        const png = Buffer.from(shot.data, 'base64');
        if (n === posterAt) fs.writeFileSync(path.join(OUT, 'poster.png'), png);
        await ff.write(png);
      }
    };
    // seconds a hand takes to move the cursor to `to`
    const travel = (to) => Math.min(.75, Math.max(.3, .28 + Math.hypot(to[0] - mouse[0], to[1] - mouse[1]) / 1400));
    // the clip's first frames: the cursor appears where it is, and a moment passes before it moves
    const start = async () => {
      await game.evaluate(step, true);
      await page.mouse.move(mouse[0], mouse[1]);
      shown = n;
      faded = Infinity;
      await shoot(Math.round(.2 * FPS));
    };
    // The cursor in `secs` to the point of the game `p`, which the zoom may be moving: eased and bowing a little, as a hand
    // moves it.
    const glide = async (p, secs) => {
      const from = mouse, k = Math.round(FPS * secs);
      for (let i = 1; i <= k; i++) {
        const [tx, ty] = onScreen(p), dx = tx - from[0], dy = ty - from[1], len = Math.hypot(dx, dy) || 1;
        const t = i / k, e = t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2, side = Math.sin(Math.PI * e) * Math.min(30, len * .07);
        mouse = [from[0] + dx * e + dy / len * side, from[1] + dy * e - dx / len * side];
        await page.mouse.move(mouse[0], mouse[1]);
        await shoot();
      }
    };
    // where in the game the middle of `sel` is (the zoom doesn't change that)
    const middle = (sel) => game.evaluate((s) => { const e = document.querySelector(s), b = e && e.getBoundingClientRect(); return b && b.width ? [b.x + b.width / 2, b.y + b.height / 2] : null; }, sel);
    // the board's frame and, under it, the player at the bottom with their power meter: [x, y, width, height, the frame's
    // corner radius, the player's]
    const board = () => game.evaluate(() => {
      const f = document.getElementById('frame'), p = document.getElementById('panel-bottom'), b = f.getBoundingClientRect();
      const radius = (e) => parseFloat(getComputedStyle(e).borderTopLeftRadius);
      return [b.x, b.y, b.width, p.getBoundingClientRect().bottom - b.y, radius(f), radius(p)];
    });
    const press = async () => {
      await page.mouse.down();
      down = true;
      await shoot(3);
      await page.mouse.up();
      down = false;
    };

    for (const [i, clip] of CLIPS.entries()) {
      await game.goto(APP + '&clip=' + i);
      for (let tries = 0; !(await game.evaluate(() => document.fonts.size > 0)); tries++) {
        if (tries > 100) throw new Error('the game never loaded its fonts');
        await wait(50);
      }
      await game.evaluate(() => Promise.all([...document.fonts].map((f) => f.load())));
      await page.clock.runFor(400); // what the page started with
      zoom = null;
      if (i) cap = { now: clip.caption, was: cap.now, at: n };
      let extra = 0; // seconds the cursor takes longer to the next click
      for (const [k, [sel, after, opts = {}]] of clip.clicks.entries()) {
        const p = await middle(sel);
        if (!p) throw new Error(`${clip.game}: nothing to click at ${sel}`);
        const cold = k < (clip.cold || 0);
        if (cold) {
          mouse = onScreen(p);
          await page.mouse.click(mouse[0], mouse[1]);
        } else {
          if (k === (clip.cold || 0)) await start();
          await glide(p, travel(onScreen(p)) + extra);
          await press();
        }
        if (opts.caption) {
          const [now, later = 0] = [].concat(opts.caption);
          cap = { now, was: cap.now, at: n + Math.round(later * FPS) };
        }
        if (opts.poster) posterAt = n + Math.round(opts.poster * FPS);
        if (opts.zoom) {
          // The board with its labels and the player under it come to fill the height in the middle of the game's part of
          // the frame; the point that stays put is where that view and the whole one meet. The veil leaves them visible.
          const [bx, by, bw, bh, r1, r2] = await board(), z = H / (bh + 2 * MARGIN);
          zoom = { at: n, out: Infinity, z, x: ((W - COL) / 2 - z * (bx + bw / 2)) / (1 - z), y: (H / 2 - z * (by + bh / 2)) / (1 - z), hole: [bx - 2, by - 2, bw + 4, bh + 4, r1 + 2, r2 + 2] };
        }
        if (k < clip.clicks.length - 1) {
          const now = cold ? 0 : opts.stay ? after : Math.min(after, .12);
          await shoot(Math.round(now * FPS));
          extra = after - now;
          continue;
        }
        // the last click: the cursor fades, and the real one leaves the game so that nothing in it lights up under the zoom
        faded = n;
        await page.mouse.move(COL / 2, H / 2);
        if (opts.unzoom) zoom.out = n + Math.round(opts.unzoom * FPS);
        await shoot(Math.round(after * FPS));
      }
      const status = await game.evaluate(() => ['st-msg', 'st-sub'].map((id) => document.getElementById(id).textContent).join(' · '));
      if (!status.includes(clip.expect)) throw new Error(`${clip.game}: the status line says "${status}", not "${clip.expect}"`);
      console.log(`make-trailer: ${clip.game} (${(n / FPS).toFixed(1)} s) ${status}`);
    }
    endAt = n;
    await shoot(Math.round(END * FPS));
    await ff.end();
    if (errors.length) throw new Error('the game failed while recording: ' + errors.join('; '));
    return n;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  let frames;
  try {
    frames = await record(browser, await drawCard(browser));
  } finally {
    await browser.close();
  }
  const file = path.join(OUT, 'trailer.mp4');
  const { format } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,bit_rate,size', '-of', 'json', file]));
  console.log(`make-trailer: wrote dist/steam/trailer/trailer.mp4 (${frames} frames, ${(+format.duration).toFixed(1)} s, 1920 by 1080 at ${FPS} fps, ` +
    `${(format.bit_rate / 1e6).toFixed(1)} Mbit/s, ${(format.size / 1048576).toFixed(0)} MB) and poster.png`);
})().catch((e) => { console.error(e); process.exit(1); });
