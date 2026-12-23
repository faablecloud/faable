import { version as cli_version } from '../config'
import { CliError } from '../lib/errors'
import { type Env, registry_url } from './install/fetch'
import { offline } from './install/install'

// The anonymous failure reports of the products (arch/cli/plan-subpaquetes.md,
// phase 5): when a product cannot be downloaded, trusted or installed, the CLI
// tells the deploy API which package, which version, its own version, the
// error code and whether it ran in CI (POST /cli/telemetry). Nothing about
// who: no token, no project, no path. It is how we learn that a release
// broke installs before anyone writes to support.
//
// Off with FAABLE_TELEMETRY=0 or DO_NOT_TRACK=1, and always off when the
// CLI must not touch the network (FAABLE_PLUGINS_OFFLINE). Off as well when
// the products come from another registry (FAABLE_REGISTRY, a mirror, the
// tests' fake one): its failures say nothing about what we published.
// FAABLE_TELEMETRY_URL sends the reports elsewhere, and turns them on
// whatever the registry.

const NPM = 'https://registry.npmjs.org'

// The codes worth a report: the product could not be had.
const REPORTED = new Set([
  'plugin_unavailable',
  'plugin_verification_failed',
  'plugin_incompatible'
])

const off = (v?: string) => /^(0|false|off|no)$/i.test(v ?? '')
const on = (v?: string) => /^(1|true|yes)$/i.test(v ?? '')

export const telemetry_url = (env: Env = process.env): string | undefined => {
  if (off(env.FAABLE_TELEMETRY) || on(env.DO_NOT_TRACK) || offline(env))
    return undefined
  if (env.FAABLE_TELEMETRY_URL) return env.FAABLE_TELEMETRY_URL
  if (registry_url(env) !== NPM) return undefined
  const api = (
    env.FAABLE_API_URL ||
    env.BASE_URL ||
    'https://api.faable.com'
  ).replace(/\/+$/, '')
  return `${api}/cli/telemetry`
}

export const in_ci = (env: Env = process.env) =>
  !!(env.CI || env.GITHUB_ACTIONS || env.GITLAB_CI)

// The most a failing run waits for the report to leave: it is already
// failing, and a report is never worth a hang.
const WAIT_MS = 1500

// Says that `version` of `name` failed with `code`. Never throws, never
// waits for more than WAIT_MS.
export const report_failure = async (
  name: string,
  version: string,
  code: string,
  env: Env = process.env
): Promise<void> => {
  const url = telemetry_url(env)
  if (!url || !REPORTED.has(code)) return
  const body = JSON.stringify({
    event: 'plugin_failure',
    package: name,
    version,
    cli_version,
    code,
    ci: in_ci(env)
  })
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), WAIT_MS)
  timer.unref?.()
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: ctl.signal
    })
  } catch {
    // unreachable, refused or too slow: the run's own error is what matters
  } finally {
    clearTimeout(timer)
  }
}

// Runs `attempt`; if it fails with a reported code, says so before the
// error goes on.
export const reporting = async <T>(
  name: string,
  version: string,
  attempt: () => Promise<T>
): Promise<T> => {
  try {
    return await attempt()
  } catch (e) {
    if (e instanceof CliError) await report_failure(name, version, e.code)
    throw e
  }
}
