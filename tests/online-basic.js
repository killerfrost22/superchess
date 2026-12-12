const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.resolve(__dirname, '../index.html'));
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); });
const FAKE = `(() => {
  const ch = new BroadcastChannel('fake-room');
  const me = 'peer-' + Math.random().toString(36).slice(2, 8);
  let mine = {};
  const others = new Map();
  const hs = [];
  window.__conn = true;
  const snap = () => [{ peer: me, presence: mine, sameTab: true, isMe: true, kind: 'viewer', guest: false, by: null, updatedAt: Date.now() }]
    .concat([...others].map(([peer, presence]) => ({ peer, presence, sameTab: false, isMe: false, kind: 'viewer', guest: false, by: null, updatedAt: Date.now() })));
  const fire = () => { const p = snap(); hs.forEach((h) => h({ peers: p, joined: [], left: [], updated: [] })); };
  ch.onmessage = (e) => { const d = e.data; if (d.type === 'presence') { others.set(d.peer, d.presence); fire(); } else if (d.type === 'hello') { ch.postMessage({ type: 'presence', peer: me, presence: mine }); } else if (d.type === 'bye') { others.delete(d.peer); fire(); } };
  const room = {
    presence(patch) { mine = Object.assign({}, mine); for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = JSON.parse(JSON.stringify(patch[k])); } ch.postMessage({ type: 'presence', peer: me, presence: mine }); setTimeout(fire, 0); return Promise.resolve(); },
    onPeers(fn) { hs.push(fn); setTimeout(() => { ch.postMessage({ type: 'hello' }); fire(); }, 0); return () => {}; },
    peers: snap,
    connected: () => window.__conn
  };
  window.__bye = () => ch.postMessage({ type: 'bye', peer: me });
  window.claude = { use: async (n) => { await new Promise((r) => setTimeout(r, 50)); return n === 'room' ? room : null; } };
})();`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await new Promise((r) => srv.listen(0, r));
  const URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(FAKE);
  const A = await ctx.newPage();
  const B = await ctx.newPage();
  const errs = [];
  for (const p of [A, B]) { p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); }
  await A.goto(URL); await B.goto(URL);
  await A.click('#btn-mode'); await A.click('#mo-online');
  await A.fill('#opt-name', 'Ada'); await A.dispatchEvent('#opt-name', 'change');
  await A.click('#on-create');
  await wait(300);
  const code = await A.textContent('#on-code');
  console.log('code', code, '| A dlg msg:', await A.textContent('#on-msg'));
  await A.screenshot({ path: path.resolve(__dirname, 'shots/o1-host.png') });
  await A.click('#on-done');
  console.log('A status:', await A.textContent('#st-msg'), '|', await A.textContent('#st-sub'));
  await B.click('#btn-mode'); await B.click('#mo-online');
  await B.fill('#opt-name', 'Bob'); await B.dispatchEvent('#opt-name', 'change');
  await B.fill('#opt-code', code.toLowerCase());
  await B.click('#on-join');
  await wait(600);
  console.log('B dialog hidden:', await B.isHidden('#dlg-mode'), '| B status:', await B.textContent('#st-msg'), '|', await B.textContent('#st-sub'));
  console.log('A status:', await A.textContent('#st-msg'), '|', await A.textContent('#st-sub'));
  console.log('B bottom panel:', await B.textContent('#panel-bottom .pn'), 'top:', await B.textContent('#panel-top .pn'));
  await B.click('#sq-e7'); await wait(100);
  console.log('B click out of turn ->', await B.textContent('#st-msg'));
  await A.click('#sq-e2'); await A.click('#sq-e4');
  await wait(500);
  console.log('B log after A move:', await B.textContent('#moves'), '| B status', await B.textContent('#st-msg'));
  await B.click('#sq-e7'); await B.click('#sq-e5');
  await wait(500);
  console.log('A log:', await A.textContent('#moves'), '| A status', await A.textContent('#st-msg'));
  await B.screenshot({ path: path.resolve(__dirname, 'shots/o2-guest.png') });
  await B.click('#btn-resign'); await B.click('#dc-ok');
  await wait(400);
  console.log('A after B resign:', await A.textContent('#st-msg'), '| B:', await B.textContent('#st-msg'));
  await A.click('#btn-again');
  await wait(500);
  console.log('rematch A:', await A.textContent('#st-msg'), await A.textContent('#panel-bottom .ps'), '| B:', await B.textContent('#st-msg'), await B.textContent('#panel-bottom .ps'));
  await B.click('#sq-d2'); await B.click('#sq-d4'); await wait(500);
  console.log('A log after rematch move:', await A.textContent('#moves'));
  await A.evaluate(() => { window.__conn = false; });
  await wait(3600);
  console.log('A disconnected:', await A.textContent('#st-sub'));
  await A.evaluate(() => { window.__conn = true; });
  await wait(700);
  await B.evaluate(() => window.__bye());
  await B.close();
  await wait(400);
  console.log('A after B left:', await A.textContent('#st-msg'), '|', await A.textContent('#st-sub'));
  await A.screenshot({ path: path.resolve(__dirname, 'shots/o3-left.png') });
  // garbage from a peer must be ignored
  const C = await ctx.newPage(); C.on('pageerror', (e) => errs.push('C ' + e.message));
  await C.goto(URL);
  await C.evaluate(async (code) => { const r = await window.claude.use('room'); r.presence({ pc: { v: 2, code, role: 'guest', name: '<b>x</b>'.repeat(10), g: 99, s: 1, side: 'w', st: '{"b":"garbage"}' } }); }, code);
  await wait(500);
  console.log('A after garbage peer:', await A.textContent('#st-msg'), '|', await A.textContent('#panel-top .pn'));
  console.log('errors:', errs);
  await b.close(); srv.close();
})();
