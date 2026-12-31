import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import test from 'ava'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { REPO_ROOT } from '../test/cli'
import {
  core_copy,
  fake_registry,
  integrity_of,
  pack_product
} from '../test/registry'

// The core reads a product's manifest, not its code, until a command of the
// product runs (src/plugins/). Proved on the bundle: a copy of the package
// whose lock points every product (all of them are installed since phase 7)
// at a registry that is not there, with nothing installed, still answers
// what the manifests can; a run that did load one fails with
// plugin_unavailable.
const INSTALLED = ['challenge', 'flags', 'files', 'auth', 'mcp', 'deploy']
type Pins = Record<string, { version: string; integrity: string }>
const unreachable = (extra: Pins = {}): Pins => ({
  ...Object.fromEntries(
    INSTALLED.map(p => [p, { version: '0.1.0', integrity: 'sha512-none' }])
  ),
  ...extra
})
const copy = (pins: Pins = unreachable()) => core_copy(pins)
const code_of = (r: { stderr: string }) =>
  JSON.parse(r.stderr.trim().split('\n').pop()!).error.code

const plugins_dir = mkdtempSync(path.join(tmpdir(), 'faable-lazy-plugins-'))
// The CLI looks for products in every folder it knows, not only
// FAABLE_PLUGINS_DIR: an empty home, cache and temporary folder keep out what
// this machine has installed (and its session), as a fresh CI runner has none.
const home = mkdtempSync(path.join(tmpdir(), 'faable-lazy-home-'))
mkdirSync(path.join(home, 'tmp'))
const env = (extra: Record<string, string> = {}) => {
  const e: Record<string, string> = {
    ...process.env,
    NO_COLOR: '1',
    HOME: home,
    XDG_CACHE_HOME: path.join(home, '.cache'),
    TMPDIR: path.join(home, 'tmp'),
    FAABLE_PLUGINS_DIR: plugins_dir,
    FAABLE_REGISTRY: 'http://127.0.0.1:9'
  }
  delete e.FAABLE_READONLY
  return { ...e, ...extra }
}

const run = (dir: string, args: string[], extra?: Record<string, string>) =>
  spawnSync(process.execPath, [path.join(dir, 'bin', 'faable.js'), ...args], {
    env: env(extra),
    encoding: 'utf8',
    maxBuffer: 16 << 20
  })

// For a run that needs a registry served by this same process: spawnSync
// would block the server's answers.
const run_async = (
  dir: string,
  args: string[],
  extra?: Record<string, string>
) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>(
    resolve => {
      const child = spawn(
        process.execPath,
        [path.join(dir, 'bin', 'faable.js'), ...args],
        { env: env(extra) }
      )
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', d => (stdout += d))
      child.stderr.on('data', d => (stderr += d))
      child.on('close', status => resolve({ status, stdout, stderr }))
    }
  )

if (process.env.FAABLE_TEST_SRC) {
  test('runs on the bundle only', t => t.pass())
} else {
  test('--read-only refuses `deploy apps rm` without loading deploy', t => {
    const dir = copy()
    try {
      const r = run(dir, [
        '--read-only',
        'deploy',
        'apps',
        'rm',
        'app_x',
        '--yes',
        '--json'
      ])
      t.is(r.status, 1)
      const { error: err } = JSON.parse(r.stderr.trim().split('\n').pop()!)
      t.is(err.code, 'read_only')
      t.regex(err.message, /`faable deploy apps rm` deletes or overwrites/)
      // So is FAABLE_READONLY, and an alias of a group on the way (`deploy
      // apps` has none: `auth email-subscriptions` does).
      const e = run(dir, ['deploy', '--yes', 'apps', 'rm', 'app_x', '--json'], {
        FAABLE_READONLY: '1'
      })
      t.is(
        JSON.parse(e.stderr.trim().split('\n').pop()!).error.code,
        'read_only'
      )
      // The control: anything else of deploy needs the product, which is
      // not there.
      const read = run(dir, ['deploy', 'apps', 'list', '--json'])
      t.is(read.status, 1)
      t.is(code_of(read), 'plugin_unavailable')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the root help and `faable commands` load no product', t => {
    const dir = copy()
    try {
      const help = (root: string) =>
        execFileSync(
          process.execPath,
          [path.join(root, 'bin', 'faable.js'), '--help'],
          {
            env: env(),
            encoding: 'utf8'
          }
        )
      t.is(help(dir), help(REPO_ROOT))
      const list = (root: string) =>
        execFileSync(
          process.execPath,
          [
            path.join(root, 'bin', 'faable.js'),
            'commands',
            '--hidden',
            '--json'
          ],
          { env: env(), encoding: 'utf8', maxBuffer: 16 << 20 }
        )
      t.is(list(dir), list(REPO_ROOT))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a command loads its own product and no other', async t => {
    // Only challenge is in the registry: loading any other product fails.
    const challenge = pack_product('challenge', '0.1.0')
    const reg = await fake_registry([
      { name: '@faable/cli-challenge', version: '0.1.0', tgz: challenge }
    ])
    const dir = copy(
      unreachable({
        challenge: { version: '0.1.0', integrity: integrity_of(challenge) }
      })
    )
    try {
      const r = await run_async(dir, ['challenge', '--help'], {
        FAABLE_REGISTRY: reg.url
      })
      t.is(r.status, 0, r.stderr)
      t.regex(r.stdout, /faable challenge sites/)
      t.is(reg.tarballs(), 1)
      // The control: a command of another product does need it.
      const deploy = await run_async(
        dir,
        ['deploy', 'apps', 'list', '--json'],
        { FAABLE_REGISTRY: reg.url }
      )
      t.is(deploy.status, 1)
      t.is(code_of(deploy), 'plugin_unavailable')
    } finally {
      await reg.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('with read_if, the loaded command decides: `deploy install` lists', t => {
    // Without an app it is a read: the manifest leaves it to the command.
    const dir = copy()
    try {
      const r = run(dir, ['--read-only', 'deploy', 'install', '--json'])
      t.is(code_of(r), 'plugin_unavailable')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('`faable mcp` lists every tool without loading a product', async t => {
    // The MCP itself is installed (phase 6), from a registry of our own; the
    // other products are not there.
    const mcp = pack_product('mcp', '0.1.0')
    const reg = await fake_registry([
      { name: '@faable/cli-mcp', version: '0.1.0', tgz: mcp }
    ])
    const dir = copy(
      unreachable({ mcp: { version: '0.1.0', integrity: integrity_of(mcp) } })
    )
    const client = new Client({ name: 'test', version: '0' })
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [path.join(dir, 'bin', 'faable.js'), 'mcp'],
          env: env({ FAABLE_REGISTRY: reg.url })
        })
      )
      const { tools } = await client.listTools()
      t.true(tools.some(x => x.name === 'list_apps'))
      t.true(tools.some(x => x.name === 'list_auth_users'))
      t.true(tools.some(x => x.name === 'list_challenge_sites'))
      // A call loads the product of its tool: here, one that is not there.
      const r: any = await client.callTool({
        name: 'list_apps',
        arguments: { project: 'p' }
      })
      t.true(r.isError)
      t.regex(r.content[0].text, /@faable%2fcli-deploy\/0\.1\.0/)
    } finally {
      await client.close()
      await reg.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}

test.after.always(() => {
  rmSync(plugins_dir, { recursive: true, force: true })
  rmSync(home, { recursive: true, force: true })
})
