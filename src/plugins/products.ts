import type { Product } from './contract'
import { EMBEDDED } from './embedded'
import { INSTALLED } from './installed'

// Every product of the CLI, inside the core or installed, in the order the
// catalog and the MCP list them.
const ORDER = ['deploy', 'auth', 'challenge', 'flags', 'files', 'mcp']
const rank = (p: Product) => ORDER.indexOf(p.dir.replace('packages/', ''))

export const PRODUCTS: Product[] = [...EMBEDDED, ...INSTALLED].sort(
  (a, b) => rank(a) - rank(b)
)

export const MANIFESTS = PRODUCTS.map(p => p.manifest)

// A product's plugin from its sources, whatever this core would load: for
// scripts/manifests.ts and the tests that compare a manifest with its code.
export const source_plugin = async (product: Product) => {
  if (product.source === 'core') return product.load()
  const { workspace_plugin } = await import('./installed')
  return workspace_plugin(product.dir, { source: true })
}
