#!/usr/bin/env node
// Regenerates the SteamPipe build scripts (make-vdf.js) and uploads the builds with steamcmd:
//   steamcmd +login <STEAM_BUILD_USER> +run_app_build <app_build_<appId>.vdf> +quit
// Usage: STEAM_BUILD_USER=<build account> node steam/upload.js [--preview] [--config <steam.json>] [--dist <dist folder>]
// --preview makes a SteamPipe preview build: steamcmd checks and reports the build but uploads nothing.
// steamcmd is found through $STEAMCMD, else `steamcmd` / `steamcmd.sh` on PATH. It asks for the password and
// Steam Guard code itself the first time; after that it remembers the login.
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeVdf, parseArgs, SteamConfigError } = require('./make-vdf');

const INSTALL_HELP = `steamcmd was not found. Install it, then put it on PATH or set STEAMCMD to its full path.
On macOS (https://developer.valvesoftware.com/wiki/SteamCMD#macOS):
  mkdir -p ~/steamcmd && cd ~/steamcmd
  curl -sqL "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_osx.tar.gz" | tar zxvf -
  ./steamcmd.sh +quit                      # first run updates steamcmd itself
  export STEAMCMD=~/steamcmd/steamcmd.sh
Windows and Linux: https://developer.valvesoftware.com/wiki/SteamCMD#Downloading_SteamCMD`;

function findSteamcmd() {
  if (process.env.STEAMCMD) return fs.existsSync(process.env.STEAMCMD) ? process.env.STEAMCMD : null;
  const names = process.platform === 'win32' ? ['steamcmd.exe'] : ['steamcmd', 'steamcmd.sh'];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const full = path.join(dir, name);
      try {
        fs.accessSync(full, fs.constants.X_OK);
        if (fs.statSync(full).isFile()) return full;
      } catch {}
    }
  }
  return null;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const user = process.env.STEAM_BUILD_USER;
  if (!user) {
    throw new SteamConfigError('Set STEAM_BUILD_USER to the Steam account that uploads builds '
      + '(a separate build account with only the "Edit App Metadata" and "Publish App Changes To Steam" permissions is safest).');
  }
  const steamcmd = findSteamcmd();
  if (!steamcmd) {
    throw new SteamConfigError(process.env.STEAMCMD ? `STEAMCMD is set to ${process.env.STEAMCMD}, which doesn't exist.\n${INSTALL_HELP}` : INSTALL_HELP);
  }
  const { appVdf, depots } = makeVdf(opts);
  console.log(`${opts.preview ? 'Preview build' : 'Uploading'} ${depots.map((d) => `${d.os} (depot ${d.depotId})`).join(', ')} with ${steamcmd}`);
  const run = spawnSync(steamcmd, ['+login', user, '+run_app_build', appVdf, '+quit'], { stdio: 'inherit' });
  if (run.error) throw run.error;
  if (run.status !== 0) {
    console.error(`steamcmd exited with ${run.status ?? run.signal}; its log is in ${path.join(path.dirname(appVdf), 'output')}.`);
    process.exit(run.status || 1);
  }
}

try {
  main();
} catch (err) {
  if (!(err instanceof SteamConfigError)) throw err;
  console.error(err.message);
  process.exit(1);
}
