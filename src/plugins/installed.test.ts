import test from 'ava'
import { spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  core_copy,
  fake_registry,
  integrity_of,
  pack_product
} from '../test/registry'
import { telemetry_sink } from '../test/telemetry'

// A product the core installs (phase 4 of arch/cli/plan-subpaquetes.md:
// challenge), end to end: a copy of the published core, its lock pointing at
// a registry of our own, run as a program would (no TTY). The criterion of
// the phase.
const NAME = '@faable/cli-challenge'

interface Run {
  status: number | null
  stdout: string
  stderr: string
}

const run = (core: string, args: string[], env: Record<string, string>) =>
  new Promise<Run>(resolve => {
    // A home of its own: no session of whoever runs the tests is ever used.
    const e: Record<string, string> = {
      ...process.env,
      NO_COLOR: '1',
      HOME: empty_home,
      ...env
    }
    for (const k of ['FAABLE_READONLY', 'FAABLE_TOKEN', 'FAABLE_API_KEY'])
      if (!(k in env)) delete e[k]
    const child = spawn(
      process.execPath,
      [path.join(core, 'bin', 'faable.js'), ...args],
      { env: e }
    )
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => (stdout += d))
    child.stderr.on('data', d => (stderr += d))
    child.on('close', status => resolve({ status, stdout, stderr }))
  })

const json_error = (r: Run) =>
  JSON.parse(r.stderr.trim().split('\n').pop()!).error

const scratch = () => mkdtempSync(path.join(tmpdir(), 'faable-installed-'))
const empty_home = scratch()

const tree = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()
    : []

if (process.env.FAABLE_TEST_SRC) {
  test('runs on the bundle only', t => t.pass())
} else {
  let tgz: Buffer
  let newer: Buffer
  test.before(() => {
    tgz = pack_product('challenge', '0.1.1')
    newer = pack_product('challenge', '0.2.0')
  })

  // A core whose lock pins challenge 0.1.1, a cache of its own, and the
  // registry it is told to use.
  const setup = (
    registry: string,
    pin = { version: '0.1.1' },
    others: Record<string, { version: string; integrity: string }> = {}
  ) => {
    const core = core_copy({
      challenge: { version: pin.version, integrity: integrity_of(tgz) },
      ...others
    })
    const cache = scratch()
    return {
      core,
      cache,
      env: { FAABLE_PLUGINS_DIR: cache, FAABLE_REGISTRY: registry },
      cleanup: () => {
        rmSync(core, { recursive: true, force: true })
        rmSync(cache, { recursive: true, force: true })
      }
    }
  }

  test('a cold install: the first command of challenge installs it, the next ones do not', async t => {
    const reg = await fake_registry([
      { name: NAME, version: '0.1.1', tgz },
      { name: NAME, version: '0.2.0', tgz: newer }
    ])
    const s = setup(reg.url)
    try {
      const first = await run(s.core, ['challenge', '--help'], s.env)
      t.is(first.status, 0, first.stderr)
      t.regex(first.stdout, /faable challenge sites/)
      t.regex(first.stderr, /Installing @faable\/cli-challenge 0\.1\.1…/)
      // The lock's version, not the registry's newest.
      t.true(
        existsSync(path.join(s.cache, '@faable', 'cli-challenge', '0.1.1'))
      )
      t.false(
        existsSync(path.join(s.cache, '@faable', 'cli-challenge', '0.2.0'))
      )
      // Installed: no registry at all.
      const second = await run(s.core, ['challenge', '--help'], {
        ...s.env,
        FAABLE_REGISTRY: 'http://127.0.0.1:9'
      })
      t.is(second.status, 0, second.stderr)
      t.notRegex(second.stderr, /Installing/)
      t.is(reg.tarballs(), 1)
    } finally {
      await reg.close()
      s.cleanup()
    }
  })

  test('an image: products installed when it builds, served with FAABLE_PLUGINS_OFFLINE', async t => {
    const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz }])
    const s = setup(reg.url)
    const offline = { ...s.env, FAABLE_PLUGINS_OFFLINE: '1' }
    try {
      // Not installed and offline: the error, and nothing fetched or written.
      const missing = await run(
        s.core,
        ['challenge', 'usage', '--json'],
        offline
      )
      t.not(missing.status, 0)
      t.like(json_error(missing), {
        code: 'plugin_unavailable',
        action: 'install_plugins_ahead'
      })
      t.notRegex(missing.stderr, /Installing/)
      const ahead = await run(
        s.core,
        ['plugins', 'install', '--all', '--json'],
        offline
      )
      t.is(json_error(ahead).code, 'plugin_unavailable')
      t.not(ahead.status, 0)
      t.deepEqual(reg.requests, [])
      t.false(tree(s.cache).some(f => f.includes('cli-challenge')))
      // The build installs them; then offline serves them.
      const build = await run(s.core, ['plugins', 'install', '--all'], s.env)
      t.is(build.status, 0, build.stderr)
      const served = await run(s.core, ['challenge', '--help'], offline)
      t.is(served.status, 0, served.stderr)
      const list = await run(s.core, ['plugins', 'list', '--json'], offline)
      t.like(
        JSON.parse(list.stdout).plugins.find((p: any) => p.name === NAME),
        { source: 'installed', version: '0.1.1', installed: true }
      )
      t.is(reg.tarballs(), 1)
    } finally {
      await reg.close()
      s.cleanup()
    }
  })

  test('--read-only refuses a write of challenge before installing it', async t => {
    const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz }])
    const s = setup(reg.url)
    try {
      const r = await run(
        s.core,
        ['--read-only', 'challenge', 'sites', 'rm', 'x', '--yes', '--json'],
        s.env
      )
      t.is(json_error(r).code, 'read_only')
      t.deepEqual(reg.requests, [])
    } finally {
      await reg.close()
      s.cleanup()
    }
  })

  test('with --json, the install says nothing: stderr is for errors', async t => {
    const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz }])
    const s = setup(reg.url)
    try {
      // Installed, then the command runs: with no session, its own error.
      const r = await run(
        s.core,
        ['challenge', 'sites', 'list', '--json'],
        s.env
      )
      t.is(r.status, 1)
      t.is(reg.tarballs(), 1)
      t.is(r.stderr.trim().split('\n').length, 1, r.stderr)
      t.is(json_error(r).code, 'not_logged_in')
    } finally {
      await reg.close()
      s.cleanup()
    }
  })

  test('a tampered tarball: plugin_verification_failed, and nothing installed', async t => {
    const reg = await fake_registry([
      {
        name: NAME,
        version: '0.1.1',
        tgz: Buffer.concat([tgz, Buffer.from([0])])
      }
    ])
    const s = setup(reg.url)
    try {
      const r = await run(
        s.core,
        ['challenge', 'sites', 'list', '--json'],
        s.env
      )
      t.is(r.status, 1)
      t.is(r.stdout, '')
      t.is(json_error(r).code, 'plugin_verification_failed')
      t.deepEqual(tree(s.cache), [
        '@faable',
        path.join('@faable', 'cli-challenge')
      ])
    } finally {
      await reg.close()
      s.cleanup()
    }
  })

  // The failure report (src/plugins/telemetry.ts): one anonymous POST that
  // says which package, which version and which code; nothing with
  // DO_NOT_TRACK.
  test('a tampered tarball is reported once, anonymously; DO_NOT_TRACK says nothing', async t => {
    const reg = await fake_registry([
      {
        name: NAME,
        version: '0.1.1',
        tgz: Buffer.concat([tgz, Buffer.from([0])])
      }
    ])
    const sink = await telemetry_sink()
    const s = setup(reg.url)
    try {
      const env = {
        ...s.env,
        FAABLE_TELEMETRY_URL: sink.url,
        CI: '',
        GITHUB_ACTIONS: '',
        GITLAB_CI: ''
      }
      const r = await run(s.core, ['challenge', 'sites', 'list', '--json'], env)
      t.is(json_error(r).code, 'plugin_verification_failed')
      t.is(sink.reports.length, 1)
      const [{ method, body }] = sink.reports
      t.is(method, 'POST')
      t.deepEqual(Object.keys(body).sort(), [
        'ci',
        'cli_version',
        'code',
        'event',
        'package',
        'version'
      ])
      t.like(body, {
        event: 'plugin_failure',
        package: NAME,
        version: '0.1.1',
        code: 'plugin_verification_failed',
        ci: false
      })
      t.regex(body.cli_version as string, /^\d+\.\d+\.\d+/)

      const quiet = await run(
        s.core,
        ['challenge', 'sites', 'list', '--json'],
        {
          ...env,
          DO_NOT_TRACK: '1'
        }
      )
      t.is(json_error(quiet).code, 'plugin_verification_failed')
      t.is(sink.reports.length, 1)
    } finally {
      await reg.close()
      await sink.close()
      s.cleanup()
    }
  })

  test('without network and nothing installed: a JSON plugin_unavailable', async t => {
    const s = setup('http://127.0.0.1:9')
    try {
      const r = await run(
        s.core,
        ['challenge', 'sites', 'list', '--json'],
        s.env
      )
      t.is(r.status, 1)
      const err = json_error(r)
      t.is(err.code, 'plugin_unavailable')
      t.is(err.action, 'retry_with_network')
      // What needs no product still works.
      const help = await run(s.core, ['--help'], s.env)
      t.is(help.status, 0)
      t.regex(help.stdout, /faable challenge/)
    } finally {
      s.cleanup()
    }
  })

  test('ten at once: one download', async t => {
    const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz }])
    const s = setup(reg.url)
    try {
      const runs = await Promise.all(
        Array.from({ length: 10 }, () =>
          run(s.core, ['challenge', '--help'], s.env)
        )
      )
      t.deepEqual(
        runs.map(r => r.status),
        Array(10).fill(0),
        runs.map(r => r.stderr).join('\n')
      )
      t.is(reg.tarballs(), 1)
    } finally {
      await reg.close()
      s.cleanup()
    }
  })

  const root = typeof process.getuid === 'function' && process.getuid() === 0

  test('a home that cannot be written: it installs in the temporary folder', async t => {
    if (root) return t.pass('root writes anywhere')
    const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz }])
    const s = setup(reg.url)
    const home = scratch()
    const tmp = scratch()
    try {
      mkdirSync(path.join(home, '.cache'))
      chmodSync(home, 0o555)
      chmodSync(path.join(home, '.cache'), 0o555)
      const env = {
        FAABLE_REGISTRY: reg.url,
        HOME: home,
        XDG_CACHE_HOME: path.join(home, '.cache'),
        TMPDIR: tmp
      }
      const r = await run(s.core, ['challenge', '--help'], env)
      t.is(r.status, 0, r.stderr)
      const uid = process.getuid?.() ?? 'user'
      t.true(
        existsSync(
          path.join(
            tmp,
            `faable-plugins-${uid}`,
            '@faable',
            'cli-challenge',
            '0.1.1'
          )
        )
      )
      // And `plugins path` says so.
      const where = await run(s.core, ['plugins', 'path', '--json'], env)
      t.is(
        JSON.parse(where.stdout).dir,
        path.join(tmp, `faable-plugins-${uid}`)
      )
    } finally {
      chmodSync(home, 0o755)
      chmodSync(path.join(home, '.cache'), 0o755)
      rmSync(home, { recursive: true, force: true })
      rmSync(tmp, { recursive: true, force: true })
      await reg.close()
      s.cleanup()
    }
  })

  test('faable plugins: list, install ahead, doctor, and doctor after a change', async t => {
    const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz }])
    const s = setup(reg.url)
    try {
      const list = async () =>
        JSON.parse(
          (await run(s.core, ['plugins', 'list', '--json'], s.env)).stdout
        ).plugins
      const challenge = async () => (await list()).find(p => p.name === NAME)
      t.like(await challenge(), {
        source: 'installed',
        version: '0.1.1',
        installed: false
      })
      t.like(
        (await list()).find(p => p.name === '@faable/cli-deploy'),
        {
          source: 'core',
          installed: true
        }
      )
      const install = await run(
        s.core,
        ['plugins', 'install', '--all', '--json'],
        s.env
      )
      t.is(install.status, 0, install.stderr)
      t.like(JSON.parse(install.stdout).plugins[0], {
        name: NAME,
        version: '0.1.1',
        result: 'installed'
      })
      t.like(await challenge(), { installed: true })
      const doctor = await run(s.core, ['plugins', 'doctor', '--json'], s.env)
      t.is(doctor.status, 0, doctor.stderr)
      const installed = (await challenge()).path
      writeFileSync(
        path.join(installed, 'dist', 'plugin.js'),
        'export default {}\n'
      )
      const bad = await run(s.core, ['plugins', 'doctor', '--json'], s.env)
      t.is(bad.status, 1)
      t.is(json_error(bad).code, 'plugin_verification_failed')
      t.deepEqual(JSON.parse(bad.stdout).plugins[0].problems, [
        'dist/plugin.js changed since it was installed'
      ])
      // --force puts it back.
      const again = await run(
        s.core,
        ['plugins', 'install', 'challenge', '--force', '--json'],
        s.env
      )
      t.is(JSON.parse(again.stdout).plugins[0].result, 'installed')
      t.is((await run(s.core, ['plugins', 'doctor'], s.env)).status, 0)
      t.is(reg.tarballs(), 2)
    } finally {
      await reg.close()
      s.cleanup()
    }
  })

  test('a child loads the version its parent resolved (FAABLE_PLUGINS_RESOLVED), and never installs nor checks', async t => {
    const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz }])
    const s = setup(reg.url)
    try {
      const ahead = await run(s.core, ['plugins', 'install', '--all'], s.env)
      t.is(ahead.status, 0, ahead.stderr)
      const before = reg.requests.length
      const ok = await run(s.core, ['challenge', '--help'], {
        ...s.env,
        FAABLE_PLUGINS: 'float',
        FAABLE_PLUGINS_RESOLVED: JSON.stringify({ [NAME]: '0.1.1' })
      })
      t.is(ok.status, 0, ok.stderr)
      // Not installed: an error, and nothing asked of the registry.
      const missing = await run(s.core, ['challenge', 'usage', '--json'], {
        ...s.env,
        FAABLE_PLUGINS: 'float',
        FAABLE_PLUGINS_RESOLVED: JSON.stringify({ [NAME]: '0.9.9' })
      })
      t.like(json_error(missing), {
        code: 'plugin_unavailable',
        action: 'retry'
      })
      await new Promise(r => setTimeout(r, 300))
      t.is(reg.requests.length, before)
    } finally {
      await reg.close()
      s.cleanup()
    }
  })

  test('faable mcp --http installs a product once, in the server, for calls at once whose children each have a HOME of their own', async t => {
    // The MCP is a product the core installs too (phase 6).
    const mcp = pack_product('mcp', '0.1.0')
    const reg = await fake_registry([
      { name: NAME, version: '0.1.1', tgz },
      { name: '@faable/cli-mcp', version: '0.1.0', tgz: mcp }
    ])
    const s = setup(reg.url, undefined, {
      mcp: { version: '0.1.0', integrity: integrity_of(mcp) }
    })
    // No FAABLE_PLUGINS_DIR: the server's cache is under its HOME.
    const home = scratch()
    const port = await new Promise<number>(resolve => {
      const probe = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (probe.address() as AddressInfo).port
        probe.close(() => resolve(p))
      })
    })
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      NO_COLOR: '1',
      HOME: home,
      FAABLE_REGISTRY: reg.url
    }
    for (const k of [
      'FAABLE_PLUGINS_DIR',
      'XDG_CACHE_HOME',
      'LOCALAPPDATA',
      'FAABLE_TOKEN',
      'FAABLE_API_KEY',
      'FAABLE_PLUGINS'
    ])
      delete env[k]
    const server = spawn(
      process.execPath,
      [
        path.join(s.core, 'bin', 'faable.js'),
        'mcp',
        '--http',
        '--port',
        String(port)
      ],
      { env }
    )
    let stderr = ''
    server.stderr.on('data', d => (stderr += d))
    try {
      const end = Date.now() + 20_000
      while (!stderr.includes('mcp_http_listening') && Date.now() < end)
        await new Promise(r => setTimeout(r, 100))
      t.regex(stderr, /mcp_http_listening/)
      const call = (id: number) =>
        fetch(`http://127.0.0.1:${port}/mcp?mode=tools`, {
          method: 'POST',
          headers: {
            authorization: 'Bearer faable_test_key',
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream'
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name: 'list_challenge_sites', arguments: {} }
          })
        }).then(r => r.text())
      const answers = await Promise.all([1, 2, 3, 4, 5].map(call))
      // Each one ran challenge's own code (it refuses an API key).
      for (const a of answers) t.regex(a, /apikey_session/)
      // One download each: the MCP when the server started, challenge for
      // the five calls.
      t.is(reg.tarballs(), 2)
      t.is(stderr.match(/Installing @faable\/cli-mcp 0\.1\.0…/g)?.length, 1)
      t.is(
        stderr.match(/Installing @faable\/cli-challenge 0\.1\.1…/g)?.length,
        1
      )
      // Later calls: nothing more from the registry.
      t.regex(await call(6), /apikey_session/)
      t.is(reg.tarballs(), 2)
    } finally {
      server.kill('SIGTERM')
      await reg.close()
      s.cleanup()
      rmSync(home, { recursive: true, force: true })
    }
  })
}
