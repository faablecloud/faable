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

// A product's top-level command as the root help lists it, from its
// manifest, for when the product is not loaded: what runs is always the
// loaded one (src/index.ts loads the product of the word it routes), so its
// handler is only reached if that routing and yargs' disagree.
export const root_stub = (name: string): CommandModule<any, any> => {
  const product = product_of_root(name)
  if (!product) throw new Error(`No product has the command ${name}`)
  const { command, aliases, describe, deprecated } =
    product.manifest.roots.find(r => r.name === name)
  return {
    command,
    aliases,
    describe,
    deprecated,
    handler: () => {
      throw new Error(`faable ${name}: ${product.manifest.name} was not loaded`)
    }
  }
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
