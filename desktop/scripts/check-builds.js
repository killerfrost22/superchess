// Checks the unpacked builds in dist/ that go to Steam: the right processors, the whole game inside app.asar, the fuses
// set and the game's own icon. Checks each build that exists; fails if there is none.
// Run: npm run check-builds   (another folder: node scripts/check-builds.js <dist folder>)
'use strict';
const fs = require('fs');
const path = require('path');
const asar = require('@electron/asar');
const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses');
const { NtExecutable, NtExecutableResource, Resource } = require('resedit');
const { build } = require('../package.json');

const DIST = path.resolve(process.argv[2] || path.join(__dirname, '../dist'));
const NAME = build.productName;
const MAC = NAME + '.app/Contents/';
const BUILDS = [
  { os: 'macOS', dir: 'mac-universal', fused: NAME + '.app', resources: MAC + 'Resources', cpus: 'arm64 x64',
    programs: [MAC + 'MacOS/' + NAME, MAC + 'Frameworks/Electron Framework.framework/Versions/A/Electron Framework'],
    steam: ['osx/libsteam_api.dylib', 'osx/steamworksjs.darwin-arm64.node', 'osx/steamworksjs.darwin-x64.node'] },
  { os: 'Windows', dir: 'win-unpacked', fused: NAME + '.exe', resources: 'resources', cpus: 'x64', programs: [NAME + '.exe'],
    steam: ['win64/steam_api64.dll', 'win64/steamworksjs.win32-x64-msvc.node'] },
  { os: 'Linux', dir: 'linux-unpacked', fused: build.linux.executableName, resources: 'resources', cpus: 'x64', programs: [build.linux.executableName],
    steam: ['linux64/libsteam_api.so', 'linux64/steamworksjs.linux-x64-gnu.node'] },
];

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) { passes++; console.log('  ok   ' + name); }
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}

// The processors a program file runs on, read from its header (Mach-O universal, PE or ELF).
function cpus(file) {
  const b = Buffer.alloc(4096), fd = fs.openSync(file, 'r');
  fs.readSync(fd, b, 0, b.length, 0);
  fs.closeSync(fd);
  const x64orNot = (x64) => (x64 ? 'x64' : 'not x64');
  if (b.readUInt32BE(0) === 0xcafebabe) {
    const types = { 0x01000007: 'x64', 0x0100000c: 'arm64' };
    return Array.from({ length: b.readUInt32BE(4) }, (_, i) => types[b.readUInt32BE(8 + 20 * i)] || 'unknown').sort().join(' ');
  }
  if (b.toString('latin1', 0, 2) === 'MZ') return x64orNot(b.readUInt16LE(b.readUInt32LE(0x3c) + 4) === 0x8664);
  if (b.toString('latin1', 1, 4) === 'ELF') return x64orNot(b.readUInt16LE(18) === 0x3e);
  return 'not a universal, PE or ELF program';
}

function checkAsar(archive) {
  const files = new Set(asar.listPackage(archive).map((f) => f.replace(/\\/g, '/')));
  const css = '/app/fonts/fonts.css';
  // listPackage paths above are normalized for comparison. extractFile walks directories using the host's path separator.
  const fonts = files.has(css) ? [...asar.extractFile(archive, path.normalize(css.slice(1))).toString().matchAll(/url\(([^)]+)\)/g)].map((m) => '/app/fonts/' + m[1]) : [];
  const missing = ['/main.js', '/preload.js', '/steam/client.js', '/steam/achievements.js', '/steam/steam.json', '/node_modules/@pipelab/steamworks.js/index.js',
    '/app/index.html', '/app/engine.js', '/app/icon.png', css, ...fonts].filter((f) => !files.has(f));
  check('app.asar holds the game and all ' + fonts.length + ' font files', missing.length === 0 && fonts.length > 0, missing);
  const name = JSON.parse(asar.extractFile(archive, 'package.json')).productName;
  check('the packaged application is called "' + NAME + '"', name === NAME, String(name));
}

// Programs can't be loaded from inside app.asar, so the Steam libraries lie next to it.
function checkSteam(b, root) {
  const dir = path.join(root, b.resources, 'app.asar.unpacked/node_modules/@pipelab/steamworks.js/dist');
  const found = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => f.replace(/\\/g, '/')).filter((f) => f.includes('/')).sort() : [];
  check('it has its own system\'s Steam libraries and no others', JSON.stringify(found) === JSON.stringify(b.steam), found);
}

async function checkFuses(program) {
  const wire = await getCurrentFuseWire(program), wrong = [];
  for (const [name, on] of Object.entries(build.electronFuses)) {
    const fuse = FuseV1Options[name[0].toUpperCase() + name.slice(1)];
    if (fuse === undefined) continue; // resetAdHocDarwinSignature is a build step, not a fuse
    const state = String.fromCharCode(wire[fuse]);
    if (state !== (on ? '1' : '0')) wrong.push(name + ' is ' + state);
  }
  check('fuses are set as in package.json', wrong.length === 0, wrong);
}

function checkIcon(b, root) {
  if (b.os === 'macOS') {
    const plist = fs.readFileSync(path.join(root, MAC, 'Info.plist'), 'utf8');
    const icon = (/<key>CFBundleIconFile<\/key>\s*<string>([^<]+)<\/string>/.exec(plist) || [])[1];
    check('the app has its own icon', !!icon && icon !== 'electron.icns' && fs.existsSync(path.join(root, b.resources, icon)), String(icon));
  } else if (b.os === 'Windows') {
    const { entries } = NtExecutableResource.from(NtExecutable.from(fs.readFileSync(path.join(root, b.fused)), { ignoreCert: true }));
    const icons = Resource.IconGroupEntry.fromEntries(entries)[0].icons.map((i) => i.width || 256);
    const info = Resource.VersionInfo.fromEntries(entries)[0];
    const product = info.getStringValues(info.getAllLanguagesForStringValues()[0]).ProductName;
    check('the .exe has icons up to 256 px and names the game', icons.includes(256) && product === NAME, { icons, product });
  }
}

(async () => {
  const found = BUILDS.filter((b) => fs.existsSync(path.join(DIST, b.dir)));
  if (!found.length) {
    console.error('check-builds: no build in ' + DIST + ' (expected ' + BUILDS.map((b) => b.dir).join(', ') + '); run npm run dist:all');
    process.exit(1);
  }
  for (const b of found) {
    const root = path.join(DIST, b.dir);
    console.log('\n# ' + b.os + ' (' + b.dir + ')');
    for (const p of b.programs) {
      const there = fs.existsSync(path.join(root, p));
      check(path.basename(p) + ' runs on ' + b.cpus, there && cpus(path.join(root, p)) === b.cpus, there ? cpus(path.join(root, p)) : 'missing');
    }
    checkAsar(path.join(root, b.resources, 'app.asar'));
    checkSteam(b, root);
    await checkFuses(path.join(root, b.fused));
    checkIcon(b, root);
  }
  console.log('\n' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
