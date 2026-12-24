#!/usr/bin/env node
// Run Cargo with the local pkg-config fallback when it exists.

import { spawn } from "node:child_process";
import { withLocalPkgConfig } from "./local-deps.mjs";

const child = spawn("cargo", process.argv.slice(2), {
  stdio: "inherit",
  env: withLocalPkgConfig(),
});

child.on("error", (error) => {
  console.error(`Could not start Cargo: ${error.message}`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exitCode = code ?? 1;
  }
});
