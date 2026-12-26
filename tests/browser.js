// The Playwright browser the page tests run in: PW_BROWSER=chromium (default), firefox or webkit.
// Firefox and WebKit need `npx playwright install firefox webkit` once.
'use strict';
const playwright = require('playwright');

const NAME = process.env.PW_BROWSER || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(NAME)) {
  throw new Error('PW_BROWSER must be chromium, firefox or webkit, not ' + JSON.stringify(NAME));
}

// The desktop version's page (?shell=desktop) opens each new tab on the opening titles (SPEC §3). As a browser context's init
// script, this opens every tab as one that has shown them, so a test meets the board at once; tests/intro-page.js plays them. It answers the page's read of the tab's
// mark instead of writing it: an init script that writes sessionStorage made Chromium on CI's Linux runners drop some of the
// tab's later writes, so a reload restored an older game.
const SEEN_INTRO = { content: "{ const get = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { return k === 'powerchess.intro' ? '1' : get.call(this, k); }; }" };

module.exports = { NAME, SEEN_INTRO, launch: (opts) => playwright[NAME].launch(opts) };
