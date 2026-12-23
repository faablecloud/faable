import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import test from 'ava'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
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
// with products taken out of dist/plugins/ still answers what the manifests
// can, and a run that did load one would fail on the missing file. The
// products the core installs (all but deploy since phase 6) cannot be: the
// copy's lock points them at a registry that is not there, with nothing
// installed, so loading one fails with plugin_unavailable.
const INSTALLED = ['challenge', 'files', 'auth', 'mcp']
const unreachable = (
  extra: Record<string, { version: string; integrity: string }> = {}
) => ({
  ...Object.fromEntries(
    INSTALLED.map(p => [p, { version: '0.1.0', integrity: 'sha512-none' }])
  ),
  ...extra
})
const without = (
  products: string[],
  pins: Record<string, { version: string; integrity: string }> = unreachable()
) => {
  const dir = core_copy(pins)
  for (const p of products) rmSync(path.join(dir, 'dist', 'plugins', `${p}.js`))
  return dir
}

// The products inside the core.
const ALL = ['deploy']
const plugins_dir = mkdtempSync(path.join(tmpdir(), 'faable-lazy-plugins-'))
const env = (extra: Record<string, string> = {}) => {
  const e: Record<string, string> = {
    ...process.env,
    NO_COLOR: '1',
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

if (process.env.FAABLE_TEST_SRC) {
  test('runs on the bundle only', t => t.pass())
} else {
  test('--read-only refuses `deploy apps rm` without loading deploy', t => {
    const dir = without(['deploy'])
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
      // The control: anything else of deploy needs the file that is gone.
      const read = run(dir, ['deploy', 'apps', 'list', '--json'])
      t.is(read.status, 1)
      t.regex(read.stderr, /plugins\/deploy\.js/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the root help and `faable commands` load no product', t => {
    const dir = without(ALL)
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

  test('a command loads its own product and no other', t => {
    // Nothing installed and no registry: loading any other product would fail.
    const dir = without([])
    try {
      const r = run(dir, ['deploy', '--help'])
      t.is(r.status, 0, r.stderr)
      t.regex(r.stdout, /faable deploy apps/)
      // The control: a command of an installed product does need it.
      const auth = run(dir, ['auth', 'users', 'list', '--json'])
      t.is(auth.status, 1)
      t.is(
        JSON.parse(auth.stderr.trim().split('\n').pop()!).error.code,
        'plugin_unavailable'
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('with read_if, the loaded command decides: `deploy install` lists', t => {
    // Without an app it is a read: the manifest leaves it to the command.
    const dir = without(['deploy'])
    try {
      const r = run(dir, ['--read-only', 'deploy', 'install', '--json'])
      t.regex(r.stderr, /plugins\/deploy\.js/)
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
    const dir = without(
      ['deploy'],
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
      // A call loads the product of its tool: here, the file that is gone.
      const r: any = await client.callTool({
        name: 'list_apps',
        arguments: { project: 'p' }
      })
      t.true(r.isError)
      t.regex(r.content[0].text, /plugins\/deploy\.js/)
    } finally {
      await client.close()
      await reg.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}
