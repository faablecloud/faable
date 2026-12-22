import { CommandModule } from 'yargs'
import { CatalogCommand, walk } from '../lib/catalog'
import { manifest_commands, root_module } from '../plugins/registry'
import { agent } from './agent'
import { commands } from './commands'
import { login } from './login'
import { logout } from './logout'
import { organization } from './organization'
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
  'link'
]

// What src/index.ts registers: every product loaded.
export const root_modules = () =>
  Promise.all(ROOTS.map(r => (typeof r === 'string' ? root_module(r) : r)))

// Every command, as `faable commands` and the MCP's code mode list them: the
// core's walked, the products' from their manifests — none is loaded.
export const command_catalog = (): CatalogCommand[] =>
  ROOTS.flatMap(r => (typeof r === 'string' ? manifest_commands(r) : walk([r])))
