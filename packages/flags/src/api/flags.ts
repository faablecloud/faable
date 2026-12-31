import {
  CLI_CLIENT,
  CliError,
  refuse_api_key,
  requireSessionToken
} from '@faable/cli-kit'

// Faable Flags' management API (the `flags` service, src/server.ts there). It
// is not part of api.faable.com: like Challenge, it takes the user's own
// Faable token and asks the api whether they belong to the project, so the
// `faable login` session — or FAABLE_TOKEN, the hosted MCP's delegated token —
// works, and a deploy API key does not.
//
// FAABLE_FLAGS_URL points it at another instance.
export const FLAGS_URL = (
  process.env.FAABLE_FLAGS_URL || 'https://flags.faable.com'
).replace(/\/$/, '')

/** The only environment there is; every request names it. */
export const ENVIRONMENT = 'production'

/** off: nobody. preview: the space's preview users. on: everybody. */
export const FLAG_STATES = ['off', 'preview', 'on'] as const
export type FlagState = (typeof FLAG_STATES)[number]

export interface Flag {
  key: string
  description: string
  tags: string[]
  state: FlagState
  updated_at: string
  updated_by: string | null
}

export interface PreviewUser {
  sub: string
  label?: string
}

export interface SpaceSummary {
  id: string
  name: string
  flags: number
  created_at: string
  updated_at: string
}

export interface Space {
  id: string
  project_id: string
  name: string
  environment: string
  revision: number
  flags: Flag[]
  preview_users: PreviewUser[]
  web: unknown
  created_at: string
  updated_at: string
}

export interface FlagsKey {
  id: string
  name: string
  kind: 'server' | 'web'
  environment: string
  last4: string | null
  public_key: string | null
  created_at: string
  created_by: string
  last_used_at: string | null
}

export interface FlagChange {
  id: string
  at: string
  actor: string
  action: string
  flag: string | null
  before: unknown
  after: unknown
  revision: number
  [k: string]: unknown
}

export interface StateChange {
  key: string
  state: FlagState
  expected_state: FlagState
}

// The service's error codes, said for a person. A code the service sends with
// its own `message` (state_changed, flag_not_off, too_many_keys…) keeps it.
const MESSAGES: Record<string, string> = {
  invalid_token:
    'Faable Flags did not accept the session. Run `faable login` to sign in again.',
  not_available:
    'Faable Flags is in closed beta and this project is not in it, so its flags cannot be managed. You are a member of the project: this is not a permission of yours. Ask support@faable.com to add the project, or pick another with --project.',
  project_not_found:
    'No such project, or you are not a member of it. See yours with: faable project list',
  not_a_member:
    'You can see this project but you are not a member of it: only its members manage its flags.',
  role_required:
    'Your role in this project is viewer: changing flags, and seeing the keys, needs member or owner.',
  permission_required:
    'This connection was not allowed to do that in Faable Flags: reading needs deploy:read and changing needs deploy:write, both granted on the consent screen. Nothing can be deleted through it.',
  space_not_found:
    'No such Flags space in this project. See them with: faable flags spaces list',
  flag_not_found:
    'No such flag in this space. See them with: faable flags list',
  flag_exists: 'That flag already exists in this space.',
  key_not_found:
    'No such key in this space, or it was already revoked. See them with: faable flags keys list',
  api_unavailable:
    'Faable Flags could not check your project membership right now. Retry in a minute.',
  unavailable: 'Faable Flags is not available right now. Retry in a minute.'
}

/** A token somebody else acts with (RFC 8693 `act`): the hosted MCP's. */
const is_delegated = (token: string) => {
  try {
    return !!JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString()
    ).act
  } catch {
    return false
  }
}

export const flags_error = (
  status: number,
  body: { error?: string; message?: string } | undefined,
  { delegated = false } = {}
) => {
  const code = body?.error
  const refused = code === 'invalid_token' && delegated
  const message = refused
    ? // Signing in again would give the same kind of token.
      'Faable Flags does not accept this MCP connection. Reconnect it once; if it still fails, use the local server, which acts with your own session: npx -y @faable/faable mcp'
    : body?.message ||
      (code && MESSAGES[code]) ||
      `Faable Flags answered ${status}${code ? ` (${code})` : ''}`
  const e = new Error(message) as Error & { status: number; code?: string }
  e.status = status
  e.code = refused
    ? 'connection_not_accepted'
    : code === 'invalid_token'
      ? 'session_expired'
      : (code ??
        (status === 404
          ? 'not_found'
          : status === 403
            ? 'forbidden'
            : undefined))
  return e
}

// The token Flags takes: a person's. A deploy API key stands for a project,
// and every change to a flag is recorded with who made it.
export const requireFlagsToken = async (env = process.env): Promise<string> => {
  refuse_api_key(
    env,
    'Faable Flags takes a Faable login, not a deploy API key: each change is recorded with the person who made it. Run `faable login` (or, on mcp.faable.com, connect by signing in instead of with an API key).'
  )
  return requireSessionToken()
}

const seg = encodeURIComponent

export class FlagsApi {
  constructor(
    private token: string,
    private base = FLAGS_URL,
    private doFetch: typeof fetch = fetch
  ) {}

  private async request<T>(
    method: string,
    path: string,
    body?: unknown
  ): Promise<T> {
    let res: Response
    try {
      res = await this.doFetch(`${this.base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          'x-faable-client': CLI_CLIENT,
          ...(body === undefined ? {} : { 'content-type': 'application/json' })
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000)
      })
    } catch (e) {
      throw new Error(
        `Could not reach Faable Flags (${this.base}): ${(e as Error).message}`,
        { cause: e }
      )
    }
    if (res.status === 204) return undefined as T
    const data = (await res.json().catch(() => undefined)) as any
    if (!res.ok)
      throw flags_error(res.status, data, {
        delegated: is_delegated(this.token)
      })
    return data as T
  }

  private path = (project: string, space?: string, rest = '') =>
    `/v1/projects/${seg(project)}/spaces` +
    (space ? `/${seg(space)}${rest}` : '')

  async listSpaces(project: string): Promise<SpaceSummary[]> {
    const { results } = await this.request<{ results: SpaceSummary[] }>(
      'GET',
      this.path(project)
    )
    return results
  }

  createSpace(project: string, name: string) {
    return this.request<Space>('POST', this.path(project), { name })
  }

  getSpace(project: string, space: string) {
    return this.request<Space>(
      'GET',
      this.path(project, space, `?environment=${ENVIRONMENT}`)
    )
  }

  /** The whole list: the service replaces the one it has. */
  setPreviewUsers(project: string, space: string, users: PreviewUser[]) {
    return this.request<Space>('PATCH', this.path(project, space), {
      environment: ENVIRONMENT,
      preview_users: users
    })
  }

  createFlag(
    project: string,
    space: string,
    input: { key: string; description?: string; tags?: string[] }
  ) {
    return this.request<Flag>('POST', this.path(project, space, '/flags'), {
      environment: ENVIRONMENT,
      ...input
    })
  }

  updateFlag(
    project: string,
    space: string,
    key: string,
    patch: { description?: string; tags?: string[] }
  ) {
    return this.request<Flag>(
      'PATCH',
      this.path(project, space, `/flags/${seg(key)}`),
      { environment: ENVIRONMENT, ...patch }
    )
  }

  /** All or none, each only if it is still in its `expected_state`. */
  setStates(project: string, space: string, flags: StateChange[]) {
    return this.request<Space>(
      'PATCH',
      this.path(project, space, '/flags-batch'),
      { environment: ENVIRONMENT, flags }
    )
  }

  async deleteFlag(project: string, space: string, key: string): Promise<void> {
    await this.request<void>(
      'DELETE',
      this.path(project, space, `/flags/${seg(key)}`)
    )
  }

  async listKeys(project: string, space: string): Promise<FlagsKey[]> {
    const { results } = await this.request<{ results: FlagsKey[] }>(
      'GET',
      this.path(project, space, `/keys?environment=${ENVIRONMENT}`)
    )
    return results
  }

  /** The only answer that carries a server key's secret, once. */
  createKey(
    project: string,
    space: string,
    input: { name: string; kind: FlagsKey['kind'] }
  ) {
    return this.request<FlagsKey & { secret?: string }>(
      'POST',
      this.path(project, space, '/keys'),
      { environment: ENVIRONMENT, ...input }
    )
  }

  async revokeKey(project: string, space: string, id: string): Promise<void> {
    await this.request<void>(
      'DELETE',
      this.path(project, space, `/keys/${seg(id)}`)
    )
  }

  listChanges(
    project: string,
    space: string,
    q: { limit: number; before?: string; flag?: string }
  ) {
    const query = new URLSearchParams({ limit: String(q.limit) })
    if (q.before) query.set('before', q.before)
    if (q.flag) query.set('flag', q.flag)
    return this.request<{ results: FlagChange[]; next: string | null }>(
      'GET',
      this.path(project, space, `/changes?${query}`)
    )
  }
}

/** One of a list by its id or its name (exactly one must match). */
export const pick = <T extends { id: string; name: string }>(
  all: T[],
  ref: string,
  what: { one: string; list: string }
): T => {
  const byId = all.find(x => x.id === ref)
  if (byId) return byId
  const matches = all.filter(x => x.name.toLowerCase() === ref.toLowerCase())
  if (matches.length === 1) return matches[0]
  throw new CliError(
    'not_found',
    matches.length === 0
      ? `No ${what.one} "${ref}". ${all.length ? `There are: ${all.map(x => `${x.name} (${x.id})`).join(', ')}.` : `See them with: ${what.list}`}`
      : `Several are named "${ref}": ${matches.map(x => x.id).join(', ')}. Use the id.`
  )
}

/** The space a command is about: `ref`, or the project's only one. */
export const resolveSpace = async (
  api: Pick<FlagsApi, 'listSpaces'>,
  project: string,
  ref?: string
): Promise<SpaceSummary> => {
  const spaces = await api.listSpaces(project)
  if (ref)
    return pick(spaces, ref, {
      one: 'Flags space',
      list: 'faable flags spaces list'
    })
  if (spaces.length === 1) return spaces[0]
  if (spaces.length === 0)
    throw new CliError(
      'not_found',
      'This project has no Flags space. Create one with: faable flags spaces create --name <name>'
    )
  throw new CliError(
    'space_required',
    `This project has ${spaces.length} Flags spaces: ${spaces.map(s => `${s.name} (${s.id})`).join(', ')}. Say which with --space <id or name>.`
  )
}

/** The flags named by `keys` or by `tag`; one missing, or none, is an error. */
export const selectFlags = (
  space: Space,
  by: { keys?: string[]; tag?: string }
): Flag[] => {
  if (by.tag !== undefined) {
    const tagged = space.flags.filter(f => f.tags.includes(by.tag!))
    if (tagged.length) return tagged
    const tags = [...new Set(space.flags.flatMap(f => f.tags))].sort()
    throw new CliError(
      'not_found',
      `No flag of ${space.name} has the tag "${by.tag}"; nothing was changed. ${tags.length ? `Its tags: ${tags.join(', ')}.` : 'None of its flags has tags.'}`
    )
  }
  const keys = [...new Set(by.keys ?? [])]
  const missing = keys.filter(k => !space.flags.some(f => f.key === k))
  if (missing.length)
    throw new CliError(
      'not_found',
      `No flag ${missing.map(k => `"${k}"`).join(', ')} in ${space.name}; nothing was changed. See them with: faable flags list`
    )
  return keys.map(k => space.flags.find(f => f.key === k)!)
}

export interface StateResult {
  key: string
  before: FlagState
  after: FlagState
  changed: boolean
}

/**
 * Every flag of `flags` to `state`, in one request that holds each of them to
 * the state it was read in. On a conflict nothing changes; the space is read
 * again only to say what did, never to try once more.
 */
export const setFlagsState = async (
  api: Pick<FlagsApi, 'setStates' | 'getSpace'>,
  project: string,
  space: Space,
  flags: Flag[],
  state: FlagState
): Promise<StateResult[]> => {
  const results = flags.map(f => ({
    key: f.key,
    before: f.state,
    after: state,
    changed: f.state !== state
  }))
  if (!results.some(r => r.changed)) return results
  try {
    await api.setStates(
      project,
      space.id,
      flags.map(f => ({ key: f.key, state, expected_state: f.state }))
    )
  } catch (e) {
    const err = e as Error & { code?: string; status?: number }
    if (err.code !== 'state_changed' && err.code !== 'flag_not_found') throw e
    const now = await api.getSpace(project, space.id).catch(() => undefined)
    const moved = flags.flatMap(f => {
      const s = now?.flags.find(x => x.key === f.key)?.state ?? 'deleted'
      return !now || s === f.state ? [] : [`${f.key}: ${f.state} → ${s}`]
    })
    throw new CliError(
      'state_changed',
      `Somebody changed these flags at the same time, so none was set to ${state}. ${moved.length ? `Since they were read: ${moved.join(', ')}.` : err.message} Check them (faable flags list) and run it again if it still applies.`,
      { status: err.status, cause: e }
    )
  }
  return results
}

/**
 * Adds and removes preview users, keeping the rest. The service replaces the
 * whole list and takes no expected value, so another write between the read
 * and ours would be lost: the revision tells, and the history says what the
 * list was.
 */
export const changePreviewUsers = async (
  api: Pick<FlagsApi, 'setPreviewUsers' | 'listChanges'>,
  project: string,
  space: Space,
  change: { add?: PreviewUser[]; remove?: string[] }
): Promise<{ changed: boolean; users: PreviewUser[] }> => {
  const add = change.add ?? []
  const remove = new Set(change.remove ?? [])
  const both = add.filter(u => remove.has(u.sub)).map(u => u.sub)
  if (both.length)
    throw new CliError('usage', `Both added and removed: ${both.join(', ')}.`)
  const read = space.preview_users
  const missing = [...remove].filter(s => !read.some(u => u.sub === s))
  if (missing.length)
    throw new CliError(
      'not_found',
      `Not a preview user of ${space.name}: ${missing.join(', ')}; nothing was changed. See them with: faable flags preview-users list`
    )
  const users = read.filter(u => !remove.has(u.sub)).map(u => ({ ...u }))
  for (const u of add) {
    const there = users.find(x => x.sub === u.sub)
    if (!there) users.push(u)
    else if (u.label !== undefined) there.label = u.label
  }
  if (JSON.stringify(users) === JSON.stringify(read))
    return { changed: false, users }
  const saved = await api.setPreviewUsers(project, space.id, users)

  if (saved.revision > space.revision + 1) {
    const { results } = await api
      .listChanges(project, space.id, { limit: 100 })
      .catch(() => ({ results: [] as FlagChange[] }))
    const ours = results.find(
      c =>
        c.revision === saved.revision && c.action === 'preview_users.changed'
    )
    const before = (ours?.before as string[] | undefined) ?? []
    const was = read.map(u => u.sub)
    const lost = before.filter(
      s => !was.includes(s) && !users.some(u => u.sub === s)
    )
    const back = was.filter(
      s => !before.includes(s) && users.some(u => u.sub === s)
    )
    if (ours && (lost.length || back.length))
      throw new CliError(
        'state_changed',
        `The change was saved, but somebody changed the preview users at the same time and theirs was overwritten.${lost.length ? ` Dropped: ${lost.join(', ')} (add them again if they should be there).` : ''}${back.length ? ` Back in the list: ${back.join(', ')} (remove them if they should not be).` : ''}`
      )
  }
  return { changed: true, users: saved.preview_users }
}
