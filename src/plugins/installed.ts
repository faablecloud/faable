import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { package_root } from '../config'
import { CliError } from '../lib/errors'
import { CONTRACT, type Manifest, type Plugin, type Product } from './contract'
import { provide_host } from './host'
import { plugin_dirs, writable_plugins_dir } from './install/dirs'
import { install, mark_used, offline, where_installed } from './install/install'
import INSTALLED_NAMES from './installed.json'
import { read_lock } from './lock'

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

const load_installed = async (name: string, dir: string): Promise<Plugin> => {
  const lock = read_lock()
  if (!lock) return workspace_plugin(dir)
  const pin = lock.plugins[name]
  const dirs = plugin_dirs()
  let found = where_installed(dirs, name, pin.version)
  if (!found) {
    const target = writable_plugins_dir(dirs)
    if (!quiet() && !offline(process.env))
      process.stderr.write(`Installing ${name} ${pin.version}…\n`)
    found = await install(name, pin, { dir: target, also: dirs })
  }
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
