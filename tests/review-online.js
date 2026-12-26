/* Review: try to break online joining and play the way two real friends would hit it (ONLINE-FIX.md on top of SPEC.md §4).
   Self-contained. A Node-side hub stands in for the platform's live room (presence) and saved-game store (db). Every page
   talks to it through an exposed binding, so:
     - each friend runs in their OWN browser context (separate localStorage/sessionStorage, as on two machines);
       duplicate tabs of one friend share a context;
     - saved docs live in the hub, not in any page, so they survive every page closing (as on the real server);
     - the hub can delay use(), hold writes in flight, make writes hang, refuse writes (not_permitted / transient codes),
       delay room or snapshot delivery per page, seed a tab's cache with a stale doc (fromCache), inject foreign room peers
       and docs (old versions, garbage), fail the room stream or the doc subscription mid-game, and drop the connection;
     - every presence update and every write is logged with the time it was issued and the time it landed.
   Peers carry { peer, by, isMe (same user), sameTab (this very tab), kind, guest, presence, updatedAt }.
   Usage: node tests/review-online.js        ONLY=guestfirst,hostreload  to run some cases.  Exit 0 = every check passed. */
'use strict';
const { chromium } = require('playwright');
const { SEEN_INTRO } = require('./browser');
const path = require('path');
const { pathToFileURL } = require('url');
const PowerChess = require('../engine.js');
const { seat, signedPc, signedDoc, pageSeat, PROTO } = require('./seats');

const E = PowerChess();
const PAGE = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

const MISMATCH = 'Your friend is on a different version of the page — both of you reload it';
const ILO = 'Codes never use I, L, O or numbers — check the code';
const LEN = 'Codes are 4 letters — check the code';

/* =====================================================================================================================
   Page side of the mock (serialised into every document; talks to the hub through window.__hub)
   ===================================================================================================================== */
function pageMock() {
  if (location.protocol !== 'file:') return;
  if (new URLSearchParams(location.search).get('noclaude') === '1') return;
  const ID = 'd' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  const T = window.__T = { id: ID, handlerErrors: [] };
  const call = (m) => window.__hub(Object.assign({ id: ID }, m));
  const hello = () => (window.__hub ? call({ t: 'hello' }) : setTimeout(hello, 0)); // a new document: the tab's last one is gone
  hello();
  const fail = (e) => Object.assign(new Error((e && (e.message || e.code)) || 'error'), { code: e && e.code });
  const req = (m) => call(m).then((r) => { if (r && r.err) throw fail(r.err); return r ? r.val : undefined; });
  const freeze = (x) => { if (x && typeof x === 'object') { Object.freeze(x); for (const k of Object.keys(x)) freeze(x[k]); } return x; };
  const safe = (fn, arg, what) => {
    try { fn(arg); } catch (e) { T.handlerErrors.push(what + ': ' + String((e && e.stack) || e)); console.error(what + ' handler threw: ' + e); }
  };
  let peersNow = [];
  const peerRegs = [];
  T.liveRegs = () => peerRegs.filter((r) => r.live).length; // live room streams open in this tab
  let regN = 0;
  let conn = true;
  const connFns = [];
  const subs = new Map();
  let sidN = 0;
  function snapOf(ev) {
    const data = ev.exists ? freeze(JSON.parse(JSON.stringify(ev.data))) : undefined;
    return { exists: !!ev.exists, data: () => data, metadata: { fromCache: !!ev.fromCache, hasPendingWrites: false } };
  }
  function deliver(ev) {
    if (ev.k === 'peers') {
      peersNow = ev.peers;
      for (const r of peerRegs.slice()) {
        if (!r.live || (ev.only && ev.only !== r.n)) continue;
        safe(r.fn, { peers: ev.peers, joined: ev.joined, left: ev.left, updated: ev.updated }, 'onPeers');
      }
    } else if (ev.k === 'peersErr') {
      for (const r of peerRegs.slice()) if (r.live) { r.live = false; if (r.err) safe(r.err, fail({ code: ev.code }), 'onPeers error'); }
    } else if (ev.k === 'conn') {
      conn = ev.v;
      for (const f of connFns.slice()) safe(f, conn, 'onConnection');
    } else if (ev.k === 'snap') {
      const s = subs.get(ev.sid);
      if (s) safe(s.fn, snapOf(ev), 'onSnapshot');
    } else if (ev.k === 'snapErr') {
      const s = subs.get(ev.sid);
      if (s) { subs.delete(ev.sid); if (s.err) safe(s.err, fail({ code: ev.code }), 'onSnapshot error'); }
    }
  }
  let polling = false;
  setInterval(() => {
    if (polling) return;
    polling = true;
    call({ t: 'poll' }).then((evs) => { polling = false; for (const ev of evs || []) deliver(ev); }, () => { polling = false; });
  }, 15);
  const room = {
    presence(patch) { return req({ t: 'presence', patch: patch == null ? null : JSON.parse(JSON.stringify(patch)) }); },
    peers() { return peersNow; },
    onPeers(fn, err) {
      const r = { fn, err, live: true, n: ++regN };
      peerRegs.push(r);
      call({ t: 'onPeers', reg: r.n });
      return () => { r.live = false; };
    },
    connected() { return conn; },
    onConnection(fn) { connFns.push(fn); return () => { const i = connFns.indexOf(fn); if (i >= 0) connFns.splice(i, 1); }; }
  };
  const db = {
    doc(p) {
      if (typeof p !== 'string' || !/^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(p)) throw fail({ code: 'invalid_argument', message: 'Bad document path' });
      return {
        get: () => req({ t: 'get', path: p }).then((ev) => snapOf(ev)),
        set: (o) => req({ t: 'write', op: 'set', path: p, data: o === undefined ? null : JSON.parse(JSON.stringify(o)) }),
        update: (o) => req({ t: 'write', op: 'update', path: p, data: JSON.parse(JSON.stringify(o)) }),
        delete: () => req({ t: 'write', op: 'delete', path: p }),
        onSnapshot(fn, err) {
          const sid = ++sidN;
          subs.set(sid, { fn, err });
          call({ t: 'sub', path: p, sid });
          return () => { if (subs.delete(sid)) call({ t: 'unsub', sid }); };
        }
      };
    }
  };
  const apis = { room, db };
  window.claude = Object.assign(window.claude || {}, {
    use(cap) { return req({ t: 'use', cap }).then((ok) => (ok ? apis[cap] || null : null)); }
  });
}
const PAGE_MOCK = '(' + pageMock.toString() + ')();';

/* =====================================================================================================================
   Node side: the hub
   ===================================================================================================================== */
const DEFAULT_CFG = {
  room: false, db: false, roomDelay: 30, dbDelay: 30, roomUseErr: '', dbUseErr: '',
  presDelay: 8, presErr: '', presFail: null,           // presFail = { code, n }: the next n presence() calls reject
  getDelay: 10, writeDelay: 12, firstSnap: 40,
  dbRO: false, writeFail: null, hold: false, writeHang: false, docSilent: false,
  roomLag: 0, snapLag: 0                                // extra delivery delay of room / snapshot events to this page
};
class Hub {
  constructor() {
    this.docs = new Map();
    this.recs = new Map();      // live document id -> { id, page, queue, subs: Map(sid -> path), inRoom }
    this.dead = new Set();
    this.room = new Map();      // id -> { id, by, presence, at }
    this.cfgs = new Map();      // page -> cfg
    this.tags = new Map();      // page -> tag
    this.tabCache = new Map();  // page -> Map(path -> data|null): what this tab last saw (survives reloads)
    this.writes = [];           // { tag, op, path, data, issued, at, refused }
    this.presLog = [];
    this.held = [];
  }
  setup(page, tag, cfg) {
    this.tags.set(page, tag);
    this.cfgs.set(page, Object.assign({}, DEFAULT_CFG, { user: tag.replace(/\d+$/, '') }, cfg || {}));
    // away from the game. A reload says hello instead (see handle): a dialog's step in the tab's history navigates too, in
    // the same document
    page.on('framenavigated', (f) => { if (f === page.mainFrame() && f.url() === 'about:blank') this.dropPage(page); });
    page.on('close', () => this.dropPage(page));
  }
  cfg(page, patch) { const c = this.cfgs.get(page); if (patch) Object.assign(c, patch); return c; }
  cacheOf(page) { if (!this.tabCache.has(page)) this.tabCache.set(page, new Map()); return this.tabCache.get(page); }
  liveIds(page) { return [...this.recs.values()].filter((r) => r.page === page); }
  dropPage(page) { for (const r of this.liveIds(page)) this.drop(r); }
  drop(r) {
    this.recs.delete(r.id);
    this.dead.add(r.id);
    r.subs.clear();
    const m = this.room.get(r.id);
    if (m) { this.room.delete(r.id); this.broadcast({ left: [m] }); }
  }
  push(r, ev, lag) {
    const go = () => { if (this.recs.get(r.id) === r) r.queue.push(ev); };
    if (lag) setTimeout(go, lag); else go();
  }
  entry(m, v) {
    const vc = this.cfgs.get(v.page) || {};
    return { peer: m.id, by: m.by, isMe: m.by === vc.user, sameTab: m.id === v.id, kind: 'viewer', guest: false, presence: clone(m.presence), updatedAt: m.at };
  }
  list(v) { return [...this.room.values()].map((m) => this.entry(m, v)); }
  broadcast(ch) {
    for (const id of this.room.keys()) {
      const v = this.recs.get(id);
      if (!v) continue;
      const c = this.cfgs.get(v.page);
      this.push(v, {
        k: 'peers', peers: this.list(v), joined: (ch.joined || []).map((m) => this.entry(m, v)),
        left: (ch.left || []).map((m) => this.entry(m, v)), updated: (ch.updated || []).map((m) => this.entry(m, v))
      }, c.roomLag);
    }
  }
  notify(p) {
    const d = this.docs.get(p);
    for (const r of this.recs.values()) {
      const c = this.cfgs.get(r.page);
      for (const [sid, sp] of r.subs) {
        if (sp !== p || c.docSilent) continue;
        this.cacheOf(r.page).set(p, d === undefined ? null : clone(d));
        this.push(r, { k: 'snap', sid, exists: d !== undefined, data: clone(d), fromCache: false }, c.snapLag);
      }
    }
  }
  async handle(page, m) {
    const c = this.cfgs.get(page);
    if (!c || this.dead.has(m.id)) return m.t === 'poll' ? [] : { err: { code: 'unavailable', message: 'gone' } };
    if (m.t === 'hello') { for (const o of this.liveIds(page)) if (o.id !== m.id) this.drop(o); return undefined; }
    let r = this.recs.get(m.id);
    if (!r) { r = { id: m.id, page, queue: [], subs: new Map(), inRoom: false }; this.recs.set(m.id, r); }
    const tag = this.tags.get(page);
    switch (m.t) {
      case 'poll': { const q = r.queue; r.queue = []; return q; }
      case 'use': {
        const isRoom = m.cap === 'room';
        await wait(isRoom ? c.roomDelay : c.dbDelay);
        if (this.recs.get(r.id) !== r) return { val: false };
        if (isRoom) {
          if (c.roomUseErr) return { err: { code: c.roomUseErr } };
          if (!c.room) return { val: false };
          if (!r.inRoom) {
            r.inRoom = true;
            const mem = { id: r.id, by: c.user, presence: {}, at: Date.now() };
            this.room.set(r.id, mem);
            this.broadcast({ joined: [mem] });
          }
          return { val: true };
        }
        if (m.cap === 'db') { if (c.dbUseErr) return { err: { code: c.dbUseErr } }; return { val: !!c.db }; }
        return { val: false };
      }
      case 'onPeers': {
        const ps = this.list(r);
        this.push(r, { k: 'peers', only: m.reg, peers: ps, joined: ps, left: [], updated: [] }, c.roomLag);
        return { val: true };
      }
      case 'presence': {
        const issued = Date.now();
        await wait(c.presDelay);
        this.presLog.push({ tag, id: r.id, patch: clone(m.patch), issued, at: Date.now() });
        if (c.presErr) return { err: { code: c.presErr, message: 'presence refused' } };
        if (c.presFail && c.presFail.n > 0) { c.presFail.n--; return { err: { code: c.presFail.code, message: 'presence failed' } }; }
        const mem = this.room.get(r.id);
        if (!mem) return { err: { code: 'unavailable', message: 'not in the room' } };
        const next = Object.assign({}, mem.presence);
        for (const k of Object.keys(m.patch || {})) { if (m.patch[k] === null) delete next[k]; else next[k] = m.patch[k]; }
        if (JSON.stringify(next).length > 4096) return { err: { code: 'invalid_argument', message: 'presence over 4 KiB' } };
        mem.presence = next;
        mem.at = Date.now();
        this.broadcast({ updated: [mem] });
        return { val: null };
      }
      case 'get': {
        await wait(c.getDelay);
        const d = this.docs.get(m.path);
        return { val: { exists: d !== undefined, data: clone(d), fromCache: false } };
      }
      case 'write': return this.write(r, c, tag, m);
      case 'sub': {
        r.subs.set(m.sid, m.path);
        const cache = this.cacheOf(page);
        if (cache.has(m.path)) { const d = cache.get(m.path); this.push(r, { k: 'snap', sid: m.sid, exists: d != null, data: d, fromCache: true }); }
        if (!c.docSilent) {
          setTimeout(() => {
            if (this.recs.get(r.id) !== r || r.subs.get(m.sid) !== m.path) return;
            const d = this.docs.get(m.path);
            cache.set(m.path, d === undefined ? null : clone(d));
            this.push(r, { k: 'snap', sid: m.sid, exists: d !== undefined, data: clone(d), fromCache: false }, c.snapLag);
          }, c.firstSnap);
        }
        return { val: true };
      }
      case 'unsub': r.subs.delete(m.sid); return { val: true };
      default: return { val: null };
    }
  }
  async write(r, c, tag, m) {
    const issued = Date.now();
    const log = (o) => this.writes.push(Object.assign({ tag, op: m.op, path: m.path, issued, at: Date.now() }, o));
    await wait(c.writeDelay);
    if (c.hold) await new Promise((res) => this.held.push(res));
    if (c.writeHang) { log({ hung: true }); await new Promise(() => {}); }
    if (c.dbRO) { log({ refused: 'not_permitted' }); return { err: { code: 'not_permitted', message: 'Only Contributors can save' } }; }
    if (c.writeFail && c.writeFail.n > 0) { c.writeFail.n--; log({ refused: c.writeFail.code }); return { err: { code: c.writeFail.code, message: 'write failed' } }; }
    let data = m.data;
    if (m.op === 'update') {
      const cur = this.docs.get(m.path);
      if (cur === undefined) { log({ refused: 'not_found' }); return { err: { code: 'not_found', message: 'No such document' } }; }
      data = Object.assign(clone(cur), data);
    }
    if (m.op === 'delete') this.docs.delete(m.path);
    else {
      if (!data || typeof data !== 'object' || Array.isArray(data)) { log({ refused: 'invalid_argument' }); return { err: { code: 'invalid_argument' } }; }
      this.docs.set(m.path, clone(data));
    }
    log({ data: clone(data) });
    this.notify(m.path);
    return { val: null };
  }
  /* test controls */
  release() { const h = this.held; this.held = []; for (const res of h) res(); }
  put(p, data) { if (data === undefined) this.docs.delete(p); else this.docs.set(p, clone(data)); this.notify(p); }
  peek(p) { return clone(this.docs.get(p)); }
  inject(id, presence, by) {
    const had = this.room.has(id);
    const m = { id, by: by || 'mallory', presence: clone(presence), at: Date.now() };
    this.room.set(id, m);
    this.broadcast(had ? { updated: [m] } : { joined: [m] });
  }
  eject(id) { const m = this.room.get(id); if (m) { this.room.delete(id); this.broadcast({ left: [m] }); } }
  /* the live room's stream breaks: the page's stream errors and the server forgets the page (its presence too) until the
     page asks for the room again; presence() answers "not in the room" meanwhile */
  roomDrop(page, code) {
    for (const r of this.liveIds(page)) {
      const m = this.room.get(r.id);
      this.push(r, { k: 'peersErr', code });
      if (m) { this.room.delete(r.id); r.inRoom = false; this.broadcast({ left: [m] }); }
    }
  }
  /* the same for good: this viewer's access was taken away, so presence is refused from now on */
  roomFail(page, code) { this.cfg(page).presErr = code; this.roomDrop(page, code); }
  docFail(page, code) {
    for (const r of this.liveIds(page)) for (const [sid] of r.subs) { this.push(r, { k: 'snapErr', sid, code }); r.subs.delete(sid); }
  }
  setConn(page, v) { for (const r of this.liveIds(page)) this.push(r, { k: 'conn', v }); }
  subCount(page, p) { let n = 0; for (const r of this.liveIds(page)) for (const sp of r.subs.values()) if (!p || sp === p) n++; return n; }
  presenceOf(page) { const r = this.liveIds(page).find((x) => this.room.has(x.id)); return r ? clone(this.room.get(r.id).presence) : null; }
  writesBy(tag) { return this.writes.filter((w) => w.tag === tag); }
}
let hub = new Hub();

/* =====================================================================================================================
   Harness
   ===================================================================================================================== */
const results = [];
const texts = [];
let scen = '';
function check(name, ok, detail) {
  results.push({ scen, name, ok: !!ok });
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (!ok && detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
  return !!ok;
}
function note(label, t) { texts.push('[' + scen + '] ' + label + ': ' + (typeof t === 'string' ? t : JSON.stringify(t))); console.log('  TEXT ' + label + ': ' + (typeof t === 'string' ? t : JSON.stringify(t))); }
function watchErrors(page, tag, sink) {
  page.on('pageerror', (e) => sink.push(tag + ' pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') sink.push(tag + ' console: ' + m.text()); });
}
let browser;
const contexts = [];
async function friend(tag, cfg, errs, query, blockStorage) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  contexts.push(ctx);
  if (blockStorage) await ctx.addInitScript({ content: "for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('blocked', 'SecurityError'); } });" });
  await ctx.addInitScript({ content: PAGE_MOCK });
  await ctx.addInitScript(SEEN_INTRO);
  await ctx.exposeBinding('__hub', (src, m) => hub.handle(src.page, m));
  const page = await tab(ctx, tag, cfg, errs, query);
  return { ctx, page, url: PAGE + (query ? '?' + query : '') };
}
async function tab(ctx, tag, cfg, errs, query) {
  const page = await ctx.newPage();
  hub.setup(page, tag, cfg);
  watchErrors(page, tag, errs);
  await page.goto(PAGE + (query ? '?' + query : ''));
  return page;
}
async function closeAll() { while (contexts.length) { const c = contexts.pop(); try { await c.close(); } catch (e) { /* closed */ } } }
async function until(page, fn, arg, ms) {
  try { await page.waitForFunction(fn, arg, { timeout: ms || 5000, polling: 50 }); return true; } catch (e) { return false; }
}
const txt = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); return el ? el.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
const stMsg = (page) => txt(page, '#st-msg');
const stSub = (page) => txt(page, '#st-sub');
const statusLine = async (page) => (await stMsg(page)) + ' | ' + (await stSub(page));
const topName = (page) => txt(page, '#panel-top .pn');
const bottomSide = (page) => page.evaluate(() => document.getElementById('panel-bottom').dataset.side);
const pane = (page) => page.evaluate(() => {
  const t = (id) => { const el = document.getElementById(id); return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; };
  return {
    unavail: document.getElementById('on-unavail').hidden ? '' : t('on-unavail'), wait: t('on-wait'), err: t('on-err'),
    msg: document.getElementById('on-live').hidden ? '' : t('on-msg'), sub: document.getElementById('on-live').hidden ? '' : t('on-sub'),
    room: t('on-room'), roomErr: t('on-room-err'), db: t('on-db'), dbErr: t('on-db-err')
  };
});
const BOARD_FN = () => {
  const L = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
  let s = '';
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const el = document.getElementById('sq-' + 'abcdefgh'[f] + (r + 1));
    if (!el) return null;
    const part = el.getAttribute('aria-label').split(', ')[1];
    if (part === 'empty') s += '.'; else { const [c, p] = part.split(' '); s += c === 'white' ? L[p].toUpperCase() : L[p]; }
  }
  return s;
};
const boardOf = (page) => page.evaluate(BOARD_FN);
async function waitBoard(page, b, ms) {
  return until(page, ([want, src]) => (0, eval)('(' + src + ')')() === want, [b, BOARD_FN.toString()], ms || 6000);
}
function act(state, t, from, to) {
  const f = E.sq(from), x = E.sq(to);
  const a = E.legalActions(state).find((y) => y.t === t && y.from === f && (y.to === x || y.target === x));
  if (!a) throw new Error('test bug: no legal ' + t + ' ' + from + '-' + to);
  return a;
}
async function closeDlg(page) {
  if (!(await page.evaluate(() => document.getElementById('dlg-mode').hidden))) await page.keyboard.press('Escape');
}
async function clickMove(page, from, to) { await closeDlg(page); await page.click('#sq-' + from); await page.click('#sq-' + to); }
async function usePower(page, from, target) { await closeDlg(page); await page.click('#sq-' + from); await page.click('#btn-use'); await page.click('#sq-' + target); }
/* P plays; Q (optional) must see it */
async function mv(P, Q, exp, t, from, to, L, ms) {
  const next = E.apply(exp, act(exp, t, from, to));
  if (t === 'move') await clickMove(P, from, to); else await usePower(P, from, to);
  if (Q) check(L + ': ' + t + ' ' + from + '-' + to + ' reaches the other page', await waitBoard(Q, next.b, ms || 6000), await boardOf(Q));
  return next;
}
async function openOnline(page) {
  if (await page.evaluate(() => document.getElementById('dlg-mode').hidden)) await page.click('#btn-mode');
  await page.click('#mo-online');
}
async function create(page, name, ms) {
  await openOnline(page);
  await until(page, () => !/connecting/.test(document.getElementById('on-conn').textContent), null, 4000);
  await page.fill('#opt-name', name);
  await page.click('#on-create');
  const ok = await until(page, () => !document.getElementById('on-live').hidden, null, ms || 9000);
  return ok ? txt(page, '#on-code') : '';
}
async function join(page, name, code) {
  await openOnline(page);
  await page.fill('#opt-name', name);
  await page.fill('#opt-code', code);
  await page.click('#on-join');
}
async function seated(page, oppName, ms) {
  return until(page, (n) => document.getElementById('dlg-mode').hidden && /^(Waiting for|Your move)/.test(document.getElementById('st-msg').textContent) &&
    document.getElementById('st-msg').textContent.indexOf('Waiting for your friend') < 0 && (!n || document.querySelector('#panel-top .pn').textContent === n), oppName, ms || 7000);
}
async function noErrors(errs, pages, L) {
  const handler = [];
  for (const p of pages) { try { handler.push(...await p.evaluate(() => (window.__T ? window.__T.handlerErrors : []))); } catch (e) { /* gone */ } }
  check(L + ': no page/console errors', errs.length === 0, errs.slice(0, 4));
  check(L + ': no exceptions thrown inside room/db callbacks', handler.length === 0, handler.slice(0, 2));
}
/* set up A (host) + B (guest) seated; returns code */
async function startPair(A, B, L, oppWait) {
  const code = await create(A.page, 'Ada');
  check(L + ': host created a code', /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(code || ''), code);
  await closeDlg(A.page);
  await join(B.page, 'Bo', code);
  check(L + ': guest seated, "Waiting for Ada"', await seated(B.page, 'Ada', oppWait || 8000), await statusLine(B.page));
  return code;
}

/* =====================================================================================================================
   Cases
   ===================================================================================================================== */

/* 1. the guest types the code before the host has created the game; the host appears later */
async function guestFirst(mode) {
  const L = 'guest first (' + mode + ')';
  const cfg = mode === 'db' ? { db: true } : { room: true, db: true };
  const errs = [];
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  await join(B.page, 'Bo', 'AAAA');
  const nf = await until(B.page, () => /^No game AAAA yet/.test(document.getElementById('on-msg').textContent), null, 13000);
  check(L + ': guest alone gets "No game AAAA yet…" after 9 s', nf, await pane(B.page));
  await A.page.evaluate(() => { Math.random = () => 0; });
  const code = await create(A.page, 'Ada');
  check(L + ': host created AAAA (Math.random pinned)', code === 'AAAA', code);
  check(L + ': the waiting guest is seated once the host appears', await seated(B.page, 'Ada', 8000), await statusLine(B.page));
  check(L + ': guest plays Black', (await bottomSide(B.page)) === 'b');
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 2. host reloads mid-game; guest reloads mid-game; both reload (room + db) */
async function reloads() {
  const L = 'reloads (room+db)';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'd7', 'd6', L);
  await A.page.reload();
  check(L + ': host back after reload: same board', await waitBoard(A.page, exp.b), await boardOf(A.page));
  check(L + ': host back: White, "Your move", knows Bo', await until(A.page, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'w' && document.querySelector('#panel-top .pn').textContent === 'Bo', null, 6000), await statusLine(A.page));
  exp = await mv(A.page, B.page, exp, 'charge', 'e4', 'e6', L);
  await B.page.reload();
  check(L + ': guest back after reload: same board', await waitBoard(B.page, exp.b), await boardOf(B.page));
  check(L + ': guest back: Black, "Your move", knows Ada', await until(B.page, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'b' && document.querySelector('#panel-top .pn').textContent === 'Ada', null, 6000), await statusLine(B.page));
  exp = await mv(B.page, A.page, exp, 'move', 'g8', 'f6', L);
  await Promise.all([A.page.reload(), B.page.reload()]);
  check(L + ': both reloaded: host board', await waitBoard(A.page, exp.b), await boardOf(A.page));
  check(L + ': both reloaded: guest board', await waitBoard(B.page, exp.b), await boardOf(B.page));
  check(L + ': both reloaded: host "Your move"', await until(A.page, () => document.getElementById('st-msg').textContent === 'Your move', null, 6000), await statusLine(A.page));
  exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
  await wait(400);
  const d = [...hub.docs.values()][0];
  check(L + ': saved game matches the board (s=5)', d && d.s === 5 && E.decode(d.st).b === exp.b, d && { s: d.s, g: d.g });
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 3. live room only: reload while the other friend is away (no saved game to say who they are) */
async function reloadAlone() {
  const L = 'reload while the friend is away (room only)';
  const errs = [];
  const cfg = { room: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  // guest away; host (White, Black to move) reloads
  await B.page.goto('about:blank');
  await A.page.reload();
  await waitBoard(A.page, exp.b);
  await wait(1500);
  let s = await statusLine(A.page);
  note('host reloaded mid-game, guest away — status', s);
  const p = await (async () => { await openOnline(A.page); return pane(A.page); })();
  note('host reloaded mid-game, guest away — pane', p.msg + ' / ' + p.sub);
  await closeDlg(A.page);
  check(L + ': host status does not claim the friend plays White (the friend is Black)', !/Your friend plays White/.test(s), s);
  check(L + ': host status does not offer a "first move" mid-game', !/first move|moves first/.test(s), s);
  // host away; guest reloads
  await B.page.goto(B.url);
  check(L + ': guest back', await waitBoard(B.page, exp.b), await boardOf(B.page));
  await A.page.goto('about:blank');
  await B.page.reload();
  await waitBoard(B.page, exp.b);
  await wait(1500);
  s = await statusLine(B.page);
  note('guest reloaded mid-game, host away — status', s);
  await openOnline(B.page);
  const pb = await pane(B.page);
  note('guest reloaded mid-game, host away — pane', pb.msg + ' / ' + pb.sub);
  await closeDlg(B.page);
  check(L + ': the guest is never told to "Share code ' + code + '" (that is the host\'s code)', !/Share code/.test(s) && !/Share code/.test(pb.msg), s + ' || ' + pb.msg);
  check(L + ': the guest still knows the opponent is Ada (or at least does not say "your friend" while it knew)', /Ada/.test(s), s);
  // the guest moves while the host is away; the host comes back and catches up
  exp = await mv(B.page, null, exp, 'move', 'c7', 'c5', L);
  await A.page.goto(A.url);
  check(L + ': host back later catches the move made while away', await waitBoard(A.page, exp.b, 6000), await boardOf(A.page));
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 4. mixed transports */
async function cross(kind) {
  const errs = [];
  const conf = {
    'roomdb-db': [{ room: true, db: true }, { db: true }],
    'db-roomdb': [{ db: true }, { room: true, db: true }],
    'room-db': [{ room: true }, { db: true }],
    'db-room': [{ db: true }, { room: true }],
    'roomdbRO-db': [{ room: true, db: true, dbRO: true }, { db: true }]
  }[kind];
  const L = 'mixed transports ' + kind + ' (host / guest)';
  const A = await friend('ada', conf[0], errs), B = await friend('bo', conf[1], errs);
  const code = await create(A.page, 'Ada');
  check(L + ': host created', /^[A-Z]{4}$/.test(code || ''), code);
  await wait(300);
  note('host pane right after Create', await pane(A.page));
  await closeDlg(A.page);
  note('host status right after Create', await statusLine(A.page));
  await join(B.page, 'Bo', code);
  const connects = kind === 'roomdb-db' || kind === 'db-roomdb';
  if (connects) {
    check(L + ': guest seated through the saved game', await seated(B.page, 'Ada', 8000), await statusLine(B.page));
    let exp = E.newGame();
    exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
    await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
    note('host status while playing', await statusLine(A.page));
    note('guest status while playing', await statusLine(B.page));
    check(L + ': host knows its opponent is Bo', (await topName(A.page)) === 'Bo', await topName(A.page));
    await B.page.click('#btn-resign'); await B.page.click('#dc-ok');
    check(L + ': host sees the resignation', await until(A.page, () => document.getElementById('st-msg').textContent === 'Bo resigned — you win', null, 6000), await statusLine(A.page));
    await B.page.click('#btn-again');
    check(L + ': guest-sent rematch: host is now Black, "Waiting for Bo"', await until(A.page, () => document.getElementById('panel-bottom').dataset.side === 'b' && document.getElementById('st-msg').textContent === 'Waiting for Bo', null, 6000), await statusLine(A.page));
    let r = E.newGame();
    await mv(B.page, A.page, r, 'move', 'd2', 'd4', L);
  } else {
    const nf = await until(B.page, (c) => /^No game /.test(document.getElementById('on-msg').textContent), code, 14000);
    const pb = await pane(B.page);
    check(L + ': the guest is told after a while that nothing was found (does not hang)', nf, pb);
    note('guest pane when the transports do not overlap', pb.msg + ' / ' + pb.sub + ' / room: ' + pb.room + ' / saved: ' + pb.db);
    note('host pane meanwhile', await (async () => { await openOnline(A.page); return pane(A.page); })());
  }
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 5. read-only guest with no room, host plays Black (the guest is White and must move first): must explain, not hang */
async function roGuestNoRoom() {
  const L = 'guest read-only db, no room, guest must move first';
  const errs = [];
  const A = await friend('ada', { db: true }, errs), B = await friend('bo', { db: true, dbRO: true }, errs);
  await openOnline(A.page);
  await A.page.click('label:has(input[name=hostside][value=b])');
  const code = await create(A.page, 'Ada');
  await closeDlg(A.page);
  await join(B.page, 'Bo', code);
  const ok = await until(B.page, () => document.getElementById('dlg-mode').hidden && /can't reach/.test(document.getElementById('st-msg').textContent), null, 8000);
  check(L + ': guest is seated and told its moves can\'t reach Ada', ok, await statusLine(B.page));
  note('read-only guest status', await statusLine(B.page));
  note('host status (cannot know the guest is there)', await statusLine(A.page));
  check(L + ': guest board locked', await B.page.evaluate(() => document.getElementById('board').classList.contains('locked')));
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 6. the same code created twice */
async function sameCode(kind) {
  const L = 'same code twice (' + kind + ')';
  const errs = [];
  const cfgA = kind === 'room' ? { room: true } : { room: true, db: true };
  const cfgC = kind === 'room' ? { room: true } : kind === 'slowdb' ? { room: true, db: true, dbDelay: 6500 } : { room: true, db: true };
  const A = await friend('ada', cfgA, errs), B = await friend('bo', cfgA, errs);
  await A.page.evaluate(() => { Math.random = () => 0; });
  const code = await startPair(A, B, L);
  check(L + ': first host got AAAA', code === 'AAAA', code);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  const C = await friend('cy', cfgC, errs);
  await C.page.evaluate(() => { const real = Math.random.bind(Math); let n = 0; Math.random = () => (n++ < 4 ? 0 : real()); });
  const code2 = await create(C.page, 'Cy', 12000);
  check(L + ': second Create does not reuse AAAA', code2 && code2 !== 'AAAA', code2);
  if (kind === 'room' && code2 === 'AAAA') {
    await wait(1500);
    const cb = await boardOf(C.page);
    note('second host (same code) status', await statusLine(C.page));
    check(L + ': the second host (a stranger) is not dropped into the first game', cb === E.newGame().b, cb);
  }
  if (kind === 'slowdb' && code2 === 'AAAA') {
    await wait(7000);
    const cb = await boardOf(C.page);
    check(L + ': the second host did not take over the first game when its saved games connected late', cb === E.newGame().b, cb);
    note('second host status after its saved games connected', await statusLine(C.page));
    await mv(B.page, null, exp, 'move', 'c7', 'c5', L);
    await wait(1500);
    const d = hub.peek('games/AAAA');
    check(L + ': the first game\'s saved doc still belongs to Ada', d && d.host && d.host.name === 'Ada', d && { host: d.host, guest: d.guest, s: d.s });
  }
  await noErrors(errs, [A.page, B.page, C.page], L);
  await closeAll();
}

/* 7. stale cached snapshot after reload, and a stale cache when re-joining */
async function staleCache() {
  const L = 'stale cached doc';
  const errs = [];
  const A = await friend('ada', { db: true }, errs), B = await friend('bo', { db: true }, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
  await wait(300);
  const ada = await seat((await pageSeat(A.page)).priv);
  const stale = await signedDoc(ada, { code, g: 1, s: 1, st: E.encode(E.apply(E.newGame(), act(E.newGame(), 'move', 'e2', 'e4'))), by: 'host', host: { name: 'Ada', side: 'w', key: ada.key }, guest: null, t: 1 });
  hub.cacheOf(B.page).set('games/' + code, stale);
  hub.cfg(B.page, { firstSnap: 1500 }); // the server answer comes well after the cached one
  const before = hub.writes.length;
  await B.page.reload();
  await wait(700);
  check(L + ': after reload with a stale cache, the guest is not rolled back (while only the cache answered)', (await boardOf(B.page)) === exp.b, await boardOf(B.page));
  await wait(1500);
  check(L + ': … nor after the server answers', (await boardOf(B.page)) === exp.b, await boardOf(B.page));
  check(L + ': the stale state was never written back', hub.writes.slice(before).every((w) => !w.data || w.data.s >= 3), hub.writes.slice(before).map((w) => w.data && w.data.s));
  // leave, then re-join the same code with the stale cache seeded again: seated from the cache, then caught up
  await openOnline(B.page); await B.page.click('#on-leave');
  await B.page.click('#dc-ok');
  hub.cacheOf(B.page).set('games/' + code, stale);
  await B.page.fill('#opt-code', code); await B.page.click('#on-join');
  check(L + ': re-joined guest ends on the current board', await waitBoard(B.page, exp.b, 5000), await boardOf(B.page));
  check(L + ': re-joined guest: "Your move" as Black', await until(B.page, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'b', null, 5000), await statusLine(B.page));
  const d = hub.peek('games/' + code);
  check(L + ': saved game still at s=3', d && d.s === 3, d && d.s);
  hub.cfg(B.page, { firstSnap: 40 });
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 8. a move made while the previous move's write is still in flight; and a write that never answers */
async function inflight() {
  const L = 'write in flight';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  await wait(400);
  hub.cfg(A.page, { hold: true });
  const w0 = hub.writesBy('ada').length;
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);                       // A's write #1 held
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);                       // B writes s=2
  exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);                       // A: second change while #1 is in flight
  await wait(300);
  check(L + ': only one write of A is in flight', hub.held.length === 1, hub.held.length);
  hub.cfg(A.page, { hold: false });
  hub.release();
  await wait(1500);
  const aw = hub.writesBy('ada').slice(w0).filter((w) => w.data).map((w) => w.data.s);
  check(L + ': A wrote s=1 then the latest (s=3), nothing in between', aw[0] === 1 && aw[aw.length - 1] === 3 && !aw.includes(2), aw);
  const d = hub.peek('games/' + code);
  check(L + ': the saved game ends at the latest move (s=3)', d && d.s === 3 && E.decode(d.st).b === exp.b, d && d.s);
  check(L + ': neither page rolled back', (await boardOf(A.page)) === exp.b && (await boardOf(B.page)) === exp.b);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}
async function hungWrite() {
  const L = 'a write that never answers (saved games only)';
  const errs = [];
  const A = await friend('ada', { db: true }, errs), B = await friend('bo', { db: true }, errs);
  await startPair(A, B, L);
  await wait(400);
  hub.cfg(A.page, { writeHang: true });
  let exp = E.newGame();
  exp = await mv(A.page, null, exp, 'move', 'e2', 'e4', L);
  await wait(16000);
  const s = await statusLine(A.page);
  await openOnline(A.page);
  const p = await pane(A.page);
  await closeDlg(A.page);
  note('host status 16 s after a save that never answered', s);
  note('host pane then', p);
  check(L + ': after 16 s the page says the move has not been saved / has not reached Bo', /couldn't save|not saved|isn't saved|saving|didn't reach|hasn't reached|can't reach|not sent|timeout/i.test(s + ' ' + p.dbErr + ' ' + p.msg + ' ' + p.sub), s + ' || ' + JSON.stringify(p));
  // the server recovers: does the page ever save again?
  hub.cfg(A.page, { writeHang: false });
  await B.page.reload();
  await wait(9000);
  check(L + ': once the server answers again, the move reaches the friend (within ~10 s)', (await boardOf(B.page)) === exp.b, await boardOf(B.page));
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 9. a rematch seen first through the saved game and then through presence (and the other way round) */
async function rematchOrder() {
  const L = 'rematch: doc first, presence later';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  await startPair(A, B, L);
  hub.cfg(B.page, { roomLag: 2500 });         // B hears the room 2.5 s late
  let exp = E.newGame();
  await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L, 5000);
  await B.page.click('#btn-resign'); await B.page.click('#dc-ok');
  check(L + ': host sees the resignation', await until(A.page, () => document.getElementById('st-msg').textContent === 'Bo resigned — you win', null, 6000), await statusLine(A.page));
  await wait(3000);
  await A.page.click('#btn-again');
  const fast = await until(B.page, () => document.getElementById('panel-bottom').dataset.side === 'w' && document.getElementById('st-msg').textContent === 'Your move', null, 2000);
  check(L + ': guest takes the rematch from the saved game first (White, "Your move")', fast, await statusLine(B.page));
  check(L + ': guest board reset', (await boardOf(B.page)) === E.newGame().b, await boardOf(B.page));
  await wait(3500);   // the late presence of the old game, then of the rematch, both arrive
  check(L + ': after presence catches up the guest is still White on a fresh board', (await bottomSide(B.page)) === 'w' && (await boardOf(B.page)) === E.newGame().b, [await bottomSide(B.page), await statusLine(B.page)]);
  let r = E.newGame();
  r = await mv(B.page, A.page, r, 'move', 'e2', 'e4', L);
  await mv(A.page, B.page, r, 'move', 'e7', 'e5', L, 5000);
  // other way round: the guest sends the rematch, the host's saved-game snapshots arrive late
  hub.cfg(B.page, { roomLag: 0 });
  hub.cfg(A.page, { snapLag: 2500 });
  await A.page.click('#btn-resign'); await A.page.click('#dc-ok');
  await until(B.page, () => /resigned — you win/.test(document.getElementById('st-msg').textContent), null, 5000);
  await B.page.click('#btn-again');
  check(L + ' (reverse): host back to White through presence', await until(A.page, () => document.getElementById('panel-bottom').dataset.side === 'w' && document.getElementById('st-msg').textContent === 'Your move', null, 3000), await statusLine(A.page));
  await wait(3500);
  check(L + ' (reverse): still White on a fresh board after the late snapshots', (await bottomSide(A.page)) === 'w' && (await boardOf(A.page)) === E.newGame().b, await statusLine(A.page));
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 10. duplicate tabs of the same friend */
async function dupTabs() {
  const L = 'duplicate tabs';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  const B2 = await tab(B.ctx, 'bo2', cfg, errs);
  check(L + ': a second tab of the guest restores the seat (Black, "Your move")', await until(B2, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'b', null, 6000), await statusLine(B2));
  exp = await mv(B2, A.page, exp, 'move', 'd7', 'd6', L);
  check(L + ': the first guest tab follows its twin', await waitBoard(B.page, exp.b), await boardOf(B.page));
  exp = await mv(A.page, B2, exp, 'move', 'g1', 'f3', L);
  check(L + ': both guest tabs see the host', await waitBoard(B.page, exp.b), await boardOf(B.page));
  await openOnline(B.page); await B.page.click('#on-leave'); await B.page.click('#dc-ok'); await closeDlg(B.page);
  await wait(800);
  check(L + ': host still "Playing Bo (online)" after one guest tab left', /Playing Bo \(online\)/.test(await stSub(A.page)), await statusLine(A.page));
  exp = await mv(B2, A.page, exp, 'move', 'b8', 'c6', L);
  const A2 = await tab(A.ctx, 'ada2', cfg, errs);
  check(L + ': a second host tab restores the host seat', await until(A2, () => document.getElementById('panel-bottom').dataset.side === 'w' && document.getElementById('st-msg').textContent === 'Your move', null, 6000), await statusLine(A2));
  exp = await mv(A2, B2, exp, 'move', 'f1', 'c4', L);
  check(L + ': the first host tab follows', await waitBoard(A.page, exp.b), await boardOf(A.page));
  await noErrors(errs, [A.page, B.page, B2, A2], L);
  await closeAll();
}

/* 11. typing in the code field */
async function codeField() {
  const L = 'code field';
  const errs = [];
  const A = await friend('ada', { room: true }, errs), B = await friend('bo', { room: true }, errs);
  const code = await create(A.page, 'Ada');
  await closeDlg(A.page);
  await openOnline(B.page);
  await B.page.fill('#opt-name', 'Bo');
  const typed = async (s) => { await B.page.fill('#opt-code', ''); await B.page.locator('#opt-code').pressSequentially(s); return [await B.page.inputValue('#opt-code'), await txt(B.page, '#on-err')]; };
  let r = await typed(' k x q m ');
  check(L + ': " k x q m " -> "KXQM", no complaint', r[0] === 'KXQM' && r[1] === '', r);
  r = await typed('abcde');
  check(L + ': five letters: "' + LEN + '"', r[0] === 'ABCDE' && r[1] === LEN, r);
  for (const bad of ['kxqi', 'kxql', 'kxqo', 'kx0m', 'KX1M']) {
    r = await typed(bad);
    check(L + ': "' + bad + '" stays visible as "' + bad.toUpperCase() + '" with "' + ILO + '"', r[0] === bad.toUpperCase() && r[1] === ILO, r);
  }
  await typed('kxqm');
  await B.page.press('#opt-code', 'Home'); await B.page.press('#opt-code', 'ArrowRight'); await B.page.press('#opt-code', 'ArrowRight');
  await B.page.keyboard.type(' ');
  let caret = await B.page.evaluate(() => [document.getElementById('opt-code').value, document.getElementById('opt-code').selectionStart]);
  check(L + ': a space typed mid-code is dropped and the caret stays put', caret[0] === 'KXQM' && caret[1] === 2, caret);
  await B.page.keyboard.type('z');
  caret = await B.page.evaluate(() => [document.getElementById('opt-code').value, document.getElementById('opt-code').selectionStart]);
  check(L + ': typing mid-code inserts at the caret, uppercased', caret[0] === 'KXZQM' && caret[1] === 3, caret);
  r = await typed('kxq');
  await B.page.click('#on-join');
  check(L + ': Join with 3 letters says what is wrong', (await txt(B.page, '#on-err')) === 'Enter the 4-letter code your friend sees.', await txt(B.page, '#on-err'));
  await B.page.fill('#opt-code', '  ' + code.toLowerCase() + ' ');
  check(L + ': a pasted code with spaces/lowercase is cleaned', (await B.page.inputValue('#opt-code')) === code, await B.page.inputValue('#opt-code'));
  await B.page.press('#opt-code', 'Enter');
  check(L + ': Enter in the code field joins', await seated(B.page, 'Ada', 6000), await statusLine(B.page));
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 12. a peer / saved game on another protocol version with the same code */
async function otherVersion() {
  const L = 'other version';
  const errs = [];
  const good = E.encode(E.newGame());
  const B = await friend('bo', { room: true, db: true }, errs);
  hub.inject('old-host', { pc: { v: 1, code: 'KXQM', role: 'host', side: 'w', name: 'Ada', g: 1, s: 3, st: good } }, 'ada');
  await join(B.page, 'Bo', 'KXQM');
  check(L + ': guest sees the mismatch message (v:1 host in the room)', await until(B.page, (m) => document.getElementById('on-msg').textContent === m, MISMATCH, 4000), await pane(B.page));
  check(L + ': status says it too', (await stMsg(B.page)) === MISMATCH, await statusLine(B.page));
  hub.eject('old-host');
  hub.inject('older-host', { pc: { code: 'KXQM', role: 'host', side: 'w', name: 'Ada', g: 1, s: 3, st: good } }, 'ada');
  check(L + ': a host with no version field counts as another version', await until(B.page, (m) => document.getElementById('on-msg').textContent === m, MISMATCH, 4000), await pane(B.page));
  hub.eject('older-host');
  // saved game written by an old page
  hub.put('games/MMMM', { v: 1, code: 'MMMM', g: 1, s: 2, st: good, host: { name: 'Ada', side: 'w' }, guest: null, t: Date.now() });
  await openOnline(B.page); await B.page.click('#on-leave');
  await B.page.fill('#opt-code', 'MMMM'); await B.page.click('#on-join');
  check(L + ': guest sees the mismatch message (v:1 saved game)', await until(B.page, (m) => document.getElementById('on-msg').textContent === m, MISMATCH, 4000), await pane(B.page));
  // A signed game from v:5, before King of the hill, Three-check and Atomic.
  const k5 = await seat();
  hub.put('games/NNNN', await signedDoc(k5, { v: 5, code: 'NNNN', g: 1, s: 0, st: good, by: 'host', host: { name: 'Ada', side: 'w', key: k5.key }, guest: null, t: Date.now() }));
  await openOnline(B.page); await B.page.click('#on-leave');
  await B.page.fill('#opt-code', 'NNNN'); await B.page.click('#on-join');
  check(L + ': guest sees the mismatch message (signed v:5 saved game), not seated', await until(B.page, (m) => document.getElementById('on-msg').textContent === m, MISMATCH, 4000) &&
    !(await pageSeat(B.page)).side, await pane(B.page));
  await openOnline(B.page); await B.page.click('#on-leave');
  await B.page.fill('#opt-code', 'MMMM'); await B.page.click('#on-join');
  check(L + ': back on MMMM, the mismatch message again', await until(B.page, (m) => document.getElementById('on-msg').textContent === m, MISMATCH, 4000), await pane(B.page));
  // host side: an old guest page joins the host's code
  const A = await friend('ada', { room: true }, errs);
  const code = await create(A.page, 'Ada');
  hub.inject('old-guest', { pc: { v: 1, code, role: 'guest', name: 'Bo', g: 0, s: 0 } }, 'bo');
  check(L + ': host sees the mismatch message (v:1 guest)', await until(A.page, (m) => document.getElementById('on-msg').textContent === m, MISMATCH, 4000), await pane(A.page));
  // a real host for MMMM (a seat that signs, as a page does) appears next to the old saved game: the guest is seated
  hub.inject('new-host', await signedPc(await seat(), { code: 'MMMM', role: 'host', side: 'w', name: 'Ada', g: 1, s: 0, st: good }), 'ada');
  check(L + ': a current host in the room still seats the guest despite the old saved game', await seated(B.page, 'Ada', 5000), await statusLine(B.page));
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 13. garbage from peers and docs */
async function garbage() {
  const L = 'garbage';
  const errs = [];
  const good = E.encode(E.newGame());
  const B = await friend('bo', { room: true, db: true }, errs);
  const junk = [
    { pc: 'KXQM' }, { pc: null }, { pc: [1, 2] },
    { pc: { v: PROTO, code: 'KXQM', role: 'host', side: 'w', g: '1', s: 0, st: good } },
    { pc: { v: PROTO, code: 'KXQM', role: 'host', side: 'x', g: 1, s: 0, st: good } },
    { pc: { v: PROTO, code: 'KXQM', role: 'host', side: 'w', g: 1, s: -1, st: good } },
    { pc: { v: PROTO, code: 'KXQM', role: 'host', side: 'w', g: 1.5, s: 0, st: good } },
    { pc: { v: PROTO, code: 'KXQM', role: 'host', side: 'w', g: 1, s: 0, st: 'x'.repeat(200000) } },
    { pc: { v: PROTO, code: 'KXQM', role: 'host', side: 'w', g: 1, s: 0, st: JSON.stringify({ b: '<img src=x onerror=window.__pwned=1>' }) } },
    { pc: { v: PROTO, code: ['KXQM'], role: 'host', side: 'w', g: 1, s: 0, st: good } },
    { pc: { v: PROTO, code: 'KXQM', role: 'HOST', side: 'w', g: 1, s: 0, st: good } },
    { pc: { v: PROTO, code: 'KXQM', role: 'host', side: 'w', g: 1, s: 0, st: good, key: 'not a key', sig: 'not a signature' } }
  ];
  junk.forEach((p, i) => hub.inject('junk' + i, p));
  await join(B.page, 'Bo', 'KXQM');
  await wait(2000);
  check(L + ': no garbage peer seats the guest', /^Looking for game KXQM/.test(await stMsg(B.page)), await statusLine(B.page));
  const htmlHost = await signedPc(await seat(), { code: 'KXQM', role: 'host', side: 'w', g: 1, s: 0, st: good, name: '<img src=x onerror="window.__pwned=1">Ada' + 'x'.repeat(5000) });
  const forgedSig = await signedPc(await seat(), { code: 'KXQM', role: 'host', side: 'w', g: 1, s: 0, st: good, name: 'Forger' });
  forgedSig.pc.key = (await seat()).key; // a signature that isn't this key's
  hub.inject('bad-sig-host', forgedSig);
  await wait(800);
  check(L + ': a host whose signature doesn\'t match its key does not seat the guest', /^Looking for game KXQM/.test(await stMsg(B.page)), await statusLine(B.page));
  hub.eject('bad-sig-host');
  hub.inject('html-host', htmlHost);
  check(L + ': a valid host with HTML in its name seats the guest', await seated(B.page, null, 5000), await statusLine(B.page));
  const nm = await topName(B.page);
  check(L + ': the name is shown as text, cut to 24 characters', nm === '<img src=x onerror="wind', nm);
  check(L + ': no element was created from the name', await B.page.evaluate(() => !window.__pwned && ![...document.querySelectorAll('img')].some((i) => i.getAttribute('src') === 'x')));
  junk.forEach((p, i) => hub.eject('junk' + i));
  hub.eject('html-host');
  // garbage saved games
  const C = await friend('cy', { db: true }, errs);
  hub.put('games/GGGG', [1, 2, 3]);
  await join(C.page, 'Cy', 'GGGG');
  await wait(1500);
  note('pane for an array doc', (await pane(C.page)).msg);
  hub.put('games/GGGG', { v: PROTO, code: 'GGGG', g: 1, s: 0, st: 'not a state', host: { name: 'Ada', side: 'w' } });
  await wait(800);
  check(L + ': a doc with a bad state does not seat the guest; pane says "unreadable"', /saved games: unreadable/.test((await pane(C.page)).msg), (await pane(C.page)).msg);
  const objHost = await seat();
  hub.put('games/GGGG', await signedDoc(objHost, { code: 'GGGG', g: 1, s: 0, st: good, by: 'host', host: { name: { first: 'Ada' }, side: 'w', key: objHost.key }, guest: 'nobody', t: 'yesterday' }));
  // the host has no usable name, so the seated guest rightly says "Waiting for your friend" (which seated() treats as not
  // seated): check the seat itself (dialog closed, playing Black, a seated status line)
  check(L + ': a doc whose host name is an object still seats the guest', await until(C.page, () => document.getElementById('dlg-mode').hidden &&
    document.getElementById('panel-bottom').dataset.side === 'b' && /^(Waiting for|Your move)/.test(document.getElementById('st-msg').textContent), null, 5000), await statusLine(C.page));
  const n2 = await topName(C.page);
  check(L + ': …but the object is not shown as "[object Object]"', n2 !== '[object Object]', n2);
  await noErrors(errs, [B.page, C.page], L);
  await closeAll();
}

/* 14. a peer claiming s = 1e300 (any viewer may set presence): the game must not freeze */
async function hugeCounter() {
  const L = 'huge move counter from a peer';
  const errs = [];
  const A = await friend('ada', { room: true }, errs), B = await friend('bo', { room: true }, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  // even signed with Bo's own key (whoever holds it is Bo)
  const bo = await seat((await pageSeat(B.page)).priv);
  hub.inject('evil', await signedPc(bo, { code, role: 'guest', side: 'b', name: 'Bo', g: 1, s: 1e300, st: E.encode(exp), opp: (await pageSeat(A.page)).key }), 'bo');
  await wait(800);
  hub.eject('evil');
  await wait(300);
  const pa = hub.presenceOf(A.page);
  check(L + ': host does not adopt a move counter beyond safe integers', pa && pa.pc && Number.isSafeInteger(pa.pc.s), pa && pa.pc && pa.pc.s);
  exp = await mv(B.page, A.page, exp, 'move', 'd7', 'd6', L, 5000);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 15. failures in the middle of a game */
async function midFail(kind) {
  const L = 'mid-game failure: ' + kind;
  const errs = [];
  const cfgs = {
    'presence revoked (room only)': [{ room: true }, { room: true }],
    'room stream revoked (room+db)': [{ room: true, db: true }, { room: true, db: true }],
    'saved games revoked (db only)': [{ db: true }, { db: true }],
    'subscription unavailable (db only)': [{ db: true }, { db: true }],
    'writes unavailable twice (db only)': [{ db: true }, { db: true }],
    'room disconnected 3 s (room only)': [{ room: true }, { room: true }]
  }[kind];
  const A = await friend('ada', cfgs[0], errs), B = await friend('bo', cfgs[1], errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  if (kind === 'presence revoked (room only)') {
    await wait(400); // let A's re-publish after adopting e7-e5 land first
    hub.cfg(A.page, { presErr: 'revoked' });
    exp = await mv(A.page, null, exp, 'move', 'g1', 'f3', L);
    await wait(800);
    check(L + ': host keeps its local game', (await boardOf(A.page)) === exp.b);
    const s = await statusLine(A.page);
    note('host status after presence was revoked', s);
    await openOnline(A.page); note('host pane', await pane(A.page)); await closeDlg(A.page);
    check(L + ': host is told the move did not reach Bo', /can't reach Bo|didn't reach|not reach/.test(s), s);
    check(L + ': host is told what to do about "revoked" (access changed: ask the owner / reload), not just the code', /owner|reload|access/i.test(s), s);
  } else if (kind === 'room stream revoked (room+db)') {
    hub.roomFail(A.page, 'revoked');
    await wait(600);
    check(L + ': host keeps its local game', (await boardOf(A.page)) === exp.b);
    const sa = await statusLine(A.page);
    note('host status after the room stream was revoked', sa);
    check(L + ': host no longer claims "(online)" once its live room stopped working', !/\(online\)/.test(sa), sa);
    check(L + ': guest knows moves can still reach the saved game', /Ada left the live room.*saved game/.test(await stSub(B.page)), await statusLine(B.page));
    exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
    const sb = await statusLine(B.page);
    note('guest status while the host keeps playing through the saved game', sb);
    check(L + ': guest is not told "Ada left" while Ada\'s moves keep arriving through the saved game', !/Ada left/.test(sb), sb);
    exp = await mv(B.page, A.page, exp, 'move', 'b8', 'c6', L);
  } else if (kind === 'saved games revoked (db only)') {
    hub.docFail(A.page, 'revoked');
    hub.cfg(A.page, { dbRO: true });
    await wait(800);
    check(L + ': host keeps its local game', (await boardOf(A.page)) === exp.b);
    const s = await statusLine(A.page);
    await openOnline(A.page); const p = await pane(A.page); await closeDlg(A.page);
    note('host status after saved games were revoked', s);
    note('host pane', p);
    check(L + ': host is not told to "sign in and open the page from an invite" mid-game (it was playing a moment ago)', !/invite/.test(s), s);
    check(L + ': the status mentions the saved game stopped / access changed', /stopped|revoked|access|lost/i.test(s), s);
    const w = hub.writesBy('ada').length;
    await A.page.click('#sq-g1');
    await wait(500);
    check(L + ': no write attempted after revoked', hub.writesBy('ada').length === w);
  } else if (kind === 'subscription unavailable (db only)') {
    hub.docFail(B.page, 'unavailable');
    await wait(300);
    await openOnline(B.page); note('guest pane right after the subscription failed', await pane(B.page)); await closeDlg(B.page);
    note('guest status right after the subscription failed', await statusLine(B.page));
    exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L, 8000);
    check(L + ': one subscription after the retry', hub.subCount(B.page, 'games/' + code) === 1, hub.subCount(B.page));
  } else if (kind === 'writes unavailable twice (db only)') {
    hub.cfg(A.page, { writeFail: { code: 'unavailable', n: 2 } });
    exp = await mv(A.page, null, exp, 'move', 'g1', 'f3', L);
    await wait(500);
    await openOnline(A.page); const p = await pane(A.page); await closeDlg(A.page);
    note('host pane after a failed save', p);
    check(L + ': host pane says it couldn\'t save and is trying again', /Couldn't save your game \(unavailable\) — trying again/.test(p.dbErr), p.dbErr);
    check(L + ': the move reaches the friend after the retries', await waitBoard(B.page, exp.b, 13000), await boardOf(B.page));
    await wait(300);
    await openOnline(A.page);
    check(L + ': the failure line clears once saved', (await pane(A.page)).dbErr === '', (await pane(A.page)).dbErr);
    await closeDlg(A.page);
  } else if (kind === 'room disconnected 3 s (room only)') {
    hub.setConn(A.page, false);
    check(L + ': host shows "Reconnecting…" after 2 s', await until(A.page, () => /Reconnecting…/.test(document.getElementById('st-msg').textContent + document.getElementById('st-sub').textContent), null, 4000), await statusLine(A.page));
    hub.setConn(A.page, true);
    check(L + ': "Reconnecting…" clears', await until(A.page, () => !/Reconnecting…/.test(document.getElementById('st-msg').textContent + document.getElementById('st-sub').textContent), null, 3000), await statusLine(A.page));
    exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
  }
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 15b. the live room's stream breaks for a passing reason mid-game, and the server forgets the page until it asks again.
   The page says so, keeps asking every 5 s (with the room only, the first try is refused too), rejoins on its own with one
   stream, and no turn is lost: a move made while cut off goes out once back (room only) or through the saved game. */
async function streamDrop(withDb) {
  const L = 'room stream drops mid-game (' + (withDb ? 'room+db' : 'room only') + ')';
  const errs = [];
  const cfg = withDb ? { room: true, db: true } : { room: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  await startPair(A, B, L);
  const soon = async (fn, ms) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (fn()) return true; return !!fn(); };
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  if (!withDb) hub.cfg(A.page, { roomUseErr: 'unavailable' }); // the first try to get the room back is refused as well
  hub.roomDrop(A.page, 'unavailable');
  if (withDb) {
    await openOnline(A.page);
    check(L + ': host pane: live room "reconnecting…"', await until(A.page, () => document.getElementById('on-room').textContent === 'reconnecting…', null, 2000), await pane(A.page));
    await closeDlg(A.page);
    check(L + ': host knows moves still go to the saved game during reconnection', /Reconnecting….*saved game/.test(await stSub(A.page)), await statusLine(A.page));
    // both moves go through the saved game while the host's live room is down
    exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
    exp = await mv(B.page, A.page, exp, 'move', 'b8', 'c6', L);
  } else {
    check(L + ': host status says "Reconnecting…"', await until(A.page, () => /Reconnecting…/.test(document.getElementById('st-sub').textContent), null, 2000), await statusLine(A.page));
    exp = await mv(A.page, null, exp, 'move', 'g1', 'f3', L); // kept on the host's page until it is back
    await wait(1500);
    const sb = await statusLine(B.page);
    note('guest while the host is cut off', sb);
    check(L + ': guest is told Ada left, and has not got her move yet', /Ada left/.test(sb) && (await boardOf(B.page)) !== exp.b, sb);
    check(L + ': host is told its move may be delayed', /Reconnecting… moves may be delayed/.test(await stSub(A.page)), await statusLine(A.page));
    await wait(4500); // the try at 5 s was refused; the next one, 5 s later, is let through
    hub.cfg(A.page, { roomUseErr: '' });
  }
  check(L + ': host back in the live room on its own, sharing its latest move', await soon(() => { const p = hub.presenceOf(A.page); return !!(p && p.pc && p.pc.s === exp.ply); }, 9000), hub.presenceOf(A.page));
  check(L + ': host no longer says "Reconnecting…"', await until(A.page, () => !/Reconnecting…/.test(document.getElementById('st-msg').textContent + document.getElementById('st-sub').textContent), null, 3000), await statusLine(A.page));
  if (!withDb) {
    check(L + ': the move made while cut off reaches Bo', await waitBoard(B.page, exp.b, 4000), await boardOf(B.page));
    exp = await mv(B.page, A.page, exp, 'move', 'b8', 'c6', L); // and the new stream brings Bo's reply
  }
  check(L + ': guest sees Ada back ("Playing Ada (online)")', await until(B.page, () => /Playing Ada \(online\)/.test(document.getElementById('st-sub').textContent), null, 4000), await statusLine(B.page));
  check(L + ': host has exactly one live room stream open', (await A.page.evaluate(() => window.__T.liveRegs())) === 1, await A.page.evaluate(() => window.__T.liveRegs()));
  exp = await mv(A.page, B.page, exp, 'move', 'f1', 'c4', L);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 16. Leave: nothing more is written, presence is cleared, the subscription is closed */
async function leave() {
  const L = 'leave';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  // a failed save is waiting for its retry, and a held write is in flight, when A leaves
  hub.cfg(A.page, { writeFail: { code: 'unavailable', n: 1 } });
  exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
  await wait(200);
  hub.cfg(A.page, { hold: true });
  await mv(B.page, A.page, exp, 'move', 'b8', 'c6', L);   // A copies B's room move to the doc: held
  await wait(300);
  hub.cfg(A.page, { presFail: { code: 'unavailable', n: 1 } }); // the presence clear on Leave fails once
  const tLeave = Date.now();
  await openOnline(A.page); await A.page.click('#on-leave'); await A.page.click('#dc-ok'); await closeDlg(A.page);
  hub.cfg(A.page, { hold: false }); hub.release();
  hub.put('games/' + code, Object.assign(hub.peek('games/' + code) || {}, { s: 1 }));  // a "behind" doc must not tempt A to write
  await wait(7000);
  const after = hub.writesBy('ada').filter((w) => w.issued > tLeave);
  check(L + ': nothing written after Leave', after.length === 0, after.map((w) => w.op + ' s=' + (w.data && w.data.s)));
  check(L + ': subscription closed', hub.subCount(A.page) === 0, hub.subCount(A.page));
  const pa = hub.presenceOf(A.page);
  check(L + ': presence cleared even though the first clear failed', pa && !pa.pc, pa);
  const sb = await statusLine(B.page);
  note('guest status after the host left', sb);
  check(L + ': the guest learns Ada left', /Ada left/.test(sb), sb);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

const DRAWN = /^You both resigned — a draw \| Result ½–½/; // the status after two resignations crossed

/* 17. a resignation and a move cross in flight (both at the same g/s) */
async function crossing() {
  const L = 'resign and move cross';
  const errs = [];
  const A = await friend('ada', { room: true }, errs), B = await friend('bo', { room: true }, errs);
  await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  hub.cfg(A.page, { roomLag: 1200 }); hub.cfg(B.page, { roomLag: 1200 });
  await B.page.click('#btn-resign');
  await clickMove(A.page, 'g1', 'f3');
  await B.page.click('#dc-ok');
  await wait(3500);
  hub.cfg(A.page, { roomLag: 0 }); hub.cfg(B.page, { roomLag: 0 });
  await wait(1000);
  const a = await statusLine(A.page), b = await statusLine(B.page);
  note('host after crossing', a); note('guest after crossing', b);
  check(L + ': both pages end on the same game (no permanent split)', (await boardOf(A.page)) === (await boardOf(B.page)) && /resigned/.test(a) === /resigned/.test(b), [a, b]);
  check(L + ': the host\'s Nf3 is taken back (the resignation came right after e5)', (await boardOf(A.page)) === exp.b, await boardOf(A.page));
  check(L + ': the host is told its move wasn\'t played', /^Your Nf3 wasn't played — it crossed with Bo's resignation · /.test(await stSub(A.page)), a);
  check(L + ': the guest, whose resignation stands, gets no such note', !/wasn't played|same moment/.test(b), b);
  // both resign at the same moment: the game is a draw, the same on both pages
  await A.page.click('#btn-again');
  check(L + ': rematch after the crossing', await until(B.page, () => document.getElementById('st-msg').textContent === 'Your move', null, 5000), await statusLine(B.page));
  hub.cfg(A.page, { roomLag: 1200 }); hub.cfg(B.page, { roomLag: 1200 });
  await A.page.click('#btn-resign'); await B.page.click('#btn-resign');
  await Promise.all([A.page.click('#dc-ok'), B.page.click('#dc-ok')]);
  await wait(3500);
  hub.cfg(A.page, { roomLag: 0 }); hub.cfg(B.page, { roomLag: 0 });
  await wait(1000);
  const a2 = await statusLine(A.page), b2 = await statusLine(B.page);
  note('host after both resigned at once', a2); note('guest after both resigned at once', b2);
  check(L + ': both resigned at once: a draw on both pages', DRAWN.test(a2) && DRAWN.test(b2), [a2, b2]);
  const pa = ((hub.presenceOf(A.page) || {}).pc || {}), pb = ((hub.presenceOf(B.page) || {}).pc || {});
  check(L + ': … the same drawn game in both pages\' updates', !!pa.st && pa.st === pb.st && pa.s === 1 && pb.s === 1 && E.decode(pa.st).end.result === '1/2-1/2', [pa.s, pb.s, pa.st === pb.st]);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 17b. (added with the fixes) the same crossing with saved games only: the doc keeps whichever write landed last, so the
   tie-break must also rewrite the doc when this page's state wins */
async function crossingDb() {
  const L = 'resign and move cross (saved games only)';
  const errs = [];
  const A = await friend('ada', { db: true }, errs), B = await friend('bo', { db: true }, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  hub.cfg(A.page, { snapLag: 1200 }); hub.cfg(B.page, { snapLag: 1200 });
  await B.page.click('#btn-resign');
  await clickMove(A.page, 'g1', 'f3');
  await B.page.click('#dc-ok');
  await wait(3500);
  hub.cfg(A.page, { snapLag: 0 }); hub.cfg(B.page, { snapLag: 0 });
  await wait(1500);
  const a = await statusLine(A.page), b = await statusLine(B.page);
  note('host after crossing', a); note('guest after crossing', b);
  check(L + ': both pages end on the same game', (await boardOf(A.page)) === (await boardOf(B.page)) && /resigned/.test(a) && /resigned/.test(b), [a, b]);
  check(L + ': the host\'s Nf3 is taken back', (await boardOf(A.page)) === exp.b, await boardOf(A.page));
  check(L + ': the host is told its move wasn\'t played', /^Your Nf3 wasn't played — it crossed with Bo's resignation · /.test(await stSub(A.page)), a);
  const d = hub.peek('games/' + code);
  check(L + ': the saved game holds the resignation', d && d.s === 3 && !!E.decode(d.st).end, d && { s: d.s });
  // both resign at the same moment, with saved games only: a draw on both pages and in the saved game
  await A.page.click('#btn-again');
  check(L + ': rematch after the crossing', await until(B.page, () => document.getElementById('st-msg').textContent === 'Your move', null, 5000), await statusLine(B.page));
  hub.cfg(A.page, { snapLag: 1200 }); hub.cfg(B.page, { snapLag: 1200 });
  await A.page.click('#btn-resign'); await B.page.click('#btn-resign');
  await Promise.all([A.page.click('#dc-ok'), B.page.click('#dc-ok')]);
  await wait(3500);
  hub.cfg(A.page, { snapLag: 0 }); hub.cfg(B.page, { snapLag: 0 });
  await wait(1500);
  const a2 = await statusLine(A.page), b2 = await statusLine(B.page);
  note('host after both resigned at once', a2); note('guest after both resigned at once', b2);
  check(L + ': both resigned at once: a draw on both pages', DRAWN.test(a2) && DRAWN.test(b2), [a2, b2]);
  const d2 = hub.peek('games/' + code), e2 = d2 && E.decode(d2.st).end;
  check(L + ': … and in the saved game', !!e2 && d2.g === 2 && d2.s === 1 && e2.result === '1/2-1/2', d2 && { g: d2.g, s: d2.s, end: e2 });
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 17c. both friends press Rematch at the same moment (the room and saved games both slow, so neither page has heard of the
   other's new game): one fresh game, colours swapped exactly once, the same on both pages after a reload. Then a new game
   arrives while the other friend's "New game?" or "Resign?" question is open: the question closes, so answering it can't
   start a second new game (swapping colours back) or resign the new one */
async function rematchRace() {
  const L = 'rematch race';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  await mv(A.page, B.page, E.newGame(), 'move', 'e2', 'e4', L);
  await B.page.click('#btn-resign'); await B.page.click('#dc-ok');
  check(L + ': host sees the resignation', await until(A.page, () => document.getElementById('st-msg').textContent === 'Bo resigned — you win', null, 6000), await statusLine(A.page));
  for (const p of [A.page, B.page]) hub.cfg(p, { roomLag: 1500, snapLag: 1500 });
  await Promise.all([A.page.click('#btn-again'), B.page.click('#btn-again')]);
  await wait(4000);
  for (const p of [A.page, B.page]) hub.cfg(p, { roomLag: 0, snapLag: 0 });
  await wait(1000);
  const fresh = E.newGame().b;
  const sides = async () => JSON.stringify([await bottomSide(A.page), await bottomSide(B.page)]);
  const turns = async () => JSON.stringify([await stMsg(A.page), await stMsg(B.page)]);
  check(L + ': one fresh game, colours swapped exactly once (Ada Black, Bo White)', (await sides()) === '["b","w"]' && (await boardOf(A.page)) === fresh && (await boardOf(B.page)) === fresh, await sides());
  const pa = hub.presenceOf(A.page), pb = hub.presenceOf(B.page);
  check(L + ': both pages are on game 2, move 0 (no third game)', pa.pc.g === 2 && pb.pc.g === 2 && pa.pc.s === 0 && pb.pc.s === 0, [pa.pc.g, pa.pc.s, pb.pc.g, pb.pc.s]);
  const d = hub.peek('games/' + code);
  check(L + ': the saved game is game 2 with the host as Black', d && d.g === 2 && d.s === 0 && d.host && d.host.side === 'b', d && { g: d.g, s: d.s, host: d.host });
  check(L + ': Bo (White) to move, Ada waiting', (await turns()) === '["Waiting for Bo","Your move"]', await turns());
  check(L + ': neither page says the other started the new game', !/new game started/.test((await stSub(A.page)) + (await stSub(B.page))), [await stSub(A.page), await stSub(B.page)]);
  await A.page.reload(); await B.page.reload();
  const agreed = await until(B.page, () => document.getElementById('st-msg').textContent === 'Your move' && document.getElementById('panel-bottom').dataset.side === 'w', null, 6000) &&
    await until(A.page, () => document.getElementById('st-msg').textContent === 'Waiting for Bo' && document.getElementById('panel-bottom').dataset.side === 'b', null, 6000);
  check(L + ': after both reload, still Ada Black and Bo White, Bo to move', agreed, [await statusLine(A.page), await statusLine(B.page)]);
  await mv(B.page, A.page, E.newGame(), 'move', 'e2', 'e4', L);
  // Ada starts a new game while Bo's "New game?" question is open
  await B.page.click('#btn-new');
  await A.page.click('#btn-new'); await A.page.click('#dc-ok');
  check(L + ': Bo\'s open "New game?" closes when Ada\'s new game arrives', await until(B.page, () => document.getElementById('dlg-confirm').hidden, null, 5000));
  check(L + ': Bo is told a new game started, and his colour', await until(B.page, () => document.getElementById('st-sub').textContent.startsWith('A new game started — you play Black now · '), null, 3000), await statusLine(B.page));
  await wait(1000);
  check(L + ': still one new game: game 3, Ada White, Bo Black', hub.presenceOf(A.page).pc.g === 3 && hub.presenceOf(B.page).pc.g === 3 && (await sides()) === '["w","b"]', [hub.presenceOf(A.page).pc.g, hub.presenceOf(B.page).pc.g, await sides()]);
  // the same while Bo's "Resign?" question is open: the new game is not resigned
  await mv(A.page, B.page, E.newGame(), 'move', 'd2', 'd4', L);
  await B.page.click('#btn-resign');
  await A.page.click('#btn-new'); await A.page.click('#dc-ok');
  check(L + ': Bo\'s open "Resign?" closes when Ada\'s new game arrives', await until(B.page, () => document.getElementById('dlg-confirm').hidden, null, 5000));
  await wait(800);
  check(L + ': the new game goes on, unresigned (Bo White to move, Ada waiting)', (await turns()) === '["Waiting for Bo","Your move"]' && (await sides()) === '["b","w"]', [await statusLine(A.page), await statusLine(B.page)]);
  await mv(B.page, A.page, E.newGame(), 'move', 'e2', 'e4', L);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 6b. (added with the fixes) a second host whose saved games connect after Create, when the live room can't show the
   first game (its players use saved games only): the code can't be checked at Create, so it is checked once saved games
   answer, before anything is saved, and the second host moves to a fresh code instead of taking over the first game */
async function sameCodeLate() {
  const L = 'same code twice (code checked once saved games answer)';
  const errs = [];
  const A = await friend('ada', { db: true }, errs), B = await friend('bo', { db: true }, errs);
  await A.page.evaluate(() => { Math.random = () => 0; });
  const code = await startPair(A, B, L);
  check(L + ': first host got AAAA', code === 'AAAA', code);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  const C = await friend('cy', { room: true, db: true, dbDelay: 6500 }, errs);
  await C.page.evaluate(() => { const real = Math.random.bind(Math); let n = 0; Math.random = () => (n++ < 4 ? 0 : real()); });
  const w0 = hub.writesBy('cy').length;
  const code2 = await create(C.page, 'Cy', 12000);
  check(L + ': Create could only pick AAAA (saved games still connecting)', code2 === 'AAAA', code2);
  const moved = await until(C.page, () => /^[A-Z]{4}$/.test(document.getElementById('on-code').textContent) && document.getElementById('on-code').textContent !== 'AAAA', null, 9000);
  const code3 = await txt(C.page, '#on-code');
  check(L + ': once saved games answer, the second host moves to a fresh code', moved, code3);
  check(L + ': the second host still has a fresh board', (await boardOf(C.page)) === E.newGame().b, await boardOf(C.page));
  check(L + ': its status shares the new code', await until(C.page, (c) => document.getElementById('on-msg').textContent === 'Share code ' + c + ' — waiting for your friend', code3, 3000), (await pane(C.page)).msg);
  await wait(800);
  const cw = hub.writesBy('cy').slice(w0);
  check(L + ': the second host never wrote games/AAAA', cw.every((w) => w.path !== 'games/AAAA'), cw.map((w) => w.path));
  check(L + ': the second host saved its game under the new code', cw.some((w) => w.path === 'games/' + code3 && !w.refused), cw.map((w) => w.path));
  const d = hub.peek('games/AAAA');
  check(L + ': the first game\'s saved doc is untouched', d && d.host && d.host.name === 'Ada' && d.s === 1, d && { host: d.host, s: d.s });
  await mv(B.page, A.page, exp, 'move', 'c7', 'c5', L);
  await noErrors(errs, [A.page, B.page, C.page], L);
  await closeAll();
}

/* 18. the host's page can't keep anything (storage blocked, which SPEC says can happen): reload, then rejoin by code */
async function noStorage() {
  const L = 'host without storage';
  const errs = [];
  const A = await friend('ada', { room: true, db: true }, errs, '', true), B = await friend('bo', { room: true, db: true }, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  await A.page.reload();
  await wait(1500);
  note('host after reload without storage', (await statusLine(A.page)) + ' / mode: ' + (await txt(A.page, '#mode-label')));
  note('guest meanwhile', await statusLine(B.page));
  await join(A.page, 'Ada', code);
  await wait(3000);
  const sa = await bottomSide(A.page), sb = await bottomSide(B.page);
  note('host after typing its own code into Join', (await statusLine(A.page)) + ' / plays ' + sa);
  check(L + ': the host typing its own code does not end up on the guest\'s side (two Blacks, nobody White)', sa !== sb, [sa, sb]);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 19. diagnostics in states not covered above */
async function diag() {
  const L = 'diagnostics';
  const errs = [];
  // live room answers "not available" at once, saved games never answer
  const A = await friend('ada', { room: false, db: true, dbDelay: 60000 }, errs);
  await openOnline(A.page);
  await A.page.fill('#opt-name', 'Ada');
  await A.page.click('#on-create');
  await wait(16500);
  const p = await pane(A.page);
  note('room null at once, db silent for 60 s, Create pressed: pane after 16 s', p);
  check(L + ': the 15 s failure does not claim the live room didn\'t answer (it said "not available here")', !/neither the live room nor saved games answered/.test(p.err), p.err);
  // the note under the form
  const foot = await A.page.evaluate(() => [...document.querySelectorAll('#pane-online > p.note')].map((e) => e.textContent).join(' | '));
  note('footer note in the online pane', foot);
  await noErrors(errs, [A.page], L);
  await closeAll();
}

/* 20. integrity: a position Bo's actions can't reach is never taken, even signed with Bo's own key (room and saved game) */
async function forged() {
  const L = 'forged positions';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);   // s = 2: Ada (White) to move
  await wait(400);
  const bo = await seat((await pageSeat(B.page)).priv);
  const ada = await pageSeat(A.page);
  const real = hub.peek('games/' + code);
  await B.page.goto('about:blank');                                // Bo's page away: only the forger holds Bo's seat now
  const pres = (s, st) => signedPc(bo, { code, role: 'guest', side: 'b', name: 'Bo', g: 1, s, st: E.encode(st), opp: ada.key });
  const noQueen = Object.assign({}, exp, { b: exp.b.replace('Q', '.'), ply: exp.ply + 1 });
  const nf3 = E.apply(exp, act(exp, 'move', 'g1', 'f3'));
  const twoMoves = E.apply(nf3, act(nf3, 'move', 'b8', 'c6'));
  const forgeries = [
    ['White\'s queen gone (no Black action does that)', await pres(3, noQueen)],
    ['"Ada resigned", sent by Bo', await pres(3, E.resign(exp, 'w'))],
    ['a White move played for Ada, with Black\'s reply', await pres(4, twoMoves)],
    ['a White move, sent by Bo as White', await signedPc(bo, { code, role: 'guest', side: 'w', name: 'Bo', g: 1, s: 3, st: E.encode(nf3), opp: ada.key })],
    ['the same board at a move counter of 9', await pres(9, exp)],
    ['a new game that isn\'t fresh (White\'s queen gone)', await signedPc(bo, { code, role: 'guest', side: 'w', name: 'Bo', g: 2, s: 0, st: E.encode(Object.assign(E.newGame(), { b: E.newGame().b.replace('Q', '.') })), opp: ada.key })]
  ];
  for (const [what, p] of forgeries) {
    hub.inject('forger', p, 'bo');
    await wait(700);
    check(L + ': ' + what + ': Ada keeps her board', (await boardOf(A.page)) === exp.b, await boardOf(A.page));
    const pc = (hub.presenceOf(A.page) || {}).pc || {};
    check(L + ': ' + what + ': … and her game and move counters', pc.g === 1 && pc.s === 2 && pc.side === 'w', pc);
    hub.eject('forger');
  }
  hub.put('games/' + code, await signedDoc(bo, { code, g: 1, s: 3, st: E.encode(noQueen), by: 'guest', opp: ada.key, host: { name: 'Ada', side: 'w', key: ada.key }, guest: { name: 'Bo', key: bo.key }, t: Date.now() }));
  await wait(800);
  check(L + ': the same through the saved game: Ada keeps her board', (await boardOf(A.page)) === exp.b, await boardOf(A.page));
  // the real saved game back, then Bo's page back: the game goes on
  hub.put('games/' + code, real);
  await B.page.goto(B.url);
  check(L + ': Bo back', await waitBoard(B.page, exp.b), await boardOf(B.page));
  exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
  exp = await mv(B.page, A.page, exp, 'move', 'b8', 'c6', L);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 21. a third viewer who has the code can't take a seat or move the game on (room and saved game) */
async function hijack() {
  const L = 'third viewer';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  const M = await friend('mallory', cfg, errs);
  await join(M.page, 'Mallory', code);
  const full = 'Game ' + code + ' already has two players';
  check(L + ': Mallory, joining mid-game, is told the game has two players', await until(M.page, (m) => document.getElementById('st-msg').textContent === m, full, 6000), await statusLine(M.page));
  check(L + ': … and has no seat', !((hub.presenceOf(M.page) || {}).pc || {}).side, (hub.presenceOf(M.page) || {}).pc);
  // her own signed updates, sent from elsewhere (her page gone): a Black move as a guest, a second host one move further,
  // and a saved game that names her as the guest
  await M.page.goto('about:blank');
  const mal = await seat();
  const ada = await pageSeat(A.page);
  const d5 = E.apply(exp, act(exp, 'move', 'd7', 'd5'));
  hub.inject('mal-guest', await signedPc(mal, { code, role: 'guest', side: 'b', name: 'Bo', g: 1, s: 2, st: E.encode(d5), opp: ada.key }), 'mallory');
  hub.inject('mal-host', await signedPc(mal, { code, role: 'host', side: 'w', name: 'Ada', g: 1, s: 3, st: E.encode(E.apply(d5, act(d5, 'move', 'd2', 'd4'))) }), 'mallory');
  hub.put('games/' + code, await signedDoc(mal, { code, g: 1, s: 2, st: E.encode(d5), by: 'guest', opp: ada.key, host: { name: 'Ada', side: 'w', key: ada.key }, guest: { name: 'Bo', key: mal.key }, t: Date.now() }));
  await wait(1500);
  check(L + ': Ada keeps the real game', (await boardOf(A.page)) === exp.b, await boardOf(A.page));
  check(L + ': Bo keeps the real game', (await boardOf(B.page)) === exp.b, await boardOf(B.page));
  check(L + ': Ada still plays Bo', /Playing Bo \(online\)/.test(await stSub(A.page)), await statusLine(A.page));
  const d = hub.peek('games/' + code);
  check(L + ': the players put their own saved game back', d && d.guest && d.guest.key !== mal.key && E.decode(d.st).b === exp.b, d && { by: d.by, s: d.s });
  hub.eject('mal-guest'); hub.eject('mal-host');
  exp = await mv(B.page, A.page, exp, 'move', 'c7', 'c5', L);
  exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
  await noErrors(errs, [A.page, B.page, M.page], L);
  await closeAll();
}

/* 22. a player who left comes back from the same browser with the code; another browser can't, even with the same name */
async function comeBack() {
  const L = 'come back after Leave';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  await openOnline(A.page); await A.page.click('#on-leave'); await A.page.click('#dc-ok'); await closeDlg(A.page);
  check(L + ': Ada left the online game', /bot/.test(await txt(A.page, '#mode-label')), await txt(A.page, '#mode-label'));
  await join(A.page, 'Ada', code);
  check(L + ': Ada is back as White on the current board, her move', await waitBoard(A.page, exp.b, 6000) &&
    await until(A.page, () => document.getElementById('panel-bottom').dataset.side === 'w' && document.getElementById('st-msg').textContent === 'Your move', null, 6000), await statusLine(A.page));
  exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
  const C = await friend('ada2', cfg, errs);
  await join(C.page, 'Ada', code);
  check(L + ': another browser using Ada\'s name gets no seat', await until(C.page, (m) => document.getElementById('st-msg').textContent === m, 'Game ' + code + ' already has two players', 6000), await statusLine(C.page));
  exp = await mv(B.page, A.page, exp, 'move', 'b8', 'c6', L);
  await noErrors(errs, [A.page, B.page, C.page], L);
  await closeAll();
}

/* 22b. Bo is away. Ada moves, resigns while that move is still being saved, and leaves the game at once: the saved game gets her
   resignation all the same, so Bo comes back to a game that is over */
async function lastSave() {
  const L = 'resign and leave while a save is under way';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  await wait(400);
  await B.page.goto('about:blank');
  hub.cfg(A.page, { hold: true });
  exp = await mv(A.page, null, exp, 'move', 'g1', 'f3', L);
  await A.page.click('#btn-resign'); await A.page.click('#dc-ok');
  await openOnline(A.page); await A.page.click('#on-leave'); await closeDlg(A.page);
  check(L + ': Ada left the online game', /bot/.test(await txt(A.page, '#mode-label')), await txt(A.page, '#mode-label'));
  hub.cfg(A.page, { hold: false }); hub.release();
  const want = E.encode(E.resign(exp, 'w')), t0 = Date.now();
  while (Date.now() - t0 < 4000 && (hub.peek('games/' + code) || {}).st !== want) await wait(50);
  check(L + ': the saved game holds Nf3 and the resignation', (hub.peek('games/' + code) || {}).st === want, hub.peek('games/' + code));
  await B.page.goto(B.url);
  check(L + ': Bo comes back to "Ada resigned — you win"', await until(B.page, () => document.getElementById('st-msg').textContent === 'Ada resigned — you win', null, 8000), await statusLine(B.page));
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* the browser lets go of a dead tab's Web Locks once it notices the renderer is gone (0.3-0.8 s on a Mac, maybe longer on a
   busy machine): wait, up to 10 s, until no tab of this browser holds a seat lock for the code, and say how long it took */
async function seatLockGone(page, code, L) {
  const t0 = Date.now(), prefix = 'powerchess.seat.' + code + '.';
  let held = [];
  for (;;) {
    held = await page.evaluate(async (p) => (await navigator.locks.query()).held.map((l) => l.name).filter((n) => n.startsWith(p)), prefix);
    if (!held.length || Date.now() - t0 > 10000) break;
    await wait(100);
  }
  if (held.length) return check(L + ': the dead tab\'s seat lock is let go of within 10 s', false, held);
  note('dead tab\'s seat lock let go of after', (Date.now() - t0) + ' ms');
  return true;
}

/* 23. the phone kills Ada's online tab (no pagehide, so her seat is never marked left): Join with the code in another tab of
   the same browser takes her seat back, since no tab holds it any more */
async function killedTab() {
  const L = 'killed tab';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const A2 = await tab(A.ctx, 'ada2', cfg, errs); // opened earlier: it keeps its own bot game
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  const cdp = await A.ctx.newCDPSession(A.page);
  cdp.send('Page.crash').catch(() => { /* the page is gone */ });
  await seatLockGone(A2, code, L);
  await join(A2, 'Ada', code);
  check(L + ': Ada is back as White on the current board, her move', await waitBoard(A2, exp.b, 8000) &&
    await until(A2, () => document.getElementById('panel-bottom').dataset.side === 'w' && document.getElementById('st-msg').textContent === 'Your move', null, 8000), await statusLine(A2));
  exp = await mv(A2, B.page, exp, 'move', 'g1', 'f3', L);
  exp = await mv(B.page, A2, exp, 'move', 'b8', 'c6', L);
  await noErrors(errs, [A2, B.page], L);
  await closeAll();
}

/* 23b. Ada tries Join in a second tab while her first still plays (refused: the game has two players); that refused seat
   must not replace hers in the browser's seats, so once the first tab dies, Join still takes her seat back */
async function refusedJoin() {
  const L = 'refused join keeps the seat';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const A2 = await tab(A.ctx, 'ada2', cfg, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  await join(A2, 'Ada', code);
  check(L + ': the second tab is refused', await until(A2, (m) => document.getElementById('st-msg').textContent === m, 'Game ' + code + ' already has two players', 8000), await statusLine(A2));
  const cdp = await A.ctx.newCDPSession(A.page);
  cdp.send('Page.crash').catch(() => { /* the page is gone */ });
  await openOnline(A2); await A2.click('#on-leave'); // lets go of its own (refused) seat's lock
  if (await A2.evaluate(() => !document.getElementById('dlg-confirm').hidden)) await A2.click('#dc-ok');
  await seatLockGone(A2, code, L);
  await join(A2, 'Ada', code);
  check(L + ': then Join takes Ada\'s seat back: White on the current board, her move', await waitBoard(A2, exp.b, 8000) &&
    await until(A2, () => document.getElementById('panel-bottom').dataset.side === 'w' && document.getElementById('st-msg').textContent === 'Your move', null, 8000), await statusLine(A2));
  exp = await mv(A2, B.page, exp, 'move', 'g1', 'f3', L);
  await noErrors(errs, [A2, B.page], L);
  await closeAll();
}

/* 24. a host reloads (its live room answers before saved games), then the guest leaves the live room: the saved game
   already holds the game, so the host's moves still go there, and its status says so */
async function reloadSaved() {
  const L = 'reloaded host, friend leaves';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  await wait(500);
  hub.cfg(A.page, { dbDelay: 1500 });
  await A.page.reload();
  check(L + ': host back, "Playing Bo (online)"', await waitBoard(A.page, exp.b) &&
    await until(A.page, () => /^Playing Bo \(online\)/.test(document.getElementById('st-sub').textContent), null, 6000), await statusLine(A.page));
  await wait(2000);
  await B.page.goto('about:blank');
  check(L + ': host learns Bo left the live room', await until(A.page, () => /Bo left the live room/.test(document.getElementById('st-sub').textContent), null, 6000), await statusLine(A.page));
  const s = await statusLine(A.page);
  check(L + ': host is told its moves still go to the saved game (not "moves wait here")', /your moves still go to the saved game/.test(s), s);
  exp = await mv(A.page, null, exp, 'move', 'g1', 'f3', L);
  await wait(500);
  const d = hub.peek([...hub.docs.keys()][0]);
  check(L + ': the move is in the saved game', d && d.s === 3 && E.decode(d.st).b === exp.b, d && d.s);
  await noErrors(errs, [A.page], L);
  await closeAll();
}

/* 25. New game before anyone has moved: the new game has the board the other page already holds, and it still takes it (a
   higher g), on the side opposite the sender's, over each transport */
async function newGameAtStart() {
  for (const [name, cfg] of [['room+db', { room: true, db: true }], ['db only', { db: true }], ['room only', { room: true }]]) {
    const L = 'New game at the start (' + name + ')';
    const errs = [];
    const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
    await startPair(A, B, L);
    await closeDlg(A.page);
    await A.page.click('#btn-new'); await A.page.click('#dc-ok');
    check(L + ': Ada plays Black in the new game', await until(A.page, () => document.getElementById('panel-bottom').dataset.side === 'b', null, 4000), await bottomSide(A.page));
    check(L + ': Bo takes it as White, his move', await until(B.page, () => document.getElementById('panel-bottom').dataset.side === 'w' &&
      document.getElementById('st-msg').textContent === 'Your move', null, 8000), await statusLine(B.page));
    const games = await Promise.all([A.page, B.page].map((p) => p.evaluate(() => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.g)));
    check(L + ': both pages are in game 2', games.join() === '2,2', games);
    await mv(B.page, A.page, E.newGame(), 'move', 'e2', 'e4', L);
    await noErrors(errs, [A.page, B.page], L);
    await closeAll();
  }
}

/* 26. Bo joins through the saved game while Ada's tab is away; Mallory, whose page was in the live room first, is then told
   the game has two players. Ada's tab comes back: it plays Bo, whose signed update locked her key, not the first guest the
   live room lists, and Mallory only watches */
async function reloadViewer() {
  const L = 'host back, a refused viewer in the room';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs);
  const code = await create(A.page, 'Ada');
  check(L + ': host created a code', /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/.test(code || ''), code);
  await closeDlg(A.page);
  for (let i = 0; i < 50 && !hub.peek('games/' + code); i++) await wait(100);
  await A.page.goto('about:blank');
  const M = await friend('mallory', cfg, errs);
  await openOnline(M.page);
  const B = await friend('bo', cfg, errs);
  await join(B.page, 'Bo', code);
  check(L + ': Bo is seated from the saved game', await seated(B.page, 'Ada', 8000), await statusLine(B.page));
  await M.page.fill('#opt-name', 'Mallory'); await M.page.fill('#opt-code', code); await M.page.click('#on-join');
  const full = 'Game ' + code + ' already has two players';
  check(L + ': Mallory is told the game has two players', await until(M.page, (m) => document.getElementById('st-msg').textContent === m, full, 6000), await statusLine(M.page));
  await A.page.goto(A.url);
  check(L + ': Ada\'s tab comes back playing Bo', await until(A.page, () => /^Playing Bo \(online\)/.test(document.getElementById('st-sub').textContent), null, 8000), await statusLine(A.page));
  await mv(A.page, B.page, E.newGame(), 'move', 'e2', 'e4', L);
  check(L + ': Mallory still only watches', !((hub.presenceOf(M.page) || {}).pc || {}).side && (await stMsg(M.page)) === full, await statusLine(M.page));
  await noErrors(errs, [A.page, B.page, M.page], L);
  await closeAll();
}

/* 27. Bo plays Nc6 and resigns while Ada's tab is away: back, her page gets both in one update, and logs and saves both */
async function moveResign() {
  const L = 'move and resignation in one update';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
  await A.page.goto('about:blank');
  exp = await mv(B.page, null, exp, 'move', 'b8', 'c6', L);
  await B.page.click('#btn-resign'); await B.page.click('#dc-ok');
  for (let i = 0; i < 50 && (hub.peek('games/' + code) || {}).s !== 5; i++) await wait(100);
  await A.page.goto(A.url);
  check(L + ': Ada is told Bo resigned', await until(A.page, () => /resigned/.test(document.getElementById('st-msg').textContent), null, 8000), await statusLine(A.page));
  const log = await A.page.evaluate(() => [...document.querySelectorAll('#moves li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()));
  check(L + ': her log has Bo\'s last move, Nc6', log.some((r) => /Nc6/.test(r)), log);
  const hist = await A.page.evaluate(() => JSON.parse(localStorage.getItem('powerchess.v1')).history);
  check(L + ': her saved game has the position after Nc6, then the resignation', hist.length === 6 && E.decode(hist[4]).b === exp.b && !!E.decode(hist[5]).end, hist.length);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 28. Two tabs of Ada's seat play different first moves at the same moment, and Bo takes one. Neither tab takes the other's,
   and the saved game must not become a tug of war (Bo's page and the other tab writing over each other). The tab whose
   move Bo didn't take gives way to its other tab's, and once the tab Bo follows closes, the game goes on in it */
async function twinTabs() {
  const L = 'two tabs of one seat act at once';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  await startPair(A, B, L);
  const A2 = await tab(A.ctx, 'ada2', cfg, errs); // a new tab takes the last save: Ada's seat
  await wait(2500);
  for (const p of [A.page, A2]) hub.cfg(p, { roomLag: 1500, snapLag: 1500 }); // each tab hears of the other late
  await clickMove(A.page, 'e2', 'e4');
  await clickMove(A2, 'd2', 'd4');
  await wait(3000);
  for (const p of [A.page, A2]) hub.cfg(p, { roomLag: 0, snapLag: 0 });
  await wait(1000);
  let n0 = hub.writes.length;
  await wait(3000);
  check(L + ': the saved game settles', hub.writes.length - n0 < 4, hub.writes.slice(n0).map((w) => w.tag).join(','));
  const g0 = E.newGame(), e4 = E.apply(g0, act(g0, 'move', 'e2', 'e4')), d4 = E.apply(g0, act(g0, 'move', 'd2', 'd4'));
  const bb = await boardOf(B.page);
  check(L + ': Bo took one of the two moves', bb === e4.b || bb === d4.b, bb);
  const [kept, gave, first, lost] = bb === e4.b ? [A.page, A2, e4, 'd4'] : [A2, A.page, d4, 'e4'];
  check(L + ': the other tab takes that move too', await waitBoard(gave, first.b, 6000), await boardOf(gave));
  const sub = await stSub(gave);
  check(L + ': and says its own move gave way', sub.startsWith('Your ' + lost + ' wasn\'t played — your other tab acted first'), sub);
  await kept.close();
  n0 = hub.writes.length;
  await wait(3000);
  check(L + ': the saved game stays settled with one tab left', hub.writes.length - n0 < 4, hub.writes.slice(n0).map((w) => w.tag).join(','));
  const e5 = E.apply(first, act(first, 'move', 'e7', 'e5'));
  await clickMove(B.page, 'e7', 'e5');
  check(L + ': the tab left takes Bo\'s reply', await waitBoard(gave, e5.b, 6000), await statusLine(gave));
  check(L + ': and it is Ada\'s move', (await stMsg(gave)) === 'Your move', await statusLine(gave));
  await noErrors(errs, [gave, B.page], L);
  await closeAll();
}

/* 29. A second tab of Ada's game took her seat from the last save. Bo, who shares the browser, presses Leave there, then
   Join with the code. Leave marked the seat left, but Ada's first tab still plays it (and holds its lock): he joins as the
   guest instead of taking her seat */
async function leftButHeld() {
  const L = 'Join in a tab whose seat another tab still plays';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs);
  const code = await create(A.page, 'Ada');
  await closeDlg(A.page);
  const T = await tab(A.ctx, 'bo', cfg, errs);
  await wait(1500);
  await openOnline(T);
  await T.click('#on-leave');
  if (!(await T.evaluate(() => document.getElementById('dlg-confirm').hidden))) await T.click('#dc-ok');
  await wait(500);
  await join(T, 'Bo', code);
  check(L + ': Bo is seated, playing Ada', await seated(T, 'Ada', 8000), await statusLine(T));
  const role = await T.evaluate(() => JSON.parse(sessionStorage.getItem('powerchess.v1')).online.role);
  check(L + ': as the guest', role === 'guest', role);
  await mv(A.page, T, E.newGame(), 'move', 'e2', 'e4', L);
  await noErrors(errs, [A.page, T], L);
  await closeAll();
}

/* 30. Bo leaves three moves in and joins again with the code: his page has the game from there on, and its empty move log
   says the earlier moves aren't shown instead of "No moves yet." */
async function logComeback() {
  const L = 'a game taken up again mid-game';
  const errs = [];
  const cfg = { room: true, db: true };
  const A = await friend('ada', cfg, errs), B = await friend('bo', cfg, errs);
  const code = await startPair(A, B, L);
  let exp = E.newGame();
  exp = await mv(A.page, B.page, exp, 'move', 'e2', 'e4', L);
  exp = await mv(B.page, A.page, exp, 'move', 'e7', 'e5', L);
  exp = await mv(A.page, B.page, exp, 'move', 'g1', 'f3', L);
  await openOnline(B.page);
  await B.page.click('#on-leave');
  if (!(await B.page.evaluate(() => document.getElementById('dlg-confirm').hidden))) await B.page.click('#dc-ok');
  await wait(500);
  await join(B.page, 'Bo', code);
  check(L + ': Bo is back, his move', await until(B.page, () => document.getElementById('dlg-mode').hidden && document.getElementById('st-msg').textContent === 'Your move', null, 8000), await statusLine(B.page));
  const empty = await B.page.evaluate(() => { const el = document.getElementById('log-empty'); return el.hidden ? '' : el.textContent; });
  check(L + ': the empty log says the earlier moves aren\'t shown', empty === 'Earlier moves aren\'t shown here.', empty);
  await mv(B.page, A.page, exp, 'move', 'b8', 'c6', L);
  const log = await B.page.evaluate(() => [...document.querySelectorAll('#moves li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()));
  check(L + ': his next move is logged, numbered as in the game', log.length === 1 && log[0] === '2.…Nc6', log);
  await noErrors(errs, [A.page, B.page], L);
  await closeAll();
}

/* 31. A name from another player cut to the name field's 24 units keeps no half of a character: here a host in the live
   room whose 24th and 25th units are one emoji */
async function emojiName() {
  const L = 'a long name ending in an emoji';
  const errs = [];
  const B = await friend('bo', { room: true }, errs);
  hub.inject('emoji-host', await signedPc(await seat(), { code: 'NNNN', role: 'host', side: 'w', name: 'a'.repeat(23) + '😀', g: 1, s: 0, st: E.encode(E.newGame()) }), 'ada');
  await join(B.page, 'Bo', 'NNNN');
  check(L + ': Bo plays the host, named without the emoji it had no room for', await seated(B.page, 'a'.repeat(23), 6000), await topName(B.page));
  await noErrors(errs, [B.page], L);
  await closeAll();
}

/* Closing Online invalidates its particular setup, not just the view that happened to start it. Hold a real lookup
   or key request until the player is back in the same pane. */
async function cancelSetup() {
  for (const how of ['Create', 'Join']) {
    const errs = [], { page: p } = await friend('cancel', { room: true, db: true }, errs);
    await p.click('#btn-mode'); await p.click('#mo-local'); await p.click('#start-local');
    await openOnline(p);
    await until(p, () => !/connecting/.test(document.getElementById('on-conn').textContent));
    check(how + ': Claude rooms do not show the public relay warning', await p.isHidden('#on-privacy') && await p.getByLabel('Your name').isVisible());
    await p.evaluate((create) => {
      const hold = (result) => new Promise((resolve) => { window.releaseSetup = () => resolve(result); });
      if (create) {
        const send = window.__hub;
        window.__hub = (m) => m.t === 'get' ? send(m).then(hold) : send(m);
      } else {
        const make = crypto.subtle.generateKey.bind(crypto.subtle);
        crypto.subtle.generateKey = (...args) => make(...args).then(hold);
      }
    }, how === 'Create');
    await p.fill('#opt-name', 'Discard me');
    if (how === 'Create') {
      await p.click('#opt-atomic');
      await p.click('#on-create');
    } else {
      await p.fill('#opt-code', 'KXQM');
      await p.click('#on-join');
    }
    await p.waitForFunction(() => typeof window.releaseSetup === 'function', null, { timeout: 5000 });
    if (how === 'Create') {
      await p.keyboard.press('Escape');
      await clickMove(p, 'e2', 'e4');
    } else await p.click('#mo-local');
    await openOnline(p);
    check(how + ': no old request is shown in the reopened pane', (await pane(p)).wait === '', await pane(p));
    await p.evaluate(() => window.releaseSetup());
    await closeDlg(p);
    if (how === 'Join') await clickMove(p, 'e2', 'e4');
    const save = await p.evaluate(() => JSON.parse(sessionStorage.getItem('powerchess.v1')));
    check(how + ': the local move, settings and Undo survive the late answer', save.mode === 'local' && save.history.length === 2 &&
      !save.settings.name && !save.settings.atomic && (await boardOf(p))[E.sq('e4')] === 'P' && await p.isEnabled('#btn-undo'), await statusLine(p));
    await p.click('#btn-undo');
    check(how + ': Undo restores the original board, no game was published', (await boardOf(p)) === E.newGame().b &&
      !hub.writesBy('cancel').length && !hub.presLog.some((x) => x.tag === 'cancel' && x.patch?.pc), await statusLine(p));
    await noErrors(errs, [p], how);
    await closeAll();
  }
}

/* ---------------- main ---------------- */
const CASES = [
  ['cancelsetup', 'closing Online cancels pending Create and Join', cancelSetup],
  ['guestfirst', 'guest joins before the host creates (room+db)', () => guestFirst('room+db')],
  ['guestfirst-db', 'guest joins before the host creates (db only)', () => guestFirst('db')],
  ['reloads', 'host reload, guest reload, both reload (room+db)', reloads],
  ['reloadalone', 'reload while the friend is away (room only)', reloadAlone],
  ['cross1', 'host room+db / guest db only', () => cross('roomdb-db')],
  ['cross2', 'host db only / guest room+db', () => cross('db-roomdb')],
  ['cross3', 'host room only / guest db only', () => cross('room-db')],
  ['cross4', 'host db only / guest room only', () => cross('db-room')],
  ['cross5', 'host room + read-only db / guest db only', () => cross('roomdbRO-db')],
  ['rognoroom', 'read-only guest, no room, guest moves first', roGuestNoRoom],
  ['samecode-db', 'same code twice (db up)', () => sameCode('db')],
  ['samecode-room', 'same code twice (room only)', () => sameCode('room')],
  ['samecode-slowdb', 'same code twice (second host\'s db late)', () => sameCode('slowdb')],
  ['samecode-late', 'same code twice (checked once saved games answer)', sameCodeLate],
  ['stale', 'stale cached doc', staleCache],
  ['inflight', 'move while a write is in flight', inflight],
  ['hung', 'a write that never answers', hungWrite],
  ['rematch', 'rematch seen via doc first, then presence', rematchOrder],
  ['duptabs', 'duplicate tabs', dupTabs],
  ['code', 'code field typing', codeField],
  ['version', 'other protocol version', otherVersion],
  ['garbage', 'garbage peers and docs', garbage],
  ['bignum', 'huge move counter', hugeCounter],
  ['fail-pres', 'presence revoked mid-game', () => midFail('presence revoked (room only)')],
  ['fail-room', 'room stream revoked mid-game', () => midFail('room stream revoked (room+db)')],
  ['fail-db', 'saved games revoked mid-game', () => midFail('saved games revoked (db only)')],
  ['fail-sub', 'subscription error mid-game', () => midFail('subscription unavailable (db only)')],
  ['fail-write', 'transient write errors mid-game', () => midFail('writes unavailable twice (db only)')],
  ['fail-conn', 'room connection drop', () => midFail('room disconnected 3 s (room only)')],
  ['fail-stream', 'room stream drops for a passing reason (room only)', () => streamDrop(false)],
  ['fail-stream-db', 'room stream drops for a passing reason (room+db)', () => streamDrop(true)],
  ['leave', 'leave: no writes, presence cleared, unsubscribed', leave],
  ['crossing', 'resign and move cross in flight', crossing],
  ['crossing-db', 'resign and move cross (saved games only)', crossingDb],
  ['rematch-race', 'both press Rematch at once; a new game while a question is open', rematchRace],
  ['nostorage', 'host without storage reloads and rejoins', noStorage],
  ['diag', 'diagnostics', diag],
  ['forged', 'positions Bo\'s actions can\'t reach, signed with his key', forged],
  ['hijack', 'a third viewer with the code', hijack],
  ['comeback', 'leave and come back with the code', comeBack],
  ['lastsave', 'resign and leave while a save is under way', lastSave],
  ['killed', 'the online tab is killed; another tab of the browser takes the seat back', killedTab],
  ['refusedjoin', 'a refused Join in a second tab doesn\'t replace the seat', refusedJoin],
  ['reloadsaved', 'a reloaded host whose friend leaves the live room still saves its moves', reloadSaved],
  ['newgamestart', 'New game before anyone has moved', newGameAtStart],
  ['reloadviewer', 'a host back while a refused viewer waits in the live room', reloadViewer],
  ['moveresign', 'a move and a resignation reach the page in one update', moveResign],
  ['twintabs', 'two tabs of one seat act at the same moment', twinTabs],
  ['leftheld', 'Join in a tab whose seat another tab still plays', leftButHeld],
  ['logcomeback', 'the move log of a game taken up again mid-game', logComeback],
  ['emojiname', 'a long name from another player ending in an emoji', emojiName]
];
(async () => {
  const t0 = Date.now();
  browser = await chromium.launch();
  for (const [key, name, fn] of CASES) {
    if (ONLY.length && !ONLY.includes(key)) continue;
    scen = key;
    hub = new Hub();
    console.log('\n== ' + key + ': ' + name);
    try {
      await Promise.race([fn(), wait(150000).then(() => { throw new Error('case timed out'); })]);
    } catch (e) { check('case ran to completion', false, String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ')); }
    await closeAll();
  }
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
  if (failed.length) { console.log('Failures:'); for (const f of failed) console.log('  [' + f.scen + '] ' + f.name); }
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
