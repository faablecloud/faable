import test from 'ava'
import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync
} from 'node:fs'
import http from 'node:http'
import { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { CLI_ARGV } from '../test/cli'
import {
  ANA,
  APP,
  BUILD_LOG_LINE,
  CLIENT_NEW,
  CLIENT_OLD,
  NEW_APP,
  ORGANIZATION,
  PROJECT,
  start_api
} from '../test/stub_api'

// The contract a program driving the CLI relies on — the Faable MCP server
// sets FAABLE_NONINTERACTIVE=1 on every call (arch/deploy/mcp-cli-gaps.md):
//
//   - a confirmation without --yes is an error (`confirmation_required`,
//     exit 1), never a "Cancelled." with exit 0 that reads as success, and
//     the destructive call never reaches the API;
//   - failures are JSON on stderr with a stable `code`;
//   - a deploy needs --app, --workdir and --yes spelled out.
//
// Driven through the real entrypoint. The Deploy API is a local stub
// (FAABLE_API_URL) that records every write, and HOME is an empty temp dir so
// no real session is ever read.
const exec_file = promisify(execFile)
const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(src, '..')

const run = async (
  args: string[],
  env: Record<string, string> = {},
  input = ''
) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'faable-home-'))
  // The caller's own session and CI context must not leak into the run.
  const base = { ...process.env }
  for (const name of [
    'FAABLE_TOKEN',
    'FAABLE_API_KEY',
    'FAABLE_PROJECT',
    'FAABLE_NONINTERACTIVE',
    'GITHUB_ACTIONS'
  ]) {
    delete base[name]
  }
  try {
    const running = exec_file(
      process.execPath,
      [...CLI_ARGV, ...args],
      {
        cwd: root,
        env: { ...base, HOME: home, NO_COLOR: '1', ...env }
      }
    )
    running.child.stdin?.end(input)
    const { stdout, stderr } = await running
    return { code: 0, stdout, stderr }
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string }
    return {
      code: failed.code ?? 1,
      stdout: failed.stdout ?? '',
      stderr: failed.stderr ?? ''
    }
  }
}

const error_of = (stderr: string) => {
  const line = stderr.trim().split('\n').pop() ?? ''
  return (JSON.parse(line) as { error: { code?: string; message: string } })
    .error
}

const NONINTERACTIVE = { FAABLE_NONINTERACTIVE: '1' }

test('no session: not_logged_in as JSON, with --json or in non-interactive mode', async t => {
  for (const [args, env] of [
    [['deploy', 'apps', 'list', '--json'], {}],
    [['deploy', 'apps', 'list'], NONINTERACTIVE]
  ] as const) {
    const { code, stdout, stderr } = await run([...args], env)
    t.is(code, 1)
    t.is(stdout, '', 'stdout stays data-only')
    t.is(error_of(stderr).code, 'not_logged_in')
  }
})

test('a bad invocation is a usage error, without the help screen', async t => {
  const { code, stderr } = await run(['deploy', 'nope'], NONINTERACTIVE)
  t.is(code, 1)
  t.is(error_of(stderr).code, 'usage')
  t.notRegex(stderr, /Commands:/)
})

test('deploy secrets rm / domains rm without --yes: refused, nothing deleted', async t => {
  const api = await start_api()
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url
    }
    for (const args of [
      ['deploy', 'secrets', 'rm', 'API_KEY', '--app', APP.id],
      ['deploy', 'domains', 'rm', 'www.example.com', '--app', APP.id]
    ]) {
      const { code, stderr } = await run(args, env)
      t.is(code, 1, args.join(' '))
      t.is(error_of(stderr).code, 'confirmation_required', args.join(' '))
    }
    t.deepEqual(api.writes, [])

    // The same with --yes goes through: the refusal above is the prompt,
    // not a broken stub.
    const { code } = await run(
      ['deploy', 'domains', 'rm', 'www.example.com', '--app', APP.id, '--yes'],
      env
    )
    t.is(code, 0)
    t.deepEqual(api.writes, ['DELETE /domain/domain_1'])
  } finally {
    api.close()
  }
})

test('the reads an agent needs come out as data', async t => {
  const api = await start_api()
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url
    }
    const read = async (args: string[]) => {
      const { code, stdout, stderr } = await run([...args, '--json'], env)
      t.is(code, 0, `${args.join(' ')}: ${stderr}`)
      return JSON.parse(stdout)
    }
    const app = ['--app', APP.id]

    const got = await read(['deploy', 'apps', 'get', ...app])
    t.is(got.id, APP.id)
    t.is(got.latest_deployment.id, 'deployment_1')

    const runtime = await read(['deploy', 'logs', ...app])
    t.is(runtime.object, 'list')
    t.deepEqual(
      runtime.data.map((l: { message: string }) => l.message),
      ['first', 'second']
    )

    t.deepEqual(await read(['deploy', 'logs', '--build', '-n', '1', ...app]), {
      deployment_id: 'deployment_1',
      content: 'three\n',
      truncated: false,
      omitted_lines: 2
    })

    const domain = await read([
      'deploy',
      'domains',
      'check',
      'www.example.com',
      ...app
    ])
    t.is(domain.expected_cname, 'domain_1.faable.link')
  } finally {
    api.close()
  }
})

test('the writes say what they did, and a no-op says so', async t => {
  const api = await start_api()
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url
    }
    const write = async (args: string[], input = '') => {
      const { code, stdout, stderr } = await run(
        [...args, '--json'],
        env,
        input
      )
      t.is(code, 0, `${args.join(' ')}: ${stderr}`)
      return { data: JSON.parse(stdout), stdout }
    }
    const app = ['--app', APP.id]

    t.deepEqual((await write(['deploy', 'trigger', ...app])).data, {
      app_id: APP.id,
      status: 'created',
      commit: 'abc1234def',
      branch: 'main'
    })
    t.is((await write(['deploy', 'redeploy', ...app])).data.id, 'deployment_2')
    // The only deployment is a failed one: nothing in flight to cancel.
    t.is((await write(['deploy', 'cancel', ...app])).data.result, 'noop')

    const added = await write(
      ['deploy', 'domains', 'add', 'www.new.example.com', ...app],
      ''
    )
    t.is(added.data.expected_cname, 'domain_2.faable.link')

    // Values come in on stdin and only names come back out.
    const secret = 'sk_live_never_echoed'
    const set = await write(
      // `-f`, not `--env-file`: node ≥ 22 claims the long one (see set.ts).
      ['deploy', 'secrets', 'set', '-f', '-', ...app],
      `API_KEY=secret\nNEW_KEY=${secret}\n`
    )
    t.deepEqual(set.data, {
      app_id: APP.id,
      added: ['NEW_KEY'],
      updated: [],
      unchanged: ['API_KEY'],
      restarting: true,
      redeploy: null
    })
    t.false(set.stdout.includes(secret))
    t.true(
      api.bodies.some(b => b.includes(secret)),
      'the value did reach the api'
    )
  } finally {
    api.close()
  }
})

test('secrets set on an app whose last deployment crashed: the redeploy, not a restart', async t => {
  const api = await start_api()
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url
    }
    const args = ['deploy', 'secrets', 'set', 'FIX_CRASH=1', '--app', APP.id]

    const json = await run([...args, '--json'], env)
    t.is(json.code, 0, json.stderr)
    const out = JSON.parse(json.stdout)
    t.deepEqual(out.redeploy, {
      status: 'started',
      failed_deployment_id: 'deployment_crashed',
      deployment_id: 'deployment_relaunched'
    })
    t.false(out.restarting)
    t.true(
      api.writes
        .filter(w => w.startsWith('POST /secret/createbatch'))
        .every(w => w.includes('with_redeploy=true'))
    )

    const human = await run(args, env)
    t.is(human.code, 0, human.stderr)
    const said = human.stdout + human.stderr
    t.true(
      said.includes(
        `Redeploying ${APP.name} with the new variables (deployment deployment_relaunched)`
      ),
      said
    )
    t.true(
      said.includes(
        `faable deploy logs --build -d deployment_relaunched -a ${APP.id} --follow`
      ),
      said
    )
    t.false(said.includes('is restarting'), said)
  } finally {
    api.close()
  }
})

test('organization: by name, and the removals need --yes', async t => {
  const api = await start_api()
  const USER = 'user_aaaaaaaaaaaaaaaaaaaaaaaa'
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url
    }
    const created = await run(
      ['organization', 'create', 'Acme SL', '--project', PROJECT, '--json'],
      env
    )
    t.is(created.code, 0, created.stderr)
    t.is(JSON.parse(created.stdout).name, 'Acme SL')
    t.deepEqual(JSON.parse(api.bodies[0]), {
      name: 'Acme SL',
      project_id: PROJECT
    })

    const got = await run(['org', 'get', 'acme-sl', '--json'], env)
    t.is(JSON.parse(got.stdout).id, ORGANIZATION.id)

    t.is((await run(['org', 'projects', 'add', 'Acme SL', PROJECT], env)).code, 0)
    t.is((await run(['org', 'admins', 'add', 'Acme SL', USER], env)).code, 0)

    const before = api.writes.length
    const refused = await run(['org', 'admins', 'rm', 'Acme SL', USER], env)
    t.is(refused.code, 1)
    t.is(error_of(refused.stderr).code, 'confirmation_required')
    t.is(api.writes.length, before, 'nothing reached the api')

    t.is(
      (await run(['org', 'projects', 'rm', 'Acme SL', PROJECT, '--yes'], env)).code,
      0
    )
    t.deepEqual(api.writes.slice(1), [
      `POST /organization/${ORGANIZATION.id}/project`,
      `POST /organization/${ORGANIZATION.id}/admin`,
      `DELETE /organization/${ORGANIZATION.id}/project/${PROJECT}`
    ])

    const writes = api.writes.length
    const unconfirmed = await run(['org', 'delete', 'Acme SL'], env)
    t.is(unconfirmed.code, 1)
    t.is(error_of(unconfirmed.stderr).code, 'confirmation_required')
    t.is(api.writes.length, writes, 'nothing reached the api')
    t.is((await run(['org', 'delete', 'Acme SL', '--yes'], env)).code, 0)
    t.is(api.writes.at(-1), `DELETE /organization/${ORGANIZATION.id}`)

    const missing = await run(['org', 'get', 'Nope'], env)
    t.is(error_of(missing.stderr).code, 'not_found')
  } finally {
    api.close()
  }
})

test('apps create: create, link, first deploy — in that order', async t => {
  const api = await start_api()
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url,
      FAABLE_PROJECT: PROJECT
    }
    const { code, stdout, stderr } = await run(
      [
        'deploy',
        'apps',
        'create',
        '--repo',
        'https://github.com/acme/web.git',
        '--json'
      ],
      env
    )
    t.is(code, 0, stderr)
    const out = JSON.parse(stdout)
    t.is(out.app.repository, 'acme/web')
    t.is(out.first_deploy.deployment_id, 'deployment_first')
    t.deepEqual(api.writes, [
      'POST /app',
      `POST /app/${NEW_APP.id}/link-repository`,
      `POST /app/${NEW_APP.id}/deploy`
    ])
    // Named after the repository when --name is not given.
    t.is(JSON.parse(api.bodies[0]).name, 'web')
  } finally {
    api.close()
  }
})

test('apps create: a failed link takes back the app it just created', async t => {
  const api = await start_api()
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url,
      FAABLE_PROJECT: PROJECT
    }
    const { code, stderr } = await run(
      ['deploy', 'apps', 'create', '--repo', 'acme/taken', '--json'],
      env
    )
    t.is(code, 1)
    // The api's reason, not a generic one: it says what to do.
    t.is(error_of(stderr).code, 'repository_already_linked')
    t.deepEqual(api.writes, [
      'POST /app',
      `POST /app/${NEW_APP.id}/link-repository`,
      `DELETE /app/${NEW_APP.id}`
    ])
  } finally {
    api.close()
  }
})

test('apps set: one call per setting, then the app as it is now', async t => {
  const api = await start_api()
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url
    }
    const { code, stdout, stderr } = await run(
      [
        'deploy',
        'apps',
        'set',
        '--app',
        APP.id,
        '--branch',
        'release',
        '--root-dir',
        '',
        '--mode',
        'push',
        '--json'
      ],
      env
    )
    t.is(code, 0, stderr)
    t.is(JSON.parse(stdout).id, APP.id)
    t.deepEqual(api.writes, [
      `POST /app/${APP.id}/deploy-branch`,
      `POST /app/${APP.id}/root-dir`,
      `POST /app/${APP.id}/deploy-mode`
    ])
    // "" clears the platform override.
    t.deepEqual(JSON.parse(api.bodies[1]), { root_dir: null })
  } finally {
    api.close()
  }
})

test('auth users suspend / reinstate / import / export without --yes: refused before any request', async t => {
  const file = path.join(
    mkdtempSync(path.join(os.tmpdir(), 'faable-import-')),
    'users.ndjson'
  )
  writeFileSync(
    file,
    JSON.stringify({ user_id: 'auth0|1', email: 'a@example.com' }) + '\n'
  )
  for (const args of [
    ['auth', 'users', 'suspend', 'user_abc'],
    ['auth', 'users', 'reinstate', 'user_abc'],
    ['auth', 'users', 'import', file, '--from', 'auth0'],
    ['auth', 'users', 'export', '--include-hashes'],
    ['auth', 'sessions', 'revoke', 'session_1'],
    ['auth', 'users', 'password-setup', 'user_abc']
  ]) {
    const { code, stderr } = await run(args, NONINTERACTIVE)
    t.is(code, 1, args.join(' '))
    t.is(error_of(stderr).code, 'confirmation_required', args.join(' '))
  }
})

test('auth connections create / update: a bad invocation is refused before any request', async t => {
  for (const args of [
    // An email code has no provider to hand a client id to.
    [
      'auth',
      'connections',
      'create',
      '-n',
      'email',
      '-t',
      'passwordless_email',
      '--client-id',
      'abc'
    ],
    ['auth', 'connections', 'create', '-n', 'x', '-t', 'not_a_type'],
    ['auth', 'connections', 'update', 'email'],
    ['auth', 'connections', 'update', 'email', '--name', ' ']
  ]) {
    const { code, stderr } = await run(args, NONINTERACTIVE)
    t.is(code, 1, args.join(' '))
    t.is(error_of(stderr).code, 'usage', args.join(' '))
  }
})

test('a deploy never infers its target or its go-ahead', async t => {
  for (const [args, code] of [
    [['deploy'], 'usage'],
    [
      ['deploy', 'launch', '--app', APP.id, '--workdir', root],
      'confirmation_required'
    ]
  ] as const) {
    const result = await run([...args], NONINTERACTIVE)
    t.is(result.code, 1, args.join(' '))
    t.is(error_of(result.stderr).code, code, args.join(' '))
  }
})

// arch/deploy/cli-mcp-fallos-2026-10-16-plan.md, F1-F3: what the MCP's
// deploy_directory runs. A plain folder (no git), a new app, the outcome as
// JSON — and no app left behind when the deploy can't start.
const folder = (files: Record<string, string>) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'faable-folder-'))
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), body)
  }
  return dir
}

const deploy_create = (name: string, dir: string, url: string) =>
  run(
    ['deploy', '--create', name, '--workdir', dir, '--yes', '--json'],
    {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: url,
      FAABLE_PROJECT: PROJECT
    }
  )

test('deploy --create of a plain folder: the outcome is the only thing on stdout', async t => {
  const api = await start_api()
  try {
    const dir = folder({ 'index.html': '<!doctype html>' })
    const { code, stdout, stderr } = await deploy_create('web', dir, api.url)
    t.is(code, 0, stderr)
    // The build log streamed, but to stderr: one line of it on stdout and
    // the caller could not read a deploy that went fine.
    const out = JSON.parse(stdout)
    t.is(out.outcome, 'live')
    t.is(out.app_id, NEW_APP.id)
    t.true(out.created)
    t.regex(stderr, new RegExp(BUILD_LOG_LINE))
    t.deepEqual(api.writes, ['POST /app', 'POST /upload/missing', 'POST /deployment'])
  } finally {
    api.close()
  }
})

test('deploy --create with the name of an app already there: name_taken, nothing created', async t => {
  const api = await start_api()
  try {
    const dir = folder({ 'index.html': '<!doctype html>' })
    const { code, stderr } = await deploy_create(APP.name, dir, api.url)
    t.is(code, 1)
    const error = error_of(stderr)
    t.is(error.code, 'name_taken')
    t.regex(error.message, new RegExp(APP.id))
    t.deepEqual(api.writes, [])
  } finally {
    api.close()
  }
})

test('deploy --create of a folder with nothing to upload: refused before the app exists', async t => {
  const api = await start_api()
  try {
    const { code } = await deploy_create('web', folder({}), api.url)
    t.is(code, 1)
    t.deepEqual(api.writes, [])
  } finally {
    api.close()
  }
})

test('deploy --create that fails before its first deployment takes the app back', async t => {
  const api = await start_api()
  try {
    const dir = folder({ 'index.html': '<!doctype html>', 'refuse-upload.txt': 'x' })
    const { code } = await deploy_create('web', dir, api.url)
    t.is(code, 1)
    t.deepEqual(api.writes, [
      'POST /app',
      'POST /upload/missing',
      `DELETE /app/${NEW_APP.id}`
    ])
  } finally {
    api.close()
  }
})

// Plan F4 (backlog §366): linking a repository to an app that already exists,
// with nobody to pick it from a list.
test('deploy link --app: links without asking, and says how it deploys now', async t => {
  const api = await start_api()
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url,
      FAABLE_PROJECT: PROJECT
    }
    const link = (...args: string[]) => run(['deploy', 'link', ...args], env)

    // Driven by a program, neither the app nor the repository is guessed.
    t.is(error_of((await link('--json')).stderr).code, 'app_required')
    t.is(error_of((await link('--app', NEW_APP.id)).stderr).code, 'usage')
    t.deepEqual(api.writes, [])

    const { code, stdout, stderr } = await link(
      '--app',
      NEW_APP.id,
      '--repo',
      'https://github.com/acme/web.git',
      '--json'
    )
    t.is(code, 0, stderr)
    t.deepEqual(JSON.parse(stdout), {
      app_id: NEW_APP.id,
      app_name: NEW_APP.name,
      repository: 'acme/web',
      branch: 'main',
      deploy_trigger: 'webhook'
    })
    t.deepEqual(api.writes, [`POST /app/${NEW_APP.id}/link-repository`])
    t.is(JSON.parse(api.bodies[0]).repository, 'acme/web')

    // The api's reason comes through as the code.
    const taken = await link('--app', NEW_APP.id, '--repo', 'acme/taken', '--json')
    t.is(taken.code, 1)
    t.is(error_of(taken.stderr).code, 'repository_already_linked')
  } finally {
    api.close()
  }
})

// Plan F5: deleting an app without the dashboard — always named, always confirmed.
test('deploy apps rm: needs the app and the go-ahead, then deletes it', async t => {
  const api = await start_api()
  try {
    const env = {
      ...NONINTERACTIVE,
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url
    }
    const rm = (...args: string[]) => run(['deploy', 'apps', 'rm', ...args], env)

    t.is(error_of((await rm('--json')).stderr).code, 'app_required')
    t.is(
      error_of((await rm('--app', APP.id, '--json')).stderr).code,
      'confirmation_required'
    )
    t.deepEqual(api.writes, [])

    const { code, stdout, stderr } = await rm('--app', APP.id, '--yes', '--json')
    t.is(code, 0, stderr)
    t.deepEqual(JSON.parse(stdout), { deleted: true, id: APP.id, name: APP.name })
    t.deepEqual(api.writes, [`DELETE /app/${APP.id}`])
  } finally {
    api.close()
  }
})

test('every confirmation goes through lib/interactive', t => {
  // A raw `prompts` toggle in a command would bring back the silent
  // "Cancelled." exit 0. Only the flows that ARE interactive keep their own.
  const allowed = new Set([
    'src/commands/login/index.ts',
    'packages/deploy/src/commands/link/index.ts',
    'src/commands/project/picker.ts'
  ])
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap(name => {
      const p = path.join(dir, name)
      return statSync(p).isDirectory() ? walk(p) : [p]
    })
  // The core's commands and every product's (packages/<product>/src).
  const packages = path.join(root, 'packages')
  const trees = [
    path.join(src, 'commands'),
    ...readdirSync(packages)
      .map(p => path.join(packages, p, 'src', 'commands'))
      .filter(d => existsSync(d))
  ]
  const sources = trees
    .flatMap(walk)
    .filter(p => p.endsWith('.ts') && !p.endsWith('.test.ts'))
  // Walking the wrong place would pass with nothing to look at.
  t.true(sources.some(p => p.endsWith('deploy/launch.ts')))
  t.true(sources.some(p => p.endsWith('login/index.ts')))
  const offenders = sources
    .filter(p => /from 'prompts'|from "prompts"/.test(readFileSync(p, 'utf8')))
    .map(p => path.relative(root, p))
    .filter(p => !allowed.has(p))
  t.deepEqual(offenders, [])
})

test('a 401 with an API key says the key is bad, not "run faable login"', async t => {
  const server = http.createServer((_req, res) => {
    res.statusCode = 401
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ message: 'Unauthorized' }))
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const by_key = await run(['deploy', 'apps', 'list', '--json'], {
      FAABLE_API_KEY: 'faable_revoked0000',
      FAABLE_API_URL: url
    })
    t.is(error_of(by_key.stderr).code, 'apikey_invalid')
    t.notRegex(error_of(by_key.stderr).message, /faable login/)

    const by_session = await run(['deploy', 'apps', 'list', '--json'], {
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: url
    })
    t.is(error_of(by_session.stderr).code, 'session_expired')
  } finally {
    server.close()
  }
})

// `faable auth` by email, against the stub playing both the Deploy API and
// the tenant's management API.
const auth_env = (url: string) => ({
  ...NONINTERACTIVE,
  FAABLE_TOKEN: 'stub',
  FAABLE_API_URL: url,
  FAABLE_AUTH_URL: url,
  FAABLE_AUTH_ACCOUNT: 'account_test'
})
// The tenant-token mint is a write to the Deploy API too; only the
// management writes matter here.
const auth_writes = (writes: string[]) =>
  writes.filter(w => !w.includes('/auth-accounts/'))

test('auth users suspend <email>: resolves the one user and suspends exactly them', async t => {
  const api = await start_api()
  try {
    const { code, stdout, stderr } = await run(
      ['auth', 'users', 'suspend', 'ANA@example.com', '-r', 'chargeback', '--yes', '--json'],
      auth_env(api.url)
    )
    t.is(code, 0, stderr)
    t.deepEqual(JSON.parse(stdout), [{ id: ANA.id, suspended: true }])
    t.deepEqual(auth_writes(api.writes), [`POST /user/${ANA.id}`])
    t.like(JSON.parse(api.bodies[api.bodies.length - 1]), {
      suspended: true,
      suspended_reason: 'chargeback'
    })
  } finally {
    api.close()
  }
})

test('auth users suspend <unknown email>: not_found, and nothing is written', async t => {
  const api = await start_api()
  try {
    const { code, stderr } = await run(
      ['auth', 'users', 'suspend', 'nobody@example.com', '--yes', '--json'],
      auth_env(api.url)
    )
    t.is(code, 1)
    t.is(error_of(stderr).code, 'not_found')
    t.deepEqual(auth_writes(api.writes), [])
  } finally {
    api.close()
  }
})

test('auth users list --count: the server total, and the filters reach the query', async t => {
  const api = await start_api()
  try {
    const { code, stdout, stderr } = await run(
      ['auth', 'users', 'list', '--count', '--last-login-since', '2026-10-04', '--json'],
      auth_env(api.url)
    )
    t.is(code, 0, stderr)
    t.deepEqual(JSON.parse(stdout), {
      total: 3,
      query: 'last_login_since:2026-10-04'
    })
  } finally {
    api.close()
  }
})

test('auth sessions revoke --user <email>: every active session of that user', async t => {
  const api = await start_api()
  try {
    const { code, stderr } = await run(
      ['auth', 'sessions', 'revoke', '--user', ANA.email, '--yes', '--json'],
      auth_env(api.url)
    )
    t.is(code, 0, stderr)
    t.deepEqual(auth_writes(api.writes), ['POST /session/session_1/revoke'])
    const sessions = api.requests.find(r => r.path === '/session')
    t.truthy(sessions)
  } finally {
    api.close()
  }
})

test('apps create --wait: create, link, deploy, then the URL once live', async t => {
  const api = await start_api()
  try {
    const { code, stdout, stderr } = await run(
      ['deploy', 'apps', 'create', '--repo', 'acme/web', '--wait', '--timeout', '30', '--json'],
      { ...NONINTERACTIVE, FAABLE_TOKEN: 'stub', FAABLE_API_URL: api.url, FAABLE_PROJECT: PROJECT }
    )
    t.is(code, 0, stderr)
    t.like(JSON.parse(stdout).result, {
      deployment_id: 'deployment_first',
      phase: 'READY',
      ok: true,
      url: 'https://web.app.faable.com'
    })
  } finally {
    api.close()
  }
})

// A tiny api for the §374 cases: JSON by path, and every request recorded.
const tiny_api = async (
  route: (path: string, project?: string) => [number, unknown]
) => {
  const seen: { path: string; project?: string; query: string }[] = []
  const server = http.createServer((req, res) => {
    const [p, query = ''] = (req.url ?? '/').split('?')
    const project = req.headers['x-faable-project'] as string | undefined
    seen.push({ path: p, project, query })
    const [status, body] = route(p, project)
    res.statusCode = status
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(body))
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url, seen, close: () => server.close() }
}

test('apps list without a project falls back to the only one, not to "run faable login" (§374)', async t => {
  const ONLY = 'project_6ad49e5be0e441d2c75e8520'
  const api = await tiny_api((p, project) => {
    if (p === '/app' && !project) {
      return [
        401,
        {
          error_code: 'team_or_scope_required',
          code: 'team_or_scope_required',
          message: 'Cannot query apps without a team or app:list scope'
        }
      ]
    }
    if (p === '/app') return [200, { results: [APP], next: null }]
    if (p === '/project') {
      return [200, { results: [{ id: ONLY, name: 'Demo' }], next: null }]
    }
    return [404, { message: 'not found' }]
  })
  try {
    const out = await run(['deploy', 'apps', 'list', '--json'], {
      FAABLE_TOKEN: 'stub',
      FAABLE_API_URL: api.url
    })
    t.is(out.code, 0, out.stderr)
    t.is(JSON.parse(out.stdout).data[0].id, APP.id)
    t.is(api.seen.filter(r => r.path === '/app').pop()?.project, ONLY)
  } finally {
    api.close()
  }
})

test('build logs skip a cancelled redeploy that never built (§374)', async t => {
  const api = await tiny_api(p => {
    if (p === `/app/${APP.id}`) return [200, APP]
    if (p === '/deployment') {
      return [
        200,
        {
          results: [
            { id: 'deployment_cancelled', status: { phase: 'CANCELED' } },
            { id: 'deployment_1', status: { phase: 'BUILD_ERROR' } }
          ],
          next: null
        }
      ]
    }
    if (p === '/deployment/deployment_1') {
      return [200, { id: 'deployment_1', status: { phase: 'BUILD_ERROR' } }]
    }
    if (p === '/deployment/deployment_1/logs') {
      return [200, { content: 'boom\n', truncated: false }]
    }
    return [404, { message: 'not found' }]
  })
  try {
    const out = await run(
      ['deploy', 'logs', '--build', '--app', APP.id, '--json'],
      { FAABLE_TOKEN: 'stub', FAABLE_API_URL: api.url }
    )
    t.is(out.code, 0, out.stderr)
    t.is(JSON.parse(out.stdout).deployment_id, 'deployment_1')
  } finally {
    api.close()
  }
})

// A deployment id says whose it is: `inspect`, `logs --build -d`, `redeploy`
// and `cancel` take the app from the deployment when there is no --app,
// instead of app_required (§555 F0: agents paid a round trip for it). No
// faable.json link here and no --app: the only way to the app is the
// deployment itself.
const OWN_DEPLOYMENT = (p: string): [number, unknown] => {
  if (p === `/app/${APP.id}`) return [200, APP]
  if (p === '/deployment/deployment_1') {
    return [
      200,
      { id: 'deployment_1', app_id: APP.id, status: { phase: 'BUILD_ERROR' } }
    ]
  }
  if (p === '/deployment/deployment_1/logs') {
    return [200, { content: 'boom\n', truncated: false }]
  }
  if (p === '/deployment/deployment_1/redeploy') {
    return [200, { id: 'deployment_2', redeploy_of: 'deployment_1' }]
  }
  if (p === '/deployment/deployment_1/cancel') {
    return [200, { id: 'deployment_1', status: { phase: 'CANCELED' } }]
  }
  return [404, { message: 'not found' }]
}

for (const [args, check] of [
  [['deploy', 'inspect', 'deployment_1'], (o: any) => o.id === 'deployment_1'],
  [
    ['deploy', 'logs', '--build', '-d', 'deployment_1'],
    (o: any) => o.deployment_id === 'deployment_1' && o.content === 'boom\n'
  ],
  [['deploy', 'redeploy', 'deployment_1'], (o: any) => o.id === 'deployment_2'],
  [['deploy', 'cancel', 'deployment_1'], (o: any) => o.id === 'deployment_1']
] as const) {
  test(`faable ${args.join(' ')} without --app: the app is the deployment's`, async t => {
    const api = await tiny_api(OWN_DEPLOYMENT)
    try {
      const out = await run([...args, '--json'], {
        ...NONINTERACTIVE,
        FAABLE_TOKEN: 'stub',
        FAABLE_API_URL: api.url
      })
      t.is(out.code, 0, out.stderr)
      t.true(check(JSON.parse(out.stdout)), out.stdout)
      t.true(api.seen.some(r => r.path === `/app/${APP.id}`))
    } finally {
      api.close()
    }
  })
}

test('inspect with an --app the deployment is not of: refused, not rendered against it', async t => {
  const api = await tiny_api(p =>
    p === '/app/app_other'
      ? [200, { ...APP, id: 'app_other', name: 'other' }]
      : OWN_DEPLOYMENT(p)
  )
  try {
    const out = await run(
      ['deploy', 'inspect', 'deployment_1', '--app', 'app_other', '--json'],
      { ...NONINTERACTIVE, FAABLE_TOKEN: 'stub', FAABLE_API_URL: api.url }
    )
    t.is(out.code, 1)
    t.regex(error_of(out.stderr).message, /belongs to another app/)
  } finally {
    api.close()
  }
})

// `apps list --latest`: each app with its newest deployment in one call
// (api `?expand=latest_deployment`, §555 F0) — a failed build behind a live
// older version shows as such; without the flag the api is asked for nothing
// more.
test('apps list --latest asks for latest_deployment and shows the failed one', async t => {
  const FAILED = { id: 'deployment_9', status: { phase: 'BUILD_ERROR' } }
  const api = await tiny_api((p, _project) => {
    if (p === '/app') {
      return [
        200,
        {
          results: [
            {
              ...APP,
              status: { phase: 'READY', deployment: 'deployment_1' },
              latest_deployment: FAILED
            }
          ],
          next: null
        }
      ]
    }
    return [404, { message: 'not found' }]
  })
  try {
    const env = { FAABLE_TOKEN: 'stub', FAABLE_API_URL: api.url }
    const json = await run(['deploy', 'apps', 'list', '--latest', '--json'], env)
    t.is(json.code, 0, json.stderr)
    t.deepEqual(JSON.parse(json.stdout).data[0].latest_deployment, FAILED)
    t.regex(api.seen.at(-1)!.query, /(^|&)expand=latest_deployment(&|$)/)

    const text = await run(['deploy', 'apps', 'list', '--latest'], env)
    t.regex(text.stdout, /last deploy: BUILD_ERROR \(deployment_9\)/)

    await run(['deploy', 'apps', 'list', '--json'], env)
    t.notRegex(api.seen.at(-1)!.query, /expand/)
  } finally {
    api.close()
  }
})

// Signup protection (auth SignupProtection): one field on the client.
const last_body = (api: { bodies: string[] }) =>
  JSON.parse(api.bodies[api.bodies.length - 1])

test('auth clients create --signup-protection: the mode goes in the create body', async t => {
  const api = await start_api()
  try {
    const out = await run(
      ['auth', 'clients', 'create', '-n', 'my-app', '--signup-protection', 'always'],
      auth_env(api.url)
    )
    t.is(out.code, 0, out.stderr)
    t.deepEqual(auth_writes(api.writes), ['POST /client'])
    t.deepEqual(last_body(api), { name: 'my-app', signup_protection: 'always' })
    t.regex(out.stdout + out.stderr, /Signup protection: always/)
  } finally {
    api.close()
  }
})

test('auth clients create without the option: nothing sent, the server default shown', async t => {
  const api = await start_api()
  try {
    const out = await run(
      ['auth', 'clients', 'create', '-n', 'my-app'],
      auth_env(api.url)
    )
    t.is(out.code, 0, out.stderr)
    t.false('signup_protection' in last_body(api))
    t.regex(out.stdout + out.stderr, /Signup protection: on_risk/)
  } finally {
    api.close()
  }
})

test('auth clients update --manual-challenge: a patch with only the field', async t => {
  const api = await start_api()
  try {
    const out = await run(
      ['auth', 'clients', 'update', CLIENT_OLD.id, '--manual-challenge', 'high_band', '--json'],
      auth_env(api.url)
    )
    t.is(out.code, 0, out.stderr)
    t.deepEqual(auth_writes(api.writes), [`POST /client/${CLIENT_OLD.id}`])
    t.deepEqual(last_body(api), { signup_manual_challenge: 'high_band' })
  } finally {
    api.close()
  }
})

test('auth clients update --manual-challenge: only off or high_band, and nothing is sent', async t => {
  const api = await start_api()
  try {
    const out = await run(
      ['auth', 'clients', 'update', CLIENT_OLD.id, '--manual-challenge', 'always'],
      auth_env(api.url)
    )
    t.not(out.code, 0)
    t.deepEqual(auth_writes(api.writes), [])
  } finally {
    api.close()
  }
})

test('auth clients update --signup-protection: a patch with only the mode', async t => {
  const api = await start_api()
  try {
    const out = await run(
      ['auth', 'clients', 'update', CLIENT_OLD.id, '--signup-protection', 'on_risk', '--json'],
      auth_env(api.url)
    )
    t.is(out.code, 0, out.stderr)
    t.deepEqual(auth_writes(api.writes), [`POST /client/${CLIENT_OLD.id}`])
    t.deepEqual(last_body(api), { signup_protection: 'on_risk' })
    t.is(JSON.parse(out.stdout).signup_protection, 'on_risk')
  } finally {
    api.close()
  }
})

test('auth clients update --signup-protection with a bad mode: usage error, nothing written', async t => {
  const api = await start_api()
  try {
    const out = await run(
      ['auth', 'clients', 'update', CLIENT_OLD.id, '--signup-protection', 'strict'],
      auth_env(api.url)
    )
    t.is(out.code, 1)
    t.is(error_of(out.stderr).code, 'usage')
    t.deepEqual(auth_writes(api.writes), [])
  } finally {
    api.close()
  }
})

test('auth clients get / list: an old client without the field reads off', async t => {
  const api = await start_api()
  try {
    const get = await run(['auth', 'clients', 'get', CLIENT_OLD.id], auth_env(api.url))
    t.is(get.code, 0, get.stderr)
    t.regex(get.stdout + get.stderr, /Signup protection: off/)

    const get_json = await run(
      ['auth', 'clients', 'get', CLIENT_NEW.id, '--json'],
      auth_env(api.url)
    )
    t.is(JSON.parse(get_json.stdout).signup_protection, 'on_risk')

    const list = await run(['auth', 'clients', 'list'], auth_env(api.url))
    t.is(list.code, 0, list.stderr)
    t.regex(list.stdout, /SIGNUP_PROTECTION/)
    t.regex(list.stdout, /oldclientid\s.*\boff\b/)
    t.regex(list.stdout, /newclientid\s.*\bon_risk\b/)

    const list_json = await run(['auth', 'clients', 'list', '--json'], auth_env(api.url))
    const rows = JSON.parse(list_json.stdout).data
    t.is(rows.find((c: any) => c.id === CLIENT_NEW.id).signup_protection, 'on_risk')
  } finally {
    api.close()
  }
})
