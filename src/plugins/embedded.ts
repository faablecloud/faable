import auth from '@faable/cli-auth/manifest.json'
import challenge from '@faable/cli-challenge/manifest.json'
import deploy from '@faable/cli-deploy/manifest.json'
import files from '@faable/cli-files/manifest.json'
import mcp from '@faable/cli-mcp/manifest.json'
import type { Manifest, Plugin } from './contract'

// The products, still inside @faable/faable (arch/cli/plan-subpaquetes.md,
// phase 2: «fuente embebida»): each one's manifest, read without loading it,
// and its code, loaded when a command of it runs. The only place the core
// imports a product (eslint: faable/product-boundaries). Phase 4 replaces a
// `load` with the installer.
export interface Product {
  manifest: Manifest
  // Its folder, for scripts/manifests.ts.
  dir: string
  load: () => Promise<Plugin>
}

export const EMBEDDED: Product[] = [
  {
    manifest: deploy as Manifest,
    dir: 'packages/deploy',
    load: async () => (await import('@faable/cli-deploy/src/plugin')).default
  },
  {
    manifest: auth as Manifest,
    dir: 'packages/auth',
    load: async () => (await import('@faable/cli-auth/src/plugin')).default
  },
  {
    manifest: challenge as Manifest,
    dir: 'packages/challenge',
    load: async () => (await import('@faable/cli-challenge/src/plugin')).default
  },
  {
    manifest: files as Manifest,
    dir: 'packages/files',
    load: async () => (await import('@faable/cli-files/src/plugin')).default
  },
  {
    manifest: mcp as Manifest,
    dir: 'packages/mcp',
    load: async () => (await import('@faable/cli-mcp/src/plugin')).default
  }
]

export const MANIFESTS = EMBEDDED.map(p => p.manifest)
