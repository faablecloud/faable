import { CommandModule } from 'yargs'
import { agent } from './agent'
import { auth } from './auth'
import { challenge } from './challenge'
import { commands } from './commands'
import { deploy } from './deploy'
import { files } from './files'
import { link_deprecated } from './link'
import { login } from './login'
import { logout } from './logout'
import { mcp } from './mcp'
import { organization } from './organization'
import { project } from './project'
import { upgrade } from './upgrade'
import { whoami } from './whoami'

// The top level of `faable`, in help order — registered by src/index.ts and
// walked by `faable commands` (src/lib/catalog.ts), so both see one list.
export const ROOT_COMMANDS: CommandModule<any, any>[] = [
  deploy,
  auth,
  challenge,
  files,
  project,
  organization,
  login,
  logout,
  whoami,
  commands,
  mcp,
  agent,
  upgrade,
  link_deprecated
]
