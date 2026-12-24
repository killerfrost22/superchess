// The Playwright browser the page tests run in: PW_BROWSER=chromium (default), firefox or webkit.
// Firefox and WebKit need `npx playwright install firefox webkit` once.
'use strict';
const playwright = require('playwright');

const NAME = process.env.PW_BROWSER || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(NAME)) {
  throw new Error('PW_BROWSER must be chromium, firefox or webkit, not ' + JSON.stringify(NAME));
}

// The opening titles play once in each new tab (SPEC §3). As a browser context's init script, this opens every tab as one that
// has shown them, so a test meets the board at once; tests/intro-page.js plays them.
const SEEN_INTRO = { content: "try { sessionStorage.setItem('powerchess.intro', '1'); } catch (e) { /* storage blocked: no titles anyway */ }" };

module.exports = { NAME, SEEN_INTRO, launch: (opts) => playwright[NAME].launch(opts) };
