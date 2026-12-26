// Accessibility audit of the built index.html for screen-reader and keyboard-only players over a whole game:
// live announcements, focus after game-changing actions, targeting and promotion by keyboard, names / roles /
// ids / headings across page states, 200% zoom at 1280 px, and forced colours.
// Complements tests/visual.js (contrast, focus rings, targets, dialog trap, keyboard play) and tests/smoke.js (square labels).
// Run: node tests/a11y-page.js   (PW_BROWSER=chromium|firefox|webkit; exits non-zero on any failure)
'use strict';
const { launch, NAME, SEEN_INTRO } = require('./browser');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();

const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const KEY = 'powerchess.v1';
const STUB = () => { window.claude = { use: async () => null }; };
const T = 15000; // generous: several agents run browsers on this machine at once

let failures = 0, passes = 0;
const failList = [];
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else {
    failures++; failList.push(name);
    console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
  }
}
async function step(name, fn) {
  console.log('\n# ' + name);
  try { await fn(); } catch (e) { failures++; failList.push(name + ' (exception)'); console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

/* ---------- positions ---------- */
function boardFromRows(rows) { let out = ''; for (let r = 0; r < 8; r++) out += rows[7 - r]; return out; }
function mk(rows, extra) { return Object.assign(E.newGame(), { b: boardFromRows(rows), cs: '', ply: 20 }, extra); }
function saveData(mode, states, settings) {
  return JSON.stringify({ v: 2, mode, settings: Object.assign({ diff: 'medium', sideChoice: 'w', human: 'w', flipEach: false, flipped: false }, settings || {}), history: states.map((s) => E.encode(s)), online: null });
}
function play(s, from, to) {
  const a = E.legalActions(s).find((x) => x.from === E.sq(from) && x.to === E.sq(to) && x.t === 'move');
  if (!a) throw new Error('fixture: no move ' + from + to);
  return E.apply(s, a);
}
// After White's Ra1-a8+, Black's only legal action is Leap Nh4–g6–f8+ (check on the d7 king).
const LEAP = mk(['.......k', '...K..pp', '........', '........', '.......n', '........', '........', 'R.......'], { pw: { w: 1, b: 2 } });
// After White's Nd5-c7+, Black's only legal action is Cannon Ra7×c7.
const CANNON = mk(['k.......', 'r.......', '........', '...N....', '........', '........', '........', 'RR.....K'], { pw: { w: 1, b: 4 } });
// After White's Ra1-a8+, Black's only legal action is Revive Kh8→Rg8 (Black's captured rook blocks the check).
const REVIVE = mk(['.......k', '......pp', '........', '........', '........', '........', '........', 'R...K...'], { pw: { w: 1, b: 10 }, caps: { w: 'r', b: '' } });
// Black (the bot) to move, in check from the a1 bishop: the only legal action is ...Rxa1#.
const BOTMATE = mk(['r.....bk', '.......p', '........', '........', '........', '........', '......PP', 'B......K'], { turn: 'b', pw: { w: 0, b: 0 } });
// One quiet move short of the 50-move rule; enough material that nothing else ends the game.
const FIFTY = mk(['.......r', '....k...', '........', '........', '........', '........', '........', 'R...K...'], { pw: { w: 0, b: 0 }, half: 99 });
// White can use every power (from tests/smoke.js).
const RICH = mk(['r..qk..r', 'ppp..ppp', '...n....', '........', 'n.B.....', '....P...', '.PP..PPP', 'RN.QK.NR'], { pw: { w: 10, b: 10 }, cs: 'Kkq' });
// Both sides have captured several pieces: White leads by 7.
const CAPS = mk(['r...k...', 'pp......', '........', '........', '........', '........', 'PPPP....', 'R...K..R'], { pw: { w: 3, b: 3 }, caps: { w: 'pppppqnnbb', b: 'PPPPN' } });
const PROMO = mk(['.......k', 'p...P...', '........', '........', '........', '........', 'P.......', '....K...'], { pw: { w: 2, b: 2 } });

/* ---------- page helpers ---------- */
const pageErrors = [];
async function newPage(browser, o) {
  o = o || {};
  const ctx = await browser.newContext({ viewport: o.viewport || { width: 1280, height: 800 }, deviceScaleFactor: o.dsf || 1, reducedMotion: o.reducedMotion || 'no-preference' });
  ctx.setDefaultTimeout(T);
  await ctx.addInitScript(STUB);
  await ctx.addInitScript(SEEN_INTRO);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push((o.tag || 'page') + ': ' + e.message));
  await page.goto(URL);
  await page.waitForSelector('#sq-e2');
  if (o.seed) await seed(page, o.seed);
  return { ctx, page };
}
async function seed(page, data) {
  await page.evaluate(([k, v]) => { sessionStorage.removeItem(k); localStorage.setItem(k, v); }, [KEY, data]);
  await page.reload();
  await page.waitForSelector('#sq-e2');
  await page.waitForTimeout(150);
}
async function readSave(page) { return page.evaluate((k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, KEY); }
async function histLen(page) { const d = await readSave(page); return d && d.history ? d.history.length : 0; }
async function waitHist(page, n, timeout) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeout || T)) { if (await histLen(page) >= n) return true; await page.waitForTimeout(80); }
  return false;
}
// What a screen reader hears from live regions: the text of every live region that isn't hidden.
async function live(page) {
  return page.evaluate(() => [...document.querySelectorAll('[aria-live]:not([aria-live=off]), [role=status], [role=alert], [role=log]')]
    .filter((e) => !e.closest('[hidden]') && !e.closest('[aria-hidden=true]'))
    .map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | '));
}
async function focused(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body || a === document.documentElement) return 'body';
    return (a.id || a.tagName.toLowerCase()) + (a.getAttribute('aria-label') ? ' "' + a.getAttribute('aria-label') + '"' : '');
  });
}
// Keyboard: put focus on a square the way a player does (focus, then arrows only)
async function key(page, k) { await page.keyboard.press(k); }
async function kbSquare(page, name) { await page.focus('#sq-' + name); await key(page, 'Enter'); }
async function kbButton(page, sel) { await page.focus(sel); await key(page, 'Enter'); }
// Arrow from the focused square to another, in White's orientation.
async function arrowTo(page, from, to) {
  const df = to.charCodeAt(0) - from.charCodeAt(0), dr = Number(to[1]) - Number(from[1]);
  for (let i = 0; i < Math.abs(df); i++) await key(page, df > 0 ? 'ArrowRight' : 'ArrowLeft');
  for (let i = 0; i < Math.abs(dr); i++) await key(page, dr > 0 ? 'ArrowUp' : 'ArrowDown');
}

/* ---------- accessibility tree / DOM audit ---------- */
const ROLES = new Set(('alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox ' +
  'complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid gridcell group heading ' +
  'img insertion link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation ' +
  'none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator ' +
  'slider spinbutton status strong subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree ' +
  'treegrid treeitem').split(' '));
async function domAudit(page) {
  return page.evaluate((roles) => {
    const roleSet = new Set(roles);
    const out = { dupIds: [], badRefs: [], noName: [], badRoles: [], labelOnGeneric: [], headings: [] };
    const seen = {};
    for (const e of document.querySelectorAll('[id]')) seen[e.id] = (seen[e.id] || 0) + 1;
    out.dupIds = Object.keys(seen).filter((k) => seen[k] > 1);
    // out of the accessibility tree: hidden, aria-hidden, or not rendered (display:none on it or any ancestor, visibility)
    const hidden = (e) => !!e.closest('[hidden], [aria-hidden=true]') || (e.checkVisibility ? !e.checkVisibility({ visibilityProperty: true })
      : getComputedStyle(e).display === 'none' || getComputedStyle(e).visibility === 'hidden');
    for (const e of document.querySelectorAll('*')) {
      for (const a of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-activedescendant', 'aria-errormessage', 'aria-details', 'for']) {
        const v = e.getAttribute(a);
        if (v) for (const id of v.trim().split(/\s+/)) if (!document.getElementById(id)) out.badRefs.push((e.id || e.tagName.toLowerCase()) + ' ' + a + '=' + id);
      }
      const r = e.getAttribute('role');
      if (r !== null && !r.trim().split(/\s+/).some((x) => roleSet.has(x))) out.badRoles.push((e.id || e.tagName.toLowerCase()) + ' role=' + r);
    }
    const txt = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
    const nameOf = (e) => {
      const lb = e.getAttribute('aria-labelledby');
      if (lb) { const t = lb.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(txt).join(' ').trim(); if (t) return t; }
      const al = (e.getAttribute('aria-label') || '').trim(); if (al) return al;
      if (e.labels && e.labels.length) { const t = [...e.labels].map(txt).join(' ').trim(); if (t) return t; }
      if (/^(BUTTON|A)$/.test(e.tagName) || /button|link|tab|menuitem|option/.test(e.getAttribute('role') || '')) { const t = txt(e); if (t) return t; }
      return (e.getAttribute('title') || e.getAttribute('placeholder') || '').trim();
    };
    const sel = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=checkbox], [role=radio], [role=tab], ' +
      '[role=menuitem], [role=slider], [role=meter], [role=img], [role=dialog], [role=alertdialog], [tabindex]:not([tabindex="-1"])';
    for (const e of document.querySelectorAll(sel)) {
      if (hidden(e)) continue;
      if (!nameOf(e)) out.noName.push((e.id || e.className || e.tagName.toLowerCase()) + (e.getAttribute('role') ? ' [' + e.getAttribute('role') + ']' : ''));
    }
    // aria-label on an element without a role that supports naming is ignored by screen readers
    for (const e of document.querySelectorAll('div[aria-label], span[aria-label], p[aria-label], b[aria-label]')) {
      if (!e.getAttribute('role') && !hidden(e)) out.labelOnGeneric.push(e.id || e.className);
    }
    for (const h of document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role=heading]')) {
      if (hidden(h)) continue;
      const lvl = /^H\d$/.test(h.tagName) ? Number(h.tagName[1]) : Number(h.getAttribute('aria-level') || 2);
      out.headings.push({ lvl, t: txt(h).slice(0, 30), dlg: !!h.closest('[role=dialog], [role=alertdialog]') });
    }
    out.lang = document.documentElement.getAttribute('lang') || '';
    return out;
  }, [...ROLES]);
}
const UNNAMED = /^\s*- (button|checkbox|radio|textbox|combobox|link|meter|img|dialog|alertdialog|slider|switch|tab|menuitem)(?=\s*(\[[^\]]*\])?\s*(:|$))/;
async function auditState(page, label) {
  const a = await domAudit(page);
  check(label + ': ids are unique (4.1.1)', a.dupIds.length === 0, a.dupIds);
  check(label + ': aria-* / for references point at existing ids (1.3.1)', a.badRefs.length === 0, a.badRefs);
  check(label + ': every role is a valid ARIA role (4.1.2)', a.badRoles.length === 0, a.badRoles);
  check(label + ': every control, image, meter and dialog has a name (4.1.2)', a.noName.length === 0, a.noName);
  check(label + ': no aria-label on a role-less div/span (ignored by screen readers, 4.1.2)', a.labelOnGeneric.length === 0, a.labelOnGeneric);
  const snap = (await page.locator('body').ariaSnapshot()).split('\n');
  const unnamed = snap.filter((l) => UNNAMED.test(l));
  check(label + ': accessibility tree has no unnamed controls (4.1.2)', unnamed.length === 0, unnamed.slice(0, 6));
  // headings: page outline starts at one h1 and never skips a level; a dialog starts at its own level
  const main = a.headings.filter((h) => !h.dlg);
  const skips = [];
  for (let i = 1; i < main.length; i++) if (main[i].lvl > main[i - 1].lvl + 1) skips.push(main[i - 1].lvl + '->' + main[i].lvl + ' "' + main[i].t + '"');
  check(label + ': one h1, first in the page, heading levels never skip (1.3.1 / 2.4.6)',
    main.filter((h) => h.lvl === 1).length === 1 && main[0] && main[0].lvl === 1 && skips.length === 0, { skips, outline: main.map((h) => h.lvl + ' ' + h.t) });
  return a;
}

/* ---------- pixels: a tiny PNG decoder (8-bit RGB/RGBA, non-interlaced: what Playwright writes) ---------- */
function decodePNG(buf) {
  let p = 8, w = 0, h = 0, ct = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9];
      if (data[8] !== 8 || data[12] !== 0 || (ct !== 2 && ct !== 6)) throw new Error('unsupported PNG: depth ' + data[8] + ' type ' + ct);
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, stride = w * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(w * h * 3);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[x] = v & 255;
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) out[(y * w + x) * 3 + k] = line[x * bpp + k];
    prev = line;
  }
  return { w, h, px: out };
}
async function squarePixels(page, name) {
  const r = await page.locator('#sq-' + name).boundingBox();
  return decodePNG(await page.screenshot({ clip: { x: Math.round(r.x) + 1, y: Math.round(r.y) + 1, width: Math.floor(r.width) - 2, height: Math.floor(r.height) - 2 }, animations: 'disabled' }));
}
// Share of pixels that differ clearly (any channel by more than 40) between two square images.
function differ(A, B) {
  const w = Math.min(A.w, B.w), h = Math.min(A.h, B.h);
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * A.w + x) * 3, j = (y * B.w + x) * 3;
    if (Math.abs(A.px[i] - B.px[j]) > 40 || Math.abs(A.px[i + 1] - B.px[j + 1]) > 40 || Math.abs(A.px[i + 2] - B.px[j + 2]) > 40) n++;
  }
  return Math.round(n / (w * h) * 1000) / 1000;
}
const VISIBLE = 0.03; // at least 3% of a square's pixels change: a dot, ring or tint a player can see

/* ================= main ================= */
(async () => {
  const t0 = Date.now();
  const browser = await launch();
  console.log('browser: ' + NAME);

  /* ---------- names, roles, ids, headings in every state ---------- */
  await step('Names, roles, ids and headings across page states (1280x800)', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'aria', seed: saveData('local', [RICH]) });
    const a = await auditState(page, 'idle');
    check('html has lang="en" (3.1.1)', /^en\b/i.test(a.lang), a.lang);
    await kbSquare(page, 'g1');
    await auditState(page, 'knight selected');
    await kbButton(page, '#btn-use');
    await auditState(page, 'Leap targeting');
    await key(page, 'Escape'); await key(page, 'Escape');
    await kbButton(page, '#btn-mode');
    await page.waitForSelector('#dlg-mode:not([hidden])');
    await auditState(page, 'mode dialog, bot pane');
    await page.click('#mo-local'); await auditState(page, 'mode dialog, two-player pane');
    await page.click('#mo-online'); await page.waitForTimeout(200); await auditState(page, 'mode dialog, online pane');
    await key(page, 'Escape');
    await kbButton(page, '#btn-resign');
    await page.waitForSelector('#dlg-confirm:not([hidden])');
    await auditState(page, 'resign confirm');
    await page.click('#dc-ok'); await page.waitForTimeout(200);
    await auditState(page, 'game over');
    await seed(page, saveData('local', [PROMO]));
    await kbSquare(page, 'e7'); await arrowTo(page, 'e7', 'e8'); await key(page, 'Enter');
    await page.waitForSelector('#promo:not([hidden])');
    await auditState(page, 'promotion picker');
    await ctx.close();
  });

  /* ---------- phones: the selected piece's card sits under the board without its title row ---------- */
  await step('Names, roles, ids and headings with a piece selected on phones (390x844 and 844x390)', async () => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      const { ctx, page } = await newPage(browser, { viewport, tag: 'aria-phone', seed: saveData('local', [RICH]) });
      await kbSquare(page, 'g1');
      await auditState(page, viewport.width + 'x' + viewport.height + ' knight selected');
      await ctx.close();
    }
  });

  /* ---------- the bot's powers, check and power meters reach the live region ---------- */
  await step('Bot replies by Leap (with check), Cannon and Revive are announced (4.1.3)', async () => {
    const cases = [
      ['Leap', LEAP, 'a1', 'a8'],
      ['Cannon', CANNON, 'd5', 'c7'],
      ['Revive', REVIVE, 'a1', 'a8']
    ];
    for (const [pw, S0, from, to] of cases) {
      const { ctx, page } = await newPage(browser, { tag: 'bot-' + pw, seed: saveData('bot', [S0]) });
      await kbSquare(page, from); await arrowTo(page, from, to); await key(page, 'Enter');
      const S1 = play(S0, from, to);
      const only = E.legalActions(S1);
      const want = 'Medium bot played ' + E.notation(S1, only[0]);
      if (only.length !== 1 || only[0].t !== pw.toLowerCase()) throw new Error('fixture: ' + pw + ' reply is not forced');
      check(pw + ': bot replied', await waitHist(page, 3));
      await page.waitForTimeout(300);
      const said = await live(page);
      check(pw + ': live region says "' + want + '"', said.includes(want), said);
      if (pw === 'Leap') {
        check('Leap: the announcement gives the whole path (start, middle, end square)', /Leap Nh4–g6–f8/.test(said), said);
        check('Leap: the check on your king is announced ("Check — your move")', said.includes('Check — your move'), said);
        check('Leap: keyboard focus stays on the board after the bot replies (2.4.3)', /^sq-/.test(await focused(page)), await focused(page));
        const S2 = E.apply(S1, only[0]);
        const meters = await page.$$eval('[role=meter]', (els) => els.filter((e) => !e.closest('[hidden]')).map((e) => [e.getAttribute('aria-label'), e.getAttribute('aria-valuenow')]));
        check('Leap: power meters expose the new power values (White ' + S2.pw.w + ', Black ' + S2.pw.b + ') (4.1.2)',
          meters.some(([l, v]) => /^White power/.test(l) && v === String(S2.pw.w)) && meters.some(([l, v]) => /^Black power/.test(l) && v === String(S2.pw.b)), meters);
      }
      await ctx.close();
    }
  });

  await step('The bot\'s mating move is announced, not only the result (4.1.3)', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'botmate', seed: saveData('bot', [BOTMATE]) });
    check('bot replied', await waitHist(page, 2));
    await page.waitForTimeout(300);
    const d = await readSave(page);
    const after = E.decode(d.history[1]);
    const san = E.notation(BOTMATE, after.last);
    if (E.legalActions(BOTMATE).length !== 1) throw new Error('fixture: the mate is not forced');
    check('the bot mated (engine status checkmate, 0-1)', E.status(after).reason === 'checkmate' && E.status(after).result === '0-1', E.status(after));
    const said = await live(page);
    check('live region says Checkmate and who won', /Checkmate — Medium bot wins/.test(said), said);
    check('live region names the bot\'s mating move (' + san + ')', said.includes(san), said);
    await ctx.close();
  });

  await step('50-move warning counts individual turns, including a check, until a reset or draw', async () => {
    const near = E.fromFEN('8/8/4k3/8/8/3K4/8/Q7 w - - 98 80', { w: 3, b: 3 });
    const { ctx, page } = await newPage(browser, { tag: 'draw-warning', seed: saveData('local', [near]) });
    check('two turns left', (await live(page)).includes('50-move draw in 2 turns'), await live(page));
    await page.click('#sq-a1'); await page.click('#sq-a2');
    const one = await live(page);
    check('Qa2+ announces both check and the last turn', /check/i.test(one) && /50-move draw in 1 turn\b/.test(one), one);
    await page.click('#sq-e6'); await page.click('#sq-e5');
    const draw = await live(page);
    check('Ke5 ends the countdown with the draw', /Draw by the 50-move rule/.test(draw) && !draw.includes('draw in'), draw);
    await page.click('#btn-undo');
    check('Undo restores the warning', (await live(page)).includes('50-move draw in 1 turn'), await live(page));
    await seed(page, saveData('local', [Object.assign(E.newGame(), { half: 79 })]));
    check('no early warning', !(await live(page)).includes('50-move draw in'));
    await page.click('#sq-g1'); await page.click('#sq-f3');
    check('the warning starts with 20 turns left', (await live(page)).includes('50-move draw in 20 turns'), await live(page));
    await page.click('#sq-e7'); await page.click('#sq-e5');
    check('a pawn move clears it', !(await live(page)).includes('50-move draw in'), await live(page));
    await ctx.close();
  });

  await step('50-move draw is announced (4.1.3)', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'fifty', seed: saveData('local', [FIFTY]) });
    await kbSquare(page, 'e1'); await arrowTo(page, 'e1', 'd1'); await key(page, 'Enter');
    await page.waitForTimeout(250);
    const s = E.decode((await readSave(page)).history[1]);
    check('engine: the move ends the game by the 50-move rule', E.status(s).reason === 'fifty', E.status(s));
    const said = await live(page);
    check('live region says "Draw by the 50-move rule" and ½–½', /Draw by the 50-move rule/.test(said) && /½–½/.test(said), said);
    check('focus stays on the board after the drawing move (2.4.3)', /^sq-/.test(await focused(page)), await focused(page));
    await ctx.close();
  });

  /* ---------- focus and announcements after Undo, resignation and Play again ---------- */
  await step('Undo by keyboard: announced, focus kept (2.4.3, 4.1.3)', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'undo', seed: saveData('bot', [LEAP]) });
    await kbSquare(page, 'a1'); await arrowTo(page, 'a1', 'a8'); await key(page, 'Enter');
    check('bot replied', await waitHist(page, 3));
    await page.waitForTimeout(300);
    const before = await live(page);
    await kbButton(page, '#btn-undo');
    await page.waitForTimeout(300);
    check('Undo took back the pair of moves', (await histLen(page)) === 1, await histLen(page));
    const after = await live(page);
    check('live region changes after Undo, so something is announced', after !== before, after);
    check('live region says that moves were taken back', /undo|took back|taken back|takes back/i.test(after), after);
    check('focus is not dropped to the page body after Undo (the button became disabled)', (await focused(page)) !== 'body', await focused(page));
    await ctx.close();
  });

  await step('Resign, Undo and Play again by keyboard leave focus somewhere sensible (2.4.3)', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'over' });
    await kbButton(page, '#btn-resign');
    await page.waitForSelector('#dlg-confirm:not([hidden])');
    check('resign confirm opens on Keep playing', (await focused(page)) === 'dc-cancel', await focused(page));
    // (Tab order inside the dialog is tests/visual.js's; WebKit on macOS skips buttons on Tab by default)
    await page.focus('#dc-ok'); await key(page, 'Enter');
    await page.waitForTimeout(250);
    const said = await live(page);
    check('resignation announced: "You resigned — Medium bot wins"', /You resigned — Medium bot wins/.test(said), said);
    check('after resigning, focus is not on the page body', (await focused(page)) !== 'body', await focused(page));
    // Undo straight after game over: takes back the resignation, the Undo button becomes disabled
    await kbButton(page, '#btn-undo');
    await page.waitForTimeout(250);
    check('Undo after a resignation reopens the game', (await live(page)).startsWith('Your move'), await live(page));
    check('after Undo of a resignation, focus is not on the page body', (await focused(page)) !== 'body', await focused(page));
    // resign again, then Play again by keyboard
    await kbButton(page, '#btn-resign');
    await page.waitForSelector('#dlg-confirm:not([hidden])');
    await page.focus('#dc-ok'); await key(page, 'Enter');
    await page.waitForTimeout(250);
    check('Play again is reachable as a named button in the live status', await page.getByRole('button', { name: 'Play again' }).isVisible());
    await kbButton(page, '#btn-again');
    await page.waitForTimeout(250);
    check('Play again starts a new game', (await live(page)).startsWith('Your move') && (await histLen(page)) === 1, await live(page));
    check('after Play again, focus is not on the page body', (await focused(page)) !== 'body', await focused(page));
    await ctx.close();
  });

  /* ---------- power targeting by keyboard ---------- */
  await step('Power targeting by keyboard: name, target count, Esc back to the piece (4.1.3, 2.4.3)', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'tgt', seed: saveData('local', [RICH]) });
    await kbSquare(page, 'g1');
    const n = new Set(E.actionsFrom(RICH, E.sq('g1')).filter((a) => a.t === 'leap').map((a) => a.to)).size;
    const desc = await page.evaluate(() => {
      const b = document.getElementById('btn-use');
      const d = (b.getAttribute('aria-describedby') || '').split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map((e) => e.textContent.trim()).join(' ');
      return { name: b.textContent.replace(/\s+/g, ' ').trim(), desc: d };
    });
    check('Use button is named with the power and cost: "Use Leap (2)"', desc.name === 'Use Leap (2)', desc);
    check('Use button\'s description gives the target count: "' + n + ' targets available."', desc.desc === n + ' targets available.', desc);
    await kbButton(page, '#btn-use');
    await page.waitForTimeout(200);
    const said = await live(page);
    check('entering targeting announces the power: "Choose a Leap target"', said.includes('Choose a Leap target'), said);
    check('focus is on the knight while targeting', (await focused(page)).startsWith('sq-g1'), await focused(page));
    await key(page, 'ArrowUp'); await key(page, 'ArrowUp');
    const lbl = await page.evaluate(() => document.activeElement.getAttribute('aria-label'));
    await key(page, 'Escape');
    await page.waitForTimeout(150);
    check('Esc leaves targeting and returns focus to the knight, still selected', (await focused(page)) === 'sq-g1 "g1, white knight, selected"', await focused(page) + ' (was on ' + lbl + ')');
    check('Esc ends the targeting announcement', !/Choose a Leap target/.test(await live(page)), await live(page));
    // Cancel by keyboard does the same
    await kbButton(page, '#btn-use');
    await kbButton(page, '#btn-cancel');
    await page.waitForTimeout(150);
    check('Cancel by keyboard returns focus to the knight', (await focused(page)) === 'sq-g1 "g1, white knight, selected"', await focused(page));
    await ctx.close();
  });

  /* ---------- promotion picker by keyboard ---------- */
  await step('Promotion picker by keyboard: names, Esc, choosing a knight (2.1.1, 4.1.2)', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'promo', seed: saveData('local', [PROMO]) });
    await kbSquare(page, 'e7'); await arrowTo(page, 'e7', 'e8'); await key(page, 'Enter');
    await page.waitForSelector('#promo:not([hidden])');
    const snap = await page.locator('#promo-card').ariaSnapshot();
    check('picker is a dialog named "Choose a promotion piece"', /dialog "Choose a promotion piece"/.test(snap), snap);
    check('choices are buttons named Promote to queen, rook, bishop, knight', ['queen', 'rook', 'bishop', 'knight'].every((p) => snap.includes('button "Promote to ' + p + '"')), snap);
    await key(page, 'Escape');
    await page.waitForTimeout(100);
    check('Esc closes the picker, focus back on the square that opened it, pawn still selected',
      (await page.isHidden('#promo')) && (await focused(page)).startsWith('sq-e8') && /selected/.test(await page.getAttribute('#sq-e7', 'aria-label')), await focused(page));
    await key(page, 'Enter');
    await page.waitForSelector('#promo:not([hidden])');
    for (let i = 0; i < 3; i++) await key(page, 'Tab');
    check('Tab moves through the choices to the knight', (await focused(page)).startsWith('promo-N'), await focused(page));
    await key(page, 'Enter');
    await page.waitForTimeout(250);
    check('Enter promotes to a knight (e8 reads "white knight")', /^e8, white knight/.test(await page.getAttribute('#sq-e8', 'aria-label')), await page.getAttribute('#sq-e8', 'aria-label'));
    check('after promoting, focus is back on the board', /^sq-/.test(await focused(page)), await focused(page));
    await ctx.close();
  });

  /* ---------- 200% zoom ---------- */
  await step('200% zoom at 1280x800 (CSS 640x400): reflow without sideways scroll or lost text (1.4.10)', async () => {
    const { ctx, page } = await newPage(browser, { viewport: { width: 640, height: 400 }, dsf: 2, tag: 'zoom' });
    const audit = async (label) => {
      const r = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const hs = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
        const off = [...document.querySelectorAll('button, input, [role=status], #board')]
          .filter((e) => !e.closest('[hidden]') && e.getBoundingClientRect().width > 0)
          .filter((e) => { const q = e.getBoundingClientRect(); return q.left < -1 || q.right > vw + 1; }).map((e) => e.id || e.className);
        // text cut off by its own box (overflow hidden / ellipsis) in the panels, status, powers card and header
        const clipped = [];
        for (const e of document.querySelectorAll('#panel-top *, #panel-bottom *, #status *, #powers *, claude-header *')) {
          if (e.closest('[hidden]') || !e.getBoundingClientRect().width) continue;
          if (![...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
          const cs = getComputedStyle(e);
          if (e.scrollWidth > e.clientWidth + 1 && /hidden|clip/.test(cs.overflowX)) clipped.push((e.className || e.id) + ' "' + e.textContent.trim().slice(0, 24) + '"');
        }
        return { hs, off, clipped };
      });
      check(label + ': no sideways scroll', r.hs <= 0, r.hs);
      check(label + ': every control and the board within the width', r.off.length === 0, r.off);
      check(label + ': no text cut off in the panels, status or powers card (player names, hints)', r.clipped.length === 0, r.clipped);
    };
    // captures and the material lead must survive the zoom too
    await seed(page, saveData('bot', [CAPS]));
    const caps = await page.evaluate(() => [...document.querySelectorAll('.panel .caps > *')].filter((e) => !e.closest('[hidden]'))
      .map((e) => ({ what: e.getAttribute('aria-label') || e.textContent.trim(), w: e.clientWidth, need: e.scrollWidth })));
    const squashed = caps.filter((c) => c.w + 1 < c.need).map((c) => c.what + ' ' + c.w + '/' + c.need + 'px');
    check('captured pieces and the "+N" material lead are shown whole (not squashed to a sliver)', caps.length >= 3 && squashed.length === 0, squashed);
    await seed(page, saveData('bot', [E.newGame()]));
    await audit('start');
    await page.click('#sq-g1');
    await audit('knight selected');
    await seed(page, saveData('local', [RICH]));
    await page.click('#sq-g1'); await page.locator('#btn-use').scrollIntoViewIfNeeded(); await page.click('#btn-use');
    await audit('Leap targeting');
    const fits = await page.evaluate(() => { const b = document.getElementById('board').getBoundingClientRect(); return b.height <= innerHeight; });
    check('Leap targeting: the whole board fits the zoomed viewport height', fits);
    await key(page, 'Escape');
    await page.click('#btn-mode'); await page.waitForSelector('#dlg-mode:not([hidden])');
    await audit('mode dialog');
    await key(page, 'Escape');
    await seed(page, saveData('local', [PROMO]));
    await page.click('#sq-e7'); await page.click('#sq-e8'); await page.waitForSelector('#promo:not([hidden])');
    await audit('promotion picker');
    await key(page, 'Escape');
    await page.click('#btn-resign'); await page.click('#dc-ok'); await page.waitForTimeout(200);
    await audit('game over');
    await ctx.close();
  });

  /* ---------- forced colours ---------- */
  if (NAME !== 'chromium') console.log('\n# Forced colours: skipped on ' + NAME + ' (its emulation matches the media query but does not force any colours)');
  else await step('Forced colours: board state stays visible (1.4.1, 1.4.11)', async () => {
    const { ctx, page } = await newPage(browser, { tag: 'fc', reducedMotion: 'reduce', seed: saveData('local', [RICH]) });
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    check('forced-colors media query is active', await page.evaluate(() => matchMedia('(forced-colors: active)').matches));
    await page.waitForTimeout(150);
    // light and dark squares (d5 light, e5 dark, both empty)
    const d5 = await squarePixels(page, 'd5'), e5 = await squarePixels(page, 'e5');
    check('light and dark squares are distinguishable', differ(d5, e5) >= VISIBLE * 5, differ(d5, e5));
    // white and black pawns on dark squares (b2, c7)
    const wp = await squarePixels(page, 'b2'), bp = await squarePixels(page, 'c7');
    check('white and black pieces are distinguishable', differ(wp, bp) >= VISIBLE, differ(wp, bp));
    const g1 = await squarePixels(page, 'g1'), f3 = await squarePixels(page, 'f3'), f7 = await squarePixels(page, 'f7');
    await page.click('#sq-g1'); await page.waitForTimeout(150);
    check('the selected piece is marked', differ(g1, await squarePixels(page, 'g1')) >= VISIBLE, differ(g1, await squarePixels(page, 'g1')));
    check('a legal-move square (f3) is marked', differ(f3, await squarePixels(page, 'f3')) >= VISIBLE, differ(f3, await squarePixels(page, 'f3')));
    const pts = E.actionsFrom(RICH, E.sq('g1')).filter((a) => a.t === 'leap' && RICH.b[a.to] === '.').map((a) => E.name(a.to));
    const tgt = pts.find((n) => !E.actionsFrom(RICH, E.sq('g1')).some((a) => a.t === 'move' && E.name(a.to) === n));
    const tBefore = await squarePixels(page, tgt);
    await page.click('#btn-use'); await page.waitForTimeout(150);
    const tAfter = await squarePixels(page, tgt);
    check('a power target (' + tgt + ') is marked', differ(tBefore, tAfter) >= VISIBLE, differ(tBefore, tAfter));
    await key(page, 'Escape'); await key(page, 'Escape');
    await page.click('#sq-c4'); await page.waitForTimeout(150);
    check('a capture square (Bc4xf7) is marked', differ(f7, await squarePixels(page, 'f7')) >= VISIBLE, differ(f7, await squarePixels(page, 'f7')));
    await ctx.close();
  });

  await browser.close();
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));
  console.log('\n' + passes + ' passed, ' + failures + ' failed  (' + NAME + ', ' + Math.round((Date.now() - t0) / 1000) + 's)');
  if (failures) { console.log('\nFailures:\n  - ' + failList.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
