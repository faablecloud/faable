import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import test from 'ava'
import { TOOLS } from '../../../../src/test/tools'
import type { CliResult, RunOptions } from './run_cli'
import { ServerOptions, call_tool, create_server } from './server'

// The server lists the tools from the manifests and loads a product only to
// call one of its tools (server.ts, register_catalog). It has to answer as the
// SDK's own registerTool did when every tool was registered with its zod
// schema: the same list, the same validation, the same errors. The reference
// below is that server, built from the tools' code.
const reference = (opts: ServerOptions) => {
  const server = new McpServer({ name: 'faable', version: '0' })
  for (const tool of TOOLS.filter(
    t =>
      (opts.readonly ? t.annotations.readOnlyHint : !t.write || opts.writes) &&
      !(opts.hosted && t.local_only)
  ))
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: { title: tool.title, ...tool.annotations }
      },
      ((args: Record<string, unknown>) =>
        call_tool(
          tool,
          opts.project
            ? { ...(args ?? {}), project: opts.project }
            : (args ?? {}),
          opts.run
        )) as never
    )
  return server
}

const connect = async (server: McpServer) => {
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '0' })
  await Promise.all([server.connect(a), client.connect(b)])
  return client
}

// The CLI as a stub: the argv it would run, back as the result.
const run = async (argv: string[], _opts: RunOptions): Promise<CliResult> =>
  ({
    ok: true,
    data: { object: 'list', data: [{ id: argv.join(' ') }] }
  }) as CliResult

// As the client gets it over the wire: JSON (an undefined `_meta` is no key).
const by_name = (tools: { name: string }[]) =>
  JSON.parse(JSON.stringify(tools)).sort((x: any, y: any) =>
    x.name < y.name ? -1 : 1
  )

const MODES: [string, ServerOptions][] = [
  ['default', {}],
  ['writes', { writes: true }],
  ['readonly', { readonly: true }],
  ['hosted with writes', { hosted: true, writes: true }],
  ['pinned project', { project: 'project_x', writes: true }]
]

for (const [mode, opts] of MODES) {
  test(`${mode}: the same tools, listed as the SDK lists them`, async t => {
    const ours = await connect(create_server({ ...opts, run }))
    const sdk = await connect(reference({ ...opts, run }))
    const [a, b] = await Promise.all([ours.listTools(), sdk.listTools()])
    t.true(a.tools.length > 0)
    t.deepEqual(by_name(a.tools), by_name(b.tools))
  })

  test(`${mode}: the same answers to calls, good and bad`, async t => {
    const ours = await connect(create_server({ ...opts, run }))
    const sdk = await connect(reference({ ...opts, run }))
    const calls = [
      { name: 'list_apps', arguments: { project: 'p', latest: true } },
      { name: 'get_app', arguments: { project: 'p' } }, // no app
      { name: 'get_app', arguments: { app: 7 } }, // not a string
      { name: 'list_auth_users', arguments: {} },
      { name: 'list_challenge_sites', arguments: { extra: 'dropped' } },
      { name: 'set_flags_state', arguments: { tag: 'x', state: 'on' } }, // a write
      { name: 'set_flags_state', arguments: { tag: 'x', state: 'yes' } },
      { name: 'delete_flag', arguments: { key: 'x' } }, // local only
      { name: 'create_app', arguments: { repository: 'a/b' } }, // a write
      { name: 'delete_app', arguments: { app: 'web' } }, // local only
      { name: 'no_such_tool', arguments: {} }
    ]
    for (const call of calls) {
      const [a, b] = await Promise.all([
        ours.callTool(call),
        sdk.callTool(call)
      ])
      t.deepEqual(a, b, call.name)
    }
  })
}
