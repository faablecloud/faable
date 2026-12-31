import { TOOLS as AUTH } from '@faable/cli-auth/src/mcp_tools'
import { TOOLS as CHALLENGE } from '@faable/cli-challenge/src/mcp_tools'
import { TOOLS as DEPLOY } from '@faable/cli-deploy/src/mcp_tools'
import { TOOLS as FLAGS } from '@faable/cli-flags/src/mcp_tools'
import { TOOLS as MCP } from '@faable/cli-mcp/src/mcp_tools'

// Every MCP tool with its code, in the order `faable mcp` lists them
// (tool_catalog: the server's own, then each product's) — for the tests,
// which check them all.
export const TOOLS = [...MCP, ...DEPLOY, ...AUTH, ...CHALLENGE, ...FLAGS]
export { env_quote } from '@faable/cli-deploy/src/mcp_tools'
