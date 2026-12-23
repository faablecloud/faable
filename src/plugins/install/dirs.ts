import { accessSync, constants, mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CliError } from '../../lib/errors'
import type { Env } from './fetch'

// Where the products of the CLI are installed (arch/cli/plan-subpaquetes.md,
// «Instalación, caché y verificación»): a cache, apart from ~/.faable — that
// one is configuration and credentials, this one can be deleted. By
// preference: $FAABLE_PLUGINS_DIR, the user's cache folder, a folder of the
// temporary directory.
export const plugin_dirs = (
  env: Env = process.env,
  platform: string = process.platform,
  home = os.homedir()
) => {
  const cache =
    env.XDG_CACHE_HOME ||
    (platform === 'darwin'
      ? path.join(home, 'Library', 'Caches')
      : platform === 'win32'
        ? env.LOCALAPPDATA
        : path.join(home, '.cache'))
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'user'
  return [
    env.FAABLE_PLUGINS_DIR,
    cache && path.join(cache, 'faable', 'plugins'),
    path.join(os.tmpdir(), `faable-plugins-${uid}`)
  ].filter((d): d is string => !!d)
}

// The first of them this process can write to, to install there. A folder
// that cannot be written is still read (a read-only home, an image built with
// its products): see where_installed.
export const writable_plugins_dir = (dirs: string[] = plugin_dirs()) => {
  for (const dir of dirs) {
    try {
      mkdirSync(dir, { recursive: true })
      accessSync(dir, constants.W_OK)
      return dir
    } catch {
      // the next one
    }
  }
  throw new CliError(
    'plugin_unavailable',
    `No folder to install the products of the CLI in can be written: ${dirs.join(', ')}.`,
    { action: 'set_plugins_dir' }
  )
}
