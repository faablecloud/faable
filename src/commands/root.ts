import { auth } from '@faable/cli-auth/src/commands/auth'
import { challenge } from '@faable/cli-challenge/src/commands/challenge'
import { deploy } from '@faable/cli-deploy/src/commands/deploy'
import { link_deprecated } from '@faable/cli-deploy/src/commands/link'
import { files } from '@faable/cli-files/src/commands/files'
import { mcp } from '@faable/cli-mcp/src/commands/mcp'
import { CommandModule } from 'yargs'
import { agent } from './agent'
import { commands } from './commands'
import { login } from './login'
import { logout } from './logout'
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
