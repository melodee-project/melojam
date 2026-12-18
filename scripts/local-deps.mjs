// Shared fallback for host-local development dependencies. When the dependency
// tree staged under ~/.local/share/melodee-player-deps exists, expose its
// pkg-config metadata so package scripts work without a manual export.
// The helper is a no-op on machines with normal system development packages.

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

export function withLocalPkgConfig(env = process.env) {
  const deps = join(homedir(), '.local', 'share', 'melodee-player-deps');
  if (!existsSync(deps)) return env;

  const paths = [
    join(deps, 'pkgconfig'),
    join(deps, 'sysroot', 'usr', 'lib64', 'pkgconfig'),
  ];
  if (env.PKG_CONFIG_PATH) paths.push(env.PKG_CONFIG_PATH);
  return { ...env, PKG_CONFIG_PATH: paths.join(delimiter) };
}
