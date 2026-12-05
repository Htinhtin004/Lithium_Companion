#!/usr/bin/env node
/* Runs app/tests/core.test.js in Node (no dependencies). Used by GitHub Actions. */
'use strict';
const path = require('path');
const app = path.join(__dirname, '..', '..', 'app');
[
  'js/seed-data.js', 'js/core/util.js', 'js/core/fhir.js', 'js/core/rules.js', 'js/core/twin.js',
  'js/core/consent.js', 'js/core/ips.js', 'js/core/quality.js', 'js/core/qr.js'
].forEach((f) => require(path.join(app, f)));
const suite = require(path.join(app, 'tests', 'core.test.js'));
const result = suite.run((pass, name, err) => {
  console.log((pass ? '  ok   ' : '  FAIL ') + name + (err ? '\n       ' + err.message : ''));
});
console.log(`\n${result.passed}/${result.total} JavaScript tests passed`);
process.exit(result.failed.length ? 1 : 0);
