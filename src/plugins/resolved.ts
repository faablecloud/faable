import path from 'node:path'
import type { Product } from './contract'
import { resolve_installed } from './installed'
import { PRODUCTS } from './products'

// For a process that starts a CLI per call (the MCP server, src/mcp): the
// version of the product a command belongs to, resolved — and installed, if
// it must be — once, in this process, the first time one of its commands
// runs. The children get them in FAABLE_PLUGINS_RESOLVED and load exactly
// those (installed.ts). A resolution that fails is not remembered: the child
// tries itself and says why, as any run would.
//
// The children of `faable mcp --http` run with a HOME of their own, so the
// cache under HOME is not this process's: unless FAABLE_PLUGINS_DIR says
// where products are, they are told the folder this process installed in.

interface Resolved {
  version: string
  // <dir> of <dir>/@faable/cli-<p>/<version>.
  dir: string
}

const resolved = new Map<string, Promise<Resolved | undefined>>()

const product_of = (argv: string[]): Product | undefined =>
  PRODUCTS.find(
    p =>
      p.source === 'installed' && p.manifest.roots.some(r => r.name === argv[0])
  )

export const plugins_resolved_env = async (
  argv: string[],
  env: Record<string, string | undefined> = process.env
): Promise<{
  FAABLE_PLUGINS_RESOLVED?: string
  FAABLE_PLUGINS_DIR?: string
}> => {
  const product = product_of(argv)
  if (product && !resolved.has(product.manifest.name)) {
    const name = product.manifest.name
    const pending = resolve_installed(name, product.dir).then(
      found =>
        found && {
          version: found.version,
          dir: path.resolve(found.dir, '..', '..', '..')
        },
      () => {
        resolved.delete(name)
        return undefined
      }
    )
    resolved.set(name, pending)
  }
  const versions: Record<string, string> = {}
  let dir: string | undefined
  for (const [name, pending] of resolved) {
    const r = await pending
    if (!r) continue
    versions[name] = r.version
    dir ??= r.dir
  }
  if (!Object.keys(versions).length) return {}
  return {
    FAABLE_PLUGINS_RESOLVED: JSON.stringify(versions),
    ...(!env.FAABLE_PLUGINS_DIR && dir && { FAABLE_PLUGINS_DIR: dir })
  }
}
