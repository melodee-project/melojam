#!/usr/bin/env node
// Run the Tauri CLI with the local pkg-config fallback when it exists.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { withLocalPkgConfig } from './local-deps.mjs';

const require = createRequire(import.meta.url);
const cli = require.resolve('@tauri-apps/cli/tauri.js');
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: withLocalPkgConfig(),
});

child.on('error', (error) => {
  console.error(`Could not start the Tauri CLI: ${error.message}`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exitCode = code ?? 1;
  }
});
