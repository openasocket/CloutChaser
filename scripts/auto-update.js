#!/usr/bin/env node
'use strict';

// CLI entrypoint for CloutChaser Solo-Mode Daily Auto-Update (24h cadence).
// Delegates directly to lib/auto-update.js so both source checkouts and synced
// harness plugin copies share identical behavior.

const { runAutoUpdateCli } = require('../lib/auto-update');

if (require.main === module) {
  runAutoUpdateCli(process.argv.slice(2))
    .then((res) => {
      if (res && res.stdout) {
        process.stdout.write(res.stdout);
      }
      process.exitCode = res && typeof res.exitCode === 'number' ? res.exitCode : 0;
    })
    .catch((err) => {
      if (!process.argv.includes('--background')) {
        process.stderr.write(`Error: ${err && err.message ? err.message : String(err)}\n`);
      }
      process.exitCode = 1;
    });
}

module.exports = { runAutoUpdateCli };
