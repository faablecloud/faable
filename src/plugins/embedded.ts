import deploy from '@faable/cli-deploy/manifest.json'
import type { Manifest, Product } from './contract'

// The products still inside @faable/faable (arch/cli/plan-subpaquetes.md,
// «fuente embebida»): each one's manifest, read without loading it, and its
// code, loaded when a command of it runs. The only place the core imports a
// product (eslint: faable/product-boundaries). The others are installed
// (src/plugins/installed.ts, installed.json): phase 4 took challenge out,
// phase 6 files, auth and mcp; deploy is the last (phase 7).

export const EMBEDDED: Product[] = [
  {
    manifest: deploy as Manifest,
    source: 'core',
    dir: 'packages/deploy',
    load: async () => (await import('@faable/cli-deploy/src/plugin')).default
  }
]
