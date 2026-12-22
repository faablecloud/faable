import type { ToolMeta } from '@faable/cli-kit'

// The tools of `faable mcp` are the products' (packages/<p>/src/mcp_tools.ts,
// listed from their manifests: tool_catalog in the kit). What the server adds
// is how it shows them.

// Which product a tool works on — /tools.json and the landing group by it.
export const product_of = (
  tool: Pick<ToolMeta, 'command'>
): 'auth' | 'deploy' => (tool.command[0] === 'auth' ? 'auth' : 'deploy')
