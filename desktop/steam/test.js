// Tests for the SteamPipe scripts (make-vdf.js, upload.js) against a fixture config and fake dist folders in a
// temp folder, and for the achievements and rich presence. Never contacts Steam: upload.js runs a fake steamcmd that
// records its arguments.
// Run: node steam/test.js   (exits non-zero on any failure)
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');

const MAKE_VDF = path.join(__dirname, 'make-vdf.js');
const UPLOAD = path.join(__dirname, 'upload.js');
const COMMITTED = path.join(__dirname, 'steam.json');

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
function step(name, fn) {
  console.log('\n# ' + name);
  try { fn(); } catch (e) { failures++; console.log('  FAIL (exception) ' + name + ': ' + (e && e.stack || e)); }
}

// A space in the path checks that VDF paths stay intact.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'powerchess steam-'));
const DIST = path.join(TMP, 'dist');
const OUT = path.join(DIST, 'steam');
const CONFIG = path.join(TMP, 'steam.json');

function writeFile(file, content = 'x') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function writeConfig(cfg) {
  fs.writeFileSync(CONFIG, JSON.stringify(cfg));
}
function config(over = {}) {
  return { appId: 1000, depots: { windows: 1001, linux: 1002, macos: 1003, ...over.depots }, description: 'Test build', setLive: null, ...over, ...(over.depots ? { depots: { windows: 1001, linux: 1002, macos: 1003, ...over.depots } } : {}) };
}
function run(script, args = [], env = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: r.status, out: r.stdout + r.stderr };
}
function makeVdf(args = []) {
  return run(MAKE_VDF, ['--config', CONFIG, '--dist', DIST, ...args]);
}
function outFiles() {
  return fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((f) => f.endsWith('.vdf')).sort() : [];
}

// Minimal KeyValues reader: quoted keys/values, nested blocks; a repeated key becomes an array.
function parseVdf(text) {
  const tokens = [];
  const re = /"((?:[^"\\]|\\.)*)"|([{}])/g;
  let m;
  while ((m = re.exec(text))) tokens.push(m[2] ? { brace: m[2] } : { str: m[1].replace(/\\(.)/g, '$1') });
  let i = 0;
  function block() {
    const obj = {};
    while (i < tokens.length && !tokens[i].brace) {
      const key = tokens[i++].str;
      let value;
      if (tokens[i].brace === '{') { i++; value = block(); i++; } else value = tokens[i++].str;
      if (key in obj) obj[key] = [].concat(obj[key], value); else obj[key] = value;
    }
    return obj;
  }
  const result = block();
  if (i !== tokens.length) throw new Error('unbalanced VDF');
  return result;
}
function readVdf(name) {
  return parseVdf(fs.readFileSync(path.join(OUT, name), 'utf8'));
}

// SteamPipe-style wildcard match of an exclusion against a file name.
function excluded(patterns, file) {
  const base = path.basename(file);
  return [].concat(patterns).some((p) => new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$').test(base));
}

// Fake builds: the real executables plus files Steam doesn't need.
const WIN = path.join(DIST, 'win-unpacked');
const LINUX = path.join(DIST, 'linux-unpacked');
const MAC = path.join(DIST, 'mac-universal');
const KEEP = {
  windows: ['Super Chess.exe', 'resources/app.asar', 'LICENSES.chromium.html', 'ffmpeg.dll'],
  linux: ['powerchess', 'chrome-sandbox', 'resources/app.asar', 'LICENSE.electron.txt'],
  macos: ['Super Chess.app/Contents/MacOS/Super Chess', 'Super Chess.app/Contents/Resources/app.asar', 'Super Chess.app/Contents/Info.plist'],
};
const JUNK = ['Super Chess.pdb', 'resources/.DS_Store', '._Super Chess.exe', 'Thumbs.db', 'desktop.ini', 'steam_appid.txt'];
for (const f of [...KEEP.windows, ...JUNK]) writeFile(path.join(WIN, f));
for (const f of KEEP.linux) writeFile(path.join(LINUX, f));

step('committed steam.json: lists every ID to fill in and fails', () => {
  const cfg = JSON.parse(fs.readFileSync(COMMITTED, 'utf8'));
  check('every committed ID is null', cfg.appId === null && Object.values(cfg.depots).every((v) => v === null) && cfg.setLive === null, cfg);
  const r = run(MAKE_VDF, ['--config', COMMITTED, '--dist', DIST]);
  check('exits non-zero', r.status === 1, r.status);
  for (const k of ['appId', 'depots.windows', 'depots.linux', 'depots.macos']) check('names ' + k, r.out.includes(k), r.out);
  check('links the partner site', r.out.includes('https://partner.steamgames.com'), r.out);
  check('writes nothing', outFiles().length === 0, outFiles());
});

step('only one ID missing: lists just that one', () => {
  writeConfig(config({ depots: { macos: null } }));
  const r = makeVdf();
  check('exits non-zero', r.status === 1, r.status);
  check('names depots.macos', r.out.includes('depots.macos'), r.out);
  check('does not name the filled-in IDs', !r.out.includes('appId') && !r.out.includes('depots.windows') && !r.out.includes('depots.linux'), r.out);
});

step('Windows + Linux builds, macOS not shipped: one depot per build', () => {
  writeConfig(config({ depots: { macos: false } }));
  const r = makeVdf();
  check('exits 0', r.status === 0, r.out);
  check('writes the app build and two depot builds', JSON.stringify(outFiles()) === JSON.stringify(['app_build_1000.vdf', 'depot_build_1001.vdf', 'depot_build_1002.vdf']), outFiles());

  const app = readVdf('app_build_1000.vdf').AppBuild;
  check('AppID', app.AppID === '1000', app);
  check('Desc', app.Desc === 'Test build', app);
  check('not a preview', app.Preview === '0', app);
  check('sets no branch live', app.SetLive === '', app);
  check('BuildOutput inside dist/steam', app.BuildOutput === path.join(OUT, 'output'), app.BuildOutput);
  check('Depots map each ID to its script', JSON.stringify(app.Depots) === JSON.stringify({ 1001: 'depot_build_1001.vdf', 1002: 'depot_build_1002.vdf' }), app.Depots);

  for (const [id, root, osKey] of [['1001', WIN, 'windows'], ['1002', LINUX, 'linux']]) {
    const d = readVdf(`depot_build_${id}.vdf`).DepotBuild;
    check(`${osKey}: DepotID`, d.DepotID === id, d);
    check(`${osKey}: ContentRoot is the unpacked build`, d.ContentRoot === root, d.ContentRoot);
    check(`${osKey}: maps the whole folder to the depot root`, d.FileMapping && d.FileMapping.LocalPath === '*' && d.FileMapping.DepotPath === '.' && d.FileMapping.Recursive === '1', d.FileMapping);
    check(`${osKey}: has exclusions`, [].concat(d.FileExclusion || []).length > 0, d);
    const keepDropped = KEEP[osKey].filter((f) => excluded(d.FileExclusion, f));
    check(`${osKey}: keeps every file the game needs`, keepDropped.length === 0, keepDropped);
    const junkKept = JUNK.filter((f) => !excluded(d.FileExclusion, f));
    check(`${osKey}: excludes symbols and OS clutter`, junkKept.length === 0, junkKept);
  }
});

step('all three builds, then a narrower config: stale depot scripts are removed', () => {
  for (const f of KEEP.macos) writeFile(path.join(MAC, f));
  writeConfig(config());
  let r = makeVdf();
  check('three OS: exits 0', r.status === 0, r.out);
  check('three depot scripts', outFiles().filter((f) => f.startsWith('depot_')).length === 3, outFiles());
  const mac = readVdf('depot_build_1003.vdf').DepotBuild;
  check('macOS ContentRoot is mac-universal (holds Super Chess.app)', mac.ContentRoot === MAC, mac.ContentRoot);

  writeConfig(config({ appId: 2000, depots: { windows: 2001, linux: false, macos: false } }));
  r = makeVdf();
  check('narrower: exits 0', r.status === 0, r.out);
  check('only the new app and Windows scripts remain', JSON.stringify(outFiles()) === JSON.stringify(['app_build_2000.vdf', 'depot_build_2001.vdf']), outFiles());
  fs.rmSync(MAC, { recursive: true });
});

step('a configured depot whose build is missing fails', () => {
  writeConfig(config());
  fs.rmSync(OUT, { recursive: true, force: true });
  const r = makeVdf();
  check('exits non-zero', r.status === 1, r.status);
  check('names the depot and the missing build', r.out.includes('depots.macos') && r.out.includes(path.join('mac-universal', 'Super Chess.app')), r.out);
  check('does not name the builds that exist', !r.out.includes('depots.windows') && !r.out.includes('depots.linux'), r.out);
  check('writes nothing', outFiles().length === 0, outFiles());
});

step('the save folder in STEAM.md is the one main.js sets', () => {
  const main = /setPath\('userData', path\.join\(app\.getPath\('appData'\), '([^']+)'\)\)/.exec(fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'));
  const md = /`WinAppDataRoaming` \| `([^/`]+)\/saves\//.exec(fs.readFileSync(path.join(__dirname, '..', 'STEAM.md'), 'utf8'));
  check('both name the game\'s first name, so that no save is lost', !!main && !!md && main[1] === md[1] && main[1] === 'Power Chess', [main && main[1], md && md[1]]);
});

step('setLive and preview', () => {
  writeConfig(config({ depots: { macos: false }, setLive: 'beta' }));
  let r = makeVdf();
  check('release build sets the branch live', r.status === 0 && readVdf('app_build_1000.vdf').AppBuild.SetLive === 'beta', r.out);
  r = makeVdf(['--preview']);
  const app = readVdf('app_build_1000.vdf').AppBuild;
  check('preview build: Preview 1', r.status === 0 && app.Preview === '1', app);
  check('preview build sets nothing live', app.SetLive === '', app);
});

step('invalid configs fail with a reason', () => {
  const cases = [
    ['ID given as text', config({ appId: '1000' }), 'appId'],
    ['negative depot ID', config({ depots: { linux: -5 } }), 'depots.linux'],
    ['Valve\'s test app', config({ appId: 480 }), 'Spacewar'],
    ['duplicate IDs', config({ depots: { linux: 1001 } }), '1001'],
    ['depot equal to the app ID', config({ depots: { macos: 1000 } }), '1000'],
    ['unknown field', { ...config(), depot: {} }, 'depot'],
    ['unknown OS', config({ depots: { android: 1009 } }), 'android'],
    ['every depot false', config({ depots: { windows: false, linux: false, macos: false } }), 'nothing to upload'],
    ['empty branch name', config({ depots: { macos: false }, setLive: ' ' }), 'setLive'],
    ['the default branch, which only the partner site can set live', config({ depots: { macos: false }, setLive: 'default' }), 'partner site'],
  ];
  for (const [name, cfg, needle] of cases) {
    writeConfig(cfg);
    const r = makeVdf();
    check(name, r.status === 1 && r.out.includes(needle), r.out);
  }
  fs.writeFileSync(CONFIG, '{ not json');
  const r = makeVdf();
  check('broken JSON', r.status === 1 && r.out.includes('not valid JSON'), r.out);
  check('unknown argument', run(MAKE_VDF, ['--bogus']).status === 1);
});

step('upload.js', () => {
  writeConfig(config({ depots: { macos: false } }));
  const emptyBin = path.join(TMP, 'empty-bin');
  fs.mkdirSync(emptyBin);
  const args = ['--config', CONFIG, '--dist', DIST];

  let r = run(UPLOAD, args, { STEAM_BUILD_USER: '', STEAMCMD: '', PATH: emptyBin });
  check('no STEAM_BUILD_USER: fails and says so', r.status === 1 && r.out.includes('STEAM_BUILD_USER'), r.out);

  r = run(UPLOAD, args, { STEAM_BUILD_USER: 'builder', STEAMCMD: '', PATH: emptyBin });
  check('no steamcmd: fails with the macOS install steps', r.status === 1 && r.out.includes('steamcmd was not found') && r.out.includes('steamcmd_osx.tar.gz'), r.out);

  r = run(UPLOAD, args, { STEAM_BUILD_USER: 'builder', STEAMCMD: path.join(TMP, 'nope'), PATH: emptyBin });
  check('STEAMCMD pointing nowhere: fails and names it', r.status === 1 && r.out.includes(path.join(TMP, 'nope')), r.out);

  if (process.platform === 'win32') { console.log('  skip fake steamcmd runs (needs a POSIX shell)'); return; }
  const bin = path.join(TMP, 'bin');
  const record = path.join(TMP, 'steamcmd-args.txt');
  writeFile(path.join(bin, 'steamcmd.sh'), '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$ARGS_OUT"\nexit "${FAKE_EXIT:-0}"\n');
  fs.chmodSync(path.join(bin, 'steamcmd.sh'), 0o755);
  const env = { STEAM_BUILD_USER: 'builder', STEAMCMD: '', PATH: bin, ARGS_OUT: record };
  const appVdf = path.join(OUT, 'app_build_1000.vdf');

  r = run(UPLOAD, args, env);
  const got = fs.existsSync(record) ? fs.readFileSync(record, 'utf8').trim().split('\n') : [];
  check('runs steamcmd +login <user> +run_app_build <vdf> +quit', r.status === 0
    && JSON.stringify(got) === JSON.stringify(['+login', 'builder', '+run_app_build', appVdf, '+quit']), { out: r.out, got });
  check('the uploaded VDF is a release build', readVdf('app_build_1000.vdf').AppBuild.Preview === '0');

  r = run(UPLOAD, [...args, '--preview'], env);
  check('--preview: uploads a preview build', r.status === 0 && readVdf('app_build_1000.vdf').AppBuild.Preview === '1', r.out);

  r = run(UPLOAD, args, { ...env, FAKE_EXIT: '5' });
  check('steamcmd failure fails the upload', r.status === 5, r.out);

  writeConfig(config());
  fs.rmSync(record, { force: true });
  r = run(UPLOAD, args, env);
  check('missing build: fails before steamcmd runs', r.status === 1 && !fs.existsSync(record), r.out);
});

step('achievements', () => {
  const E = require('../../engine.js')();
  const { LIST, earned } = require('./achievements.js');
  const board = (...rows) => rows.reverse().join('');
  const start = E.newGame();
  // White mates with Rd8; the game counts as whole because it starts at ply 0.
  const before = Object.assign(E.newGame(), { b: board('......k.', 'p....ppp', '........', '........', '........', '........', '.....PPP', '...R..K.'), cs: '', pw: { w: 3, b: 2 } });
  const mate = E.apply(before, E.actionsFrom(before, E.sq('d1')).find((a) => a.t === 'move' && a.to === E.sq('d8')));
  const stalemate = Object.assign(E.newGame(), { b: board('.......k', '........', '......Q.', '........', '........', '........', '........', 'K.......'), cs: '', turn: 'b', ply: 1, last: { t: 'move', from: E.sq('g5'), to: E.sq('g6') } });
  const save = (states, over) => ({ mode: 'bot', history: states.map((s) => E.encode(s)), ...over, settings: { diff: 'hard', human: 'w', ...(over && over.settings) } });
  const powers = ['charge', 'leap', 'convert', 'cannon', 'pierce', 'revive'];
  // the start position again, as if `turn`'s opponent had just used that power
  const after = (t, turn) => Object.assign(E.newGame(), { turn, ply: 1, last: { t, from: 0, to: 0, target: 0, mid: 0, over: 0, piece: 'N' } });
  const cases = [
    ['no saved game', null, []],
    ['a new game', save([start]), []],
    ['mate against Hard', save([before, mate]), ['WIN_BOT', 'WIN_MEDIUM', 'WIN_HARD', 'WIN_NO_POWERS']],
    ['mate against Medium', save([before, mate], { settings: { diff: 'medium' } }), ['WIN_BOT', 'WIN_MEDIUM', 'WIN_NO_POWERS']],
    ['mate against Easy', save([before, mate], { settings: { diff: 'easy' } }), ['WIN_BOT', 'WIN_NO_POWERS']],
    ['mate against Beginner', save([before, mate], { settings: { diff: 'beginner' } }), ['WIN_BOT', 'WIN_NO_POWERS']],
    ['the bot mates', save([before, mate], { settings: { human: 'b' } }), []],
    ['a game whose beginning is gone', save([{ ...before, ply: 40 }, { ...mate, ply: 41 }]), ['WIN_BOT', 'WIN_MEDIUM', 'WIN_HARD']],
    ['mate with a power', save([before, { ...mate, last: { ...mate.last, t: 'charge' } }]), ['WIN_BOT', 'WIN_MEDIUM', 'WIN_HARD', 'WIN_POWER_MATE', 'USE_CHARGE']],
    ['stalemate', save([start, stalemate]), ['WIN_BOT', 'WIN_MEDIUM', 'WIN_HARD', 'WIN_NO_POWERS', 'WIN_STALEMATE']],
    ['mate against Hard after a hint', save([before, mate], { hinted: true }), []],
    ['stalemate after a hint', save([start, stalemate], { hinted: true }), []],
    ['mate with a power after a hint: only the power counts', save([before, { ...mate, last: { ...mate.last, t: 'charge' } }], { hinted: true }), ['USE_CHARGE']],
    ['mate against Hard, no hint', save([before, mate], { hinted: false }), ['WIN_BOT', 'WIN_MEDIUM', 'WIN_HARD', 'WIN_NO_POWERS']],
    ['resigning', save([start, E.resign(start, 'w')]), []],
    ['all six powers', save([start, ...powers.map((t) => after(t, 'b'))]), [...powers.map((t) => 'USE_' + t.toUpperCase()), 'USE_ALL']],
    ['the bot using all six', save([start, ...powers.map((t) => after(t, 'w'))]), []],
    ['two players, mate', save([before, mate], { mode: 'local' }), ['TWO_PLAYERS']],
    ['two players, mate after a hint', save([before, mate], { mode: 'local', hinted: true }), ['TWO_PLAYERS']],
    ['two players, a power', save([start, after('leap', 'b')], { mode: 'local' }), []],
    ['two players, resigning', save([start, E.resign(start, 'w')], { mode: 'local' }), []],
    // a solved puzzle ends in mate or a stalemate win, against the engine: it earns nothing, not even Over the Board
    ['a solved puzzle', save([before, mate], { mode: 'puzzle' }), []],
    ['the tutorial', { mode: 'story', history: [], settings: {}, story: { i: 9, kept: null } }, []],
    ['a puzzle solved with a power', save([before, { ...mate, last: { ...mate.last, t: 'charge' } }], { mode: 'puzzle' }), []],
    ['the bot runs out of time', save([start, E.flag(start, 'b')]), ['WIN_BOT', 'WIN_MEDIUM', 'WIN_HARD', 'WIN_NO_POWERS']],
    ['running out of time against the bot', save([start, E.flag(start, 'w')]), []],
  ];
  for (const t of powers) cases.push(['using ' + t, save([start, after(t, 'b')]), ['USE_' + t.toUpperCase()]]);
  for (const [name, s, want] of cases) {
    const got = earned(E, s);
    check(name + ': ' + (want.join(', ') || 'none'), JSON.stringify(got.slice().sort()) === JSON.stringify(want.slice().sort()), got);
  }
  const all = new Set(cases.flatMap((c) => c[2]));
  check('every achievement can be earned', LIST.every((a) => all.has(a.id)), LIST.filter((a) => !all.has(a.id)));
  // the owner enters them on the partner site from this table
  const doc = fs.readFileSync(path.join(__dirname, '../STEAM.md'), 'utf8');
  const absent = LIST.filter((a) => !doc.includes(`| \`${a.id}\` | ${a.name} | ${a.text} |`)).map((a) => a.id);
  check('STEAM.md lists each one with its name and text', absent.length === 0, absent);
});

step('rich presence', () => {
  const { presence } = require('./achievements.js');
  const { english: { tokens } } = parseVdf(fs.readFileSync(path.join(__dirname, 'rich_presence_english.vdf'), 'utf8')).lang;
  // what Steam shows: the token's text with the %keys% filled in
  const shown = (save) => { const p = presence(save); return (tokens[p.steam_display] || '?').replace(/%(\w+)%/g, (m, k) => p[k] || m); };
  for (const [name, save, want] of [
    ['before the first move', null, 'Playing against the Medium bot'],
    ['against Beginner', { mode: 'bot', settings: { diff: 'beginner' } }, 'Playing against the Beginner bot'],
    ['against Easy', { mode: 'bot', settings: { diff: 'easy' } }, 'Playing against the Easy bot'],
    ['against Hard', { mode: 'bot', settings: { diff: 'hard' } }, 'Playing against the Hard bot'],
    ['two players', { mode: 'local', settings: {} }, 'Playing with two players on one device'],
    ['puzzles', { mode: 'puzzle', settings: { diff: 'hard' } }, 'Solving puzzles'],
    ['the tutorial', { mode: 'story', history: [], settings: { diff: 'hard' } }, 'Playing the tutorial'],
  ]) check(name + ': "' + want + '"', shown(save) === want, shown(save));
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log('\n' + passes + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
