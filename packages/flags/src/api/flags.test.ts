import test from 'ava'
import {
  FlagsApi,
  Space,
  changePreviewUsers,
  flags_error,
  requireFlagsToken,
  resolveSpace,
  selectFlags,
  setFlagsState
} from './flags'

const P = 'project_65a66419863cb24b65b5bd40'
const flag = (key: string, state: 'off' | 'preview' | 'on', tags = ['t']) => ({
  key,
  state,
  tags,
  description: '',
  updated_at: '2026-12-01T00:00:00.000Z',
  updated_by: null
})
const SPACE: Space = {
  id: 'space_1',
  project_id: P,
  name: 'Shop',
  environment: 'production',
  revision: 7,
  flags: [flag('a', 'preview'), flag('b', 'on'), flag('c', 'off', ['other'])],
  preview_users: [{ sub: 'user_1', label: 'Ana' }, { sub: 'user_2' }],
  web: null,
  created_at: '',
  updated_at: ''
}

const recorder = (status: number, body?: unknown) => {
  const calls: { url: string; method: string; headers: any; body: any }[] = []
  const doFetch = (async (url: string, init: any) => {
    calls.push({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body && JSON.parse(init.body)
    })
    return new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
      status
    })
  }) as unknown as typeof fetch
  return { calls, api: new FlagsApi('tok', 'https://fl.test', doFetch) }
}

test('every route: method, path, bearer and the environment in the body', async t => {
  const S = `https://fl.test/v1/projects/${P}/spaces`
  const env = { environment: 'production' }
  const cases: [(a: FlagsApi) => Promise<unknown>, string, string, any][] = [
    [a => a.listSpaces(P), 'GET', S, undefined],
    [a => a.createSpace(P, 'x'), 'POST', S, { name: 'x' }],
    [a => a.getSpace(P, 's'), 'GET', `${S}/s?environment=production`, undefined],
    [
      a => a.setPreviewUsers(P, 's', [{ sub: 'u' }]),
      'PATCH',
      `${S}/s`,
      { ...env, preview_users: [{ sub: 'u' }] }
    ],
    [
      a => a.createFlag(P, 's', { key: 'k' }),
      'POST',
      `${S}/s/flags`,
      { ...env, key: 'k' }
    ],
    [
      a => a.updateFlag(P, 's', 'k', { tags: [] }),
      'PATCH',
      `${S}/s/flags/k`,
      { ...env, tags: [] }
    ],
    [
      a =>
        a.setStates(P, 's', [
          { key: 'k', state: 'on', expected_state: 'preview' }
        ]),
      'PATCH',
      `${S}/s/flags-batch`,
      {
        ...env,
        flags: [{ key: 'k', state: 'on', expected_state: 'preview' }]
      }
    ],
    [a => a.deleteFlag(P, 's', 'k'), 'DELETE', `${S}/s/flags/k`, undefined],
    [
      a => a.listKeys(P, 's'),
      'GET',
      `${S}/s/keys?environment=production`,
      undefined
    ],
    [
      a => a.createKey(P, 's', { name: 'n', kind: 'web' }),
      'POST',
      `${S}/s/keys`,
      { ...env, name: 'n', kind: 'web' }
    ],
    [a => a.revokeKey(P, 's', 'key_1'), 'DELETE', `${S}/s/keys/key_1`, undefined],
    [
      a => a.listChanges(P, 's', { limit: 5, before: 'chg_1', flag: 'k' }),
      'GET',
      `${S}/s/changes?limit=5&before=chg_1&flag=k`,
      undefined
    ]
  ]
  for (const [call, method, url, body] of cases) {
    const { api, calls } = recorder(method === 'DELETE' ? 204 : 200, {
      results: []
    })
    await call(api)
    t.is(calls.length, 1)
    t.is(calls[0].method, method, url)
    t.is(calls[0].url, url)
    t.deepEqual(calls[0].body, body, url)
    t.is(calls[0].headers.authorization, 'Bearer tok')
  }
})

test('errors: said for a person, with the code of the service', t => {
  const beta = flags_error(403, { error: 'not_available' })
  t.is((beta as any).code, 'not_available')
  t.regex(beta.message, /closed beta/)
  t.regex(flags_error(403, { error: 'role_required' }).message, /viewer/)
  t.is(flags_error(409, { error: 'x', message: 'its own' }).message, 'its own')
  t.is(flags_error(401, { error: 'invalid_token' }).code, 'session_expired')
  t.is(flags_error(404, undefined).code, 'not_found')
})

test("a delegated token refused is not «run faable login»: it would not help", async t => {
  const jwt = (claims: object) =>
    `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
  const doFetch = (async () =>
    new Response('{"error":"invalid_token"}', {
      status: 401
    })) as unknown as typeof fetch
  const fails = async (token: string) =>
    (await t.throwsAsync(
      new FlagsApi(token, 'https://fl.test', doFetch).listSpaces(P)
    )) as Error & { code?: string }
  const mcp = await fails(jwt({ sub: 'u', act: { sub: 'mcp' } }))
  t.is(mcp.code, 'connection_not_accepted')
  t.notRegex(mcp.message, /faable login/)
  t.is((await fails(jwt({ sub: 'u' }))).code, 'session_expired')
})

test('a deploy API key is refused before any request, saying why', async t => {
  const e = await t.throwsAsync(
    requireFlagsToken({ FAABLE_API_KEY: 'k' } as typeof process.env)
  )
  t.is((e as any).code, 'apikey_session')
  t.regex(e!.message, /signing in instead of with an API key/)
})

test('the space: the only one, or the one named; several or none is an error', async t => {
  const s = (id: string, name: string) => ({
    id,
    name,
    flags: 0,
    created_at: '',
    updated_at: ''
  })
  const of = (...all: ReturnType<typeof s>[]) => ({
    listSpaces: async () => all
  })
  const a = s('space_a', 'Shop')
  const b = s('space_b', 'Blog')
  t.is((await resolveSpace(of(a), P)).id, 'space_a')
  t.is((await resolveSpace(of(a, b), P, 'blog')).id, 'space_b')
  t.is((await resolveSpace(of(a, b), P, 'space_a')).id, 'space_a')
  const several = await t.throwsAsync(resolveSpace(of(a, b), P))
  t.is((several as any).code, 'space_required')
  t.regex(several!.message, /Shop \(space_a\), Blog \(space_b\)/)
  // A wrong name never falls back to the only one.
  await t.throwsAsync(resolveSpace(of(a), P, 'nope'), { message: /No Flags/ })
  await t.throwsAsync(resolveSpace(of(), P), { message: /no Flags space/ })
})

test('selectFlags: an unknown key or a tag nobody has is an error, all or none', t => {
  t.deepEqual(
    selectFlags(SPACE, { tag: 't' }).map(f => f.key),
    ['a', 'b']
  )
  t.deepEqual(
    selectFlags(SPACE, { keys: ['c', 'c'] }).map(f => f.key),
    ['c']
  )
  t.regex(
    t.throws(() => selectFlags(SPACE, { keys: ['a', 'zz'] }))!.message,
    /No flag "zz" in Shop; nothing was changed/
  )
  t.regex(
    t.throws(() => selectFlags(SPACE, { tag: 'nope' }))!.message,
    /Its tags: other, t\./
  )
})

test('setFlagsState: one request, each held to the state it was read in', async t => {
  const sent: any[] = []
  const api = {
    setStates: async (...a: any[]) => (sent.push(a), SPACE),
    getSpace: async () => SPACE
  }
  const out = await setFlagsState(
    api,
    P,
    SPACE,
    selectFlags(SPACE, { tag: 't' }),
    'on'
  )
  t.deepEqual(sent, [
    [
      P,
      'space_1',
      [
        { key: 'a', state: 'on', expected_state: 'preview' },
        { key: 'b', state: 'on', expected_state: 'on' }
      ]
    ]
  ])
  t.deepEqual(out, [
    { key: 'a', before: 'preview', after: 'on', changed: true },
    { key: 'b', before: 'on', after: 'on', changed: false }
  ])
  // Nothing to change: nothing is sent.
  await setFlagsState(api, P, SPACE, selectFlags(SPACE, { keys: ['b'] }), 'on')
  t.is(sent.length, 1)
})

test('setFlagsState: a conflict says everything that moved and is not retried', async t => {
  let writes = 0
  const api = {
    setStates: async () => {
      writes++
      throw flags_error(409, { error: 'state_changed', message: 'x' })
    },
    getSpace: async () => ({
      ...SPACE,
      flags: [flag('a', 'off')]
    })
  }
  const e = await t.throwsAsync(
    setFlagsState(api, P, SPACE, SPACE.flags.slice(0, 2), 'on')
  )
  t.is(writes, 1)
  t.is((e as any).code, 'state_changed')
  t.regex(e!.message, /a: preview → off, b: on → deleted/)
})

const users_api = (
  revision: number,
  before: string[] = ['user_1', 'user_2']
) => {
  const sent: any[] = []
  return {
    sent,
    setPreviewUsers: async (_p: string, _s: string, users: any[]) => {
      sent.push(users)
      return { ...SPACE, preview_users: users, revision }
    },
    listChanges: async () => ({
      results: [
        {
          id: 'chg',
          at: '',
          actor: 'me',
          action: 'preview_users.changed',
          flag: null,
          before,
          after: [],
          revision
        }
      ],
      next: null
    })
  }
}

test('preview users: the whole list is sent, so the others (and labels) stay', async t => {
  const api = users_api(8)
  const out = await changePreviewUsers(api, P, SPACE, {
    add: [{ sub: 'user_3' }],
    remove: ['user_2']
  })
  t.true(out.changed)
  t.deepEqual(api.sent, [[{ sub: 'user_1', label: 'Ana' }, { sub: 'user_3' }]])
  // The space that was read is left as it was.
  t.is(SPACE.preview_users.length, 2)
})

test('preview users: adding one that is there keeps their label and sends nothing', async t => {
  const api = users_api(8)
  const out = await changePreviewUsers(api, P, SPACE, {
    add: [{ sub: 'user_1' }]
  })
  t.false(out.changed)
  t.deepEqual(api.sent, [])
})

test('preview users: removing one that is not there is an error', async t => {
  const api = users_api(8)
  await t.throwsAsync(
    changePreviewUsers(api, P, SPACE, { remove: ['user_1', 'ghost'] }),
    { message: /ghost; nothing was changed/ }
  )
  t.deepEqual(api.sent, [])
})

test("preview users: another's write in between is told, not silent", async t => {
  const e = await t.throwsAsync(
    changePreviewUsers(users_api(9, ['user_1', 'user_9']), P, SPACE, {
      add: [{ sub: 'user_3' }]
    })
  )
  t.is((e as any).code, 'state_changed')
  t.regex(e!.message, /Dropped: user_9/)
  t.regex(e!.message, /Back in the list: user_2/)
  // A write of something else (a flag) bumps the revision too: no harm done.
  await t.notThrowsAsync(
    changePreviewUsers(users_api(9), P, SPACE, { add: [{ sub: 'user_3' }] })
  )
})
