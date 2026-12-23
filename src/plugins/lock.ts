import { readFileSync } from 'node:fs'
import path from 'node:path'
import { package_root } from '../config'
import type { Manifest } from './contract'

// plugins.lock.json (arch/cli/plan-subpaquetes.md, «El núcleo trae un lock»):
// the version of each product this core was released with, the integrity of
// its tarball and its manifest. The Release workflow writes it
// (scripts/plugins-lock.mjs) and the published package always has one
// (scripts/check-lock.mjs, prepublishOnly). A core without one runs from the
// repository, and loads its products from packages/.
export interface LockEntry {
  version: string
  integrity: string
  manifest: Manifest
}

export interface Lock {
  lockfile: 1
  plugins: Record<string, LockEntry>
}

export const LOCK_FILE = path.join(package_root, 'plugins.lock.json')

let cached: { lock: Lock | undefined } | undefined

export const read_lock = (): Lock | undefined => {
  if (cached) return cached.lock
  let lock: Lock | undefined
  try {
    lock = JSON.parse(readFileSync(LOCK_FILE, 'utf8'))
  } catch (e) {
    if ((e as { code?: string }).code !== 'ENOENT') throw e
  }
  if (lock && lock.lockfile !== 1)
    throw new Error(`${LOCK_FILE}: lockfile ${lock.lockfile}, not 1`)
  cached = { lock }
  return lock
}
