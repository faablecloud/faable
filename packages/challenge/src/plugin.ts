import { definePlugin } from '@faable/cli-kit'
import { challenge } from './commands/challenge'
import { EFFECTS } from './effects'

// What @faable/cli-challenge hands the core (src/plugins/contract.ts).
export default definePlugin({
  contract: 1,
  name: '@faable/cli-challenge',
  commands: [challenge],
  effects: EFFECTS,
  mcp_tools: async () => (await import('./mcp_tools')).TOOLS
})
