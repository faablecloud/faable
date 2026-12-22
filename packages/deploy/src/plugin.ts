import { definePlugin } from '@faable/cli-kit'
import { deploy } from './commands/deploy'
import { link_deprecated } from './commands/link'
import { EFFECTS } from './effects'

// What @faable/cli-deploy hands the core (src/plugins/contract.ts).
export default definePlugin({
  contract: 1,
  name: '@faable/cli-deploy',
  commands: [deploy, link_deprecated],
  effects: EFFECTS,
  mcp_tools: async () => (await import('./mcp_tools')).TOOLS
})
