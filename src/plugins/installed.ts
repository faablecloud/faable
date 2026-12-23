import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { package_root } from '../config'
import { CliError } from '../lib/errors'
import { CONTRACT, type Manifest, type Plugin, type Product } from './contract'
import { provide_host } from './host'
import { plugin_dirs, writable_plugins_dir } from './install/dirs'
import { install, mark_used, offline, where_installed } from './install/install'
import { explicit_version, plugins_mode } from './install/mode'
import { floating_version, read_state, write_state } from './install/state'
import { install_verified } from './install/update'
import INSTALLED_NAMES from './installed.json'
import { type LockEntry, read_lock } from './lock'

// The products that are not inside @faable/faable (installed.json; phase 4
// of arch/cli/plan-subpaquetes.md took challenge out): installed the first
// time a command of theirs runs, at the version the core's lock names,
// checked against its integrity (src/plugins/install/). Their manifests come
// from the lock, so the root help, `faable commands`, --read-only and the
// MCP's list need nothing installed.
//
// In the repository there is no lock: a product loads from packages/<p> —
// its dist/ (what tests run) or, run through tsx, its sources.

export const package_name = (short: string) => `@faable/cli-${short}`

const FROM_SOURCE = fileURLToPath(import.meta.url).endsWith('.ts')

// packages/<p> of the repository this core runs from.
export const workspace_plugin = async (
  dir: string,
  { source = FROM_SOURCE } = {}
): Promise<Plugin> => {
  const file = path.join(
    package_root,
    dir,
    source ? path.join('src', 'plugin.ts') : path.join('dist', 'plugin.js')
  )
  if (!existsSync(file))
    throw new CliError(
      'plugin_unavailable',
      `This CLI has no plugins.lock.json and no ${file}: it is neither a published @faable/faable nor its repository.`,
      { action: 'reinstall_cli' }
    )
  if (!source) await provide_host()
  return (await import(pathToFileURL(file).href)).default
}

// A program reads this run's output: nothing on stderr but its errors.
const quiet = () => process.argv.includes('--json')

const say = (line: string) => {
  if (!quiet()) process.stderr.write(line + '\n')
}

// A run in the floating mode asks the registry, at most once a day and in a
// child of its own that it does not wait for, whether there is a newer
// version: this run goes on with what it loaded; the next one uses what the
// check installed, and says so once.
const CHECK_EVERY_MS = 24 * 3600_000

const check_in_background = (short: string, name: string, dir: string) => {
  const { checked_at } = read_state(dir, name)
  if (checked_at && Date.now() - Date.parse(checked_at) < CHECK_EVERY_MS) return
  write_state(dir, name, { checked_at: new Date().toISOString() })
  try {
    const child = spawn(
      process.execPath,
      [
        path.join(package_root, 'bin', 'faable.js'),
        'plugins',
        'update',
        short,
        '--background'
      ],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, FAABLE_PLUGINS: 'float' }
      }
    )
    child.on('error', () => {})
    child.unref()
  } catch {
    // no check this time: the next run tries again tomorrow
  }
}

// Which installed version of `name` this run loads, installing it if it
// must: one someone fixed (FAABLE_PLUGIN_<P>, faable.json), the newer one a
// person's CLI floats to, or the lock's.
const resolve = async (short: string, name: string, pin: LockEntry) => {
  const dirs = plugin_dirs()
  const from_lock = async () => {
    const found = where_installed(dirs, name, pin.version)
    if (found) return found
    if (!offline(process.env)) say(`Installing ${name} ${pin.version}…`)
    return install(name, pin, {
      dir: writable_plugins_dir(dirs),
      also: dirs
    })
  }
  const explicit = explicit_version(short)
  if (explicit) {
    if (explicit.version === pin.version) return from_lock()
    const found = where_installed(dirs, name, explicit.version)
    if (found) return found
    say(`Installing ${name} ${explicit.version} (${explicit.from})…`)
    return install_verified(name, explicit.version, {
      dir: writable_plugins_dir(dirs),
      also: dirs
    })
  }
  if (plugins_mode().mode !== 'float') return from_lock()
  const dir = writable_plugins_dir(dirs)
  const { notice } = read_state(dir, name)
  if (notice && !quiet()) {
    say(
      notice.why === 'withdrawn'
        ? `${name} ${notice.from} was withdrawn: back to ${notice.to}.`
        : `${name} is now ${notice.to} (was ${notice.from}).`
    )
    write_state(dir, name, { notice: undefined })
  }
  check_in_background(short, name, dir)
  const floating = floating_version(
    dir,
    name,
    pin.version,
    v => !!where_installed(dirs, name, v)
  )
  return (floating && where_installed(dirs, name, floating)) || from_lock()
}

const load_installed = async (name: string, dir: string): Promise<Plugin> => {
  const lock = read_lock()
  if (!lock) return workspace_plugin(dir)
  const found = await resolve(
    dir.replace('packages/', ''),
    name,
    lock.plugins[name]
  )
  mark_used(found)
  await provide_host()
  const plugin: Plugin = (await import(pathToFileURL(found.main).href)).default
  if (plugin?.name !== name || plugin.contract !== CONTRACT)
    throw new CliError(
      'plugin_incompatible',
      `${found.main} is ${plugin?.name ?? 'not a product'} (contract ${plugin?.contract}), not ${name} for contract ${CONTRACT}.`,
      { action: 'upgrade_cli' }
    )
  return plugin
}

const manifest_of = (short: string): Manifest | undefined => {
  const name = package_name(short)
  const lock = read_lock()
  if (lock) return lock.plugins[name]?.manifest
  try {
    return JSON.parse(
      readFileSync(
        path.join(package_root, 'packages', short, 'manifest.json'),
        'utf8'
      )
    )
  } catch {
    return undefined
  }
}

// A product the core can describe: its lock has it, or the repository does.
// One it cannot is left out (prepublishOnly keeps a published core from
// missing one).
export const INSTALLED: Product[] = (INSTALLED_NAMES as string[]).flatMap(
  short => {
    const manifest = manifest_of(short)
    const dir = `packages/${short}`
    return manifest
      ? [
          {
            manifest,
            dir,
            source: 'installed' as const,
            load: () => load_installed(manifest.name, dir)
          }
        ]
      : []
  }
)
