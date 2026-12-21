// The Playwright browser the page tests run in: PW_BROWSER=chromium (default), firefox or webkit.
// Firefox and WebKit need `npx playwright install firefox webkit` once.
'use strict';
const playwright = require('playwright');

const NAME = process.env.PW_BROWSER || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(NAME)) {
  throw new Error('PW_BROWSER must be chromium, firefox or webkit, not ' + JSON.stringify(NAME));
}

module.exports = { NAME, launch: (opts) => playwright[NAME].launch(opts) };
