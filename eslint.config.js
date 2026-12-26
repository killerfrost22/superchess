// ESLint's recommended rules (bugs, not style) over every script of the project, including the page's own in ui.html.
const js = require('@eslint/js');
const globals = require('globals');
const html = require('eslint-plugin-html');

module.exports = [
  // index.html is build.js's output of engine.js, finish3d.js and ui.html, so those are linted instead.
  { ignores: ['index.html', 'node_modules/', 'test-results/', 'shots/', 'tests/shots/', 'desktop/node_modules/', 'desktop/app/', 'desktop/dist/'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
    rules: {
      // `catch (e) { /* why it's ignored */ }` is the project's way of ignoring an error.
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Parameters stay to show a callback's shape (`(e) => 'refused'`, `onSnapshot(fn, onError)`).
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      // `let x = null; try { x = f(); } catch (e) { x = null; }` spells out the fallback on purpose.
      'no-useless-assignment': 'off',
    },
  },
  // The engine is one self-contained function that the page ships into a Web Worker (AGENTS.md): only the language's own
  // globals, plus the `module` of its last line, which build.js strips.
  { files: ['engine.js'], languageOptions: { sourceType: 'script', globals: { module: 'writable' } } },
  // The checkmate finisher's 3D scene: browser code, with the same last line.
  { files: ['finish3d.js'], languageOptions: { sourceType: 'script', globals: { ...globals.browser, module: 'writable' } } },
  // The page: browser globals, and PowerChess and Finish3D, which build.js inlines at their markers.
  {
    files: ['ui.html'],
    plugins: { html },
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, PowerChess: 'readonly', Finish3D: 'readonly' } },
  },
  // Tests and desktop scripts run code in the page too (page.evaluate, the preload script).
  { files: ['tests/**/*.js', 'test-engine.js', 'desktop/**/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
