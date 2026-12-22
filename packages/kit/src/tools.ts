import { z } from 'zod'
import type { Args } from '../../../src/plugins/contract'

export type { Args }

// What the products' MCP tools have in common (packages/<p>/src/mcp_tools.ts):
// the inputs every tool takes (project, app, cursor), how they become flags,
// and the shapes of a page. A product imports it as @faable/cli-kit/src/tools,
// apart from the rest of the kit, so zod comes only with the tools.

export const project = z
  .string()
  .optional()
  .describe(
    'Project id, name or slug. Defaults to the active project (`faable project use`).'
  )

export const cursor = z
  .string()
  .optional()
  .describe('next_cursor from the previous page, to continue a listing')

export const scope = (a: Args) => (a.project ? ['--project', a.project] : [])

export const opt = (flag: string, value: unknown) =>
  value === undefined || value === null || value === ''
    ? []
    : [flag, String(value)]

// Free text that may start with "-" (an app name is any text): as a separate
// argument yargs reads "--no-deploy" as a flag of its own and the name comes
// out empty. Glued with "=" it can only be the value.
export const optText = (flag: string, value: unknown) =>
  value === undefined || value === null || value === ''
    ? []
    : [`${flag}=${String(value)}`]

export const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: true
} as const

// A listing page, with each item projected.
export const page = (pick: (item: any) => unknown) => (data: any) => ({
  data: (data?.data ?? []).map(pick),
  has_more: !!data?.has_more,
  next_cursor: data?.next_cursor ?? null
})
