import { CliError } from '../../lib/errors'

export type Env = Record<string, string | undefined>

// The registry the products come from: Faable's own setting, then npm's (npx
// sets npm_config_registry), then npm's public one. A mirror works as long as
// it serves the same tarballs: what is installed is checked against the
// integrity in the core's lock, not against the registry's word.
export const registry_url = (env: Env = process.env) =>
  (
    env.FAABLE_REGISTRY ||
    env.npm_config_registry ||
    'https://registry.npmjs.org'
  ).replace(/\/+$/, '')

const proxied = (env: Env) =>
  !!(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy)

// Node's fetch ignores HTTPS_PROXY: behind one, undici's own fetch with its
// agent that reads it (and NO_PROXY). Loaded only then.
const fetcher = async (env: Env): Promise<typeof fetch> => {
  if (!proxied(env)) return fetch
  const undici = await import('undici')
  const dispatcher = new undici.EnvHttpProxyAgent({
    httpProxy: env.HTTP_PROXY || env.http_proxy,
    httpsProxy:
      env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy,
    noProxy: env.NO_PROXY ?? env.no_proxy
  })
  return ((url: string, init: Parameters<typeof fetch>[1] = {}) =>
    undici.fetch(url, { ...(init as any), dispatcher })) as any
}

export interface GetOptions {
  env?: Env
  timeout_ms: number
  // A server error is tried again, this many times.
  retries?: number
}

const unavailable = (url: string, why: string, cause?: unknown) =>
  new CliError('plugin_unavailable', `Could not download ${url}: ${why}.`, {
    action: 'retry_with_network',
    cause
  })

export const get = async (
  url: string,
  { env = process.env, timeout_ms, retries = 2 }: GetOptions
): Promise<Buffer> => {
  const f = await fetcher(env)
  for (let attempt = 0; ; attempt++) {
    let res: Response
    try {
      res = await f(url, { signal: AbortSignal.timeout(timeout_ms) })
    } catch (e) {
      const err = e as Error
      const why =
        err.name === 'TimeoutError'
          ? `no answer in ${Math.round(timeout_ms / 1000)} s`
          : ((err.cause as Error)?.message ?? err.message)
      throw unavailable(url, why, e)
    }
    if (res.ok) {
      try {
        return Buffer.from(await res.arrayBuffer())
      } catch (e) {
        throw unavailable(url, (e as Error).message, e)
      }
    }
    if (res.status >= 500 && attempt < retries) continue
    throw unavailable(url, `the registry answered ${res.status}`)
  }
}
