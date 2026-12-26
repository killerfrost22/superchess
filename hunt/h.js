// Shared by the bug hunt's scripts: the built page with a peephole into its state, and small helpers.
'use strict';
const fs = require('fs'), path = require('path');
const { launch, NAME, SEEN_INTRO } = require('../tests/browser');
const E = require('../engine.js')();
const HOOK = path.resolve(__dirname, 'hook.html');
const mark = '/* ================= boot ================= */';
const html = fs.readFileSync(path.resolve(__dirname, process.env.HUNT_PAGE || '../index.html'), 'utf8');
if (html.split(mark).length !== 2) throw new Error('boot marker');
fs.writeFileSync(HOOK, html.replace(mark, () => `window.__t = { get G(){return G}, get S(){return S}, get ON(){return ON}, get PZ(){return PZ}, get TL(){return TL}, get film(){return film}, get openDlg(){return openDlg}, get intro(){return intro}, ui, E, D, FIN, FIN3, pieceEls, st, cur, legalActions, canAct, sqToDisp, undoTarget, inStory, wantOrient, clockLeft };\n` + mark));
const rngOf = (a) => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const found = new Map();
function report(kind, info) { const e = found.get(kind) || { n: 0 }; e.n++; found.set(kind, e); if (e.n <= 2) console.log('!!', kind, JSON.stringify(info).slice(0, 1800)); }
function summary() { console.log('SUMMARY ' + NAME + '\n' + ([...found].map(([k, v]) => v.n + 'x ' + k).join('\n') || 'nothing')); }
// save: a game as window.claude.hot gives it at startup (no storage written before the page runs)
async function open(browser, o = {}) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 1 }, o.ctx || {}));
  await ctx.addInitScript(SEEN_INTRO);
  if (o.save) await ctx.addInitScript({ content: (NAME === 'webkit' || process.env.TOUCH ? 'if (!sessionStorage.length)' : 'if (location.protocol === "file:" && !window.name && (window.name = "seen"))') + ' window.claude = { hot: { data: ' + JSON.stringify(o.save) + ' } };' });
  if (o.light) await ctx.addInitScript({ content: 'document.addEventListener("DOMContentLoaded", () => { document.documentElement.dataset.scheme = "light"; });' });
  await ctx.route(/fonts\.(googleapis|gstatic)/, (r) => (o.fonts ? r.continue() : r.abort()));
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push('pageerror ' + (e.stack || e)));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/fonts|ERR_FAILED|Failed to load resource|GPU stall|GroupMarker/.test(m.text())) errors.push(m.type() + ' ' + m.text()); });
  await page.goto('file://' + HOOK + (o.query || ''));
  await page.waitForFunction(() => window.__t && document.getElementById('st-msg').textContent);
  return { ctx, page, errors };
}
async function shot(page, name, o = {}) { const b = await page.screenshot(Object.assign({ type: 'jpeg', quality: 45 }, o)); console.log('PIC ' + name + ' ' + b.toString('base64')); }
module.exports = { launch, NAME, E, rngOf, wait, found, report, summary, open, shot, HOOK };
