import { definePlugin } from '@faable/cli-kit'
import { mcp } from './commands/mcp'
import { EFFECTS } from './effects'

// What @faable/cli-mcp hands the core (src/plugins/contract.ts).
export default definePlugin({
  contract: 1,
  name: '@faable/cli-mcp',
  commands: [mcp],
  effects: EFFECTS,
  mcp_tools: async () => (await import('./mcp_tools')).TOOLS
})
