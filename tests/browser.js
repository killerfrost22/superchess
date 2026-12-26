// The Playwright browser the page tests run in: PW_BROWSER=chromium (default), firefox or webkit.
// Firefox and WebKit need `npx playwright install firefox webkit` once.
'use strict';
const playwright = require('playwright');

const NAME = process.env.PW_BROWSER || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(NAME)) {
  throw new Error('PW_BROWSER must be chromium, firefox or webkit, not ' + JSON.stringify(NAME));
}

// What the page does by itself for someone new to it (SPEC §3): the desktop version's page (?shell=desktop) opens each new tab
// on the opening titles, and the first visit goes into the tutorial. As a browser context's init script, seen(...) opens every
// tab as one that has had those, so a test meets the board at once. It answers the page's read of their marks instead of
// writing them: an init script that writes sessionStorage made Chromium on CI's Linux runners drop some of the tab's later
// writes, so a reload restored an older game.
const seen = (...keys) => ({ content: '{ const get = Storage.prototype.getItem, seen = ' + JSON.stringify(keys) + '; Storage.prototype.getItem = function (k) { return seen.includes(k) ? "1" : get.call(this, k); }; }' });
const SEEN_TITLES = seen('powerchess.intro'); // tests/story-page.js plays the first visit's tutorial
const SEEN_STORY = seen('powerchess.story'); // tests/intro-page.js plays the titles
const SEEN_INTRO = seen('powerchess.intro', 'powerchess.story');

module.exports = { NAME, SEEN_INTRO, SEEN_TITLES, SEEN_STORY, launch: (opts) => playwright[NAME].launch(opts) };
