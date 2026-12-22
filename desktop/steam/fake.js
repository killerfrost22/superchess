// Stands in for @pipelab/steamworks.js in test.js (`electron -r steam/fake.js .`), so the Steam code runs without Steam.
// Player FAKE_STEAM_ID is signed in and already has the achievements in FAKE_STEAM_HAS (comma-separated). Everything the app
// tells Steam goes to the file FAKE_STEAM_LOG, one JSON array per line.
'use strict';
const fs = require('fs');
const Module = require('module');

const log = (...what) => fs.appendFileSync(process.env.FAKE_STEAM_LOG, JSON.stringify(what) + '\n');
const fake = {
  init: (appId) => {
    log('init', appId === undefined ? null : appId);
    return {
      localplayer: {
        getSteamId: () => ({ steamId64: BigInt(process.env.FAKE_STEAM_ID) }),
        setRichPresence: (key, value) => log('presence', key, value),
      },
      achievement: {
        isActivated: (id) => (process.env.FAKE_STEAM_HAS || '').split(',').includes(id),
        activate: (id) => { log('achievement', id); return true; },
      },
    };
  },
};
const load = Module._load;
Module._load = function (name, ...rest) { return name === '@pipelab/steamworks.js' ? fake : load.call(this, name, ...rest); };
