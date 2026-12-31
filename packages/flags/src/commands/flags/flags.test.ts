import test from 'ava'
import { execFile } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import http from 'node:http'
import { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { CLI_ARGV, REPO_ROOT } from '../../../../../src/test/cli'

// `faable flags` end to end, through the real entrypoint, against a stub of
// the flags service that keeps its state (FAABLE_FLAGS_URL) and follows
// src/server.ts of the `flags` repository. The project is passed as an id, so
// the deploy api is never asked; it points at a dead port to prove it.
const exec_file = promisify(execFile)
const P = 'project_65a66419863cb24b65b5bd40'
const SECRET = 'flk_' + 's'.repeat(43)

type State = 'off' | 'preview' | 'on'
const start = async (
  opts: { spaces?: string[]; fail?: { status: number; body: object } } = {}
) => {
  const names = opts.spaces ?? ['Shop']
  const flags: Record<string, { state: State; tags: string[] }> = {
    'new-cart': { state: 'preview', tags: ['checkout'] },
    'new-pay': { state: 'preview', tags: ['checkout', 'q1'] },
    'old-one': { state: 'off', tags: ['q1'] },
    other: { state: 'preview', tags: [] }
  }
  let users: { sub: string; label?: string }[] = [
    { sub: 'user_1', label: 'Ana' },
    { sub: 'user_2' }
  ]
  let revision = 1
  // Runs once, right before the next write: somebody else's.
  const hook: { before_write?: () => void } = {}
  const requests: { method: string; path: string; body: any }[] = []
  const flag = (key: string) => ({
    key,
    description: '',
    ...flags[key],
    updated_at: '2026-12-01T00:00:00.000Z',
    updated_by: 'user_x'
  })
  const space = (i: number) => ({
    id: `space_${i}`,
    project_id: P,
    name: names[i],
    environment: 'production',
    revision,
    flags: Object.keys(flags).sort().map(flag),
    preview_users: users,
    web: null,
    created_at: '',
    updated_at: ''
  })
  const key = {
    id: 'key_1',
    name: 'api',
    kind: 'server',
    environment: 'production',
    last4: 'ssss',
    public_key: null,
    created_at: '',
    created_by: 'user_x',
    last_used_at: null
  }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', c => (raw += c))
    req.on('end', () => {
      const method = req.method!
      const url = new URL(req.url!, 'http://x')
      const body = raw ? JSON.parse(raw) : undefined
      requests.push({ method, path: url.pathname + url.search, body })
      const json = (status: number, data?: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(data === undefined ? undefined : JSON.stringify(data))
      }
      if (opts.fail) return json(opts.fail.status, opts.fail.body)
      if (method !== 'GET') {
        hook.before_write?.()
        hook.before_write = undefined
      }
      const m = /^\/v1\/projects\/[^/]+\/spaces(?:\/space_(\d)(\/.*)?)?$/.exec(
        url.pathname
      )
      if (!m) return json(404, { error: 'not_found' })
      const route = `${method} ${m[1] ? 'S' : ''}${m[2] ?? ''}`
      const i = Number(m[1])
      switch (route) {
        case 'GET ':
          return json(200, {
            results: names.map((name, n) => ({
              id: `space_${n}`,
              name,
              flags: 4,
              created_at: '',
              updated_at: ''
            }))
          })
        case 'GET S':
          return json(200, space(i))
        case 'PATCH S':
          users = body.preview_users
          revision++
          return json(200, space(i))
        case 'PATCH S/flags-batch':
          for (const f of body.flags)
            if (flags[f.key].state !== f.expected_state)
              return json(409, { error: 'state_changed', message: 'moved' })
          for (const f of body.flags) flags[f.key].state = f.state
          revision++
          return json(200, space(i))
        case 'POST S/flags':
          flags[body.key] = { state: 'off', tags: body.tags ?? [] }
          return json(201, flag(body.key))
        case 'PATCH S/flags/old-one':
          if (body.tags) flags['old-one'].tags = body.tags
          return json(200, flag('old-one'))
        case 'DELETE S/flags/old-one':
          delete flags['old-one']
          return json(204)
        case 'GET S/keys':
          // A service that leaked the secret in the listing.
          return json(200, { results: [{ ...key, secret: SECRET }] })
        case 'POST S/keys':
          return json(201, { ...key, name: body.name, secret: SECRET })
        case 'DELETE S/keys/key_1':
          return json(204)
        case 'GET S/changes':
          return json(
            200,
            url.searchParams.get('flag') === 'never'
              ? { results: [], next: null }
              : {
                  results: [
                    {
                      id: 'chg_2',
                      at: '2026-12-01T00:00:00.000Z',
                      actor: 'user_x',
                      action: 'flag.state_changed',
                      flag: 'new-cart',
                      before: 'off',
                      after: 'preview',
                      revision: 1
                    }
                  ],
                  next: 'chg_2'
                }
          )
      }
      json(404, { error: 'not_found' })
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    writes: () => requests.filter(r => r.method !== 'GET'),
    states: () =>
      Object.fromEntries(Object.entries(flags).map(([k, f]) => [k, f.state])),
    users: () => users,
    flags,
    hook,
    close: () => server.close()
  }
}
type Stub = Awaited<ReturnType<typeof start>>

const run = async (s: Stub, args: string[], env: object = {}) => {
  const e: Record<string, string | undefined> = {
    ...process.env,
    HOME: mkdtempSync(path.join(os.tmpdir(), 'faable-flags-')),
    FAABLE_TOKEN: 'tok',
    FAABLE_PROJECT: P,
    FAABLE_FLAGS_URL: s.url,
    FAABLE_API_URL: 'http://127.0.0.1:9',
    FAABLE_NONINTERACTIVE: '1',
    NO_COLOR: '1',
    ...env
  }
  for (const k of ['FAABLE_API_KEY', 'FAABLE_READONLY'])
    if (!(k in env)) delete e[k]
  try {
    const r = await exec_file(
      process.execPath,
      [...CLI_ARGV, 'flags', ...args],
      { env: e as typeof process.env, cwd: REPO_ROOT }
    )
    return { code: 0, ...r }
  } catch (err) {
    const f = err as { code: number; stdout: string; stderr: string }
    return { code: f.code, stdout: f.stdout, stderr: f.stderr }
  }
}
const error_of = (r: { stderr: string }) =>
  JSON.parse(r.stderr.trim().split('\n').pop()!).error

const with_stub = async (
  opts: Parameters<typeof start>[0],
  fn: (s: Stub) => Promise<void>
) => {
  const s = await start(opts)
  try {
    await fn(s)
  } finally {
    s.close()
  }
}

test('set --tag: only the flags with the tag, in one request, before → after', t =>
  with_stub({}, async s => {
    const r = await run(s, ['set', '--tag', 'checkout', '--state', 'on'])
    t.is(r.code, 0, r.stderr)
    t.regex(r.stdout, /new-cart\s+preview\s+→\s+on/)
    t.regex(r.stdout, /new-pay\s+preview\s+→\s+on/)
    t.deepEqual(s.states(), {
      'new-cart': 'on',
      'new-pay': 'on',
      'old-one': 'off',
      other: 'preview'
    })
    t.is(s.writes().length, 1)
    t.deepEqual(s.writes()[0].body, {
      environment: 'production',
      flags: [
        { key: 'new-cart', state: 'on', expected_state: 'preview' },
        { key: 'new-pay', state: 'on', expected_state: 'preview' }
      ]
    })
    const again = await run(s, [
      'set',
      'new-cart',
      '--state',
      'on',
      '--json'
    ])
    t.like(JSON.parse(again.stdout), { result: 'noop', state: 'on' })
    t.is(s.writes().length, 1)
  }))

test('set by keys, --json: before and after of each, how many changed', t =>
  with_stub({}, async s => {
    const r = await run(s, ['set', 'other', 'old-one', '--state=off', '--json'])
    t.deepEqual(JSON.parse(r.stdout), {
      changed: 1,
      state: 'off',
      space: { id: 'space_0', name: 'Shop' },
      flags: [
        { key: 'other', before: 'preview', after: 'off', changed: true },
        { key: 'old-one', before: 'off', after: 'off', changed: false }
      ]
    })
  }))

test('set: an unknown key, an unused tag, and bad usage write nothing', t =>
  with_stub({}, async s => {
    for (const [args, code] of [
      [['new-cart', 'ghost', '--state', 'on'], 'not_found'],
      [['--tag', 'ghost', '--state', 'on'], 'not_found'],
      [['--state', 'on'], 'usage'],
      [['new-cart', '--tag', 'q1', '--state', 'on'], 'usage'],
      [['new-cart'], 'usage']
    ] as [string[], string][]) {
      const r = await run(s, ['set', ...args])
      t.is(r.code, 1, args.join(' '))
      t.is(error_of(r).code, code, args.join(' '))
    }
    const bad = await run(s, ['set', 'new-cart', '--state', 'yes'])
    t.is(bad.code, 1)
    t.deepEqual(s.writes(), [])
  }))

test('set: somebody changed one in between: says what, sets none, no retry', t =>
  with_stub({}, async s => {
    s.hook.before_write = () => (s.flags['new-pay'].state = 'off')
    const r = await run(s, ['set', '--tag', 'checkout', '--state', 'on'])
    t.is(r.code, 1)
    t.is(error_of(r).code, 'state_changed')
    t.regex(error_of(r).message, /new-pay: preview → off/)
    t.is(s.writes().length, 1)
    t.is(s.states()['new-cart'], 'preview')
  }))

test('read-only: no write of flags sends anything; reads go through', t =>
  with_stub({}, async s => {
    for (const args of [
      ['set', '--tag', 'checkout', '--state', 'on'],
      ['create', 'x'],
      ['update', 'old-one', '--clear-tags'],
      ['delete', 'old-one', '--yes'],
      ['spaces', 'create', '--name', 'x'],
      ['preview-users', 'add', 'user_3'],
      ['preview-users', 'remove', 'user_1'],
      ['preview-users', 'update', '--add', 'user_3'],
      ['keys', 'create', '--name', 'x'],
      ['keys', 'revoke', 'api', '--yes']
    ]) {
      const r = await run(s, args, { FAABLE_READONLY: '1' })
      t.is(r.code, 1, args.join(' '))
      t.is(error_of(r).code, 'read_only', args.join(' '))
    }
    t.is(s.requests.length, 0)
    const r = await run(s, ['list', '--read-only', '--json'])
    t.is(JSON.parse(r.stdout).data.length, 4)
  }))

test('list: by tag and state; get: an unknown key is an error', t =>
  with_stub({}, async s => {
    const keys = async (...args: string[]) =>
      JSON.parse((await run(s, ['list', '--json', ...args])).stdout).data.map(
        (f: any) => f.key
      )
    t.deepEqual(await keys('--tag', 'q1'), ['new-pay', 'old-one'])
    t.deepEqual(await keys('--tag', 'q1', '--state', 'off'), ['old-one'])
    t.deepEqual(await keys('--state', 'on'), [])
    const one = await run(s, ['get', 'new-pay'])
    t.regex(one.stdout, /State:\s+preview/)
    t.is(error_of(await run(s, ['get', 'ghost'])).code, 'not_found')
  }))

test('several spaces: --space is asked for, and picks', t =>
  with_stub({ spaces: ['Shop', 'Blog'] }, async s => {
    const r = await run(s, ['set', 'new-cart', '--state', 'on'])
    t.is(error_of(r).code, 'space_required')
    t.deepEqual(s.writes(), [])
    await run(s, ['set', 'new-cart', '--state', 'on', '--space', 'blog'])
    t.is(s.writes()[0].path, `/v1/projects/${P}/spaces/space_1/flags-batch`)
  }))

test('preview users: add and remove keep the others', t =>
  with_stub({}, async s => {
    const add = await run(s, ['preview-users', 'add', 'user_3', '--label', 'B'])
    t.is(add.code, 0, add.stderr)
    t.deepEqual(s.users(), [
      { sub: 'user_1', label: 'Ana' },
      { sub: 'user_2' },
      { sub: 'user_3', label: 'B' }
    ])
    await run(s, ['preview-users', 'rm', 'user_2'])
    await run(s, [
      ...['preview-users', 'update', '--add', 'user_4'],
      ...['--remove', 'user_3']
    ])
    t.deepEqual(
      s.users().map(u => u.sub),
      ['user_1', 'user_4']
    )
    const before = s.writes().length
    const ghost = await run(s, ['preview-users', 'remove', 'ghost'])
    t.is(error_of(ghost).code, 'not_found')
    t.is(s.writes().length, before)
  }))

test('keys: the secret only in the answer of create, never in a listing', t =>
  with_stub({}, async s => {
    for (const args of [['--json'], []]) {
      const l = await run(s, ['keys', 'list', ...args])
      t.is(l.code, 0)
      t.false((l.stdout + l.stderr).includes(SECRET))
      const c = await run(s, ['keys', 'create', '--name', 'x', ...args])
      t.is(c.stdout.split(SECRET).length, 2)
      // stderr is the log.
      t.false(c.stderr.includes(SECRET))
    }
  }))

test('delete and revoke ask first: without --yes nothing is sent', t =>
  with_stub({}, async s => {
    for (const args of [
      ['delete', 'old-one'],
      ['keys', 'revoke', 'api']
    ]) {
      t.is(error_of(await run(s, args)).code, 'confirmation_required')
    }
    const on = await run(s, ['delete', 'new-cart', '--yes'])
    t.is(error_of(on).code, 'flag_not_off')
    t.deepEqual(s.writes(), [])
    await run(s, ['delete', 'old-one', '--yes'])
    await run(s, ['keys', 'revoke', 'api', '--yes'])
    t.deepEqual(
      s.writes().map(w => w.path.replace(/.*space_0/, '')),
      ['/flags/old-one', '/keys/key_1']
    )
  }))

test('create and update: tags repeat, --clear-tags empties them', t =>
  with_stub({}, async s => {
    const c = await run(s, ['create', 'x', '--tag', 'a', '--tag', 'b'])
    t.is(c.code, 0, c.stderr)
    t.deepEqual(s.flags.x, { state: 'off', tags: ['a', 'b'] })
    await run(s, ['update', 'old-one', '--clear-tags'])
    t.deepEqual(s.flags['old-one'].tags, [])
    t.is(error_of(await run(s, ['update', 'old-one'])).code, 'usage')
  }))

test('history: a page with its cursor; a flag that never was is an error', t =>
  with_stub({}, async s => {
    const r = await run(s, ['history', '--limit', '1', '--json'])
    t.like(JSON.parse(r.stdout), { has_more: true, next_cursor: 'chg_2' })
    await run(s, ['history', '--starting-after', 'chg_2', '--limit', '200'])
    t.regex(s.requests.at(-1)!.path, /limit=100&before=chg_2/)
    const never = await run(s, ['history', '--flag', 'never'])
    t.is(error_of(never).code, 'not_found')
  }))

test('a project out of the beta, and an API key, are explained', async t => {
  await with_stub(
    { fail: { status: 403, body: { error: 'not_available' } } },
    async s => {
      const e = error_of(await run(s, ['list']))
      t.is(e.code, 'not_available')
      t.is(e.status, 403)
      t.regex(e.message, /closed beta and this project is not in it/)
    }
  )
  await with_stub({}, async s => {
    const r = await run(s, ['list'], {
      FAABLE_TOKEN: undefined,
      FAABLE_API_KEY: 'k'
    })
    t.is(error_of(r).code, 'apikey_session')
    t.is(s.requests.length, 0)
  })
})
