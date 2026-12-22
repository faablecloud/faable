import { definePlugin } from '@faable/cli-kit'
import { files } from './commands/files'
import { EFFECTS } from './effects'

// What @faable/cli-files hands the core (src/plugins/contract.ts).
export default definePlugin({
  contract: 1,
  name: '@faable/cli-files',
  commands: [files],
  effects: EFFECTS
})
