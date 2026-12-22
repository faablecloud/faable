import {
  CLI_CLIENT,
  CliError,
  refuse_api_key,
  requireSessionToken
} from '@faable/cli-kit'
import { createReadStream, statSync } from 'node:fs'
import { Readable } from 'node:stream'

// Faable Files' management API (the `files` service, «management» section of
// its src/server.ts): stores, their tokens and their files, for a member of
// the project. Like Challenge it is not api.faable.com and takes the user's
// own Faable token, not a deploy API key.
//
// FAABLE_FILES_URL points it at another instance.
export const FILES_URL = (
  process.env.FAABLE_FILES_URL || 'https://files.faable.com'
).replace(/\/$/, '')

export interface FilesStore {
  id: string
  name: string
  public_host: string
  quota_bytes: number
  used_bytes: number
  created_at: string
  created_by: string
}

export interface FilesToken {
  id: string
  kind: 'rw' | 'ro'
  label: string
  last4: string
  created_at: string
  created_by: string
  last_used_at: string | null
}

export interface FilesObject {
  pathname: string
  url: string | null
  access: 'public' | 'private'
  size: number
  content_type: string
  cache_control: string
  sha256: string
  uploaded_at: string
}

const MESSAGES: Record<string, string> = {
  invalid_token:
    'Faable Files did not accept the session. Run `faable login` to sign in again.',
  project_not_found:
    'No such project, or you are not a member of it. See yours with: faable project list',
  role_required:
    'Your role in this project is viewer: changing Faable Files needs member or owner.',
  not_available:
    'Faable Files is in a closed beta and this project is not in it. Write to support@faable.com to join.',
  store_not_found:
    'No such store in this project. See them with: faable files stores list',
  token_not_found:
    'No such token in this store. See them with: faable files tokens list <store>',
  store_not_empty: 'Delete its files first: a store is only deleted empty.',
  quota_exceeded: 'The store is full.',
  not_found: 'No such file in this store.'
}

export const files_error = (
  status: number,
  body: { error?: string; message?: string } | undefined
) => {
  const code = body?.error
  const message =
    (code &&
      code !== 'too_large' &&
      code !== 'already_exists' &&
      MESSAGES[code]) ||
    body?.message ||
    `Faable Files answered ${status}${code ? ` (${code})` : ''}`
  const e = new Error(
    code === 'already_exists'
      ? `${message}: pass --overwrite to replace it.`
      : message
  ) as Error & { status: number; code?: string }
  e.status = status
  e.code =
    code === 'invalid_token'
      ? 'session_expired'
      : (code ??
        (status === 404
          ? 'not_found'
          : status === 403
            ? 'forbidden'
            : undefined))
  return e
}

const FILES_LOGIN =
  'Faable Files takes a Faable login, not a deploy API key. Run `faable login`.'

// A Faable login, not a deploy API key (in the environment or as the stored
// session): either way the refusal names Files.
export const requireFilesToken = (env = process.env) =>
  (async () => {
    refuse_api_key(env, FILES_LOGIN)
    return requireSessionToken()
  })().catch(e => {
    if (e instanceof CliError && e.code === 'apikey_session') {
      throw new CliError('apikey_session', FILES_LOGIN)
    }
    throw e
  })

const TYPES: Record<string, string> = {
  avif: 'image/avif',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
  json: 'application/json',
  zip: 'application/zip',
  csv: 'text/csv',
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  xml: 'application/xml',
  woff2: 'font/woff2'
}

export const content_type_of = (pathname: string) =>
  TYPES[/\.([a-z0-9]+)$/i.exec(pathname)?.[1]?.toLowerCase() ?? ''] ??
  'application/octet-stream'

const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/')

export class FilesApi {
  constructor(
    private token: string,
    private base = FILES_URL,
    private doFetch: typeof fetch = fetch
  ) {}

  private async request<T>(
    method: string,
    path: string,
    opts: {
      json?: unknown
      body?: ReadableStream
      headers?: Record<string, string>
      timeout_ms?: number
    } = {}
  ): Promise<T> {
    let res: Response
    try {
      res = await this.doFetch(`${this.base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          'x-faable-client': CLI_CLIENT,
          ...(opts.json === undefined
            ? {}
            : { 'content-type': 'application/json' }),
          ...opts.headers
        },
        body:
          opts.body ??
          (opts.json === undefined ? undefined : JSON.stringify(opts.json)),
        signal: AbortSignal.timeout(opts.timeout_ms ?? 15_000),
        ...(opts.body instanceof ReadableStream ? { duplex: 'half' } : {})
      } as Parameters<typeof fetch>[1])
    } catch (e) {
      throw new Error(
        `Could not reach Faable Files (${this.base}): ${(e as Error).message}`,
        {
          cause: e
        }
      )
    }
    if (res.status === 204) return undefined as T
    const data = (await res.json().catch(() => undefined)) as any
    if (!res.ok) throw files_error(res.status, data)
    return data as T
  }

  private p = (project: string) => `/v1/projects/${encodeURIComponent(project)}`
  private s = (project: string, store: string) =>
    `${this.p(project)}/stores/${encodeURIComponent(store)}`

  async listStores(project: string) {
    return (
      await this.request<{ results: FilesStore[] }>(
        'GET',
        `${this.p(project)}/stores`
      )
    ).results
  }

  createStore(project: string, name: string) {
    return this.request<FilesStore>('POST', `${this.p(project)}/stores`, {
      json: { name }
    })
  }

  async deleteStore(project: string, store: string) {
    await this.request<void>('DELETE', this.s(project, store))
  }

  async listTokens(project: string, store: string) {
    return (
      await this.request<{ results: FilesToken[] }>(
        'GET',
        `${this.s(project, store)}/tokens`
      )
    ).results
  }

  createToken(
    project: string,
    store: string,
    input: { kind: 'rw' | 'ro'; label: string }
  ) {
    return this.request<FilesToken & { token: string }>(
      'POST',
      `${this.s(project, store)}/tokens`,
      {
        json: input
      }
    )
  }

  async revokeToken(project: string, store: string, token: string) {
    await this.request<void>(
      'DELETE',
      `${this.s(project, store)}/tokens/${encodeURIComponent(token)}`
    )
  }

  listObjects(
    project: string,
    store: string,
    q: { prefix?: string; cursor?: string; limit?: number } = {}
  ) {
    const qs = new URLSearchParams()
    if (q.prefix) qs.set('prefix', q.prefix)
    if (q.cursor) qs.set('cursor', q.cursor)
    if (q.limit) qs.set('limit', String(q.limit))
    return this.request<{
      results: FilesObject[]
      has_more: boolean
      cursor: string | null
    }>('GET', `${this.s(project, store)}/objects${qs.size ? `?${qs}` : ''}`)
  }

  /** A file from disk, streamed as it is read. */
  putFile(
    project: string,
    store: string,
    file: string,
    pathname: string,
    o: {
      access: 'public' | 'private'
      random_suffix: boolean
      overwrite: boolean
      content_type?: string
    }
  ) {
    const size = statSync(file).size
    return this.request<FilesObject>(
      'PUT',
      `${this.s(project, store)}/objects/${enc(pathname)}`,
      {
        body: Readable.toWeb(createReadStream(file)) as ReadableStream,
        headers: {
          'content-type': o.content_type ?? content_type_of(pathname),
          'content-length': String(size),
          'x-access': o.access,
          'x-add-random-suffix': o.random_suffix ? '1' : '0',
          'x-allow-overwrite': o.overwrite ? '1' : '0'
        },
        // 100 MB on a slow line: minutes, not seconds.
        timeout_ms: 30 * 60_000
      }
    )
  }

  deleteObjects(project: string, store: string, pathnames: string[]) {
    return this.request<{ deleted: string[] }>(
      'DELETE',
      `${this.s(project, store)}/objects`,
      {
        json: { pathnames }
      }
    )
  }

  signedUrl(
    project: string,
    store: string,
    pathname: string,
    expires_in: number
  ) {
    return this.request<{ url: string; expires_at: string }>(
      'POST',
      `${this.s(project, store)}/signed-url/${enc(pathname)}`,
      { json: { expires_in } }
    )
  }
}

const STORE_ID_RE = /^store_[0-9a-f]{24}$/

/** A store by id or by name, among the project's. */
export const resolveStore = async (
  api: Pick<FilesApi, 'listStores'>,
  project: string,
  ref: string
): Promise<FilesStore> => {
  const stores = await api.listStores(project)
  const found = stores.find(s => s.id === ref || s.name === ref.toLowerCase())
  if (found) return found
  throw new CliError(
    'not_found',
    STORE_ID_RE.test(ref)
      ? `No store ${ref} in project ${project}. See them with: faable files stores list`
      : `No store named "${ref}" in project ${project}. See them with: faable files stores list`
  )
}
