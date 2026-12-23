import test from 'ava'
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  type FloatPublished,
  core_copy,
  fake_float_registry,
  integrity_of,
  pack_product
} from '../test/registry'
import { type FakeSigstore, fake_sigstore } from '../test/sigstore'
import { telemetry_sink } from '../test/telemetry'

// The floating mode end to end (arch/cli/plan-subpaquetes.md, phase 5): a
// copy of the built core whose lock pins challenge 0.1.1, a registry that
// publishes newer versions, and a Sigstore of the tests' own whose root the
// copy trusts instead of the real one (src/test/sigstore.ts). The verifier
// and everything else are the real ones.

const NAME = '@faable/cli-challenge'

interface Run {
  status: number | null
  stdout: string
  stderr: string
}

const scratch = () => mkdtempSync(path.join(tmpdir(), 'faable-float-'))
const empty_home = scratch()

const run = (
  core: string,
  args: string[],
  env: Record<string, string>,
  cwd?: string
) =>
  new Promise<Run>(resolve => {
    const e: Record<string, string> = {
      ...(process.env as Record<string, string>),
      NO_COLOR: '1',
      HOME: empty_home,
      ...env
    }
    for (const k of [
      'FAABLE_READONLY',
      'FAABLE_TOKEN',
      'FAABLE_API_KEY',
      'FAABLE_PLUGIN_CHALLENGE',
      'FAABLE_PLUGINS_OFFLINE'
    ])
      if (!(k in env)) delete e[k]
    // What decides the mode comes from the test, never from where the tests
    // run: CI sets CI and GITHUB_ACTIONS, `npx ava` sets npm_command.
    for (const k of [
      'FAABLE_PLUGINS',
      'CI',
      'GITHUB_ACTIONS',
      'GITLAB_CI',
      'npm_command',
      'FAABLE_NONINTERACTIVE'
    ])
      if (!(k in env)) delete e[k]
    const child = spawn(
      process.execPath,
      [path.join(core, 'bin', 'faable.js'), ...args],
      { env: e, cwd }
    )
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => (stdout += d))
    child.stderr.on('data', d => (stderr += d))
    child.on('close', status => resolve({ status, stdout, stderr }))
  })

const json_error = (r: Run) =>
  JSON.parse(r.stderr.trim().split('\n').pop()!).error

const state_of = (cache: string) => {
  try {
    return JSON.parse(
      readFileSync(
        path.join(cache, '@faable', 'cli-challenge', 'state.json'),
        'utf8'
      )
    )
  } catch {
    return {}
  }
}

const installed = (cache: string, version: string) =>
  existsSync(path.join(cache, '@faable', 'cli-challenge', version))

const until = async (what: () => boolean, ms = 20_000) => {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) return false
    await sleep(100)
  }
  return true
}

if (process.env.FAABLE_TEST_SRC) {
  test('runs on the bundle only', t => t.pass())
} else {
  const tgz: Record<string, Buffer> = {}
  let sigstore: FakeSigstore
  test.before(async () => {
    for (const v of ['0.1.1', '0.2.0', '0.3.0'])
      tgz[v] = pack_product('challenge', v)
    sigstore = await fake_sigstore()
  })
  test.after.always(async () => {
    await sigstore?.close()
  })

  const published = (
    version: string,
    hours_ago: number,
    extra: Partial<FloatPublished> = {}
  ): FloatPublished => ({
    name: NAME,
    version,
    tgz: tgz[version],
    hours_ago,
    ...extra
  })

  // The lock pins 0.1.1; the registry has what each test publishes.
  const setup = async (versions: FloatPublished[]) => {
    const reg = await fake_float_registry(versions, sigstore)
    const core = core_copy(
      {
        challenge: { version: '0.1.1', integrity: integrity_of(tgz['0.1.1']) }
      },
      { trust: sigstore.trust }
    )
    const cache = scratch()
    const env = { FAABLE_PLUGINS_DIR: cache, FAABLE_REGISTRY: reg.url }
    return {
      reg,
      core,
      cache,
      env,
      float: { ...env, FAABLE_PLUGINS: 'float' },
      cleanup: async () => {
        await reg.close()
        rmSync(core, { recursive: true, force: true })
        rmSync(cache, { recursive: true, force: true })
      }
    }
  }

  const packument_requests = (requests: string[]) =>
    requests.filter(r => r === '/@faable%2fcli-challenge').length

  test.serial(
    'the running command keeps its version; the check in the background installs the newer one, and the next run uses it and says so once',
    async t => {
      const s = await setup([published('0.1.1', 48), published('0.2.0', 7)])
      try {
        const first = await run(s.core, ['challenge', '--help'], s.float)
        t.is(first.status, 0, first.stderr)
        t.regex(first.stderr, /Installing @faable\/cli-challenge 0\.1\.1…/)
        t.notRegex(first.stderr, /0\.2\.0/)
        // The check runs in a child the command did not wait for.
        t.true(
          await until(() => state_of(s.cache).active === '0.2.0'),
          JSON.stringify(state_of(s.cache))
        )
        t.true(installed(s.cache, '0.2.0'))
        const second = await run(s.core, ['challenge', '--help'], s.float)
        t.is(second.status, 0, second.stderr)
        t.regex(
          second.stderr,
          /@faable\/cli-challenge is now 0\.2\.0 \(was 0\.1\.1\)\./
        )
        t.notRegex(second.stderr, /Installing/)
        const third = await run(s.core, ['challenge', '--help'], s.float)
        t.notRegex(third.stderr, /is now/)
        const list = await run(s.core, ['plugins', 'list', '--json'], s.float)
        t.like(
          JSON.parse(list.stdout).plugins.find((p: any) => p.name === NAME),
          {
            version: '0.2.0',
            locked: '0.1.1',
            chosen_by: 'floating',
            installed: true
          }
        )
        // Once a day: the two later runs did not ask the registry again.
        await sleep(500)
        t.is(packument_requests(s.reg.requests), 1)
        t.is(s.reg.downloads('0.2.0'), 1)
      } finally {
        await s.cleanup()
      }
    }
  )

  test("a newer version whose provenance is another repository's is not adopted", async t => {
    const s = await setup([
      published('0.1.1', 48),
      published('0.2.0', 7, { provenance: 'other' })
    ])
    const sink = await telemetry_sink()
    try {
      const r = await run(
        s.core,
        ['plugins', 'update', 'challenge', '--json'],
        {
          ...s.float,
          FAABLE_TELEMETRY_URL: sink.url
        }
      )
      t.is(r.status, 0, r.stderr)
      const [result] = JSON.parse(r.stdout).plugins
      t.like(result, { name: NAME, version: '0.1.1', outcome: 'refused' })
      t.regex(result.reason, /provenance does not verify/)
      // The refusal is reported: the version that was refused, not the kept one.
      t.is(sink.reports.length, 1)
      t.like(sink.reports[0].body, {
        package: NAME,
        version: '0.2.0',
        code: 'plugin_verification_failed'
      })
      t.false(installed(s.cache, '0.2.0'))
      t.is(state_of(s.cache).active, undefined)
      const next = await run(s.core, ['challenge', '--help'], s.float)
      t.notRegex(next.stderr, /is now/)
    } finally {
      await sink.close()
      await s.cleanup()
    }
  })

  test('a version without provenance, inside the cooldown or deprecated is not a candidate', async t => {
    for (const [extra, hours] of [
      [{ provenance: 'none' as const }, 7],
      [{}, 2],
      [{ deprecated: 'broken' }, 7]
    ] as [Partial<FloatPublished>, number][]) {
      const s = await setup([
        published('0.1.1', 48),
        published('0.2.0', hours, extra)
      ])
      try {
        const r = await run(s.core, ['plugins', 'update', '--json'], s.float)
        t.like(JSON.parse(r.stdout).plugins[0], {
          version: '0.1.1',
          outcome: 'current'
        })
        t.is(s.reg.downloads('0.2.0'), 0)
      } finally {
        await s.cleanup()
      }
    }
  })

  test('a registry signature by another key is refused', async t => {
    const other = await fake_sigstore()
    const s = await setup([published('0.1.1', 48), published('0.2.0', 7)])
    // The core trusts another registry key (and Sigstore): nothing verifies.
    const core = core_copy(
      {
        challenge: { version: '0.1.1', integrity: integrity_of(tgz['0.1.1']) }
      },
      { trust: other.trust }
    )
    try {
      const r = await run(core, ['plugins', 'update', '--json'], s.float)
      const [result] = JSON.parse(r.stdout).plugins
      t.like(result, { outcome: 'refused' })
      t.regex(result.reason, /registry has not signed it/)
      t.false(installed(s.cache, '0.2.0'))
    } finally {
      await other.close()
      rmSync(core, { recursive: true, force: true })
      await s.cleanup()
    }
  })

  test('a floating version that is deprecated sends the runs back to the lock, saying so once', async t => {
    const s = await setup([published('0.1.1', 48), published('0.2.0', 7)])
    try {
      const up = await run(s.core, ['plugins', 'update', '--json'], s.float)
      t.like(JSON.parse(up.stdout).plugins[0], {
        version: '0.2.0',
        outcome: 'updated'
      })
      s.reg.versions[1].deprecated = 'withdrawn'
      await s.reg.publish()
      const back = await run(s.core, ['plugins', 'update', '--json'], s.float)
      t.like(JSON.parse(back.stdout).plugins[0], {
        version: '0.1.1',
        previous: '0.2.0',
        outcome: 'withdrawn'
      })
      const next = await run(s.core, ['challenge', '--help'], s.float)
      t.is(next.status, 0, next.stderr)
      t.regex(
        next.stderr,
        /@faable\/cli-challenge 0\.2\.0 was withdrawn: back to 0\.1\.1\./
      )
      const list = await run(s.core, ['plugins', 'list', '--json'], s.float)
      t.like(
        JSON.parse(list.stdout).plugins.find((p: any) => p.name === NAME),
        { version: '0.1.1', chosen_by: 'lock' }
      )
    } finally {
      await s.cleanup()
    }
  })

  test('without a terminal, in CI or with --json the CLI never asks the registry for newer versions', async t => {
    const s = await setup([published('0.1.1', 48), published('0.2.0', 7)])
    try {
      for (const env of [s.env, { ...s.env, CI: 'true' }]) {
        const r = await run(s.core, ['challenge', '--help'], env)
        t.is(r.status, 0, r.stderr)
      }
      const json = await run(
        s.core,
        ['challenge', 'sites', 'ls', '--json'],
        s.env
      )
      t.is(json_error(json).code, 'not_logged_in')
      const npx = await run(s.core, ['plugins', 'update'], {
        ...s.env,
        npm_command: 'exec'
      })
      t.regex(npx.stdout, /does not float here \(npx\)/)
      const update = await run(s.core, ['plugins', 'update'], s.env)
      t.regex(update.stdout, /does not float here \(no_terminal\)/)
      await sleep(500)
      t.is(packument_requests(s.reg.requests), 0)
      t.false(installed(s.cache, '0.2.0'))
    } finally {
      await s.cleanup()
    }
  })

  test('a version fixed with FAABLE_PLUGIN_CHALLENGE or faable.json loads in any mode, trusted the same way', async t => {
    // 0.2.0 an hour old: no cooldown for a version someone asked for.
    const s = await setup([
      published('0.1.1', 48),
      published('0.2.0', 1),
      published('0.3.0', 1, { contract: 2 })
    ])
    try {
      const pinned = await run(s.core, ['challenge', '--help'], {
        ...s.env,
        FAABLE_PLUGIN_CHALLENGE: '0.2.0'
      })
      t.is(pinned.status, 0, pinned.stderr)
      t.regex(
        pinned.stderr,
        /Installing @faable\/cli-challenge 0\.2\.0 \(FAABLE_PLUGIN_CHALLENGE\)…/
      )
      t.true(installed(s.cache, '0.2.0'))
      // Another contract: refused before anything is downloaded.
      const newer = await run(s.core, ['challenge', 'usage', '--json'], {
        ...s.env,
        FAABLE_PLUGIN_CHALLENGE: '0.3.0'
      })
      t.like(json_error(newer), {
        code: 'plugin_incompatible',
        action: 'upgrade_cli'
      })
      t.is(s.reg.downloads('0.3.0'), 0)
      // faable.json of the directory it runs in.
      const project = scratch()
      writeFileSync(
        path.join(project, 'faable.json'),
        JSON.stringify({ cli: { challenge: '0.2.0' } })
      )
      const list = await run(s.core, ['plugins', 'list'], s.env, project)
      t.regex(list.stdout, /@faable\/cli-challenge\s+challenge\s+0\.2\.0/)
      const bad = await run(s.core, ['challenge', 'usage', '--json'], {
        ...s.env,
        FAABLE_PLUGIN_CHALLENGE: 'latest'
      })
      t.is(json_error(bad).code, 'usage')
      rmSync(project, { recursive: true, force: true })
    } finally {
      await s.cleanup()
    }
  })

  test("a fixed version whose provenance is another repository's is refused", async t => {
    const s = await setup([
      published('0.1.1', 48),
      published('0.2.0', 7, { provenance: 'other' })
    ])
    try {
      const r = await run(s.core, ['challenge', 'usage', '--json'], {
        ...s.env,
        FAABLE_PLUGIN_CHALLENGE: '0.2.0'
      })
      t.not(r.status, 0)
      t.is(json_error(r).code, 'plugin_verification_failed')
      t.false(installed(s.cache, '0.2.0'))
    } finally {
      await s.cleanup()
    }
  })
}
