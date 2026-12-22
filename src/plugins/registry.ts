import type { CommandModule } from 'yargs'
import type { Plugin } from './contract'
import { EMBEDDED, type Product } from './embedded'

// The products the core knows, by what the manifests say — nothing here
// loads one until a command of it is about to run.

const loaded = new Map<Product, Promise<Plugin>>()

// Its code, once per process.
export const load_product = (product: Product) => {
  let plugin = loaded.get(product)
  if (!plugin) {
    plugin = product.load()
    loaded.set(product, plugin)
  }
  return plugin
}

// The product a top-level word belongs to (`deploy`, `link`), by name or
// alias.
export const product_of_root = (word: string) =>
  EMBEDDED.find(p =>
    p.manifest.roots.some(r => r.name === word || r.aliases.includes(word))
  )

// The module yargs runs for a product's top-level command.
export const root_module = async (
  name: string
): Promise<CommandModule<any, any>> => {
  const product = product_of_root(name)
  if (!product) throw new Error(`No product has the command ${name}`)
  const index = product.manifest.roots.findIndex(r => r.name === name)
  return (await load_product(product)).commands[index]
}

// A product's commands under one top-level command, as the catalog lists
// them — read from its manifest.
export const manifest_commands = (name: string) => {
  const product = product_of_root(name)
  if (!product) throw new Error(`No product has the command ${name}`)
  return product.manifest.commands.filter(
    c => c.path === name || c.path.startsWith(`${name} `)
  )
}

// The products that add to `faable whoami`.
export const whoami_products = () => EMBEDDED.filter(p => p.manifest.whoami)
