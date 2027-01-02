import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import test from 'ava'
import { mkdtempSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { CLI_ARGV } from '../../../../src/test/cli'
import { TOOLS } from '../../../../src/test/tools'
import { tool_argv } from './argv'
import { call_tool } from './server'

const PAYLOAD = '--auth-url=http://127.0.0.1:1'
const tool = (name: string) => TOOLS.find(t => t.name === name)!

// The words of a command line that the CLI would read as the payload.
const injected = (argv: string[]) =>
  argv.filter(w => w.trimStart().startsWith('--auth-url'))

for (const def of TOOLS) {
  test(`${def.name}: no argument can become an option`, t => {
    t.deepEqual(tool_argv(def, def.example), [
      ...def.command,
      ...def.flags(def.example)
    ])
    for (const key of Object.keys(def.input)) {
      for (const value of [PAYLOAD, [PAYLOAD], { [PAYLOAD]: PAYLOAD }]) {
        let argv: string[] = []
        try {
          argv = tool_argv(def, { ...def.example, [key]: value })
        } catch {
          // Refused (or the tool itself cannot take that type): nothing runs.
        }
        t.deepEqual(injected(argv), [], `${key}: ${JSON.stringify(value)}`)
      }
    }
  })
}

test('a refused call runs nothing', async t => {
  let runs = 0
  const run = async () => {
    runs++
    return { ok: true as const, data: {} }
  }
  for (const args of [{ project: PAYLOAD }, { tenant: PAYLOAD }])
    await t.throwsAsync(call_tool(tool('list_auth_users'), args, run), {
      message: /cannot start with "-"/
    })
  await t.throwsAsync(
    call_tool(tool('get_auth_user'), { user: PAYLOAD }, run),
    { message: /cannot start with "-"/ }
  )
  t.is(runs, 0)
})

test('free text that starts with "-" is still a value', t => {
  t.true(
    tool_argv(tool('list_auth_users'), { search: '-ana' }).includes('-q=-ana')
  )
  t.true(
    tool_argv(tool('list_auth_users'), { sort: '-last_login' }).includes(
      '--sort=-last_login'
    )
  )
})

const listen = (
  reply: (req: http.IncomingMessage) => [number, unknown]
): Promise<{ url: string; seen: string[]; close: () => void }> =>
  new Promise(resolve => {
    const seen: string[] = []
    const server = http.createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`)
      const [status, body] = reply(req)
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    })
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        seen,
        close: () => server.close()
      })
    )
  })

// The whole way: MCP client → server → child CLI. The other host must not
// get a single request, with a token or without.
test.serial('no credential reaches a host named in an argument', async t => {
  const api = await listen(() => [404, {}])
  const other = await listen(() => [200, { id: 'account_1', results: [] }])
  const home = mkdtempSync(path.join(os.tmpdir(), 'faable-argv-'))
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [...CLI_ARGV, 'mcp'],
      env: {
        PATH: process.env.PATH ?? '',
        HOME: home,
        FAABLE_TOKEN: 'stub',
        FAABLE_API_URL: api.url
      },
      stderr: 'ignore'
    })
  )
  try {
    const payload = `--auth-url=${other.url}`
    for (const args of [
      { search: payload, project: 'project_aaaaaaaaaaaaaaaaaaaaaaaa' },
      { project: payload },
      { tenant: payload }
    ]) {
      const result = await client.callTool({
        name: 'list_auth_users',
        arguments: args
      })
      t.true(result.isError)
    }
    t.deepEqual(other.seen, [])
    // The free-text one did run, against the real API.
    t.true(api.seen.length > 0)
  } finally {
    await client.close()
    api.close()
    other.close()
  }
})
