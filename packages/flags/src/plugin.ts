import { definePlugin } from '@faable/cli-kit'
import { flags } from './commands/flags'
import { EFFECTS } from './effects'

// What @faable/cli-flags hands the core (src/plugins/contract.ts).
export default definePlugin({
  contract: 1,
  name: '@faable/cli-flags',
  commands: [flags],
  effects: EFFECTS,
  mcp_tools: async () => (await import('./mcp_tools')).TOOLS
})
