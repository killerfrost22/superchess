#!/usr/bin/env node
// Writes the SteamPipe build scripts for the unpacked desktop builds:
//   <dist>/steam/app_build_<appId>.vdf and one <dist>/steam/depot_build_<depotId>.vdf per OS.
// Usage: node steam/make-vdf.js [--preview] [--config <steam.json>] [--dist <dist folder>]
// Exits non-zero, saying what to fix, when steam.json isn't filled in or a configured build is missing.
'use strict';

const fs = require('fs');
const path = require('path');

const DESKTOP = path.join(__dirname, '..');
const DEFAULT_CONFIG = path.join(__dirname, 'steam.json');
const DEFAULT_DIST = path.join(DESKTOP, 'dist');

// The unpacked electron-builder outputs, one depot each. `main` is what Steam launches.
const PLATFORMS = [
  { key: 'windows', label: 'Windows', folder: 'win-unpacked', main: 'Power Chess.exe' },
  { key: 'linux', label: 'Linux + SteamOS', folder: 'linux-unpacked', main: 'powerchess' },
  { key: 'macos', label: 'macOS', folder: 'mac-universal', main: 'Power Chess.app' },
];

// Files that end up in a build folder but players never need. steam_appid.txt, for trying the overlay with Valve's test app,
// would make every player's game report the wrong app.
const EXCLUDE = ['*.pdb', '.DS_Store', '._*', 'Thumbs.db', 'desktop.ini', 'steam_appid.txt'];

const PARTNER = 'https://partner.steamgames.com/apps/landing';

class SteamConfigError extends Error {}

function isId(v) {
  return Number.isSafeInteger(v) && v > 0;
}

function readConfig(configPath) {
  let text;
  try {
    text = fs.readFileSync(configPath, 'utf8');
  } catch (err) {
    throw new SteamConfigError(`Can't read ${configPath}: ${err.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new SteamConfigError(`${configPath} is not valid JSON: ${err.message}`);
  }
}

function checkConfig(cfg, configPath) {
  const shown = path.relative(process.cwd(), configPath) || configPath;
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new SteamConfigError(`${shown} must hold a JSON object.`);
  const known = ['appId', 'depots', 'description', 'setLive'];
  const unknown = Object.keys(cfg).filter((k) => !known.includes(k));
  if (unknown.length) throw new SteamConfigError(`${shown}: unknown field(s) ${unknown.join(', ')}; expected ${known.join(', ')}.`);
  const depots = cfg.depots;
  if (!depots || typeof depots !== 'object' || Array.isArray(depots)) {
    throw new SteamConfigError(`${shown}: "depots" must be an object with ${PLATFORMS.map((p) => p.key).join(', ')}.`);
  }
  const unknownOs = Object.keys(depots).filter((k) => !PLATFORMS.some((p) => p.key === k));
  if (unknownOs.length) {
    throw new SteamConfigError(`${shown}: unknown depot(s) ${unknownOs.join(', ')}; expected ${PLATFORMS.map((p) => p.key).join(', ')}.`);
  }

  const missing = [];
  if (cfg.appId == null) missing.push(['appId', 'the app ID of Power Chess (shown at the top of every Steamworks page for the app)']);
  for (const p of PLATFORMS) {
    if (depots[p.key] == null) {
      missing.push([`depots.${p.key}`, `the ${p.label} depot ID (SteamPipe > Depots), or false if Power Chess won't ship on ${p.label}`]);
    }
  }
  if (missing.length) {
    const width = Math.max(...missing.map(([k]) => k.length));
    throw new SteamConfigError([
      `${shown} is not filled in yet. Set these from the Steamworks partner site (${PARTNER}):`,
      ...missing.map(([k, what]) => `  ${k.padEnd(width)}  ${what}`),
      'See desktop/STEAM.md for the full checklist.',
    ].join('\n'));
  }

  const bad = [];
  if (!isId(cfg.appId)) bad.push(`appId must be a positive whole number, got ${JSON.stringify(cfg.appId)}`);
  if (cfg.appId === 480) bad.push('appId 480 is Valve\'s test app (Spacewar); use Power Chess\'s own app ID');
  for (const p of PLATFORMS) {
    const v = depots[p.key];
    if (v !== false && !isId(v)) bad.push(`depots.${p.key} must be a positive whole number or false, got ${JSON.stringify(v)}`);
  }
  if (cfg.description != null && typeof cfg.description !== 'string') bad.push('description must be a string');
  if (cfg.setLive != null && (typeof cfg.setLive !== 'string' || !cfg.setLive.trim())) {
    bad.push(`setLive must be a branch name or null, got ${JSON.stringify(cfg.setLive)}`);
  }
  if (cfg.setLive === 'default') bad.push('setLive can\'t be "default": Steam only lets you set that branch live on the partner site (SteamPipe > Builds)');
  const ids = [cfg.appId, ...PLATFORMS.map((p) => depots[p.key]).filter((v) => v !== false)];
  const dupes = ids.filter((v, i) => ids.indexOf(v) !== i);
  if (dupes.length) bad.push(`the app and depot IDs must all differ; ${[...new Set(dupes)].join(', ')} appears more than once`);
  if (bad.length) throw new SteamConfigError(`${shown}:\n${bad.map((b) => `  ${b}`).join('\n')}`);

  const shipped = PLATFORMS.filter((p) => depots[p.key] !== false);
  if (!shipped.length) throw new SteamConfigError(`${shown}: every depot is false, so there is nothing to upload.`);
  return shipped;
}

function quote(s) {
  return `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// Renders a VDF (KeyValues) block. Values are strings, numbers or nested objects;
// an array value repeats the key once per item.
function vdf(obj, indent = '') {
  let out = '';
  for (const [key, value] of Object.entries(obj)) {
    for (const v of Array.isArray(value) ? value : [value]) {
      if (v && typeof v === 'object') {
        out += `${indent}${quote(key)}\n${indent}{\n${vdf(v, indent + '\t')}${indent}}\n`;
      } else {
        out += `${indent}${quote(key)}\t${quote(v)}\n`;
      }
    }
  }
  return out;
}

// Returns { outDir, appVdf, depots: [{ os, depotId, file, contentRoot }] } after writing the files.
function makeVdf({ configPath = DEFAULT_CONFIG, distDir = DEFAULT_DIST, preview = false } = {}) {
  configPath = path.resolve(configPath);
  distDir = path.resolve(distDir);
  const cfg = readConfig(configPath);
  const shipped = checkConfig(cfg, configPath);

  const missingBuilds = shipped.filter((p) => !fs.existsSync(path.join(distDir, p.folder, p.main)));
  if (missingBuilds.length) {
    throw new SteamConfigError([
      `Missing build(s) for configured depot(s) in ${distDir}:`,
      ...missingBuilds.map((p) => `  depots.${p.key} (${cfg.depots[p.key]}) needs ${path.join(p.folder, p.main)}`),
      'Build them first (see desktop/STEAM.md), or set the depot to false if that OS is not shipped.',
    ].join('\n'));
  }

  const outDir = path.join(distDir, 'steam');
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) {
    if (/^(app|depot)_build_\d+\.vdf$/.test(f)) fs.rmSync(path.join(outDir, f));
  }

  const depots = shipped.map((p) => {
    const depotId = cfg.depots[p.key];
    const file = path.join(outDir, `depot_build_${depotId}.vdf`);
    const contentRoot = path.join(distDir, p.folder);
    fs.writeFileSync(file, vdf({
      DepotBuild: {
        DepotID: depotId,
        ContentRoot: contentRoot,
        FileMapping: { LocalPath: '*', DepotPath: '.', Recursive: 1 },
        FileExclusion: EXCLUDE,
      },
    }));
    return { os: p.key, depotId, file, contentRoot };
  });

  const appVdf = path.join(outDir, `app_build_${cfg.appId}.vdf`);
  fs.writeFileSync(appVdf, vdf({
    AppBuild: {
      AppID: cfg.appId,
      Desc: cfg.description || '',
      Preview: preview ? 1 : 0,
      SetLive: preview ? '' : cfg.setLive || '',
      ContentRoot: distDir,
      BuildOutput: path.join(outDir, 'output'),
      Depots: Object.fromEntries(depots.map((d) => [d.depotId, path.basename(d.file)])),
    },
  }));
  return { outDir, appVdf, depots };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--preview') opts.preview = true;
    else if (a === '--config' && argv[i + 1]) opts.configPath = argv[++i];
    else if (a === '--dist' && argv[i + 1]) opts.distDir = argv[++i];
    else throw new SteamConfigError(`Unknown argument ${a}. Usage: [--preview] [--config <steam.json>] [--dist <dist folder>]`);
  }
  return opts;
}

module.exports = { makeVdf, parseArgs, SteamConfigError, PLATFORMS, EXCLUDE };

if (require.main === module) {
  try {
    const { appVdf, depots } = makeVdf(parseArgs(process.argv.slice(2)));
    console.log(`Wrote ${appVdf}`);
    for (const d of depots) console.log(`Wrote ${d.file} (${d.os}: ${d.contentRoot})`);
  } catch (err) {
    if (!(err instanceof SteamConfigError)) throw err;
    console.error(err.message);
    process.exit(1);
  }
}
