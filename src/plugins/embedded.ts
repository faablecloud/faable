import auth from '@faable/cli-auth/manifest.json'
import deploy from '@faable/cli-deploy/manifest.json'
import files from '@faable/cli-files/manifest.json'
import mcp from '@faable/cli-mcp/manifest.json'
import type { Manifest, Product } from './contract'

// The products still inside @faable/faable (arch/cli/plan-subpaquetes.md,
// «fuente embebida»): each one's manifest, read without loading it, and its
// code, loaded when a command of it runs. The only place the core imports a
// product (eslint: faable/product-boundaries). The others are installed
// (src/plugins/installed.ts, installed.json): phase 4 took challenge out.

export const EMBEDDED: Product[] = [
  {
    manifest: deploy as Manifest,
    source: 'core',
    dir: 'packages/deploy',
    load: async () => (await import('@faable/cli-deploy/src/plugin')).default
  },
  {
    manifest: auth as Manifest,
    source: 'core',
    dir: 'packages/auth',
    load: async () => (await import('@faable/cli-auth/src/plugin')).default
  },
  {
    manifest: files as Manifest,
    source: 'core',
    dir: 'packages/files',
    load: async () => (await import('@faable/cli-files/src/plugin')).default
  },
  {
    manifest: mcp as Manifest,
    source: 'core',
    dir: 'packages/mcp',
    load: async () => (await import('@faable/cli-mcp/src/plugin')).default
  }
]
