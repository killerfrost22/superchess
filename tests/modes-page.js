// Game options through the real page (MODES.md E, H): the "Game options" group of the mode dialog (its switches, the clock,
// keyboard, focus, phones, both themes), that the options are remembered and applied to the new game (a standard game has
// no `opt`), the header's summary, a shuffled start, Power Surge's meters, and the clocks: their display, highlight and red
// under 20 s, the increment, the bot's thinking time, a time-out and its draw against a lone king, no Undo, the pause
// while a dialog is open, a reload that continues with the time passed, the options in the online Create box and online saves
// with options (protocol v:7), King of the hill (the switch, the frame, square names, the win, Solve's reasons, no
// material draw, time-outs against a lone king, the bot taking the hill), Three-check (the switch, the panels' marks,
// "First check", the third check's result, the bot's, Solve's reasons, forced colours, phones) and Atomic (the switch, the
// blast preview and its words, a blast, a blown-up king, the bot's, a king that can't capture, Solve, forced colours, phones).
// Time is Playwright's fake clock (page.clock), so the clock checks are exact.
// Run: node tests/modes-page.js   (exits non-zero on any failure)
'use strict';
const { launch, NAME, SEEN_INTRO } = require('./browser');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const E = require('../engine.js')();

const URL = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const SHOTS = path.resolve(__dirname, '../shots', NAME === 'chromium' ? '' : NAME);
fs.mkdirSync(SHOTS, { recursive: true });
const KEY = 'powerchess.v1';
const STUB = () => { window.claude = { use: async () => null }; };
const T0 = Date.UTC(2026, 0, 1, 12);
const STD_BACK = 'RNBQKBNR';

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
async function step(name, fn) {
  console.log('\n# ' + name);
  try { await fn(); } catch (e) { failures++; console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

/* ---------- page helpers ---------- */
const errors = [];
function saveData(mode, states, extra) {
  return JSON.stringify(Object.assign({ v: 2, mode, settings: { diff: 'medium', sideChoice: 'w', human: 'w', flipEach: false, flipped: false },
    history: states.map((s) => E.encode(s)), online: null }, extra || {}));
}
// o: { mode, states, extra (more save fields), viewport, theme, fake (pause the page's clock at T0 + 10 s after loading) }
async function open(browser, o) {
  const ctx = await browser.newContext({ viewport: o.viewport || { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(SEEN_INTRO);
  await ctx.addInitScript(STUB);
  if (o.theme) await ctx.addInitScript((t) => {
    const set = () => { if (document.documentElement) { document.documentElement.setAttribute('data-theme', t); return true; } return false; };
    if (!set()) { const mo = new MutationObserver(() => { if (set()) mo.disconnect(); }); mo.observe(document, { childList: true }); }
  }, o.theme);
  const page = await ctx.newPage();
  const tag = o.tag || 'page';
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message));
  // the bot's search runs in a Worker in real time, outside the fake clock: hold() keeps its requests (also through a
  // reload) until release(), so that fake time can pass while the bot thinks (the page falls back to the main thread
  // only after timeMs + 6 s)
  await ctx.addInitScript(() => {
    if (typeof Worker !== 'function') return;
    const send = Worker.prototype.postMessage, held = [];
    Worker.prototype.postMessage = function (m) { if (sessionStorage.getItem('test.hold')) held.push([this, m]); else send.call(this, m); };
    window.__release = () => { sessionStorage.removeItem('test.hold'); for (const [w, m] of held.splice(0)) send.call(w, m); };
  });
  if (o.fake) await page.clock.install({ time: T0 });
  await page.goto(URL);
  await page.waitForSelector('#sq-e2');
  if (o.fake) await page.clock.pauseAt(T0 + 10000);
  if (o.states) await seed(page, saveData(o.mode || 'bot', o.states, o.extra));
  return { ctx, page };
}
async function seed(page, json) {
  await page.evaluate(([k, v]) => { sessionStorage.removeItem(k); localStorage.setItem(k, v); }, [KEY, json]);
  await page.reload();
  await page.waitForSelector('#sq-e2');
}
const now = (page) => page.evaluate(() => Date.now());
const txt = (page, sel) => page.evaluate((s) => document.querySelector(s).textContent, sel);
const status = (page) => page.evaluate(() => document.getElementById('st-msg').textContent + ' | ' + document.getElementById('st-sub').textContent);
// this tab's save (a tab keeps its own game in sessionStorage)
const saved = (page) => page.evaluate((k) => JSON.parse(sessionStorage.getItem(k)), KEY);
// the clock's text for ms left, as the page shows it
const shown = (ms) => ms < 10000 ? '0:0' + (Math.floor(ms / 100) / 10).toFixed(1) : Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
const states = async (page) => (await saved(page)).history.map((x) => E.decode(x));
const modeLabel = (page) => txt(page, '#mode-label');
// a side's clock as shown: its text, what a screen reader reads, running / red, hidden
const clockOf = (page, side) => page.evaluate((sd) => {
  const P = document.querySelector('.panel[data-side=' + sd + ']'), c = P.querySelector('.clock');
  return { t: c.querySelector('.ct').textContent, say: c.querySelector('.vh').textContent, run: c.classList.contains('run'), low: c.classList.contains('low'),
    hidden: c.hidden || getComputedStyle(c).display === 'none', role: c.getAttribute('role'), live: c.getAttribute('aria-live') };
}, side);
async function startFromDialog(page, mode, o) {
  await page.click('#btn-mode');
  await page.click(mode === 'local' ? '#mo-local' : '#mo-bot');
  if (o.side) await page.click('#pane-bot label:has(input[name=side][value="' + o.side + '"])');
  for (const [id, on] of [['#opt-surge', !!o.surge], ['#opt-shuffle', !!o.shuffle], ['#opt-draft', !!o.draft], ['#opt-hill', !!o.hill], ['#opt-check3', !!o.check3],
    ['#opt-atomic', !!o.atomic]]) {
    if ((await page.isChecked(id)) !== on) await page.click(id);
  }
  await page.click('#game-opts label:has(input[name=clock][value="' + (o.clock || 'off') + '"])');
  await page.click(mode === 'local' ? '#start-local' : '#start-bot');
  if (await page.isVisible('#dlg-confirm')) await page.click('#dc-ok');
}
const move = async (page, a, b) => { await page.click('#sq-' + a); await page.click('#sq-' + b); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hold = (page) => page.evaluate(() => sessionStorage.setItem('test.hold', '1'));
const timed = (fen, clock, pw) => Object.assign(E.fromFEN(fen, pw || { w: 0, b: 0 }), { opt: { surge: false, shuffle: false, clock } });
// a King of the hill position, with any other options in o
const onHill = (fen, pw, o) => E.decode(E.encode(Object.assign(E.fromFEN(fen, pw || { w: 0, b: 0 }), { opt: Object.assign({ surge: false, shuffle: false, clock: null, hill: true }, o || {}) })));
// the hill frame against the four centre squares' buttons: does it cover exactly d4, e4, d5 and e5?
const frameOnHill = (page) => page.evaluate(() => {
  const f = document.getElementById('hill');
  if (f.hidden || !f.checkVisibility()) return false;
  const r = f.getBoundingClientRect(), sq = ['d4', 'e4', 'd5', 'e5'].map((n) => document.getElementById('sq-' + n).getBoundingClientRect());
  const near = (x, y) => Math.abs(x - y) <= 1;
  return near(r.left, Math.min(...sq.map((s) => s.left))) && near(r.right, Math.max(...sq.map((s) => s.right))) &&
    near(r.top, Math.min(...sq.map((s) => s.top))) && near(r.bottom, Math.max(...sq.map((s) => s.bottom)));
});
// a Three-check position: chk = the checks each side has given
const onCheck3 = (fen, chk, pw) => E.decode(E.encode(Object.assign(E.fromFEN(fen, pw || { w: 0, b: 0 }), { chk, opt: { surge: false, shuffle: false, clock: null, check3: true } })));
// each panel's check marks: how many are lit, what a screen reader hears (null without them)
const marks = (page) => page.evaluate(() => ['w', 'b'].map((sd) => {
  const c = document.querySelector('.panel[data-side=' + sd + '] .caps .chk');
  return c ? { on: c.querySelectorAll('i.on').length, n: c.children.length, say: c.getAttribute('aria-label'), role: c.getAttribute('role'), first: c === c.parentNode.firstChild } : null;
}));
// an Atomic position
const onAtomic = (fen, pw) => E.decode(E.encode(Object.assign(E.fromFEN(fen, pw || { w: 0, b: 0 }), { opt: { surge: false, shuffle: false, clock: null, atomic: true } })));
// the squares the blast preview marks, a1..h8
const blastMarks = (page) => page.evaluate(() => {
  const sq = [...document.querySelectorAll('#hit .sq')];
  return [...document.querySelectorAll('#bg i')].map((c, i) => (c.classList.contains('blast') ? sq[i].id.slice(3) : null)).filter(Boolean).sort();
});
// a drafted position: each side's picks as 'AABAAB' (P N B R Q K; B = the draft power)
const drafted = (fen, meters, w, b) => E.decode(E.encode(Object.assign(E.fromFEN(fen, meters || { w: 0, b: 0 }), { opt: { surge: false, shuffle: false, clock: null, pw: { w, b } } })));
const DRAFT_NAMES = E.POWERS.filter((p) => !p.std).map((p) => p.name);
const STD_NAMES = E.POWERS.filter((p) => p.std).map((p) => p.name);
// the draft panel's costs in its order: each piece type's standard power, then its draft one (Revive's 10 is the 11th)
const DRAFT_COSTS = [0, 1, 2, 3, 4, 5].flatMap((i) => [E.POWERS[i].cost, E.POWERS[i + 6].cost]).map(String);
// each draft choice's cost as written beside its diamonds, and whether the number lies whole inside its card
const draftCosts = (page) => page.evaluate(() => [...document.querySelectorAll('#dd-list .dd-card')].map((c) => {
  const p = c.querySelector('.dd-top .pips'), t = p.firstChild, r = document.createRange();
  r.selectNode(t);
  const b = r.getBoundingClientRect(), k = c.getBoundingClientRect();
  return { n: t.nodeType === 3 ? t.textContent : '', in: b.width > 0 && b.left >= k.left && b.right <= k.right && b.top >= k.top && b.bottom <= k.bottom,
    color: getComputedStyle(p).color, bg: getComputedStyle(c).backgroundColor };
}));
// the draft panel's choice per piece type, as letters
const panelPicks = (page) => page.evaluate(() => 'PNBRQK'.split('').map((P) => document.querySelector('input[name=dr-' + P + ']:checked').value).join(''));
const label = (page, sq) => page.getAttribute('#sq-' + sq, 'aria-label');
const listNames = (page) => page.$$eval('#pc-list .nm', (els) => els.map((e) => e.textContent));
const picksShown = (page) => page.evaluate(() => ['w', 'b'].map((sd) => { const e = document.querySelector('.panel[data-side=' + sd + '] .picks'); return e.hidden ? '' : e.textContent; }));

(async () => {
  const t0 = Date.now();
  const browser = await launch();

  await step('The mode dialog\'s game options: names, roles, keyboard, focus trap, shown for the bot and two players only', async () => {
    const { ctx, page } = await open(browser, { tag: 'dialog' });
    check('a fresh page plays a standard game: no options in its state', !(await states(page))[0].opt);
    check('the board opens with a visible Play menu for the current opponent', !(await page.isVisible('#dlg-mode')) &&
      (await page.innerText('#btn-mode')) === 'Play: Medium bot', await page.innerText('#btn-mode'));
    await page.click('#btn-mode');
    const snap = await page.locator('#dlg-mode').ariaSnapshot();
    check('a "Game options" group', /group "Game options"/.test(snap), snap);
    check('Power Surge and Shuffle start are switches, off', /switch "Power Surge"(?! \[checked)/.test(snap) && /switch "Shuffle start"(?! \[checked)/.test(snap), snap);
    check('the clock is a radio group: Off, 3+2, 5+3, 10+5, Off chosen', /group "Clock"/.test(snap) && /radio "Off" \[checked\]/.test(snap) && /radio "3\+2"/.test(snap) && /radio "5\+3"/.test(snap) && /radio "10\+5"/.test(snap), snap);
    const desc = await page.evaluate(() => ['opt-surge', 'opt-shuffle'].map((id) => document.getElementById(document.getElementById(id).getAttribute('aria-describedby')).textContent));
    check('each switch is described', desc[0] === 'Both sides start with 1 power. Each normal move earns 2 instead of 1.' &&
      desc[1] === 'The back-rank pieces start in a random order, the same for both sides. No castling.', desc);
    check('shown under Play the bot', await page.isVisible('#game-opts') && await page.evaluate(() => document.getElementById('pane-bot').contains(document.getElementById('game-opts'))));
    await page.click('#mo-local');
    check('shown under Two players, before its Start game', await page.isVisible('#game-opts') && await page.evaluate(() => {
      const o = document.getElementById('game-opts'), s = document.getElementById('start-local');
      return document.getElementById('pane-local').contains(o) && !!(o.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING);
    }));
    await page.click('#mo-online');
    check('under Online, in the Create a game box, before Create game', await page.evaluate(() => {
      const o = document.getElementById('game-opts'), c = document.getElementById('on-create');
      return c.parentNode.contains(o) && !!(o.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING);
    }));
    await page.click('#mo-bot');
    // keyboard: Tab reaches the switches, Space turns one on, Tab keeps going round inside the dialog
    await page.focus('#opt-surge');
    await page.keyboard.press('Space');
    check('Space turns the Power Surge switch on', await page.isChecked('#opt-surge'));
    await page.keyboard.press('Tab');
    check('Tab goes on to Shuffle start', (await page.evaluate(() => document.activeElement.id)) === 'opt-shuffle');
    const seen = new Set();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      seen.add(await page.evaluate(() => (document.getElementById('dlg-mode').contains(document.activeElement) ? 'in:' : 'out:') + (document.activeElement.id || document.activeElement.value || document.activeElement.tagName)));
    }
    check('focus stays inside the dialog and comes round to the options again', [...seen].every((x) => x.startsWith('in:')) && seen.has('in:opt-surge') && seen.has('in:start-bot'), [...seen]);
    await page.keyboard.press('Escape');
    await page.click('#btn-mode');
    check('options not started are not kept: closing the dialog forgets the switch', !(await page.isChecked('#opt-surge')));
    await page.keyboard.press('Escape');
    await ctx.close();
  });

  await step('On a phone, Start game stays on screen under the long list of options', async () => {
    const { ctx, page } = await open(browser, { viewport: { width: 390, height: 700 } });
    const inView = (id) => page.evaluate((id) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
    }, id);
    await page.click('#btn-mode');
    await page.click('#mo-bot');
    check('the bot pane\'s Start game shows without scrolling the dialog', await inView('start-bot'));
    await page.click('#mo-local');
    check('the two-player pane\'s Start game too', await inView('start-local'));
    await page.click('#mo-bot');
    await page.focus('#opt-atomic');
    check('a switch focused from the keyboard is not under the Start game row', await page.evaluate(() => {
      const a = document.getElementById('opt-atomic').getBoundingClientRect(), b = document.querySelector('#pane-bot > .dlg-actions').getBoundingClientRect();
      return a.bottom <= b.top;
    }));
    await page.keyboard.press('Escape');
    await ctx.close();
  });

  await step('Options are remembered, applied to the new game and summed up in the header; New game and Play again keep them', async () => {
    const { ctx, page } = await open(browser, { fake: true, tag: 'apply' });
    await startFromDialog(page, 'bot', { surge: true, shuffle: true, clock: '5+3' });
    let s = (await states(page))[0];
    check('the new game\'s state has the options', JSON.stringify(s.opt) === JSON.stringify({ surge: true, shuffle: true, clock: { base: 300, inc: 3 } }), s.opt);
    const set = (await saved(page)).settings;
    check('the settings remember them', set.surge === true && set.shuffle === true && set.clock === '5+3', set);
    check('the header sums them up', (await modeLabel(page)) === 'Medium bot · Surge · Shuffle · 5+3', await modeLabel(page));
    check('the Play button names the full game and offers to change mode', (await page.getAttribute('#btn-mode', 'aria-label')) === 'Play: Medium bot · Surge · Shuffle · 5+3. Change game mode');
    await page.reload(); await page.waitForSelector('#sq-e2');
    await page.click('#btn-mode');
    check('after a reload the dialog shows them', await page.isChecked('#opt-surge') && await page.isChecked('#opt-shuffle') && await page.isChecked('#game-opts input[value="5+3"]'));
    await page.keyboard.press('Escape');
    const backs = new Set([s.b.slice(0, 8)]);
    for (let i = 0; i < 3; i++) {
      await page.click('#btn-new');
      if (await page.isVisible('#dlg-confirm')) await page.click('#dc-ok');
      s = (await states(page))[0];
      backs.add(s.b.slice(0, 8));
      if (!s.opt || !s.opt.surge || !s.opt.shuffle || !s.opt.clock || s.opt.clock.base !== 300 || s.opt.clock.inc !== 3) break;
    }
    check('New game keeps the mode and the options', JSON.stringify(s.opt) === JSON.stringify({ surge: true, shuffle: true, clock: { base: 300, inc: 3 } }) && (await modeLabel(page)) === 'Medium bot · Surge · Shuffle · 5+3', [s.opt, await modeLabel(page)]);
    check('…with a fresh shuffle each time', backs.size > 1, [...backs]);
    await startFromDialog(page, 'local', { clock: '3+2' });
    check('two players with a clock: "Two players · 3+2"', (await modeLabel(page)) === 'Two players · 3+2', await modeLabel(page));
    s = (await states(page))[0];
    check('…and only the clock in its state', JSON.stringify(s.opt) === JSON.stringify({ surge: false, shuffle: false, clock: { base: 180, inc: 2 } }), s.opt);
    await page.click('#btn-resign'); await page.click('#dc-ok');
    await page.click('#btn-again');
    s = (await states(page));
    check('Play again keeps the options and starts the clocks full', s.length === 1 && s[0].opt && s[0].opt.clock.base === 180 && (await clockOf(page, 'w')).t === '3:00', [s.length, (await clockOf(page, 'w')).t]);
    await startFromDialog(page, 'bot', {});
    s = (await states(page))[0];
    check('everything off again: a standard game, no opt, and the header just names the bot', !('opt' in s) && (await modeLabel(page)) === 'Medium bot' && (await clockOf(page, 'w')).hidden, [s.opt, await modeLabel(page)]);
    check('…its state is exactly the standard start', E.encode(s) === E.encode(E.newGame()));
    await ctx.close();
  });

  await step('Phones: the dialog\'s options and a timed game fit 360 px in both themes, text at least 13 px; the header truncates', async () => {
    for (const theme of ['dark', 'light']) {
      const { ctx, page } = await open(browser, { viewport: { width: 360, height: 740 }, theme, tag: 'phone-' + theme });
      await page.click('#btn-mode');
      await page.locator('#game-opts').scrollIntoViewIfNeeded();
      const m = await page.evaluate(() => {
        const small = [];
        for (const e of document.querySelectorAll('#game-opts *')) {
          if (!e.offsetParent || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          if (parseFloat(getComputedStyle(e).fontSize) < 13) small.push(e.textContent.trim().slice(0, 20));
        }
        const r = (id) => document.getElementById(id).getBoundingClientRect();
        return { sw: document.documentElement.scrollWidth, small, sw1: r('opt-surge').height, row: document.querySelector('#game-opts .switch').getBoundingClientRect().height,
          seg: [...document.querySelectorAll('#game-opts .seg-row span')].map((s) => s.getBoundingClientRect().height) };
      });
      check(theme + ': no sideways scroll with the dialog open', m.sw <= 360, m.sw);
      check(theme + ': no option text under 13 px', m.small.length === 0, m.small);
      check(theme + ': 44 px targets (switch rows, clock choices)', m.row >= 44 && m.seg.every((h) => h >= 44), m);
      await page.screenshot({ path: path.join(SHOTS, 'modes-dialog-360-' + theme + '.png') });
      await page.keyboard.press('Escape');
      await startFromDialog(page, 'bot', { surge: true, shuffle: true, clock: '5+3' });
      const h = await page.evaluate(() => {
        const l = document.getElementById('mode-label'), c = document.querySelector('#panel-bottom .clock').getBoundingClientRect();
        return { sw: document.documentElement.scrollWidth, cut: l.scrollWidth > l.clientWidth, ell: getComputedStyle(l).textOverflow, right: c.right, fs: parseFloat(getComputedStyle(document.querySelector('#panel-bottom .clock')).fontSize) };
      });
      check(theme + ': a timed game has no sideways scroll, its clock inside the screen and at least 13 px', h.sw <= 360 && h.right <= 360 && h.fs >= 13, h);
      check(theme + ': the long header label is cut with an ellipsis', h.cut && h.ell === 'ellipsis', h);
      await page.screenshot({ path: path.join(SHOTS, 'modes-game-360-' + theme + '.png') });
      await ctx.close();
    }
  });

  await step('Shuffle start through the page: a shuffled back rank, mirrored, and no castling', async () => {
    const { ctx, page } = await open(browser, { tag: 'shuffle' });
    await startFromDialog(page, 'local', { shuffle: true });
    const s = (await states(page))[0];
    const back = s.b.slice(0, 8);
    check('not the standard setup, Black mirrors White, no castling rights', back !== STD_BACK && s.b.slice(56) === back.toLowerCase() && s.cs === '', [back, s.cs]);
    check('the board shows it: a1 holds that piece', new RegExp('^a1, white ' + { R: 'rook', N: 'knight', B: 'bishop', Q: 'queen', K: 'king' }[back[0]]).test(await page.getAttribute('#sq-a1', 'aria-label')), await page.getAttribute('#sq-a1', 'aria-label'));
    check('the header says Shuffle', (await modeLabel(page)) === 'Two players · Shuffle', await modeLabel(page));
    // the same game with White's knights, bishops, queen and pawns gone: the king may only step, never castle
    const bare = Object.assign({}, s, { b: s.b.split('').map((c, i) => ((i < 8 && 'NBQ'.includes(c)) || (i < 16 && c === 'P') ? '.' : c)).join('') });
    await seed(page, saveData('local', [bare]));
    const k = back.indexOf('K');
    await page.click('#sq-' + 'abcdefgh'[k] + '1');
    const moves = await page.$$eval('#hit .sq', (els) => els.filter((e) => /legal move/.test(e.getAttribute('aria-label'))).map((e) => e.id.slice(3)));
    check('with an open back rank the king\'s moves are single steps: no castling', moves.length > 0 && moves.every((m) => Math.abs('abcdefgh'.indexOf(m[0]) - k) <= 1), moves);
    await ctx.close();
  });

  await step('Power Surge through the page: both meters start at 1, a normal move earns 2, the card says so', async () => {
    const { ctx, page } = await open(browser, { tag: 'surge' });
    await startFromDialog(page, 'local', { surge: true });
    const pv = () => page.evaluate(() => ['w', 'b'].map((sd) => document.querySelector('.panel[data-side=' + sd + '] .pv').textContent));
    check('both meters start at 1', (await pv()).join() === '1,1', await pv());
    check('the meters say so to screen readers', (await page.getAttribute('.panel[data-side=w] .meter', 'aria-label')) === 'White power: 1 of 10');
    check('the first turn\'s hint: a normal move earns 2', (await txt(page, '#pc-hint')) === 'White: select a piece to play. Each normal move earns 2 power, a capture 1 more.', await txt(page, '#pc-hint'));
    await move(page, 'e2', 'e4');
    check('White\'s normal move earns 2: 3', (await pv()).join() === '3,1', await pv());
    await move(page, 'd7', 'd5');
    await move(page, 'e4', 'd5');
    check('a capture adds 1 more: White 6', (await pv()).join() === '6,3', await pv());
    const old = { ...E.newGame({ surge: true, shuffle: true, seed: 9 }), pw: { w: 3, b: 3 } };
    await seed(page, saveData('local', [old]));
    check('an unplayed older Surge game keeps its shuffle but starts at 1', (await pv()).join() === '1,1' && (await states(page))[0].b === old.b);
    const played = E.apply(old, { t: 'move', from: E.sq('e2'), to: E.sq('e4') });
    await seed(page, saveData('local', [old, played]));
    check('a game already underway keeps its meters', (await pv()).join() === '5,3', await pv());
    await page.click('#btn-undo');
    check('taking back the move restores the original meters', (await pv()).join() === '3,3', await pv());
    await ctx.close();
  });

  await step('Clocks: m:ss, the running one highlighted, tenths under 10 s and red under 20 s, the increment', async () => {
    const { ctx, page } = await open(browser, { fake: true, tag: 'clock' });
    check('no clocks in an untimed game', (await clockOf(page, 'w')).hidden && (await clockOf(page, 'b')).hidden);
    await startFromDialog(page, 'local', { clock: '3+2' });
    let w = await clockOf(page, 'w'), b = await clockOf(page, 'b');
    check('both show 3:00; White\'s runs from the start', w.t === '3:00' && b.t === '3:00' && w.run && !b.run, [w, b]);
    check('a timer for screen readers, not a live region', w.role === 'timer' && !w.live && w.say === 'White’s clock: 3 minutes, running' && b.say === 'Black’s clock: 3 minutes', [w.say, b.say]);
    await page.clock.runFor(1500);
    w = await clockOf(page, 'w');
    check('1.5 s later White has 2:58', w.t === '2:58' && (await clockOf(page, 'b')).t === '3:00', w.t);
    await page.clock.runFor(8500); // 10 s gone
    await move(page, 'e2', 'e4');
    w = await clockOf(page, 'w'); b = await clockOf(page, 'b');
    check('after White\'s move: 2:50 + 2 s increment = 2:52, and Black\'s clock runs', w.t === '2:52' && !w.run && b.run, [w, b]);
    check('…the save keeps both times and when Black\'s turn began', JSON.stringify((await saved(page)).clock) === JSON.stringify({ w: 172000, b: 180000, at: await now(page) }), (await saved(page)).clock);
    await page.clock.runFor(160500); // Black: 19.5 s left
    b = await clockOf(page, 'b');
    check('under 20 s: red', b.t === '0:19' && b.low && b.run, b);
    await page.clock.runFor(10000); // 9.5 s
    b = await clockOf(page, 'b');
    check('under 10 s: tenths', b.t === '0:09.5' && b.say === 'Black’s clock: 9 seconds, running', b);
    await page.screenshot({ path: path.join(SHOTS, 'modes-clock-low.png') });
    await move(page, 'e7', 'e5');
    b = await clockOf(page, 'b');
    check('Black\'s increment: 11.5 s, back to seconds, still red, no longer highlighted', b.t === '0:11' && b.low && !b.run, b);
    check('Undo is disabled in a timed game', await page.isDisabled('#btn-undo'));
    await ctx.close();
  });

  await step('A time-out ends the game: the result and the log say so; Play again; the bot\'s own time-out', async () => {
    const { ctx, page } = await open(browser, { fake: true, tag: 'flag' });
    await startFromDialog(page, 'local', { clock: '3+2' });
    await move(page, 'e2', 'e4');
    await page.clock.runFor(180000);
    check('at 0:00.0 the game is not over yet', (await clockOf(page, 'b')).t === '0:00.0' && /^Black to move/.test(await status(page)), await status(page));
    await page.clock.runFor(1); // the time-out comes as soon as the clock passes 0
    check('Black ran out: White wins', (await status(page)) === 'Black ran out of time — White wins | Result 1–0', await status(page));
    check('the log ends with it', (await txt(page, '#moves li.res')) === '1–0 · Black ran out of time — White wins', await txt(page, '#moves li.res'));
    const h = await states(page);
    check('the last state ended on time', h[h.length - 1].end && h[h.length - 1].end.reason === 'time' && h[h.length - 1].end.result === '1-0', h[h.length - 1].end);
    const b = await clockOf(page, 'b');
    check('Black\'s clock stopped at 0:00.0', b.t === '0:00.0' && !b.run, b);
    check('the board is locked', (await page.$$eval('#hit .sq.own', (e) => e.length)) === 0);
    const wStop = (await clockOf(page, 'w')).t;
    await page.clock.runFor(5000);
    check('time stops once the game is over', (await clockOf(page, 'w')).t === wStop && (await clockOf(page, 'b')).t === '0:00.0', [wStop, (await clockOf(page, 'w')).t]);
    await page.click('#btn-again');
    check('Play again: full clocks again', (await clockOf(page, 'w')).t === '3:00' && (await clockOf(page, 'b')).t === '3:00' && (await states(page)).length === 1);
    // the bot runs out while it thinks: you play Black, and the bot (White) has 1 s left
    await hold(page);
    await seed(page, saveData('bot', [E.newGame({ clock: { base: 180, inc: 2 } })], { settings: { diff: 'medium', sideChoice: 'b', human: 'b' }, clock: { w: 1000, b: 180000, at: await now(page) } }));
    check('the bot is thinking with 1 s left', /thinking/.test(await status(page)) && (await clockOf(page, 'w')).t === '0:01.0', await status(page));
    await page.clock.runFor(1001);
    check('the bot ran out of time while thinking: you win', (await status(page)) === 'Medium bot ran out of time — you win | Result 0–1', await status(page));
    await page.evaluate(() => window.__release());
    await sleep(1500);
    await page.clock.runFor(1000);
    check('…and its search, done after all, plays nothing', (await states(page)).length === 2, (await states(page)).length);
    await ctx.close();
  });

  await step('A time-out against a lone king is a draw', async () => {
    const lone = timed('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', { base: 180, inc: 2 });
    const { ctx, page } = await open(browser, { fake: true, mode: 'local', states: [lone], extra: { clock: { w: 5000, b: 180000, at: T0 + 10000 } }, tag: 'lone' });
    check('White has 5 s', (await clockOf(page, 'w')).t === '0:05.0', await clockOf(page, 'w'));
    await page.clock.runFor(5001);
    check('White ran out, Black has only its king: a draw', (await status(page)) === 'White ran out of time — a draw, as Black has only its king | Result ½–½', await status(page));
    const h = await states(page);
    check('…the engine\'s result', h[h.length - 1].end.result === '1/2-1/2' && h[h.length - 1].end.reason === 'time');
    // against the bot, your own lone king: the bot's time-out is a draw too
    const bot = timed('4k3/8/8/8/8/8/r7/4K3 b - - 0 1', { base: 180, inc: 2 });
    await hold(page);
    await seed(page, saveData('bot', [bot], { clock: { w: 180000, b: 1000, at: await now(page) } }));
    await page.clock.runFor(1001);
    check('the bot ran out against your lone king: a draw', (await status(page)) === 'Medium bot ran out of time — a draw, as you have only your king | Result ½–½', await status(page));
    await ctx.close();
  });

  await step('The bot\'s thinking time counts on its clock', async () => {
    const { ctx, page } = await open(browser, { fake: true, tag: 'botclock' });
    await hold(page);
    await startFromDialog(page, 'bot', { side: 'b', clock: '3+2' });
    const start = (await saved(page)).clock.at;
    check('the bot (White) is thinking and its clock runs', /thinking/.test(await status(page)) && (await clockOf(page, 'w')).run, await status(page));
    await page.clock.runFor(5000);
    check('5 s into its thinking the bot\'s clock shows 2:55', (await clockOf(page, 'w')).t === '2:55', (await clockOf(page, 'w')).t);
    await page.evaluate(() => window.__release());
    // the search answers in real time; the page's own timers only move when the fake clock does
    for (let i = 0; i < 200 && (await states(page)).length < 2; i++) { await page.clock.runFor(10); await sleep(25); }
    const h = await states(page), c = (await saved(page)).clock;
    check('the bot moved', h.length === 2, h.length);
    check('all its thinking came off its clock, then the 2 s increment', c && c.at - start >= 5000 && c.w === 180000 - (c.at - start) + 2000 && c.b === 180000, [c, start]);
    check('now your clock runs', (await clockOf(page, 'b')).run);
    await ctx.close();
  });

  await step('The clock stops while a dialog, the opening titles or the promotion picker is open', async () => {
    const promo = timed('8/4P2k/8/8/8/8/8/4K3 w - - 0 5', { base: 300, inc: 3 }); // move 5: a game in progress, so New game asks
    const { ctx, page } = await open(browser, { fake: true, mode: 'local', states: [promo], extra: { clock: { w: 60000, b: 60000, at: T0 + 10000 } }, tag: 'pause' });
    check('White has 1:00', (await clockOf(page, 'w')).t === '1:00');
    for (const [what, openIt, ms] of [
      ['the resign confirm', async () => { await page.click('#btn-resign'); }, 30000],
      ['the new-game confirm', async () => { await page.click('#btn-new'); }, 30000],
      ['the mode dialog', async () => { await page.click('#btn-mode'); }, 30000],
      // Credits plays the opening titles; they end by themselves after 19 s
      ['the opening titles', async () => { await page.click('#btn-credits'); }, 15000]
    ]) {
      const before = await clockOf(page, 'w');
      await openIt();
      await page.clock.runFor(ms);
      const during = await clockOf(page, 'w');
      check(what + ': the paused clock neither looks nor reads as running', !during.run && !during.say.includes('running'), during);
      await page.keyboard.press('Escape');
      check(what + ': ' + ms / 1000 + ' s pass with no time off White\'s clock', during.t === before.t, [before.t, during.t]);
      await page.clock.runFor(1000);
      check(what + ': closed, the clock runs on', (await clockOf(page, 'w')).t !== before.t, (await clockOf(page, 'w')).t);
    }
    const before = (await clockOf(page, 'w')).t;
    await move(page, 'e7', 'e8');
    check('the promotion picker is open', await page.isVisible('#promo'));
    await page.clock.runFor(30000);
    check('the promotion picker: no time passes', (await clockOf(page, 'w')).t === before, [(await clockOf(page, 'w')).t, before]);
    await page.click('#promo-Q');
    const c = (await saved(page)).clock;
    check('promoted: White lost only the 4 s the dialogs and titles were closed, then got the 3 s increment', c.w === 59000 && c.b === 60000, c);
    await ctx.close();
  });

  await step('Reloading a paused offline game charges only the time actually played', async () => {
    const s = timed('8/4P2k/8/8/8/8/8/4K3 w - - 0 5', { base: 180, inc: 2 });
    for (const [label, openIt] of [
      ['mode menu', (p) => p.click('#btn-mode')],
      ['resign question', (p) => p.click('#btn-resign')],
      ['promotion', (p) => move(p, 'e7', 'e8')],
      ['credits', (p) => p.click('#btn-credits')]
    ]) {
      const { ctx, page } = await open(browser, { tag: label, fake: true, mode: 'local', states: [s], extra: { clock: { w: 12000, b: 60000, at: T0 + 10000 } } });
      await page.clock.runFor(2000);
      await openIt(page);
      await page.clock.runFor(15000);
      const paused = await clockOf(page, 'w');
      check(label + ': still 10 seconds left, not announced as running', paused.t === '0:10' && !paused.run && !paused.say.includes('running'), paused);
      await page.reload(); await page.waitForSelector('#sq-e2');
      const back = await clockOf(page, 'w');
      check(label + ': a reload resumes at 10 seconds, without a time-out', back.t === '0:10' && back.run && !(await states(page)).at(-1).end, back);
      await page.clock.runFor(1000);
      await page.reload(); await page.waitForSelector('#sq-e2');
      const again = await clockOf(page, 'w');
      check(label + ': the next reload counts the second played since resuming', again.t === '0:09.0' && again.run, again);
      await ctx.close();
    }
  });

  await step('A reload continues the clocks, with the time the page was closed taken off', async () => {
    const { ctx, page } = await open(browser, { fake: true, tag: 'reload' });
    await startFromDialog(page, 'local', { clock: '5+3' });
    await page.clock.runFor(4000);
    await move(page, 'e2', 'e4'); // White: 296 + 3 = 299 s
    await page.clock.runFor(20000); // Black: 280 s
    await page.reload(); await page.waitForSelector('#sq-e2');
    check('after a reload White 4:59, Black 4:40 and still running', (await clockOf(page, 'w')).t === '4:59' && (await clockOf(page, 'b')).t === '4:40' && (await clockOf(page, 'b')).run,
      [(await clockOf(page, 'w')).t, (await clockOf(page, 'b')).t]);
    // the page closed for a minute: the save's `at` is when Black's turn began, 20 s before
    const d = await saved(page);
    const p2 = page;
    await p2.goto('about:blank');
    await p2.clock.pauseAt(d.clock.at + 80000);
    await p2.goto(URL); await p2.waitForSelector('#sq-e2');
    check('opened a minute later: Black has 3:40', (await clockOf(p2, 'b')).t === '3:40', (await clockOf(p2, 'b')).t);
    // closed for longer than Black had: the game ended on time when it is opened again
    await seed(p2, JSON.stringify(Object.assign({}, d, { clock: Object.assign({}, d.clock, { at: d.clock.at - 300000 }) })));
    await p2.clock.runFor(100);
    check('opened after Black\'s time ran out: White wins on time', (await status(p2)) === 'Black ran out of time — White wins | Result 1–0', await status(p2));
    // a background tab: its timers stop, but the clock is right as soon as it shows again
    await seed(p2, JSON.stringify(d));
    await p2.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); });
    await p2.clock.fastForward(30000); // jumps time; the page's timers fire at most once
    await p2.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
    const want = shown(300000 - ((await now(p2)) - d.clock.at));
    check('a tab shown again 30 s later: Black\'s clock is right (' + want + ')', (await clockOf(p2, 'b')).t === want && /^3:/.test(want), (await clockOf(p2, 'b')).t);
    await ctx.close();
  });

  await step('Online (protocol v:7): an online save with options or a time-out is resumed', async () => {
    const { ctx, page } = await open(browser, { tag: 'online' });
    // an online game in the save whose state has options: resumed, its options in the header
    const st = E.newGame({ surge: true });
    await seed(page, JSON.stringify({ v: 2, mode: 'online', settings: {}, history: [E.encode(st)], online: { code: 'ABCD', role: 'host', side: 'w', g: 1, s: 0 } }));
    check('a saved online game with options is resumed', (await modeLabel(page)) === 'Online · ABCD · Surge' && (await states(page))[0].opt.surge === true, await modeLabel(page));
    // the same state saved as a bot game is played
    await seed(page, saveData('bot', [st]));
    check('the same state as a bot game is resumed', (await modeLabel(page)) === 'Medium bot · Surge' && (await states(page))[0].opt.surge === true, await modeLabel(page));
    // a time-out in an online save shows, as in a two-player save
    const out = E.flag(E.newGame(), 'w');
    await seed(page, JSON.stringify({ v: 2, mode: 'online', settings: {}, history: [E.encode(E.newGame()), E.encode(out)], online: { code: 'ABCD', role: 'host', side: 'w', g: 1, s: 1 } }));
    check('a saved online game that ended on time is resumed', (await modeLabel(page)) === 'Online · ABCD' && (await txt(page, '#st-msg')) === 'You ran out of time — your friend wins',
      [await modeLabel(page), await status(page)]);
    await seed(page, saveData('local', [E.newGame(), out]));
    check('a two-player game that ended on time shows its result', (await status(page)) === 'White ran out of time — Black wins | Result 0–1', await status(page));
    await ctx.close();
  });

  await step('The guide explains the game modes', async () => {
    const { ctx, page } = await open(browser, { tag: 'guide' });
    const g = await page.evaluate(() => [...document.querySelectorAll('#ex-modes h3, #ex-modes li b')].map((e) => e.textContent));
    check('a "Game modes" block on Power Surge, Shuffle start, Power draft, King of the hill, Three-check, Atomic, Clocks and Puzzles',
      g.join('|') === 'Game modes|Power Surge:|Shuffle start:|Power draft:|King of the hill:|Three-check:|Atomic:|Clocks:|Puzzles:', g);
    const d = await page.evaluate(() => ({ h: document.getElementById('draft-h').textContent, tag: document.getElementById('draft-h').tagName,
      cards: [...document.querySelectorAll('#pgrid-draft .pcard')].map((c) => [c.querySelector('h4').textContent, c.querySelector('.pc-kind').textContent, c.querySelector('p').textContent]),
      std: document.querySelectorAll('#pgrid .pcard').length, cap: document.getElementById('ex-capture').textContent }));
    check('a "Draft powers" sub-section (h3) after the six standard cards', d.h === 'Draft powers' && d.tag === 'H3' && d.std === 6, d);
    check('…with the six draft powers\' cards, names, costs and rules from the engine', JSON.stringify(d.cards) === JSON.stringify(E.POWERS.filter((p) => !p.std).map((p) => [p.name,
      { P: 'Pawn', N: 'Knight', B: 'Bishop', R: 'Rook', Q: 'Queen', K: 'King' }[p.piece] + ' draft power · costs ' + p.cost, p.text])), d.cards);
    check('the meter explainer counts the draft powers\' captures', d.cap === 'Capturing an enemy piece by any means (a move, en passant, Leap, Cannon or Pierce, and in a draft Step, Phase, Vault or Rampage) gives 1 more. Convert, Revive, Sidestep and Blink take no piece, so they give none.', d.cap);
    await page.click('#rule-blink .rule-back');
    check('a draft card\'s "Back to board" works', (await page.evaluate(() => document.activeElement.id)).startsWith('sq-'));
    await ctx.close();
  });

  await step('King of the hill: the switch, the header, the frame, square names, a king reaching the hill wins, Play again', async () => {
    const { ctx, page } = await open(browser, { tag: 'hill' });
    await page.click('#btn-mode');
    const snap = await page.locator('#game-opts').ariaSnapshot();
    check('a "King of the hill" switch, off, described', /switch "King of the hill"/.test(snap) && !(await page.isChecked('#opt-hill')) &&
      (await txt(page, '#opt-hill-d')) === 'A king that reaches a centre square (d4, e4, d5 or e5) wins at once.', snap);
    await page.focus('#opt-draft');
    await page.keyboard.press('Tab');
    check('Tab goes from Power draft to it', (await page.evaluate(() => document.activeElement.id)) === 'opt-hill');
    await page.keyboard.press('Escape');
    check('a standard game: no frame, no hill in the squares\' names', !(await frameOnHill(page)) && (await label(page, 'd4')) === 'd4, empty', await label(page, 'd4'));
    await startFromDialog(page, 'local', { hill: true });
    const s0 = (await states(page))[0];
    check('the new game\'s state has opt.hill and the standard start', JSON.stringify(s0.opt) === JSON.stringify({ surge: false, shuffle: false, clock: null, hill: true }) &&
      s0.b === E.newGame().b, s0.opt);
    check('the settings remember it', (await saved(page)).settings.hill === true);
    check('the header says "Two players · Hill"', (await modeLabel(page)) === 'Two players · Hill', await modeLabel(page));
    check('a frame round d4, e4, d5 and e5', await frameOnHill(page));
    await page.click('#btn-flip');
    check('…also with the board turned', await frameOnHill(page));
    await page.click('#btn-flip');
    check('the four squares say so after the piece, the others don\'t', (await label(page, 'd4')) === 'd4, empty, hill square' &&
      (await label(page, 'e5')) === 'e5, empty, hill square' && (await label(page, 'c4')) === 'c4, empty' && (await label(page, 'e2')) === 'e2, white pawn', await label(page, 'd4'));
    await page.click('#sq-e2');
    check('…and before a move\'s target', (await label(page, 'e4')) === 'e4, empty, hill square, legal move', await label(page, 'e4'));
    await page.keyboard.press('Escape');
    // 1. e3 e6 2. Ke2 Ke7 3. Kd3 Kd6 4. Kd4
    for (const [a, b] of [['e2', 'e3'], ['e7', 'e6'], ['e1', 'e2'], ['e8', 'e7'], ['e2', 'd3'], ['e7', 'd6']]) await move(page, a, b);
    check('a king a step from the hill: the game goes on', /^White to move/.test(await status(page)), await status(page));
    await move(page, 'd3', 'd4');
    check('White\'s king reaches d4: "King of the hill — White wins"', (await status(page)) === 'King of the hill — White wins | White played Kd4 · Result 1–0', await status(page));
    check('the log ends with it', (await txt(page, '#moves li.res')) === '1–0 · King of the hill — White wins', await txt(page, '#moves li.res'));
    check('the board is locked', (await page.$$eval('#hit .sq.own', (e) => e.length)) === 0);
    check('d4: "d4, white king, hill square"', (await label(page, 'd4')) === 'd4, white king, hill square', await label(page, 'd4'));
    await page.screenshot({ path: path.join(SHOTS, 'modes-hill-won.png') });
    await page.click('#btn-again');
    const s1 = await states(page);
    check('Play again keeps the hill', s1.length === 1 && s1[0].opt && s1[0].opt.hill === true && (await modeLabel(page)) === 'Two players · Hill', s1[0].opt);
    // New game from the dialog with everything off: no hill, no frame
    await startFromDialog(page, 'local', {});
    check('switched off: no opt, no frame', !('opt' in (await states(page))[0]) && !(await frameOnHill(page)) && (await modeLabel(page)) === 'Two players');
    // an online save with the hill is resumed with it
    await seed(page, JSON.stringify({ v: 2, mode: 'online', settings: {}, history: [E.encode(E.newGame({ hill: true }))], online: { code: 'ABCD', role: 'host', side: 'w', g: 1, s: 0 } }));
    check('an online save with the hill: "Online · ABCD · Hill", and the frame', (await modeLabel(page)) === 'Online · ABCD · Hill' && await frameOnHill(page), await modeLabel(page));
    await ctx.close();
  });

  await step('King of the hill: no material draw, a time-out loses against a lone king, the bot takes the hill, Solve says why', async () => {
    const { ctx, page } = await open(browser, { fake: true, tag: 'hill-end', mode: 'local', states: [onHill('4k3/8/8/8/8/8/8/4K3 w - - 0 1')] });
    check('bare kings play on', /^White to move/.test(await status(page)) && (await page.$$eval('#hit .sq.own', (e) => e.length)) === 1, await status(page));
    // White (rook and king) runs out of time against a lone king: Black wins, no draw
    const lone = onHill('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', null, { clock: { base: 180, inc: 2 } });
    await seed(page, saveData('local', [lone], { clock: { w: 3000, b: 180000, at: await now(page) } }));
    await page.clock.runFor(3001);
    check('a time-out against a lone king loses: "White ran out of time — Black wins"', (await status(page)) === 'White ran out of time — Black wins | Result 0–1', await status(page));
    // the bot (Black) a step from the hill takes it
    await seed(page, saveData('bot', [onHill('8/8/3k4/8/8/8/8/4K3 b - - 0 1')]));
    // the search answers in real time; the page's own timers only move when the fake clock does
    for (let i = 0; i < 200 && (await states(page)).length < 2; i++) { await page.clock.runFor(10); await sleep(25); }
    check('the bot\'s king reaches the hill: "King of the hill — Medium bot wins"', /^King of the hill — Medium bot wins \| Medium bot played K[de]5 · Result 0–1$/.test(await status(page)), await status(page));
    // your own king: the line under it says where it stands
    await seed(page, saveData('bot', [onHill('4k3/8/8/8/8/4K3/8/8 w - - 0 1')]));
    await move(page, 'e3', 'e4');
    check('your king reaches e4: "King of the hill — you win", "White’s king reached e4"', (await status(page)) === 'King of the hill — you win | White’s king reached e4 · Result 1–0', await status(page));
    await ctx.close();
    // Hint and Solve: the winning step, and the one action that keeps the other king off the hill
    const { ctx: c2, page: p2 } = await open(browser, { mode: 'local', states: [onHill('r3k3/pp6/8/8/8/4K3/8/7R w - - 0 1', { w: 3, b: 3 })], tag: 'hill-hint' });
    await p2.click('#btn-hint');
    await p2.waitForFunction(() => /^Try the /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
    check('Hint: the king', (await status(p2)) === 'Try the king on e3 | Make a normal move with it', await status(p2));
    await p2.click('#btn-hint');
    await p2.waitForFunction(() => /^Play /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
    check('Solve: "Your king reaches the hill, so this wins"', /^Play K[de]4 \| Your king reaches the hill, so this wins · choose [de]4 to play it$/.test(await status(p2)), await status(p2));
    await p2.keyboard.press('Enter');
    check('choosing it wins', /^King of the hill — White wins/.test(await status(p2)), await status(p2));
    await seed(p2, saveData('local', [onHill('r6k/8/8/8/8/4K3/8/8 b - - 0 1')]));
    await p2.click('#btn-hint');
    await p2.waitForFunction(() => /^Try the /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
    await p2.click('#btn-hint');
    await p2.waitForFunction(() => /^Play /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
    check('Solve: Ra4 "keeps the white king off the hill"', /^Play Ra4 \| (.* · )?[Kk]eeps the white king off the hill( · .*)? · choose a4 to play it$/.test(await status(p2)), await status(p2));
    await c2.close();
    // forced colours: the frame is drawn in system colours
    const fc = await browser.newContext({ forcedColors: 'active', viewport: { width: 900, height: 900 } });
    await fc.addInitScript(SEEN_INTRO);
    await fc.addInitScript(STUB);
    const p3 = await fc.newPage();
    await p3.goto(URL); await p3.waitForSelector('#sq-e2');
    await seed(p3, saveData('local', [E.newGame({ hill: true })]));
    const col = await p3.evaluate(() => getComputedStyle(document.getElementById('hill')).borderTopColor);
    check('under forced colours the frame takes a system colour, not brass', await frameOnHill(p3) && col !== 'rgb(201, 162, 74)', col);
    await p3.screenshot({ path: path.join(SHOTS, 'modes-hill-forced.png') });
    await fc.close();
    for (const theme of ['dark', 'light']) {
      const { ctx: c4, page: p4 } = await open(browser, { viewport: { width: 360, height: 740 }, theme, mode: 'local', states: [E.newGame({ hill: true })], tag: 'hill-' + theme });
      check(theme + ', 360 px: the frame on the hill, no sideways scroll', await frameOnHill(p4) && (await p4.evaluate(() => document.documentElement.scrollWidth)) <= 360);
      await p4.screenshot({ path: path.join(SHOTS, 'modes-hill-360-' + theme + '.png') });
      await c4.close();
    }
  });

  await step('Three-check: the switch, the header, the panels\' marks, "First check", a third check wins, Play again', async () => {
    const { ctx, page } = await open(browser, { tag: 'check3' });
    await page.click('#btn-mode');
    const snap = await page.locator('#game-opts').ariaSnapshot();
    check('a "Three-check" switch, off, described', /switch "Three-check"/.test(snap) && !(await page.isChecked('#opt-check3')) &&
      (await txt(page, '#opt-check3-d')) === 'Give check three times to win.', snap);
    await page.focus('#opt-hill');
    await page.keyboard.press('Tab');
    check('Tab goes from King of the hill to it', (await page.evaluate(() => document.activeElement.id)) === 'opt-check3');
    await page.keyboard.press('Escape');
    check('a standard game: no check marks', (await marks(page)).every((m) => m === null));
    await startFromDialog(page, 'local', { check3: true });
    const s0 = (await states(page))[0];
    check('the new game\'s state has opt.check3 and no checks given', JSON.stringify(s0.opt) === JSON.stringify({ surge: false, shuffle: false, clock: null, check3: true }) &&
      JSON.stringify(s0.chk) === JSON.stringify({ w: 0, b: 0 }) && s0.b === E.newGame().b, [s0.opt, s0.chk]);
    check('the settings remember it', (await saved(page)).settings.check3 === true);
    check('the header says "Two players · 3-check"', (await modeLabel(page)) === 'Two players · 3-check', await modeLabel(page));
    let m = await marks(page);
    check('each panel starts its captures row with three unlit marks, one image to screen readers', m.every((x) => x && x.n === 3 && x.on === 0 && x.role === 'img' && x.first) &&
      m[0].say === 'White has given 0 of 3 checks' && m[1].say === 'Black has given 0 of 3 checks', m);
    // 1. e4 e5 2. Qh5 Nc6 3. Qxf7+
    for (const [a, b] of [['e2', 'e4'], ['e7', 'e5'], ['d1', 'h5'], ['b8', 'c6'], ['h5', 'f7']]) await move(page, a, b);
    check('Qxf7+: "Black to move — first check"', /^Black to move — first check \| White played Qxf7\+$/.test(await status(page)), await status(page));
    m = await marks(page);
    check('…White\'s first mark lights up: "White has given 1 of 3 checks"', m[0].on === 1 && m[0].say === 'White has given 1 of 3 checks' && m[1].on === 0, m);
    await page.screenshot({ path: path.join(SHOTS, 'modes-check3-first.png') });
    // 3... Kxf7 4. Bc4+ d5 5. Bxd5+
    for (const [a, b] of [['e8', 'f7'], ['f1', 'c4']]) await move(page, a, b);
    check('Bc4+: "Black to move — second check"', /^Black to move — second check/.test(await status(page)), await status(page));
    for (const [a, b] of [['d7', 'd5'], ['c4', 'd5']]) await move(page, a, b);
    check('Bxd5+, the third check: "Third check — White wins"', (await status(page)) === 'Third check — White wins | White played Bxd5+ · Result 1–0', await status(page));
    check('the log ends with it', (await txt(page, '#moves li.res')) === '1–0 · Third check — White wins', await txt(page, '#moves li.res'));
    check('the board is locked', (await page.$$eval('#hit .sq.own', (e) => e.length)) === 0);
    m = await marks(page);
    check('all three of White\'s marks are lit', m[0].on === 3 && m[0].say === 'White has given 3 of 3 checks', m);
    await page.screenshot({ path: path.join(SHOTS, 'modes-check3-won.png') });
    await page.click('#btn-again');
    const s1 = await states(page);
    check('Play again keeps Three-check, with no checks given', s1.length === 1 && s1[0].opt.check3 === true && JSON.stringify(s1[0].chk) === '{"w":0,"b":0}' &&
      (await modeLabel(page)) === 'Two players · 3-check', s1[0]);
    await startFromDialog(page, 'local', {});
    check('switched off: no opt, no marks', !('opt' in (await states(page))[0]) && (await marks(page)).every((x) => x === null));
    await ctx.close();
  });

  await step('Three-check against the bot: your third check, the bot\'s, "Second check", Solve, forced colours and phones', async () => {
    const { ctx, page } = await open(browser, { tag: 'check3-bot', mode: 'bot', states: [onCheck3('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', { w: 2, b: 0 })] });
    await move(page, 'a1', 'a8');
    check('your third check: "Third check — you win", "White gave a third check"', (await status(page)) === 'Third check — you win | White gave a third check · Result 1–0', await status(page));
    // the bot (Black) has two checks and Ra1+ is its only one
    await seed(page, saveData('bot', [onCheck3('r3k3/8/8/8/8/8/8/4K3 b - - 0 1', { w: 0, b: 2 })]));
    await page.waitForFunction(() => /^Third check/.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 }).catch(() => {});
    check('the bot\'s third check: "Third check — Medium bot wins"', (await status(page)) === 'Third check — Medium bot wins | Medium bot played Ra1+ · Result 0–1', await status(page));
    // the bot has given two: your king in check reads "Second check"
    const two = Object.assign(onCheck3('4k3/8/8/8/8/8/8/r3K3 w - - 0 1', { w: 0, b: 2 }), { last: { t: 'move', from: E.sq('a8'), to: E.sq('a1') } });
    await seed(page, saveData('bot', [two]));
    check('in check after the bot\'s second: "Second check — your move"', /^Second check — your move/.test(await status(page)), await status(page));
    await ctx.close();
    // Hint and Solve: the third check, and a check that is the second of three
    const { ctx: c2, page: p2 } = await open(browser, { mode: 'local', states: [onCheck3('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', { w: 2, b: 0 })], tag: 'check3-hint' });
    const solve = async () => {
      await p2.click('#btn-hint');
      await p2.waitForFunction(() => /^Try the /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
      await p2.click('#btn-hint');
      await p2.waitForFunction(() => /^Play /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
      return status(p2);
    };
    check('Solve: "Your third check, so this wins"', (await solve()) === 'Play Ra8+ | Your third check, so this wins · choose a8 to play it', await status(p2));
    // White's only legal action, g7+, is its second check
    await seed(p2, saveData('local', [onCheck3('7k/8/6PK/4q3/4p3/8/8/8 w - - 0 21', { w: 1, b: 1 })]));
    check('Solve: "gives check (2 of 3)"', (await solve()) === 'Play g7+ | Your only legal action · gives check (2 of 3) · choose g7 to play it', await status(p2));
    await c2.close();
    // forced colours: the marks keep their shapes in system colours
    const fc = await browser.newContext({ forcedColors: 'active', viewport: { width: 900, height: 900 } });
    await fc.addInitScript(SEEN_INTRO);
    await fc.addInitScript(STUB);
    const p3 = await fc.newPage();
    await p3.goto(URL); await p3.waitForSelector('#sq-e2');
    await seed(p3, saveData('local', [onCheck3('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', { w: 2, b: 1 })]));
    const fcol = await p3.evaluate(() => [...document.querySelectorAll('.panel[data-side=w] .chk i')].map((i) => {
      const c = getComputedStyle(i, '::before');
      return c.backgroundColor + ' ' + c.width;
    }));
    check('under forced colours given and not given marks differ in shape (bold, thin) and system colour', fcol.length === 3 && fcol[0] === fcol[1] &&
      fcol[1].split(' ').pop() === '4px' && fcol[2].split(' ').pop() === '2px' && fcol[1].split(' 4px')[0] !== fcol[2].split(' 2px')[0], fcol);
    await p3.screenshot({ path: path.join(SHOTS, 'modes-check3-forced.png') });
    await fc.close();
    for (const theme of ['dark', 'light']) {
      const { ctx: c4, page: p4 } = await open(browser, { viewport: { width: 360, height: 740 }, theme, mode: 'local',
        states: [Object.assign(onCheck3('r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3', { w: 1, b: 2 }), { caps: { w: 'pn', b: 'PB' } })], tag: 'check3-' + theme });
      const geo = await p4.evaluate(() => ({ sw: document.documentElement.scrollWidth,
        marks: [...document.querySelectorAll('.caps .chk')].map((c) => { const r = c.getBoundingClientRect(); return r.right <= 360 && r.width >= 40 && r.height >= 12; }) }));
      check(theme + ', 360 px: both panels\' marks in view beside their captures, no sideways scroll', geo.sw <= 360 && geo.marks.length === 2 && geo.marks.every(Boolean), geo);
      await p4.screenshot({ path: path.join(SHOTS, 'modes-check3-360-' + theme + '.png') });
      await c4.close();
    }
  });

  await step('Atomic: the switch, the header, the blast preview and its words, a blast, a blown-up king, Play again', async () => {
    const { ctx, page } = await open(browser, { tag: 'atomic' });
    await page.click('#btn-mode');
    const snap = await page.locator('#game-opts').ariaSnapshot();
    check('an "Atomic" switch, off, described', /switch "Atomic"/.test(snap) && !(await page.isChecked('#opt-atomic')) &&
      (await txt(page, '#opt-atomic-d')) === 'Normal captures explode and take the pieces around them, except pawns. Blow up the other king to win.', snap);
    await page.focus('#opt-check3');
    await page.keyboard.press('Tab');
    check('Tab goes from Three-check to it', (await page.evaluate(() => document.activeElement.id)) === 'opt-atomic');
    await page.keyboard.press('Escape');
    await startFromDialog(page, 'local', { atomic: true });
    const s0 = (await states(page))[0];
    check('the new game\'s state has opt.atomic and nothing else new', JSON.stringify(s0.opt) === JSON.stringify({ surge: false, shuffle: false, clock: null, atomic: true }) &&
      !('chk' in s0) && s0.b === E.newGame().b, s0.opt);
    check('the settings remember it', (await saved(page)).settings.atomic === true);
    check('the header says "Two players · Atomic"', (await modeLabel(page)) === 'Two players · Atomic', await modeLabel(page));
    // Nxe5 would blow up the black knight and bishop, and White's own knight and rook; the pawns stay
    await seed(page, saveData('local', [onAtomic('k7/8/3bpR2/4n3/3P4/5N2/8/7K w - - 0 1')]));
    await page.click('#sq-f3');
    await page.hover('#sq-e5');
    check('pointing at a capture marks every piece its blast would take', JSON.stringify(await blastMarks(page)) === JSON.stringify(['d6', 'e5', 'f3', 'f6']), await blastMarks(page));
    check('…and its square says so: "blast takes 2 of theirs and 2 of yours"', (await label(page, 'e5')) === 'e5, black knight, capture, blast takes 2 of theirs and 2 of yours', await label(page, 'e5'));
    await page.hover('#sq-g5');
    check('a quiet move marks nothing', (await blastMarks(page)).length === 0, await blastMarks(page));
    await page.mouse.move(2, 2);
    await page.focus('#sq-e5');
    check('focusing the capture marks the same squares', JSON.stringify(await blastMarks(page)) === JSON.stringify(['d6', 'e5', 'f3', 'f6']), await blastMarks(page));
    await page.screenshot({ path: path.join(SHOTS, 'modes-atomic-preview.png') });
    // a finger has no pointer to aim with: held still on the capture, it marks the same squares, and lifting it plays nothing
    await page.evaluate(() => document.activeElement.blur());
    const finger = (types) => page.evaluate((types) => {
      const el = document.getElementById('sq-e5'), r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      for (const t of types) {
        const o = { bubbles: t !== 'pointerleave', cancelable: true, pointerType: 'touch', pointerId: 9, isPrimary: true, button: 0, clientX: x, clientY: y };
        if (t === 'click') el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
        else (t === 'pointerleave' ? document.getElementById('hit') : el).dispatchEvent(new PointerEvent(t, o));
      }
    }, types);
    const before = (await states(page)).length;
    await finger(['pointerover', 'pointerdown']);
    await page.waitForTimeout(700);
    check('a finger held on the capture marks every piece its blast would take', JSON.stringify(await blastMarks(page)) === JSON.stringify(['d6', 'e5', 'f3', 'f6']), await blastMarks(page));
    await finger(['pointerup', 'click', 'pointerleave']);
    await page.waitForTimeout(150);
    check('…and lifting it plays nothing, the knight still selected', (await states(page)).length === before &&
      (await page.getAttribute('#sq-f3', 'aria-label')).endsWith('selected') && (await blastMarks(page)).length === 0,
      { n: (await states(page)).length, before, f3: await page.getAttribute('#sq-f3', 'aria-label'), marks: await blastMarks(page) });
    await page.click('#sq-e5');
    const after = (await states(page)).pop();
    check('the capture blows them all up', E.toFEN(after) === 'k7/8/4p3/8/3P4/8/8/7K b - - 0 1', E.toFEN(after));
    check('"Black to move", "White played Nxe5"', (await status(page)) === 'Black to move | White played Nxe5', await status(page));
    const caps = await page.evaluate(() => ['w', 'b'].map((sd) => [...document.querySelectorAll('.panel[data-side=' + sd + '] .caps .grp')].map((g) => g.getAttribute('aria-label')).join(', ')));
    check('each side\'s panel lists what it lost to the blast under the other side', caps[0] === 'Captured one black bishop, Captured one black knight' &&
      caps[1] === 'Captured one white rook, Captured one white knight', caps);
    // Rxd7 blows up the black king
    await seed(page, saveData('local', [onAtomic('4k3/3p4/8/8/8/8/8/3RK3 w - - 0 1')]));
    await page.click('#sq-d1');
    await page.hover('#sq-d7');
    check('a capture next to the black king: "blows up the black king"', (await label(page, 'd7')) === 'd7, black pawn, capture, blows up the black king' &&
      JSON.stringify(await blastMarks(page)) === JSON.stringify(['d1', 'd7', 'e8']), [await label(page, 'd7'), await blastMarks(page)]);
    await page.click('#sq-d7');
    await sleep(120);
    await page.screenshot({ path: path.join(SHOTS, 'modes-atomic-blast.png') });
    check('"King blown up — White wins"', (await status(page)) === 'King blown up — White wins | White played Rxd7 · Result 1–0', await status(page));
    check('the log ends with it', (await txt(page, '#moves li.res')) === '1–0 · King blown up — White wins', await txt(page, '#moves li.res'));
    check('the board is locked, the black king gone', (await page.$$eval('#hit .sq.own', (e) => e.length)) === 0 && !(await states(page)).pop().b.includes('k'));
    await page.reload();
    await page.waitForSelector('#sq-e2');
    check('a reload keeps the finished game', (await status(page)) === 'King blown up — White wins | White played Rxd7 · Result 1–0' && (await states(page)).length === 2,
      await status(page));
    await page.click('#btn-again');
    const s1 = await states(page);
    check('Play again keeps Atomic', s1.length === 1 && s1[0].opt.atomic === true && (await modeLabel(page)) === 'Two players · Atomic', s1[0].opt);
    await startFromDialog(page, 'local', {});
    check('switched off: no opt', !('opt' in (await states(page))[0]));
    await ctx.close();
  });

  await step('Atomic against the bot: your blast, the bot\'s, a king that can\'t capture, Solve, forced colours and phones', async () => {
    const { ctx, page } = await open(browser, { tag: 'atomic-bot', mode: 'bot', states: [onAtomic('4k3/3p4/8/8/8/8/8/3RK3 w - - 0 1')] });
    await move(page, 'd1', 'd7');
    check('your blast: "King blown up — you win", "White blew up the black king"', (await status(page)) === 'King blown up — you win | White blew up the black king · Result 1–0', await status(page));
    // the bot (Black) blows up White's king with Rxd2
    await seed(page, saveData('bot', [onAtomic('3rk3/8/8/8/8/8/3P4/4K3 b - - 0 1')]));
    await page.waitForFunction(() => /^King blown up/.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 }).catch(() => {});
    check('the bot\'s blast: "King blown up — Medium bot wins"', (await status(page)) === 'King blown up — Medium bot wins | Medium bot played Rxd2 · Result 0–1', await status(page));
    // a king never captures: the pawn checking it isn't a target
    await seed(page, saveData('bot', [onAtomic('4k3/8/8/8/8/8/3p4/4K3 w - - 0 1')]));
    await page.click('#sq-e1');
    check('a king never captures: the pawn on d2 is no capture', !(await page.getAttribute('#sq-d2', 'class')).includes('cap') && (await label(page, 'd2')) === 'd2, black pawn',
      await label(page, 'd2'));
    await ctx.close();
    // Hint and Solve: the winning blast, and what a capture's blast takes
    const { ctx: c2, page: p2 } = await open(browser, { mode: 'local', states: [onAtomic('4k3/3p4/8/8/8/8/8/3RK3 w - - 0 1')], tag: 'atomic-hint' });
    const solve = async () => {
      await p2.click('#btn-hint');
      await p2.waitForFunction(() => /^Try the /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
      await p2.click('#btn-hint');
      await p2.waitForFunction(() => /^Play /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
      return status(p2);
    };
    check('Solve: "Blows up the black king, so this wins"', (await solve()) === 'Play Rxd7 | Blows up the black king, so this wins · choose d7 to play it', await status(p2));
    // White's only legal action, Nxg5, blows up the queen and the rook beside it
    await seed(p2, saveData('local', [onAtomic('3n1b2/8/4N3/6q1/7r/3k3K/8/8 w - - 0 21')]));
    check('Solve: "blows up the queen on g5 and the rook on h4"', (await solve()) === 'Play Nxg5 | Your only legal action · blows up the queen on g5 and the rook on h4 · choose g5 to play it',
      await status(p2));
    await c2.close();
    // forced colours: the preview is a double frame in a system colour
    const fc = await browser.newContext({ forcedColors: 'active', viewport: { width: 900, height: 900 } });
    await fc.addInitScript(STUB);
    const p3 = await fc.newPage();
    await p3.goto(URL); await p3.waitForSelector('#sq-e2');
    await seed(p3, saveData('local', [onAtomic('k7/8/3bpR2/4n3/3P4/5N2/8/7K w - - 0 1')]));
    await p3.click('#sq-f3');
    await p3.hover('#sq-e5');
    const fcs = await p3.evaluate(() => { const c = [...document.querySelectorAll('#bg i.blast')][0]; return c ? getComputedStyle(c).outlineStyle + ' ' + getComputedStyle(c).outlineColor : null; });
    check('under forced colours the blast preview is a double frame', !!fcs && fcs.startsWith('double'), fcs);
    await p3.screenshot({ path: path.join(SHOTS, 'modes-atomic-forced.png') });
    await fc.close();
    for (const theme of ['dark', 'light']) {
      const { ctx: c4, page: p4 } = await open(browser, { viewport: { width: 360, height: 740 }, theme, mode: 'local',
        states: [onAtomic('k7/8/3bpR2/4n3/3P4/5N2/8/7K w - - 0 1')], tag: 'atomic-' + theme });
      await p4.click('#sq-f3');
      await p4.hover('#sq-e5');
      const geo = await p4.evaluate(() => ({ sw: document.documentElement.scrollWidth, n: document.querySelectorAll('#bg i.blast').length }));
      check(theme + ', 360 px: the preview shows, no sideways scroll', geo.sw <= 360 && geo.n === 4, geo);
      await p4.screenshot({ path: path.join(SHOTS, 'modes-atomic-360-' + theme + '.png') });
      await c4.close();
    }
  });

  await step('Power draft against the bot: the switch, the panel, your picks and the bot\'s, remembered, Cancel changes nothing', async () => {
    const { ctx, page } = await open(browser, { tag: 'draft-bot' });
    await page.click('#btn-mode');
    const snap = await page.locator('#game-opts').ariaSnapshot();
    check('a "Power draft" switch, off, described', /switch "Power draft"/.test(snap) && !(await page.isChecked('#opt-draft')) &&
      (await txt(page, '#opt-draft-d')) === 'Before each game, choose each piece’s power: its standard one or a draft one.', snap);
    await page.keyboard.press('Escape');
    // switching to two players with the draft, then cancelling it: the bot game stays as it was
    await move(page, 'e2', 'e4');
    await page.waitForFunction(() => /^Your move/.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
    const before = (await saved(page)).history;
    await startFromDialog(page, 'local', { draft: true });
    check('the draft panel opens: White picks first', await page.isVisible('#dlg-draft') && (await txt(page, '#dd-title')) === 'White: choose your powers' && (await txt(page, '#dd-go')) === 'Pass to Black');
    await page.keyboard.press('Escape');
    const after = await saved(page);
    check('Esc: the bot game, its mode and settings are untouched', !(await page.isVisible('#dlg-draft')) && after.mode === 'bot' && JSON.stringify(after.history) === JSON.stringify(before) &&
      after.settings.draft === false && (await modeLabel(page)) === 'Medium bot', [after.mode, after.settings.draft]);
    await startFromDialog(page, 'bot', { draft: true });
    check('against the bot: "Choose your powers", Start game', (await txt(page, '#dd-title')) === 'Choose your powers' && (await txt(page, '#dd-go')) === 'Start game' &&
      (await txt(page, '#dd-lead')) === 'For each piece, take its standard power or the draft one. The bot drafts its own at random; its picks show in its panel once the game starts.');
    const rows = await page.evaluate(() => [...document.querySelectorAll('#dd-list fieldset')].map((f) => [f.querySelector('legend').textContent, [...f.querySelectorAll('input')].map((i) => i.getAttribute('aria-label') + ' / ' + document.getElementById(i.getAttribute('aria-describedby')).textContent)]));
    check('six piece types, each with its standard and draft power: name, cost and rule', rows.length === 6 && rows.every((r, i) => r[1][0] === STD_NAMES[i] + ', costs ' + E.POWERS[i].cost + ', standard / ' + E.POWERS[i].text &&
      r[1][1] === DRAFT_NAMES[i] + ', costs ' + E.POWERS[i + 6].cost + ', draft / ' + E.POWERS[i + 6].text) && rows.map((r) => r[0]).join() === 'Pawn,Knight,Bishop,Rook,Queen,King', rows);
    check('the standard set is chosen at first', (await panelPicks(page)) === 'AAAAAA');
    await page.click('#dd-rand');
    const r1 = await panelPicks(page);
    let differs = r1 !== 'AAAAAA';
    for (let i = 0; i < 5 && !differs; i++) { await page.click('#dd-rand'); differs = (await panelPicks(page)) !== 'AAAAAA'; }
    check('Random picks a random set', differs && /^[AB]{6}$/.test(await panelPicks(page)));
    await page.click('#dd-std');
    check('Standard set picks the six standard powers', (await panelPicks(page)) === 'AAAAAA');
    // the keyboard: arrows pick within a piece's row, Tab goes on to the next piece; focus stays in the panel
    await page.focus('#dr-charge');
    await page.keyboard.press('ArrowDown');
    check('an arrow key picks Sidestep', await page.isChecked('#dr-sidestep'));
    await page.keyboard.press('Tab');
    check('Tab goes on to the knight\'s choice', (await page.evaluate(() => document.activeElement.id)) === 'dr-leap');
    const seen = new Set();
    for (let i = 0; i < 16; i++) { await page.keyboard.press('Tab'); seen.add(await page.evaluate(() => document.getElementById('dlg-draft').contains(document.activeElement))); }
    check('focus stays inside the draft panel', seen.size === 1 && seen.has(true));
    await page.click('label:has(#dr-charge)');
    await page.click('label:has(#dr-step)'); await page.click('label:has(#dr-vault)');
    await page.click('#dd-go');
    let s = (await states(page))[0];
    check('the game starts with your picks for White, and the bot\'s random ones for Black', !(await page.isVisible('#dlg-draft')) && s.opt.pw.w === 'ABABAA' && /^[AB]{6}$/.test(s.opt.pw.b) && E.isStart(s), s.opt);
    const bot = E.powersOf(s, 'b'), botDraft = 'PNBRQK'.split('').map((P) => bot[P]).filter((p) => !p.std).map((p) => p.name);
    const shownPk = await picksShown(page);
    check('both panels show the picks: yours, and the bot\'s in its panel', shownPk[0] === 'Draft: Step, Vault' && shownPk[1] === (botDraft.length ? 'Draft: ' + botDraft.join(', ') : 'Standard powers'), shownPk);
    check('the header says Draft', (await modeLabel(page)) === 'Medium bot · Draft', await modeLabel(page));
    check('the Powers card lists your set', (await listNames(page)).join() === 'Charge,Step,Convert,Vault,Pierce,Revive', await listNames(page));
    const set = (await saved(page)).settings;
    check('the settings remember the draft and your picks', set.draft === true && set.picks.you === 'ABABAA', set);
    // New game: the draft panel again, your last picks chosen; Cancel keeps this game
    await page.click('#btn-new');
    check('New game opens the draft with your last picks', await page.isVisible('#dlg-draft') && (await panelPicks(page)) === 'ABABAA');
    await page.click('#dd-cancel');
    check('Cancel: the same game goes on', JSON.stringify((await states(page))[0]) === JSON.stringify(s) && (await states(page)).length === 1);
    const seeds = new Set();
    for (let i = 0; i < 4; i++) {
      await page.click('#btn-new');
      await page.click('#dd-go');
      s = (await states(page))[0];
      seeds.add(s.opt.pw.b);
    }
    check('each new game the bot drafts afresh', seeds.size > 1, [...seeds]);
    await ctx.close();
  });

  await step('Power draft on one device: White picks, "Pass to Black", Black picks; clocks start with the game', async () => {
    const { ctx, page } = await open(browser, { fake: true, tag: 'draft-local' });
    await startFromDialog(page, 'local', { draft: true, clock: '3+2' });
    check('White picks first', (await txt(page, '#dd-title')) === 'White: choose your powers' && (await txt(page, '#dd-lead')) === 'For each piece, take its standard power or the draft one. Then pass the device to Black, who picks next.');
    await page.click('label:has(#dr-sidestep)');
    await page.click('#dd-go');
    check('"Pass to Black": Black picks, from its own last picks', (await txt(page, '#dd-title')) === 'Black: choose your powers' && (await txt(page, '#dd-go')) === 'Start game' &&
      (await panelPicks(page)) === 'AAAAAA' && (await page.evaluate(() => document.activeElement.id)) === 'dr-charge');
    await page.click('label:has(#dr-blink)');
    await page.clock.runFor(30000); // half a minute choosing
    await page.click('#dd-go');
    const s = (await states(page))[0];
    check('the game has both sets', s.opt.pw.w === 'BAAAAA' && s.opt.pw.b === 'AAAAAB', s.opt.pw);
    check('both panels show them', JSON.stringify(await picksShown(page)) === JSON.stringify(['Draft: Sidestep', 'Draft: Blink']), await picksShown(page));
    check('the clocks start full with the game', (await clockOf(page, 'w')).t === '3:00' && (await clockOf(page, 'b')).t === '3:00' && (await clockOf(page, 'w')).run);
    check('Two players · Draft · 3+2', (await modeLabel(page)) === 'Two players · Draft · 3+2', await modeLabel(page));
    check('White\'s turn: the card lists White\'s set', (await listNames(page)).join() === 'Sidestep,Leap,Convert,Cannon,Pierce,Revive', await listNames(page));
    await move(page, 'e2', 'e4');
    check('Black\'s turn: Black\'s set', (await listNames(page)).join() === 'Charge,Leap,Convert,Cannon,Pierce,Blink', await listNames(page));
    const set = (await saved(page)).settings;
    check('the settings remember each side\'s picks', set.picks.w === 'BAAAAA' && set.picks.b === 'AAAAAB', set.picks);
    await page.click('#btn-resign'); await page.click('#dc-ok');
    await page.click('#btn-again');
    check('Play again drafts again, with each side\'s last picks', await page.isVisible('#dlg-draft') && (await panelPicks(page)) === 'BAAAAA');
    await page.click('#dd-go');
    check('…then Black\'s', (await panelPicks(page)) === 'AAAAAB');
    await page.click('#dd-go');
    check('…and the new game keeps the clock', (await states(page)).length === 1 && (await states(page))[0].opt.clock.base === 180);
    await ctx.close();
  });

  await step('Drafted powers on the board: the card, "Their power", labels, effects, Solve', async () => {
    // White: Sidestep, Vault, Rampage, Blink; Black: Step
    const pos = drafted('4k3/1p3ppp/2n5/8/4P3/8/P7/RQ2K3 w - - 0 1', { w: 10, b: 2 }, 'BAABBB', 'ABAAAA');
    const { ctx, page } = await open(browser, { mode: 'local', states: [pos], tag: 'draft-board' });
    await page.click('#sq-e4');
    check('a pawn shows its Sidestep', (await txt(page, '#pp-name')) === 'Sidestep' && (await txt(page, '#btn-use-lbl')) === 'Use Sidestep (1)', await txt(page, '#pp-name'));
    await page.click('#btn-use');
    check('Sidestep targets: d4 and f4', await label(page, 'd4') === 'd4, empty, Sidestep target' && await label(page, 'f4') === 'f4, empty, Sidestep target', [await label(page, 'd4'), await label(page, 'f4')]);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.click('#sq-a1'); await page.click('#btn-use');
    check('a Vault target says what it jumps', (await label(page, 'a3')) === 'a3, empty, Vault target, jumping over a2', await label(page, 'a3'));
    await page.hover('#sq-a3');
    check('pointing at it marks the piece it jumps', await page.evaluate(() => [...document.querySelectorAll('#bg i.scr')].length === 1));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.click('#sq-b1'); await page.click('#btn-use');
    const rl = await page.$$eval('#hit .sq', (els) => els.map((e) => e.getAttribute('aria-label')).filter((l) => /Rampage target/.test(l)));
    check('Rampage targets say their middle square', rl.length > 0 && rl.every((l) => /, Rampage target, by way of [a-h][1-8]$/.test(l)), rl.slice(0, 3));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // "Their power": Black's knight, read-only
    await page.click('#sq-c6');
    check('tapping an opponent piece shows its power, read-only', (await txt(page, '#pp-kicker')) === 'Their power · Black knight on c6' && (await txt(page, '#pp-name')) === 'Step' &&
      !(await page.isVisible('#btn-use')) && (await txt(page, '#pp-why')) === 'Only Black can use it.', [await txt(page, '#pp-kicker'), await txt(page, '#pp-name')]);
    check('…and its square says so', (await label(page, 'c6')) === 'c6, black knight, its power shown', await label(page, 'c6'));
    await page.click('#sq-c6');
    check('tapping it again puts it away', !(await page.isVisible('#pc-piece')));
    await page.click('#sq-e8');
    check('the king\'s: Revive (Black kept it)', (await txt(page, '#pp-name')) === 'Revive');
    await page.keyboard.press('Escape');
    check('Esc puts it away', !(await page.isVisible('#pc-piece')));
    // play a Vault and see its effect
    await page.click('#sq-a1'); await page.click('#btn-use'); await page.click('#sq-a3');
    let h = await states(page);
    check('the Vault is played: Ra1–a3 over a2', h[1].last.t === 'vault' && h[1].last.over === E.sq('a2') && h[1].b[E.sq('a3')] === 'R', h[1].last);
    check('…with its arc and the jumped square marked', await page.evaluate(() => !!document.querySelector('#fx .fx-arc') && !!document.querySelector('#fx .fx-screen')));
    check('…and the log names it', /Vault Ra1–a3/.test(await txt(page, '#moves')), await txt(page, '#moves'));
    // Black's Step
    await page.click('#sq-c6'); await page.click('#btn-use');
    check('Black\'s knight has Step', (await txt(page, '#pp-name')) === 'Step' && /Step target/.test(await label(page, 'd5')), await label(page, 'd5'));
    await page.click('#sq-d5');
    h = await states(page);
    check('the Step is played', h[2].last.t === 'step' && h[2].b[E.sq('d5')] === 'n', h[2].last);
    // White's Blink: Ke1 to g1 (two squares, no castling)
    await page.click('#sq-e1'); await page.click('#btn-use');
    await page.click('#sq-g1');
    h = await states(page);
    check('the Blink is played, with its rings', h[3].last.t === 'blink' && h[3].b[E.sq('g1')] === 'K' && await page.evaluate(() => !!document.querySelector('#fx .fx-land')), h[3].last);
    await ctx.close();
    // reduced motion: no effects
    const rm = await browser.newContext({ reducedMotion: 'reduce' });
    await rm.addInitScript(SEEN_INTRO);
    await rm.addInitScript(STUB);
    const p2 = await rm.newPage();
    await p2.goto(URL); await p2.waitForSelector('#sq-e2');
    await seed(p2, saveData('local', [pos]));
    await p2.click('#sq-a1'); await p2.click('#btn-use'); await p2.click('#sq-a3');
    check('under reduced motion a Vault plays with no effect', (await states(p2)).length === 2 && await p2.evaluate(() => !document.querySelector('#fx g')));
    await rm.close();
  });

  await step('Hint and Solve with a drafted set: a Rampage mate, its arrow bent at the middle square', async () => {
    const pos = drafted('6k1/1p3ppp/8/8/8/8/8/1Q4K1 w - - 0 1', { w: 4, b: 0 }, 'AAAABA', 'AAAAAA');
    const best = E.bestAction(pos, { depth: 5, timeMs: 1500, noise: 0 });
    const { ctx, page } = await open(browser, { mode: 'local', states: [pos], tag: 'draft-hint' });
    await page.click('#btn-hint');
    await page.waitForFunction(() => /^Try the /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
    check('Hint: the queen, by its drafted power', (await status(page)) === 'Try the queen on b1 | Use its power, Rampage', await status(page));
    await page.click('#btn-hint');
    await page.waitForFunction(() => /^Play /.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
    const want = 'Play ' + E.notation(pos, best) + ' | Checkmate · choose ' + E.name(best.to) + ' to play it';
    check('Solve: the Rampage and the mate', best.t === 'rampage' && (await status(page)) === want, [await status(page), want]);
    const pts = await page.evaluate(() => { const p = document.querySelector('#arrow g:not(.edge) path:not(.head)'); return p ? p.getAttribute('d').split(/[ML]/).filter(Boolean) : []; });
    check('its arrow is bent at the middle square', pts.length === 3 && await page.evaluate(() => document.getElementById('arrow').classList.contains('pw')), pts);
    check('the target says its middle square', new RegExp('Rampage target, by way of ' + E.name(best.mid) + '$').test(await label(page, E.name(best.to))), await label(page, E.name(best.to)));
    await page.keyboard.press('Enter');
    const h = await states(page);
    check('choosing it plays exactly that Rampage: checkmate', h[1] && h[1].last.t === 'rampage' && h[1].last.mid === best.mid && /^Checkmate — White wins/.test(await status(page)), await status(page));
    await ctx.close();
  });

  await step('Phones, drafted and timed: a selected piece\'s action stays on the first screen, its card shows the clock', async () => {
    // every draft power and a clock on both sides: the most a panel could have to say
    const pos = E.decode(E.encode(E.newGame({ pw: { w: 'BBBBBB', b: 'BBBBBB' }, clock: { base: 180, inc: 2 } })));
    for (const [w, h] of [[320, 568], [360, 512], [375, 667], [390, 664]]) {
      const { ctx, page } = await open(browser, { viewport: { width: w, height: h }, fake: true, mode: 'local', states: [pos], tag: 'draft-clock-' + w });
      const idle = await page.evaluate(() => ({ picks: [...document.querySelectorAll('.panel .picks')].map((e) => e.checkVisibility()), note: document.getElementById('pc-drafts').textContent,
        noteShown: document.getElementById('pc-drafts').checkVisibility(), top: document.getElementById('board').getBoundingClientRect().top }));
      check(w + 'x' + h + ': no picks line in the panels; the card says the other side\'s', idle.picks.every((v) => !v) && idle.noteShown &&
        idle.note === 'Black drafted Sidestep, Step, Phase, Vault, Rampage and Blink.', idle);
      await page.click('#sq-b1'); // the knight's Step costs 1: White can afford it
      const r = await page.evaluate(() => { const q = (id) => document.getElementById(id).getBoundingClientRect(), c = document.getElementById('pp-clock');
        return { top: q('board').top, use: Math.round(q('btn-use').bottom), why: Math.round(q('pp-why').bottom), vh: innerHeight, clock: c.checkVisibility() ? c.textContent : '', name: document.getElementById('pp-name').textContent }; });
      check(w + 'x' + h + ': the board stays put and "Use Step" and its reason are in view', r.top === idle.top && r.name === 'Step' && r.use <= r.vh && r.why <= r.vh, r);
      check(w + 'x' + h + ': the card shows White\'s clock, which its panel took away', r.clock === '3:00 leftWhite’s clock: 3 minutes', r.clock);
      await page.click('#sq-b8');
      check(w + 'x' + h + ': not while it shows the other side\'s power', (await txt(page, '#pp-name')) === 'Step' && !(await page.evaluate(() => document.getElementById('pp-clock').checkVisibility())));
      await ctx.close();
    }
    // wide screens: the board takes the height the panels leave, so up to 1100px tall the card says the other side's there too,
    // and your panel with its clock stays on the first screen; the panels keep the line where there is room for it
    for (const [w, h, inPanels] of [[1366, 768, false], [1920, 969, false], [1920, 1200, true]]) {
      const { ctx, page } = await open(browser, { viewport: { width: w, height: h }, mode: 'local', states: [pos], tag: 'draft-clock-wide-' + h });
      const r = await page.evaluate(() => { const c = document.querySelector('#panel-bottom .clock').getBoundingClientRect(), n = document.getElementById('pc-drafts');
        return { panels: [...document.querySelectorAll('.panel .picks')].map((e) => e.checkVisibility() ? e.textContent : ''), note: n.checkVisibility() ? n.textContent : '',
          clock: { top: Math.round(c.top), bottom: Math.round(c.bottom), vh: innerHeight } }; });
      if (inPanels) check(w + 'x' + h + ': the panels show the picks, and the card has no note', JSON.stringify(r.panels) === JSON.stringify(Array(2).fill('Draft: ' + DRAFT_NAMES.join(', '))) && !r.note, r);
      else check(w + 'x' + h + ': no picks line in the panels; the card says the other side\'s', r.panels.every((t) => !t) && r.note === 'Black drafted Sidestep, Step, Phase, Vault, Rampage and Blink.', r);
      check(w + 'x' + h + ': your panel\'s clock is on the first screen', r.clock.bottom > r.clock.top && r.clock.bottom <= r.clock.vh, r.clock);
      await ctx.close();
    }
  });

  await step('A double click on "Pass to Black" leaves Black to pick, also where the whole panel fits on the screen', async () => {
    const { ctx, page } = await open(browser, { viewport: { width: 2560, height: 1300 }, tag: 'draft-dbl' });
    await startFromDialog(page, 'local', { draft: true });
    await page.click('label:has(#dr-sidestep)');
    await page.dblclick('#dd-go');
    check('Black picks', await page.isVisible('#dlg-draft') && (await txt(page, '#dd-title')) === 'Black: choose your powers', await txt(page, '#dd-title'));
    await page.click('#dd-go');
    check('then Start game starts it, with both picks', !(await page.isVisible('#dlg-draft')) && (await states(page))[0].opt.pw.w === 'BAAAAA');
    await ctx.close();
  });

  await step('Phones: the draft panel and "Their power" fit 360 px in both themes, text at least 13 px, 44 px targets; every cost written, in forced colours too', async () => {
    for (const theme of ['dark', 'light']) {
      const { ctx, page } = await open(browser, { viewport: { width: 360, height: 740 }, theme, tag: 'draft-phone-' + theme });
      await startFromDialog(page, 'local', { draft: true });
      const m = await page.evaluate(() => {
        const small = [];
        for (const e of document.querySelectorAll('#dlg-draft *')) {
          if (!e.getClientRects().length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          if (parseFloat(getComputedStyle(e).fontSize) < 13) small.push(e.textContent.trim().slice(0, 20));
        }
        const hs = [...document.querySelectorAll('#dlg-draft .dd-card, #dlg-draft button')].map((e) => e.getBoundingClientRect().height);
        return { sw: document.documentElement.scrollWidth, dw: document.querySelector('#dlg-draft .dialog').scrollWidth - document.querySelector('#dlg-draft .dialog').clientWidth, small, minH: Math.min(...hs) };
      });
      check(theme + ': the draft panel has no sideways scroll', m.sw <= 360 && m.dw <= 0, m);
      check(theme + ': no text under 13 px, every choice and button at least 44 px', m.small.length === 0 && m.minH >= 44, m);
      const costs = await draftCosts(page);
      check(theme + ': every choice writes its cost beside its diamonds, Revive\'s 10 too, whole inside its card', JSON.stringify(costs.map((c) => c.n)) === JSON.stringify(DRAFT_COSTS) &&
        costs[10].n === '10' && costs.every((c) => c.in), costs.map((c) => c.n + (c.in ? '' : ' (cut)')));
      await page.screenshot({ path: path.join(SHOTS, 'modes-draft-360-' + theme + '.png') });
      await page.click('label:has(#dr-step)');
      await page.click('#dd-go');
      await page.click('label:has(#dr-blink)');
      await page.click('#dd-go');
      await page.click('#sq-e8');
      const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, card: document.getElementById('pp-name').getBoundingClientRect().bottom, vh: innerHeight }));
      check(theme + ': "Their power" shows under the board, on the first screen', (await txt(page, '#pp-name')) === 'Blink' && r.sw <= 360 && r.card <= r.vh, r);
      await page.screenshot({ path: path.join(SHOTS, 'modes-their-power-360-' + theme + '.png') });
      await ctx.close();
    }
    // forced colours take the diamonds' colour away: the numbers still say every cost, and the choices keep their names
    const fc = await browser.newContext({ forcedColors: 'active', viewport: { width: 360, height: 740 } });
    await fc.addInitScript(SEEN_INTRO);
    await fc.addInitScript(STUB);
    const pf = await fc.newPage();
    await pf.goto(URL); await pf.waitForSelector('#sq-e2');
    await startFromDialog(pf, 'local', { draft: true });
    const fcs = await draftCosts(pf);
    check('forced colours: every cost is written in a system colour against its card, Revive\'s 10 too', JSON.stringify(fcs.map((c) => c.n)) === JSON.stringify(DRAFT_COSTS) &&
      fcs.every((c) => c.in && c.color !== c.bg), fcs);
    const snap = await pf.locator('#dd-list').ariaSnapshot();
    check('…and the choices are still read by name and cost', /radio "Revive, costs 10, standard"/.test(snap) && /radio "Blink, costs 2, draft"/.test(snap), snap);
    await pf.screenshot({ path: path.join(SHOTS, 'modes-draft-forced.png') });
    await fc.close();
  });

  await step('Both sides keep the standard set on one device: still a drafted game through a reload, the next draft and a tutorial; the tutorial\'s match is unmarked', async () => {
    const { ctx, page } = await open(browser, { tag: 'draft-std-set' });
    await page.emulateMedia({ reducedMotion: 'reduce' }); // the tutorial below then waits for Next at every step
    await startFromDialog(page, 'local', { draft: true });
    await page.click('label:has(#dr-sidestep)'); await page.click('#dd-std');
    check('White: Standard set takes the six standard powers', (await panelPicks(page)) === 'AAAAAA');
    await page.click('#dd-go');
    await page.click('label:has(#dr-blink)'); await page.click('#dd-std');
    await page.click('#dd-go');
    const s = (await states(page))[0];
    check('the game is encoded exactly as a standard game, with no opt', !(await page.isVisible('#dlg-draft')) && !s.opt && E.encode(s) === E.encode(E.newGame()), s.opt);
    check('its save marks it drafted', (await saved(page)).drafted === true);
    const both = JSON.stringify(['Standard powers', 'Standard powers']);
    // White to move: the header, both panels, the card's line on Black, and Black's knight's power
    const marked = async (when) => {
      check(when + ': "Two players · Draft"', (await modeLabel(page)) === 'Two players · Draft', await modeLabel(page));
      check(when + ': both panels say "Standard powers", the card that Black kept them', JSON.stringify(await picksShown(page)) === both &&
        await page.isVisible('#pc-drafts') && (await txt(page, '#pc-drafts')) === 'Black kept the standard powers.', [await picksShown(page), await txt(page, '#pc-drafts')]);
      await page.click('#sq-g8');
      check(when + ': tapping Black\'s knight shows its Leap, read-only', (await txt(page, '#pp-kicker')) === 'Their power · Black knight on g8' && (await txt(page, '#pp-name')) === 'Leap' &&
        (await label(page, 'g8')) === 'g8, black knight, its power shown', [await txt(page, '#pp-kicker'), await label(page, 'g8')]);
      await page.click('#sq-g8');
    };
    await marked('the new game');
    // picking your own piece puts the other side's away, by a mouse press too (which selects before its click), so Esc then
    // leaves no ring and no card behind
    const rings = () => page.evaluate(() => document.querySelectorAll('#bg i.peek').length);
    await page.click('#sq-g8');
    await page.click('#sq-e2');
    check('mouse: your pawn takes the card, no ring is left on the knight', (await txt(page, '#pp-kicker')) === 'White pawn on e2' && (await rings()) === 0, [await txt(page, '#pp-kicker'), await rings()]);
    await page.keyboard.press('Escape');
    check('…then Esc leaves nothing shown', !(await page.isVisible('#pc-piece')) && (await rings()) === 0 && (await label(page, 'g8')) === 'g8, black knight', [await rings(), await label(page, 'g8')]);
    await page.click('#sq-g8');
    await page.focus('#sq-e2'); await page.keyboard.press('Enter');
    check('keyboard: the same', (await txt(page, '#pp-kicker')) === 'White pawn on e2' && (await rings()) === 0, [await txt(page, '#pp-kicker'), await rings()]);
    await page.keyboard.press('Escape');
    check('…then Esc leaves nothing shown', !(await page.isVisible('#pc-piece')) && (await rings()) === 0 && (await label(page, 'g8')) === 'g8, black knight', [await rings(), await label(page, 'g8')]);
    await page.reload(); await page.waitForSelector('#sq-e2');
    await marked('after a reload');
    await move(page, 'e2', 'e4');
    await page.click('#btn-new'); await page.click('#dc-ok'); await page.click('#dd-cancel');
    check('New game, its draft cancelled: the drafted game goes on', (await states(page)).length === 2 && (await modeLabel(page)) === 'Two players · Draft', await modeLabel(page));
    // a tutorial opened over it says nothing of a draft; skipped after a reload, it gives the drafted game back
    const game = (await saved(page)).history;
    await page.click('#btn-learn');
    check('the tutorial: no picks, and the game it keeps is marked drafted', (await saved(page)).story.kept.drafted === true && JSON.stringify(await picksShown(page)) === JSON.stringify(['', '']) &&
      !(await page.isVisible('#pc-drafts')), await picksShown(page));
    await page.reload(); await page.waitForSelector('#sq-e2');
    await page.click('#sy-skip');
    check('Skip after a reload: the game as it was, still drafted', JSON.stringify((await saved(page)).history) === JSON.stringify(game) && (await modeLabel(page)) === 'Two players · Draft' &&
      JSON.stringify(await picksShown(page)) === both, [await modeLabel(page), await picksShown(page)]);
    await page.click('#sq-g1');
    check('…and Black, to move, sees White\'s knight\'s power', (await txt(page, '#pp-kicker')) === 'Their power · White knight on g1', await txt(page, '#pp-kicker'));
    await page.click('#sq-g1');
    await page.click('#btn-new'); await page.click('#dc-ok');
    check('the next draft starts from the standard set', (await panelPicks(page)) === 'AAAAAA');
    await page.click('#dd-go'); await page.click('#dd-go');
    await marked('the next draft\'s game');
    // the tutorial's last part, over this unplayed game, ends in its real match: a standard game, though the switch is still on
    await page.click('#btn-mode'); await page.click('#mo-story');
    await page.locator('#sy-parts button').last().click();
    for (let i = 0; i < 12 && !(await page.isVisible('#sy-end')); i++) await page.click('#sy-next');
    check('the last part ends on its title, offering the real match', await page.isVisible('#sy-end') && (await txt(page, '#sy-play')) === 'Start', await txt(page, '#sy-play'));
    await page.click('#sy-play');
    const after = await saved(page);
    check('the match: "Medium bot", no picks, its save not drafted, the draft switch still on', (await modeLabel(page)) === 'Medium bot' && JSON.stringify(await picksShown(page)) === JSON.stringify(['', '']) &&
      after.mode === 'bot' && after.drafted === false && after.settings.draft === true, [await modeLabel(page), await picksShown(page), after.drafted]);
    await page.waitForFunction(() => /^Your move/.test(document.getElementById('st-msg').textContent), null, { timeout: 8000 });
    await page.click('#sq-e1');
    check('…where tapping White\'s king shows no power', !(await page.isVisible('#pc-piece')) && !(await page.isVisible('#pc-drafts')) && (await label(page, 'e1')) === 'e1, white king', await label(page, 'e1'));
    await page.click('#btn-new'); await page.click('#dc-ok');
    check('New game repeats that match, not the draft switch from the previous game', !(await page.isVisible('#dlg-draft')) &&
      (await modeLabel(page)) === 'Medium bot' && (await saved(page)).drafted === false);
    await ctx.close();
  });

  await step('A standard game: tapping an opponent piece shows no power; an online save with drafted sets is resumed', async () => {
    const { ctx, page } = await open(browser, { mode: 'local', states: [E.newGame()], tag: 'draft-std' });
    await page.click('#sq-g8');
    check('no "Their power" in a standard game', !(await page.isVisible('#pc-piece')) && (await label(page, 'g8')) === 'g8, black knight');
    const st = E.newGame({ pw: { w: 'BBBBBB', b: 'AAAAAA' } });
    await seed(page, JSON.stringify({ v: 2, mode: 'online', settings: {}, history: [E.encode(st)], online: { code: 'ABCD', role: 'host', side: 'w', g: 1, s: 0 } }));
    check('a saved online game with drafted powers is resumed', (await modeLabel(page)) === 'Online · ABCD · Draft' && (await states(page))[0].opt.pw.w === 'BBBBBB', await modeLabel(page));
    // online, the code's draft mark tells a game where both kept the standard set from one without a draft
    for (const draft of [true, false]) {
      await seed(page, JSON.stringify({ v: 2, mode: 'online', settings: {}, history: [E.encode(E.newGame())], online: { code: 'ABCD', role: 'host', side: 'w', g: 2, s: 0, draft, draftKnown: true } }));
      const want = draft ? 'Online · ABCD · Draft' : 'Online · ABCD', pk = draft ? 'Standard powers' : '';
      check('online, ' + (draft ? 'a drafted code where both kept the standard set: Draft, and "Standard powers" in both panels' : 'a code without the draft: no Draft, no picks'),
        (await modeLabel(page)) === want && JSON.stringify(await picksShown(page)) === JSON.stringify([pk, pk]), [await modeLabel(page), await picksShown(page)]);
    }
    await page.click('#btn-mode'); await page.click('#mo-online');
    check('online: the Power draft switch is in the Create a game box (protocol v:7)', await page.evaluate(() => document.getElementById('on-create').parentNode.contains(document.getElementById('opt-draft'))));
    await ctx.close();
  });

  await browser.close();
  console.log('\n' + (errors.length ? 'Page errors:\n  ' + errors.join('\n  ') : 'No console or page errors.'));
  check('no console or page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  console.log('\n' + passes + ' passed, ' + failures + ' failed  (' + Math.round((Date.now() - t0) / 1000) + 's)');
  process.exit(failures ? 1 : 0);
})();
