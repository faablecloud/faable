import { CommandModule } from 'yargs'
import { CatalogCommand, walk } from '../lib/catalog'
import type { Product } from '../plugins/contract'
import {
  manifest_commands,
  product_of_root,
  root_module,
  root_stub
} from '../plugins/registry'
import { agent } from './agent'
import { commands } from './commands'
import { login } from './login'
import { logout } from './logout'
import { organization } from './organization'
import { plugins } from './plugins'
import { project } from './project'
import { upgrade } from './upgrade'
import { whoami } from './whoami'

// The top level of `faable`, in help order: the core's own commands, and a
// product's by the name of its top-level command (its manifest says which
// product: src/plugins/embedded.ts).
const ROOTS: (CommandModule<any, any> | string)[] = [
  'deploy',
  'auth',
  'challenge',
  'flags',
  'files',
  project,
  organization,
  login,
  logout,
  whoami,
  commands,
  'mcp',
  agent,
  upgrade,
  plugins,
  'link'
]

// A product's word, when some product has it: a core that cannot describe an
// installed product (no lock, no repository — never a published one:
// scripts/check-lock.mjs) runs without its commands rather than not at all.
const present = (r: CommandModule<any, any> | string) =>
  typeof r !== 'string' || !!product_of_root(r)

// What src/index.ts registers: the core's commands, `loaded`'s own, and every
// other product's top-level command as its manifest describes it — enough for
// the root help, without loading them.
export const root_modules = (loaded?: Product) =>
  Promise.all(
    ROOTS.filter(present).map(r =>
      typeof r !== 'string'
        ? r
        : loaded && product_of_root(r) === loaded
          ? root_module(r)
          : root_stub(r)
    )
  )

// Every command, as `faable commands` and the MCP's code mode list them: the
// core's walked, the products' from their manifests — none is loaded.
export const command_catalog = (): CatalogCommand[] =>
  ROOTS.filter(present).flatMap(r =>
    typeof r === 'string' ? manifest_commands(r) : walk([r])
  )
