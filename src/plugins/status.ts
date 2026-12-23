import { version } from '../config'
import type { Product } from './contract'
import { plugin_dirs } from './install/dirs'
import { where_installed } from './install/install'
import { explicit_version, plugins_mode } from './install/mode'
import { floating_version } from './install/state'
import { type LockEntry, read_lock } from './lock'
import { PRODUCTS } from './products'

// What each product of this CLI is on this machine: inside the core, loaded
// from the repository, or installed (and where). `faable plugins list` prints
// it and the hosted MCP's /healthz says it, so a deployment shows the version
// of every product it serves.

// What the lock pins for an installed product: none when this CLI runs from
// its repository.
export const pin_of = (p: Product): LockEntry | undefined =>
  p.source === 'installed' ? read_lock()?.plugins[p.manifest.name] : undefined

export interface PluginStatus {
  name: string
  commands: string[]
  source: 'core' | 'repository' | 'installed'
  version?: string
  // Installed products: the lock's version when another one is loaded, and
  // what chose the one loaded.
  locked?: string
  chosen_by?: 'lock' | 'pinned' | 'floating'
  installed: boolean
  path?: string
}

export const plugin_status = (p: Product): PluginStatus => {
  const base = {
    name: p.manifest.name,
    commands: p.manifest.roots.map(r => r.name)
  }
  if (p.source === 'core')
    return { ...base, source: 'core', version, installed: true }
  const pin = pin_of(p)
  if (!pin)
    return { ...base, source: 'repository', path: p.dir, installed: true }
  const chosen = chosen_version(p, pin)
  const found = where_installed(plugin_dirs(), p.manifest.name, chosen.version)
  return {
    ...base,
    source: 'installed',
    version: chosen.version,
    ...(chosen.version !== pin.version && { locked: pin.version }),
    chosen_by: chosen.chosen_by,
    installed: !!found,
    ...(found && { path: found.dir })
  }
}

// The version a run loads: the one someone fixed, the newer one the floating
// mode installed, or the lock's (installed.ts resolves the same way).
const chosen_version = (
  p: Product,
  pin: LockEntry
): { version: string; chosen_by: 'lock' | 'pinned' | 'floating' } => {
  let explicit
  try {
    explicit = explicit_version(p.dir.replace('packages/', ''))
  } catch {
    explicit = undefined
  }
  if (explicit) return { version: explicit.version, chosen_by: 'pinned' }
  if (plugins_mode().mode === 'float') {
    const dirs = plugin_dirs()
    for (const dir of dirs) {
      const v = floating_version(
        dir,
        p.manifest.name,
        pin.version,
        v => !!where_installed(dirs, p.manifest.name, v)
      )
      if (v) return { version: v, chosen_by: 'floating' }
    }
  }
  return { version: pin.version, chosen_by: 'lock' }
}

export const plugins_status = (): PluginStatus[] => PRODUCTS.map(plugin_status)
