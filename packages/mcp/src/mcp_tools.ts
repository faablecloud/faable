import { type ToolDef, version } from '@faable/cli-kit'
import { READ, cursor, opt, optText, page } from '@faable/cli-kit/src/tools'
import { z } from 'zod'

// The MCP tools of the core's own commands (who is logged in, the projects),
// which this server carries: each one is a CLI command (run_cli.ts) with its
// flags and what of its JSON the agent gets back. Descriptions are
// written for the model choosing a tool: what the task is, not which endpoint
// answers it (arch/deploy/mcp-server-faable.md).

export const TOOLS: ToolDef[] = [
  {
    name: 'whoami',
    title: 'Who is logged in',
    description:
      'The Faable account this server acts as, the active project and its Auth tenant, and `server_version` — the Faable CLI version this MCP server runs. Use it first when unsure whether the user is logged in or which project is active, or to check which version is serving.',
    input: {},
    command: ['whoami'],
    flags: () => [],
    shape: (d: any) => ({ ...d, server_version: version }),
    annotations: READ,
    example: {}
  },
  {
    name: 'list_projects',
    title: 'List projects',
    description:
      "The user's Faable projects. Apps, domains and Auth tenants live in a project; pass its id as `project` to the other tools.",
    input: {
      query: z
        .string()
        .optional()
        .describe('Search by name, slug or description'),
      cursor
    },
    command: ['project', 'list'],
    flags: a => [
      '--limit',
      '50',
      ...optText('-q', a.query),
      ...opt('--starting-after', a.cursor)
    ],
    shape: page((p: any) => ({ id: p.id, name: p.name, slug: p.slug })),
    annotations: READ,
    example: { query: 'web', cursor: 'abc' }
  }
]
