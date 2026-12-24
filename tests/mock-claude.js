/* Mock of the claude.ai artifact runtime's window.claude.use('room' | 'db') for Playwright tests (ONLINE-FIX.md §4).
   Inject with context.addInitScript({ content: MOCK_CLAUDE }). Pages of one browser context share the live room and the
   saved-game store over BroadcastChannel. Each page is configured by its own URL query string:
     room=1          use('room') resolves a room (otherwise null)       roomDelay=ms  how long use('room') takes (default 30)
     db=1            use('db') resolves a db (otherwise null)           dbDelay=ms    how long use('db') takes (default 30)
     presErr=CODE    room.presence() rejects with { code: CODE }        dbRO=1        db writes reject { code: 'not_permitted' }
     docSilent=1     onSnapshot never hears from the store (only this tab's cache, if any)
     roomUseErr=CODE / dbUseErr=CODE   use('room') / use('db') rejects with { code: CODE }
     noclaude=1      no window.claude at all (a page opened as a local file)
   Test hooks live on window.__mock. */
'use strict';

function mockClaude() {
  if (location.protocol !== 'file:') return;
  const q = new URLSearchParams(location.search);
  if (q.get('noclaude') === '1') return;
  const cfg = {
    room: q.get('room') === '1', db: q.get('db') === '1',
    roomDelay: Number(q.get('roomDelay') || 30), dbDelay: Number(q.get('dbDelay') || 30),
    presErr: q.get('presErr') || '', dbRO: q.get('dbRO') === '1', docSilent: q.get('docSilent') === '1',
    roomUseErr: q.get('roomUseErr') || '', dbUseErr: q.get('dbUseErr') || ''
  };
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const freeze = (x) => { if (x && typeof x === 'object') { Object.freeze(x); for (const k of Object.keys(x)) freeze(x[k]); } return x; };
  const later = (fn, ms) => setTimeout(fn, ms == null ? 5 + Math.floor(Math.random() * 20) : ms);
  const fail = (code, message) => Object.assign(new Error(message || code), { code });
  const ME = 'peer-' + Math.random().toString(36).slice(2, 10);
  const M = window.__mock = { me: ME, cfg, uses: [], published: [], presenceRejected: 0, writes: [], writeErrors: [], snaps: [], handlerErrors: [] };
  const safely = (fn, arg, what) => {
    try { fn(arg); } catch (e) { M.handlerErrors.push(what + ': ' + String(e && e.stack || e)); console.error(what + ' handler threw: ' + e); }
  };

  /* ---------------- live room (presence only) ---------------- */
  let room = null;
  function makeRoom() {
    const ch = new BroadcastChannel('mock-room');
    const others = new Map();
    let mine = {}; let myAt = Date.now();
    const peerCbs = []; const connCbs = [];
    let conn = true;
    const entry = (id, presence, at, isMe) => ({ peer: id, by: null, isMe: !!isMe, sameTab: !!isMe, kind: 'viewer', guest: false, presence: clone(presence), updatedAt: at });
    const list = () => [entry(ME, mine, myAt, true)].concat([...others].map(([id, o]) => entry(id, o.presence, o.updatedAt, false)));
    const emit = (joined, left, updated) => { const peers = list(); for (const fn of peerCbs.slice()) safely(fn, { peers, joined, left, updated }, 'onPeers'); };
    function upsert(id, presence, at) {
      const had = others.has(id);
      others.set(id, { presence: clone(presence), updatedAt: at || Date.now() });
      const e = entry(id, presence, at || Date.now(), false);
      emit(had ? [] : [e], [], had ? [e] : []);
    }
    function drop(id) {
      if (!others.has(id)) return;
      const o = others.get(id); others.delete(id);
      emit([], [entry(id, o.presence, o.updatedAt, false)], []);
    }
    ch.onmessage = (ev) => {
      const d = ev.data || {};
      if (d.from === ME) return;
      if (d.type === 'hello') { ch.postMessage({ type: 'state', from: ME, presence: mine, at: myAt }); upsert(d.from, d.presence || {}, d.at); }
      else if (d.type === 'state') upsert(d.from, d.presence, d.at);
      else if (d.type === 'bye') drop(d.from);
    };
    ch.postMessage({ type: 'hello', from: ME, presence: mine, at: myAt });
    window.addEventListener('pagehide', () => { try { ch.postMessage({ type: 'bye', from: ME }); } catch (e) { /* closing */ } });
    M.roomPeers = () => list();
    M.mine = () => clone(mine);
    M.inject = (id, presence) => { ch.postMessage({ type: 'state', from: id, presence, at: Date.now() }); upsert(id, presence, Date.now()); };
    M.remove = (id) => { ch.postMessage({ type: 'bye', from: id }); drop(id); };
    // a peer only this page sees (a forger aimed at one page: another tab of the seat it forges must not take it as its own)
    M.injectHere = (id, presence) => upsert(id, presence, Date.now());
    M.removeHere = (id) => drop(id);
    M.setConnected = (v) => { conn = !!v; for (const f of connCbs.slice()) safely(f, conn, 'onConnection'); };
    return {
      presence(patch) {
        M.published.push(clone(patch));
        return new Promise((res, rej) => later(() => {
          if (cfg.presErr) { M.presenceRejected++; rej(fail(cfg.presErr, 'presence refused')); return; }
          const next = Object.assign({}, mine);
          for (const k of Object.keys(patch || {})) { if (patch[k] === null || patch[k] === undefined) delete next[k]; else next[k] = clone(patch[k]); }
          if (JSON.stringify(next).length > 4096) { rej(fail('invalid_argument', 'presence over 4 KiB')); return; }
          mine = next; myAt = Date.now();
          ch.postMessage({ type: 'state', from: ME, presence: mine, at: myAt });
          emit([], [], [entry(ME, mine, myAt, true)]);
          res();
        }));
      },
      peers() { return list(); },
      onPeers(fn) {
        peerCbs.push(fn);
        later(() => { const peers = list(); safely(fn, { peers, joined: peers.slice(), left: [], updated: [] }, 'onPeers'); }, 0);
        return () => { const i = peerCbs.indexOf(fn); if (i >= 0) peerCbs.splice(i, 1); };
      },
      connected() { return conn; },
      onConnection(fn) { connCbs.push(fn); return () => { const i = connCbs.indexOf(fn); if (i >= 0) connCbs.splice(i, 1); }; }
    };
  }

  /* ---------------- saved docs: an in-memory store replicated over BroadcastChannel ----------------
     Every page keeps a replica; a write gets a Lamport version and the highest (ver, writer) wins everywhere.
     A page joining asks the others for their docs before use('db') resolves. Listeners get snapshots asynchronously;
     a new listener first gets this tab's cached copy (metadata.fromCache, possibly stale), then the store's. */
  let dbApi = null;
  const store = new Map(); // path -> { data|null, ver, by }
  let clock = 0;
  const listeners = new Map(); // path -> Set(fn)
  let dbCh = null;
  const CACHE = '__mockdb_cache';
  const readCache = () => { try { return JSON.parse(sessionStorage.getItem(CACHE) || '{}') || {}; } catch (e) { return {}; } };
  const writeCache = (path, data) => { try { const c = readCache(); c[path] = data; sessionStorage.setItem(CACHE, JSON.stringify(c)); } catch (e) { /* no storage */ } };
  const newer = (a, b) => !b || a.ver > b.ver || (a.ver === b.ver && a.by > b.by);
  function snapOf(data, fromCache) {
    const exists = data !== null && data !== undefined;
    const frozen = exists ? freeze(clone(data)) : undefined;
    return { exists, data: () => frozen, metadata: { fromCache: !!fromCache, hasPendingWrites: false } };
  }
  function notify(path) {
    const rec = store.get(path);
    const data = rec ? rec.data : null;
    writeCache(path, data);
    // a fixed delay keeps snapshots in write order, as the real store does
    if (cfg.docSilent) return;
    for (const fn of [...(listeners.get(path) || [])]) setTimeout(() => { if ((listeners.get(path) || new Set()).has(fn)) { M.snaps.push({ path, fromCache: false, s: data && data.s, g: data && data.g }); safely(fn, snapOf(data, false), 'onSnapshot'); } }, 8);
  }
  function apply(path, rec) {
    clock = Math.max(clock, rec.ver);
    if (!newer(rec, store.get(path))) return false;
    store.set(path, { data: rec.data === null ? null : clone(rec.data), ver: rec.ver, by: rec.by });
    notify(path);
    return true;
  }
  function makeDb() {
    dbCh = new BroadcastChannel('mock-db');
    dbCh.onmessage = (ev) => {
      const d = ev.data || {};
      if (d.from === ME) return;
      if (d.type === 'put') apply(d.path, d.rec);
      else if (d.type === 'sync') dbCh.postMessage({ type: 'dump', from: ME, to: d.from, docs: [...store].map(([path, rec]) => ({ path, rec })) });
      else if (d.type === 'dump' && d.to === ME) for (const x of d.docs || []) apply(x.path, x.rec);
    };
    dbCh.postMessage({ type: 'sync', from: ME });
    const write = (path, data, op) => new Promise((res, rej) => later(() => {
      if (cfg.dbRO) { M.writeErrors.push({ op, path, code: 'not_permitted' }); rej(fail('not_permitted', 'Only Contributors can save')); return; }
      if (op === 'update') {
        const cur = store.get(path);
        if (!cur || cur.data === null) { M.writeErrors.push({ op, path, code: 'not_found' }); rej(fail('not_found', 'No such document')); return; }
        data = Object.assign(clone(cur.data), clone(data));
      }
      if (data !== null && (typeof data !== 'object' || Array.isArray(data))) { rej(fail('invalid_argument', 'Documents are objects')); return; }
      const rec = { data: data === null ? null : clone(data), ver: ++clock, by: ME };
      M.writes.push({ op, path, data: clone(rec.data), at: Date.now() });
      apply(path, rec);
      dbCh.postMessage({ type: 'put', from: ME, path, rec });
      res();
    }));
    return {
      doc(path) {
        if (typeof path !== 'string' || !/^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(path)) throw fail('invalid_argument', 'Bad document path');
        return {
          get: () => new Promise((res) => later(() => { const r = store.get(path); res(snapOf(r ? r.data : null, false)); })),
          set: (obj) => write(path, obj, 'set'),
          update: (patch) => write(path, patch, 'update'),
          delete: () => write(path, null, 'delete'),
          onSnapshot(fn, onError) {
            if (!listeners.has(path)) listeners.set(path, new Set());
            listeners.get(path).add(fn);
            const cache = readCache();
            if (Object.prototype.hasOwnProperty.call(cache, path)) {
              later(() => { if (listeners.get(path).has(fn)) { M.snaps.push({ path, fromCache: true, s: cache[path] && cache[path].s }); safely(fn, snapOf(cache[path], true), 'onSnapshot'); } }, 0);
            }
            if (cfg.docSilent) return () => { const s = listeners.get(path); if (s) s.delete(fn); };
            later(() => { if (listeners.get(path).has(fn)) { const r = store.get(path); const data = r ? r.data : null; writeCache(path, data); M.snaps.push({ path, fromCache: false, s: data && data.s, g: data && data.g }); safely(fn, snapOf(data, false), 'onSnapshot'); } }, 40);
            return () => { const s = listeners.get(path); if (s) s.delete(fn); };
          }
        };
      }
    };
  }
  M.dbPeek = (path) => { const r = store.get(path); return r ? clone(r.data) : null; };
  M.dbPut = (path, data) => { const rec = { data: clone(data), ver: ++clock, by: 'zz-test' }; apply(path, rec); if (dbCh) dbCh.postMessage({ type: 'put', from: 'zz-test', path, rec }); };
  M.listenerCount = (path) => (listeners.get(path) || new Set()).size;

  window.claude = Object.assign(window.claude || {}, {
    use(cap) {
      M.uses.push(cap);
      if (cap === 'room') {
        if (cfg.roomUseErr) return new Promise((res, rej) => setTimeout(() => rej(fail(cfg.roomUseErr, 'room refused')), cfg.roomDelay));
        return new Promise((res) => setTimeout(() => { if (cfg.room && !room) room = makeRoom(); res(cfg.room ? room : null); }, cfg.roomDelay));
      }
      if (cap === 'db') {
        if (cfg.dbUseErr) return new Promise((res, rej) => setTimeout(() => rej(fail(cfg.dbUseErr, 'db refused')), cfg.dbDelay));
        return new Promise((res) => setTimeout(() => {
          if (!cfg.db) { res(null); return; }
          if (!dbApi) dbApi = makeDb();
          setTimeout(() => res(dbApi), 60); // let the other pages' replicas arrive first
        }, cfg.dbDelay));
      }
      return Promise.resolve(null);
    }
  });
}

module.exports = { MOCK_CLAUDE: '(' + mockClaude.toString() + ')();' };
