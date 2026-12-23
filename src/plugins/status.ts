import { version } from '../config'
import type { Product } from './contract'
import { plugin_dirs } from './install/dirs'
import { where_installed } from './install/install'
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
  const found = where_installed(plugin_dirs(), p.manifest.name, pin.version)
  return {
    ...base,
    source: 'installed',
    version: pin.version,
    installed: !!found,
    ...(found && { path: found.dir })
  }
}

export const plugins_status = (): PluginStatus[] => PRODUCTS.map(plugin_status)
