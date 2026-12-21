import test from 'ava'
import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

// `faable files` end to end, through the real entrypoint, against a stub of
// the files service (FAABLE_FILES_URL). The project is passed as an id, so the
// deploy api is only asked by `connect`; the same stub plays it there.
const exec_file = promisify(execFile)
const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PROJECT = 'project_65a66419863cb24b65b5bd40'
const STORE = {
  id: 'store_0123456789abcdef01234567',
  name: 'uploads',
  public_host: 'uploads-ab12c.files.faable.link',
  quota_bytes: 5e9,
  used_bytes: 1_200_000,
  created_at: '2026-12-01T00:00:00.000Z',
  created_by: 'user_x'
}
const APP = { id: 'app_0123456789abcdef01234567', name: 'api', team: PROJECT }
const OLD_TOKEN = {
  id: 'tok_old',
  kind: 'rw',
  label: 'app api',
  last4: 'aaaa',
  created_at: '2026-12-01T00:00:00.000Z',
  created_by: 'user_x',
  last_used_at: null
}

interface Req {
  method?: string
  path: string
  body: string
  headers: http.IncomingHttpHeaders
}

const start = async (o: { batch_fails?: boolean; app_team?: string } = {}) => {
  const requests: Req[] = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.setEncoding('latin1')
    req.on('data', c => (body += c))
    req.on('end', () => {
      const url = req.url ?? '/'
      requests.push({
        method: req.method,
        path: url,
        body,
        headers: req.headers
      })
      const json = (status: number, data?: unknown) => {
        res.statusCode = status
        res.setHeader('content-type', 'application/json')
        res.end(data === undefined ? undefined : JSON.stringify(data))
      }
      const base = `/v1/projects/${PROJECT}`
      const s = `${base}/stores/${STORE.id}`
      const m = req.method
      // The deploy api, for `connect`.
      if (url === `/app/${APP.id}`)
        return json(200, { ...APP, team: o.app_team ?? APP.team })
      if (url === `/secret/${APP.id}`)
        return json(200, {
          results: [{ name: 'KEEP', value: 'v', related_model: 'app' }]
        })
      if (url.startsWith('/secret/createbatch'))
        return o.batch_fails
          ? json(500, { message: 'boom' })
          : json(200, { secrets: [], redeploy: null })
      // The files service.
      if (url === `${base}/stores` && m === 'GET')
        return json(200, { results: [STORE] })
      if (url === `${base}/stores` && m === 'POST')
        return json(201, { ...STORE, ...JSON.parse(body) })
      if (url === s && m === 'DELETE')
        return json(409, { error: 'store_not_empty' })
      if (url === `${s}/tokens` && m === 'GET')
        return json(200, { results: [OLD_TOKEN] })
      if (url === `${s}/tokens` && m === 'POST')
        return json(201, {
          ...OLD_TOKEN,
          id: 'tok_new',
          ...JSON.parse(body),
          token: 'fft_secretvalue'
        })
      if (url.startsWith(`${s}/tokens/`) && m === 'DELETE') {
        res.statusCode = 204
        return res.end()
      }
      if (url.startsWith(`${s}/objects?`) || url === `${s}/objects`) {
        if (m === 'DELETE')
          return json(200, { deleted: JSON.parse(body).pathnames.slice(0, 1) })
        return json(200, {
          results: [
            {
              pathname: 'renders/a b.png',
              url: null,
              access: 'private',
              size: 2048,
              content_type: 'image/png',
              cache_control: '',
              sha256: 'x',
              uploaded_at: '2026-12-02T00:00:00.000Z'
            }
          ],
          has_more: true,
          cursor: 'next1'
        })
      }
      if (url.startsWith(`${s}/objects/`) && m === 'PUT') {
        const pathname = decodeURIComponent(url.slice(`${s}/objects/`.length))
        return json(201, {
          pathname,
          url:
            req.headers['x-access'] === 'public'
              ? `https://${STORE.public_host}/${pathname}`
              : null,
          access: req.headers['x-access'],
          size: body.length,
          content_type: req.headers['content-type'],
          cache_control: '',
          sha256: 'x',
          uploaded_at: '2026-12-02T00:00:00.000Z'
        })
      }
      if (url.startsWith(`${s}/signed-url/`))
        return json(200, {
          url: 'https://files.faable.com/v1/o/x?sig=1',
          expires_at: '2026-12-02T01:00:00.000Z'
        })
      json(404, { error: 'not_found' })
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  const url = `http://127.0.0.1:${port}`
  return { url, requests, close: () => server.close() }
}

const run = async (args: string[], env: Record<string, string>) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'faable-home-'))
  const base = { ...process.env }
  for (const name of [
    'FAABLE_TOKEN',
    'FAABLE_API_KEY',
    'FAABLE_PROJECT',
    'GITHUB_ACTIONS'
  ])
    delete base[name]
  try {
    const { stdout, stderr } = await exec_file(
      process.execPath,
      [
        '--import',
        'tsx',
        path.join(src, 'index.ts'),
        ...args,
        '--project',
        PROJECT
      ],
      {
        cwd: path.resolve(src, '..'),
        env: {
          ...base,
          HOME: home,
          NO_COLOR: '1',
          FAABLE_NONINTERACTIVE: '1',
          FAABLE_TOKEN: 'stub-token',
          FAABLE_API_URL: 'http://127.0.0.1:9',
          ...env
        }
      }
    )
    return { code: 0, stdout, stderr }
  } catch (error) {
    const f = error as { code?: number; stdout?: string; stderr?: string }
    return { code: f.code ?? 1, stdout: f.stdout ?? '', stderr: f.stderr ?? '' }
  }
}

const error_of = (stderr: string) =>
  JSON.parse(stderr.trim().split('\n').pop() ?? '{}').error

test('stores list --json: the stores, with the user token', async t => {
  const f = await start()
  try {
    const { code, stdout } = await run(['files', 'stores', 'list', '--json'], {
      FAABLE_FILES_URL: f.url
    })
    t.is(code, 0)
    t.deepEqual(JSON.parse(stdout).data, [STORE])
    t.is(f.requests[0].headers.authorization, 'Bearer stub-token')
  } finally {
    f.close()
  }
})

test('put: streamed to the pathname, private, with the type of its extension', async t => {
  const f = await start()
  const dir = mkdtempSync(path.join(os.tmpdir(), 'faable-files-'))
  const file = path.join(dir, 'logo.png')
  writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))
  try {
    const { code, stderr } = await run(
      ['files', 'put', 'uploads', file, 'brand/new logo.png'],
      {
        FAABLE_FILES_URL: f.url
      }
    )
    t.is(code, 0, stderr)
    const put = f.requests.find(r => r.method === 'PUT')!
    t.is(
      put.path,
      `/v1/projects/${PROJECT}/stores/${STORE.id}/objects/brand/new%20logo.png`
    )
    t.is(put.headers['content-type'], 'image/png')
    t.is(put.headers['x-access'], 'private')
    t.is(put.headers['x-add-random-suffix'], '0')
    t.is(put.headers['x-allow-overwrite'], '0')
    t.is(put.headers['content-length'], '7')
    t.is(put.body.length, 7)
    t.regex(stderr, /faable files url uploads brand\/new logo\.png/)
  } finally {
    f.close()
  }
})

test('put --public --random-suffix --overwrite: the flags reach the headers, the URL is printed', async t => {
  const f = await start()
  const dir = mkdtempSync(path.join(os.tmpdir(), 'faable-files-'))
  const file = path.join(dir, 'a.txt')
  writeFileSync(file, 'hello')
  try {
    const { code, stdout } = await run(
      [
        'files',
        'put',
        STORE.id,
        file,
        '--public',
        '--random-suffix',
        '--overwrite'
      ],
      { FAABLE_FILES_URL: f.url }
    )
    t.is(code, 0)
    const put = f.requests.find(r => r.method === 'PUT')!
    t.true(put.path.endsWith('/objects/a.txt'))
    t.is(put.headers['x-access'], 'public')
    t.is(put.headers['x-add-random-suffix'], '1')
    t.is(put.headers['x-allow-overwrite'], '1')
    t.is(put.headers['content-type'], 'text/plain')
    t.is(stdout.trim(), `https://${STORE.public_host}/a.txt`)
  } finally {
    f.close()
  }
})

test('ls: prefix and cursor in the query, the next page hinted', async t => {
  const f = await start()
  try {
    const { code, stdout, stderr } = await run(
      ['files', 'ls', 'uploads', 'renders/', '--cursor', 'c0'],
      {
        FAABLE_FILES_URL: f.url
      }
    )
    t.is(code, 0)
    const list = f.requests.find(r => r.path.includes('/objects'))!
    t.is(
      list.path,
      `/v1/projects/${PROJECT}/stores/${STORE.id}/objects?prefix=renders%2F&cursor=c0`
    )
    t.regex(stdout, /renders\/a b\.png +private +2 KB/)
    t.regex(stderr, /--cursor next1/)
  } finally {
    f.close()
  }
})

test('rm without --yes: refused, nothing deleted', async t => {
  const f = await start()
  try {
    const { code, stderr } = await run(['files', 'rm', 'uploads', 'a.png'], {
      FAABLE_FILES_URL: f.url
    })
    t.not(code, 0)
    t.is(error_of(stderr).code, 'confirmation_required')
    t.false(f.requests.some(r => r.method === 'DELETE'))
  } finally {
    f.close()
  }
})

test('rm --yes: the pathnames in the body, the missing ones said', async t => {
  const f = await start()
  try {
    const { code, stderr } = await run(
      ['files', 'rm', 'uploads', 'a.png', 'b.png', '--yes'],
      {
        FAABLE_FILES_URL: f.url
      }
    )
    t.is(code, 0)
    const del = f.requests.find(r => r.method === 'DELETE')!
    t.deepEqual(JSON.parse(del.body), { pathnames: ['a.png', 'b.png'] })
    t.regex(stderr, /Not there: b\.png/)
  } finally {
    f.close()
  }
})

test('stores delete of a store with files: its own message', async t => {
  const f = await start()
  try {
    const { code, stderr } = await run(
      ['files', 'stores', 'delete', 'uploads', '--yes'],
      {
        FAABLE_FILES_URL: f.url
      }
    )
    t.not(code, 0)
    t.regex(stderr, /Delete its files first/)
  } finally {
    f.close()
  }
})

test('unknown store: not_found, with where to look', async t => {
  const f = await start()
  try {
    const { code, stderr } = await run(['files', 'ls', 'nope'], {
      FAABLE_FILES_URL: f.url
    })
    t.not(code, 0)
    t.is(error_of(stderr).code, 'not_found')
    t.regex(stderr, /faable files stores list/)
  } finally {
    f.close()
  }
})

test('tokens create --kind ro: ro, the label sent, the token on stdout', async t => {
  const f = await start()
  try {
    const { code, stdout, stderr } = await run(
      [
        'files',
        'tokens',
        'create',
        'uploads',
        '--kind',
        'ro',
        '--label',
        'cdn'
      ],
      { FAABLE_FILES_URL: f.url }
    )
    t.is(code, 0)
    const post = f.requests.find(r => r.method === 'POST')!
    t.deepEqual(JSON.parse(post.body), { kind: 'ro', label: 'cdn' })
    t.is(stdout.trim(), 'fft_secretvalue')
    t.regex(stderr, /only time/)
  } finally {
    f.close()
  }
})

test('url: expires-in in the body', async t => {
  const f = await start()
  try {
    const { code, stdout } = await run(
      ['files', 'url', 'uploads', 'a.png', '--expires-in', '60'],
      {
        FAABLE_FILES_URL: f.url
      }
    )
    t.is(code, 0)
    const post = f.requests.find(r => r.method === 'POST')!
    t.true(post.path.endsWith('/signed-url/a.png'))
    t.deepEqual(JSON.parse(post.body), { expires_in: 60 })
    t.is(stdout.trim(), 'https://files.faable.com/v1/o/x?sig=1')
  } finally {
    f.close()
  }
})

test('connect: a rw token in the app secrets, the others kept, the previous one revoked', async t => {
  const f = await start()
  try {
    const { code, stdout, stderr } = await run(
      ['files', 'connect', 'uploads', '--app', APP.id, '--json'],
      { FAABLE_FILES_URL: f.url, FAABLE_API_URL: f.url }
    )
    t.is(code, 0, stderr)
    const create = f.requests.find(
      r => r.method === 'POST' && r.path.endsWith('/tokens')
    )!
    t.deepEqual(JSON.parse(create.body), { kind: 'rw', label: 'app api' })
    const batch = f.requests.find(r =>
      r.path.startsWith('/secret/createbatch')
    )!
    t.deepEqual(JSON.parse(batch.body), {
      context_id: APP.id,
      secrets: [
        { name: 'KEEP', value: 'v' },
        { name: 'FAABLE_FILES_TOKEN', value: 'fft_secretvalue' }
      ]
    })
    const revoke = f.requests.filter(r => r.method === 'DELETE')
    t.deepEqual(
      revoke.map(r => r.path),
      [`/v1/projects/${PROJECT}/stores/${STORE.id}/tokens/tok_old`]
    )
    // The order: the old token goes only once the new one is in the app.
    t.true(f.requests.indexOf(revoke[0]) > f.requests.indexOf(batch))
    t.deepEqual(JSON.parse(stdout).revoked, ['tok_old'])
    t.false(stdout.includes('fft_secretvalue'))
  } finally {
    f.close()
  }
})

test('connect: if the secrets fail, the new token is revoked and the old one kept', async t => {
  const f = await start({ batch_fails: true })
  try {
    const { code } = await run(
      ['files', 'connect', 'uploads', '--app', APP.id],
      {
        FAABLE_FILES_URL: f.url,
        FAABLE_API_URL: f.url
      }
    )
    t.not(code, 0)
    t.deepEqual(
      f.requests.filter(r => r.method === 'DELETE').map(r => r.path),
      [`/v1/projects/${PROJECT}/stores/${STORE.id}/tokens/tok_new`]
    )
  } finally {
    f.close()
  }
})

test('connect: an app of another project gets no token', async t => {
  const f = await start({ app_team: 'project_ffffffffffffffffffffffff' })
  try {
    const { code, stderr } = await run(
      ['files', 'connect', 'uploads', '--app', APP.id],
      {
        FAABLE_FILES_URL: f.url,
        FAABLE_API_URL: f.url
      }
    )
    t.not(code, 0)
    t.regex(stderr, /not in project_65a66419863cb24b65b5bd40/)
    t.false(f.requests.some(r => r.method === 'POST'))
  } finally {
    f.close()
  }
})
