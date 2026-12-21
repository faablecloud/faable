import {
  AxiosError,
  AxiosInstance,
  AxiosResponse,
  InternalAxiosRequestConfig
} from 'axios'
import { create_base_client } from './base_client'
import { AuthStrategy, AuthStrategyBuilder } from './strategies/types'

// Socket-level failures where no response ever arrived: the connection died
// before the server produced anything, so a single retry is safe for any
// method (a reset mid-flight means the request was not processed).
const RESET_CODES = new Set(['ECONNRESET', 'EPIPE'])
const RETRY_DELAY_MS = 300

// The api's 401 codes that mean the credential itself is dead (api
// `lib/api_error.ts`). No code at all is an old api or the auth layer: treated
// as dead too, like before.
const CREDENTIAL_ERRORS = new Set([
  'unauthorized',
  'invalid_token',
  'invalid_apikey',
  'apikey_expired'
])

// POST /installation answers once the installation exists (createInstallation).
export const INSTALL_TIMEOUT_MS = 180_000

export const is_credential_error = (code: string | undefined) =>
  !code || CREDENTIAL_ERRORS.has(code)

const is_connection_reset = (e: AxiosError) =>
  e.isAxiosError &&
  !e.response &&
  (RESET_CODES.has(e.code ?? '') || e.message.includes('socket hang up'))

// The api's tenant header is `x-faable-project: project_<hex>`; the old
// `x-faable-team` is deprecated. A project and a team share the hex suffix,
// so the app's `team` (`team_<hex>`) maps 1:1. Never send both: the api
// rejects a pair that disagrees.
export const projectHeader = (team: string) => ({
  'x-faable-project': team.replace(/^team_/, 'project_')
})
export interface FaableProject {
  id: string
  name: string
  slug?: string
  team: string
  description?: string
  owner_email?: string
  createdAt?: string
}

// A Faable Auth tenant ("account") owned by a project, as
// GET /project/:id/auth-accounts serves it.
export interface FaableAuthAccount {
  id: string
  name: string
  domain: string
  slug?: string
  team?: string
  /** Switched off without deleting it, and by whom (arch/auth/tenant-disable.md). */
  disabled_at?: string | null
  disabled_by?: 'owner' | 'staff' | null
}

export interface PageParams {
  pageSize?: number
  next?: string
}

export type AppDisplay = {
  state:
    | 'ready'
    | 'deploying'
    | 'failed'
    | 'waiting'
    | 'down'
    | 'paused'
    | 'hibernating'
    | 'disabled'
    | 'stopping'
    | 'unknown'
  tone: 'ok' | 'busy' | 'danger' | 'muted'
  /** Only on `paused`. */
  reason: 'unpaid_invoice' | 'over_free_limits' | 'plan_required' | null
  /** `down`: when it wakes; `paused` over the free limits: when it ends. */
  until: string | null
}

export interface FaableApp {
  id: string
  name: string
  slug?: string
  url: string
  team: string
  repository: string
  // Remote-build rollout gate (server-decided; the CLI follows it).
  build_mode?: 'local' | 'remote'
  // Monorepo Root Directory (Vercel-style; server-decided source of truth).
  // The app lives in <repo>/<root_dir>; the CLI resolves the plan there.
  root_dir?: string | null
  github_branch?: string
  // Push-to-deploy trigger (deploy v4). 'webhook' = the platform deploys
  // every push server-side; null/absent = the repo's own GitHub Actions
  // workflow deploys (legacy or user-managed CI).
  deploy_trigger?: string | null
  // What the platform build detected (buildpack/framework/runtime), reported
  // by the builder before building — present on failed builds too.
  detected?: DeploymentDetected | null
  // Set while moderation holds the app (a takedown, or a kind of app that
  // needs a paid plan): it does not run, and its in-flight builds are
  // CANCELED with this reason.
  disabled_reason?: string | null
  // How the app is, decided by the api (2.390.0): whether it serves, and if
  // not, why — paused for an invoice or the Free limits, taken down, broken
  // and asleep until `until`. Read this, never `status.phase`, to say if an
  // app is up: a paused app keeps its last phase (READY). Absent from an older
  // api.
  display?: AppDisplay
  // Plain HTTP to its faable.link and to the domains that follow it is
  // redirected to HTTPS on the same host (new apps: on; older apps: off).
  https_redirect?: boolean
  status?: {
    phase: string
    deployment: string | null
  }
  // Only when listed with `latest` (`?expand=latest_deployment`): the newest
  // deployment, null when there is none.
  latest_deployment?: FaableDeployment | null
}

export interface FaableDeployment {
  id: string
  app_id?: string
  team?: string
  release?: string
  image?: string
  github_commit?: string
  github_commit_message?: string
  github_ref?: string
  github_actor?: string
  // Ref to the build payload row (source manifest + runnable descriptor).
  // Present on every remote build; absent on a legacy image deploy.
  artifact_id?: string
  artifact_ready_at?: string
  // Set when this deployment is a rebuild of a failed one.
  redeploy_of?: string
  quota_released_at?: string
  trigger?: string | null
  detected?: DeploymentDetected
  createdAt?: string
  // The platform retried this failed build once on the previous Python
  // (api runtime_fallback.plugin, arch/deploy/runtime-versions.md §12):
  // `deployment_id` is the clone, as bare hex.
  runtime_fallback_retry?: { to: string; deployment_id?: string } | null
  // On the clone: the minor it builds on, and the default that failed.
  runtime_fallback?: {
    name: string
    from: string
    to: string
    of: string
  } | null
  // What the build worked around instead of failing on (api
  // schemas/DeploymentBuildWarning.ts): a stale lockfile, --legacy-peer-deps,
  // Python deps inferred from imports.
  build_warnings?: { code: string; message: string }[]
  status?: {
    phase?: string
    reason?: string
    controlled_at?: string
    controlled_by?: string
    // Artifact deploys: the digest-pinned runtime image the controller
    // resolved at first materialization (write-once).
    runtime_image?: string
  }
}

// Platform-detected stack, reported by the builder BEFORE building (so it
// survives a failed build). Same shape on the app and on the deployment.
export interface DeploymentDetected {
  buildpack: string
  framework?: string
  runtime: { name: string; version?: string }
}

// The deploy-v3 runnable descriptor, served by GET /artifact/:id. The source
// manifest is deliberately not part of this view.
export interface FaableArtifact {
  id: string
  deployment_id: string
  app_id: string
  artifact?: {
    sha256: string
    size: number
    format: string
    runtime: { name: string; version?: string | null }
    profile: string
    start_command?: string | null
  }
  purged_at?: string
}

// Runtime log line as the API serves it (Loki-backed, newest first, last
// 24h, up to 200 lines): [ns_timestamp, text, deployment_id].
export type AppLogLine = [string | number, string, string?]

export interface GithubRepo {
  id: number
  full_name: string
  private: boolean
  default_branch: string
  installation_id: number
}

export interface GithubInstallation {
  installation_id: number
  account_login: string
  account_type: string
  account_avatar_url?: string
  app_slug: string
}

/**
 * One WAF rule an app's owners authored (GET/POST /app/:id/waf).
 *
 * `match` says which fields are meaningful: 'path' → `pattern`, 'user_agent' →
 * `user_agent`, 'query' → `query`, 'client_ip' → `client_ip`, and the combined
 * 'path_user_agent' / 'path_query' / 'path_client_ip' → both, where BOTH must
 * match for the rule to fire.
 */
export interface FaableWafRule {
  pattern?: string
  user_agent?: string
  /** Literal query parameter name (never a regex). */
  query?: string
  /**
   * Client IP or CIDR, as the server normalized it (`1.2.3.4/32` reads back
   * as `1.2.3.4`). Matched against the connecting peer, never X-Forwarded-For.
   */
  client_ip?: string
  /** 'deny' → 403 at the edge; 'sink' → synthetic 404, the app is not woken. */
  action: string
  match?: string
  description?: string
  /** Only on 'limit' rules: `average` requests per `period`, `burst` at once. */
  rate?: FaableWafRate
  /** Only on 'limit' rules: one bucket per client IP, or one for the rule. */
  per?: 'ip' | 'rule'
}

export interface FaableWafRate {
  average: number
  /** '1s' or '1m' */
  period: string
  burst: number
}

/**
 * A platform ruleset protecting this app. `rules` is only populated for
 * admins — the global patterns are not tenant-readable.
 */
export interface FaableWafPlatformProfile {
  name: string
  action: string
  /** What the ruleset matches on — without it a `probe` reads like a block. */
  match?: string
  rule_count: number
  rules?: Array<{
    pattern: string
    user_agent?: string
    query?: string
    description?: string
  }>
}

export interface FaableAppWaf {
  /** Master toggle of the app's WAF binding (admin-controlled). */
  enabled: boolean
  platform_profiles: FaableWafPlatformProfile[]
  rules: FaableWafRule[]
}

export interface FaableDomain {
  id: string
  fqdn: string
  tls: boolean
  app_id?: string | null
  verified: boolean
  active: boolean
  team: string
  // Another domain of the project this one sends every request to
  // (https://<redirect><path>, query kept): the non-canonical half of an
  // apex/www pair, or an alias. Null when the domain serves its app.
  redirect?: string | null
  redirect_status?: number
  // False: search engines are told not to index it.
  indexable?: boolean
  // HTTP→HTTPS on this host; null = follow the app's `https_redirect`.
  https_redirect?: boolean | null
  // Outcome of the DNS verification worker's latest check. `dns_expected`
  // carries the CNAME target(s) the user must configure — the same
  // `<domain.id>.faable.link` the dashboard instructions show.
  status?: {
    dns_state?: 'pending' | 'ok' | 'misconfigured' | 'error'
    dns_checked_at?: string | null
    dns_expected?: string[]
    dns_observed?: string[]
    dns_message?: string | null
    // Certificate pre-validation: `ok` once `_acme-challenge.<fqdn>` CNAMEs to
    // `acme_expected[0]`, and the certificate is issued before the fqdn
    // points here (arch/deploy/cli-mcp-fallos-2026-10-16-plan.md, F6).
    acme_state?: 'pending' | 'ok'
    acme_expected?: string[]
    acme_observed?: string[]
    // What the edge serves over HTTPS for the fqdn (F7): `ok` = a certificate
    // a browser accepts, read from the PoP with the fqdn as SNI.
    tls_state?: 'pending' | 'ok'
    tls_expires_at?: string | null
  }
}

export interface Secret {
  id: string
  related: string
  // "app" for the app's own secrets, "profile" for secrets inherited from
  // the team profile (returned by GET /secret/:app_id but not editable
  // through the app context).
  related_model: 'app' | 'profile'
  name: string
  value: string
}

export type Page<Q> = { results: Q[]; next?: string | null }

const firstPage = async <T, Q extends Promise<Page<T>>>(
  res: Q
): Promise<Awaited<Q>['results']> => {
  const items = (await res).results
  return items
}

// Walk the cursor to exhaustion. `list()` needs this instead of `firstPage`:
// a user who sees many apps (admins see all of them) gets a multi-page
// listing, and matching by repository against a truncated first page made
// every repo-resolved command answer "No app linked to this repository".
const allPages = async <T>(
  fetch_page: (next?: string) => Promise<Page<T>>
): Promise<T[]> => {
  const items: T[] = []
  let next: string | undefined
  do {
    const page = await fetch_page(next)
    items.push(...page.results)
    next = page.next ?? undefined
  } while (next)
  return items
}

// Only what's set: the list endpoints answer 400 to an unknown or empty param.
const page_params = ({ pageSize, next }: PageParams) => ({
  ...(pageSize ? { pageSize } : {}),
  ...(next ? { next } : {})
})

// What the api did after a secrets save (api §403). `started`: the failed
// deployment was relaunched as `deployment_id`. `needs_rebuild`: it failed at
// BUILD and nothing was relaunched. `not_started`: a relaunch was due but the
// platform refused it (quota, disabled app, no sources).
export interface SecretsRedeploy {
  status: 'started' | 'needs_rebuild' | 'not_started'
  failed_deployment_id: string
  deployment_id: string | null
}

export type FaableTask = {
  id: string
  app_id: string
  deployment_id: string
  argv: string[]
  status:
    'queued' | 'running' | 'succeeded' | 'failed' | 'timed_out' | 'canceled'
  reason: string | null
  exit_code: number | null
  output_tail: string | null
  timeout_s: number
  started_at: string | null
  finished_at: string | null
}

// A volume of an app (api `/volume`): today, the ones a blueprint defines
// (WordPress: `site` at /faable/app). The api answers them as internal until
// the blueprints are published.
export type FaableVolume = {
  id: string
  app_id: string
  name: string
  mount_path: string
  quota_gb: number
  storage_tier: string | null
  backup: boolean
  state: 'ready' | 'retained'
  retain_until: string | null
  used_bytes: number | null
  used_inodes: number | null
  usage_measured_at: string | null
}

// A backup, restore, export or import of a volume (api `/volume-operation`).
// The signed URLs are fresh on every read and valid one hour.
export type FaableVolumeOperation = {
  id: string
  volume_id: string
  app_id: string
  kind:
    | 'backup'
    | 'restore'
    | 'export'
    | 'import'
    | 'put'
    | 'list'
    | 'remove'
    | 'untrash'
    | 'purge'
  reason: 'manual' | 'scheduled' | 'pre_restore' | 'pre_import'
  state: 'awaiting_upload' | 'queued' | 'running' | 'completed' | 'failed'
  backup_id: string | null
  after_id: string | null
  size_bytes: number | null
  error: string | null
  started_at: string | null
  finished_at: string | null
  object_deleted_at: string | null
  // An export of part of the volume, or the directory a list reads.
  path?: string | null
  // A completed list: the directory's entries (at most 1000).
  entries?: FaableVolumeEntry[] | null
  // A remove or an untrash: the paths; an untrash or a purge: its remove.
  paths?: string[] | null
  source_id?: string | null
  download_url?: string | null
  download_expires_at?: string | null
  upload_url?: string | null
  upload_expires_at?: string | null
  createdAt?: string
}

export type FaableVolumeEntry = {
  name: string
  type: 'file' | 'dir' | 'link' | 'other'
  size: number
  mtime: string
}

// An app's database (api `/database`). Never a password: the api serves none.
export type FaableDatabase = {
  id: string
  app_id: string
  engine: 'mariadb' | 'postgres' | 'redis'
  state: 'provisioning' | 'ready' | 'failed' | 'retained'
  // Every app of the project that uses it, the owner first (D-13).
  app_ids?: string[]
  tier?: string
  connections?: number | null
  retain_until?: string | null
  host?: string | null
  port?: number | null
  name?: string | null
  user?: string | null
}

/** A ticket for one connection through the database tunnel (D-31). */
export type FaableDatabaseTunnel = {
  relay_url: string
  ticket: string
  expires_at: string
  session_expires_at: string
  engine: 'mariadb' | 'postgres' | 'redis'
  name: string | null
  user: string | null
  password: string | null
  ca: string | null
}

export type FaableDatabaseUsage = {
  size_bytes: number
  tables: number
  measured_at: string
}

export type FaableDatabaseExport = {
  export_id: string
  state: string
  size_bytes: number | null
  url: string | null
  error: string | null
}

export type FaableDatabaseImport = {
  import_id: string
  state: 'waiting_upload' | 'running' | 'completed' | 'failed'
  error: string | null
}

export type FaableVolumeBackups = {
  results: FaableVolumeOperation[]
  retention: number | null
  scheduled: boolean
  last_completed_at: string | null
}

// A cron schedule that queues a task (api `/taskschedule`, Hobby and Pro).
export type FaableTaskSchedule = {
  id: string
  app_id: string
  name: string | null
  cron: string
  argv: string[]
  timeout_s: number
  enabled: boolean
  next_run_at: string | null
  last_run_at: string | null
  last_task_id: string | null
  skip_reason:
    | 'plan_required'
    | 'previous_running'
    | 'app_unavailable'
    | 'enqueue_failed'
    | null
  skipped_at: string | null
}

// `redeploy: null`: nothing to relaunch — the app runs and restarts as
// always, or the save changed nothing.
export interface SecretsBatchResult {
  secrets: Secret[]
  redeploy: SecretsRedeploy | null
}

export type FaableOrganization = {
  id: string
  name: string
  slug: string
  is_admin: boolean
  projects: { id: string; name: string }[]
  require_sso?: boolean
  // Only for its admins.
  admins?: string[]
  domains?: unknown[]
  idp?: { id: string; name: string } | null
}

// A published blueprint of the catalogue (api GET /catalog/blueprints).
export interface FaableCatalogBlueprint {
  slug: string
  name: string
  description: string | null
  icon: string | null
  version: number
  plans: string[]
  create_form: {
    name: string
    label: string
    type: string
    required: boolean
  }[]
  database: { engine: string; tiers: string[] } | null
}

// An app installed from the catalogue (api Installation).
export interface FaableInstallation {
  id: string
  team: string
  blueprint_slug: string
  name: string
  state:
    'installing' | 'ready' | 'failed' | 'uninstalling' | 'retained' | string
  error: string | null
  app_id: string | null
  database_id?: string | null
  volume_ids?: string[]
  auth_admin_invite?: string | null
  // The production domain given at install (`--domain`), and its Domain.
  domain?: string | null
  domain_id?: string | null
  // Its address (the domain's, or faable.link), and what a restore came from.
  site_url?: string | null
  restore_from?: { app_id: string; site_url: string | null } | null
  // An uninstalled one: whether it can still come back, and until when.
  restorable?: boolean
  restorable_until?: string | null
}

const data = async <T, Q extends Promise<AxiosResponse<T>>>(
  res: Q
): Promise<Awaited<Q>['data']> => {
  const items = (await res).data
  return items
}

export type FaableClientConfig<T = any> = {
  authStrategy?: AuthStrategyBuilder<T>
  auth?: T
}

type FaableApiConfig<T> = {} & FaableClientConfig<T>

export class FaableApi<T = any> {
  client: AxiosInstance
  strategy?: AuthStrategy
  // The active project (`--project`, FAABLE_PROJECT, `faable project use`),
  // when there is one. Project-wide listings are scoped to it; calls about
  // one app keep using that app's own project.
  project?: string

  constructor(config: FaableApiConfig<T>) {
    const { authStrategy, auth } = config
    this.client = create_base_client()
    this.strategy = authStrategy && authStrategy(auth)

    const strategy = this.strategy
    this.client.interceptors.request.use(
      async function (config) {
        // Do something before request is sent
        const headers = strategy ? await strategy.headers() : {}
        config.headers.set(headers)
        // console.log("all headers");
        // console.log(headers);
        return config
      },
      function (error) {
        // Do something with request error
        return Promise.reject(error)
      }
    )

    // Registered before the error-wrapping interceptor so it sees the raw
    // axios error. Retries once per request; the retried call re-enters the
    // full chain (auth headers included).
    const client = this.client
    this.client.interceptors.response.use(undefined, async error => {
      const e: AxiosError = error
      const config = e.config as
        (InternalAxiosRequestConfig & { _retried?: boolean }) | undefined
      if (config && !config._retried && is_connection_reset(e)) {
        config._retried = true
        await new Promise(r => setTimeout(r, RETRY_DELAY_MS))
        return client.request(config)
      }
      throw error
    })

    this.client.interceptors.response.use(
      response => response,
      error => {
        const e: AxiosError<{
          message: string
          code?: string
          action?: string
        }> = error
        if (e.isAxiosError) {
          const res = e.response
          const url = e.config?.url || ''
          if (res) {
            // Uniform handling for an expired/invalid session across every
            // command, regardless of which endpoint returned the 401. Only
            // for a dead credential: the api also answers 401 to a valid one
            // that may not do this (`team_or_scope_required`,
            // `secrets_access_denied`…), and telling that caller to log in
            // again sent them in circles (backlog §374).
            if (
              res.status === 401 &&
              is_credential_error(
                (res.data as { error_code?: string } | undefined)?.error_code ??
                  res.data?.code
              )
            ) {
              // With an API key there is no session to renew: the key itself
              // is wrong or was revoked (the hosted MCP server runs on keys).
              const by_key =
                !!process.env.FAABLE_API_KEY && !process.env.FAABLE_TOKEN
              const expired = new Error(
                by_key
                  ? 'This Faable API key is invalid or was revoked. Create a new one in the dashboard (project settings → API Keys).'
                  : 'Your Faable session has expired or is invalid. Run `faable login` to sign in again.',
                { cause: error }
              )
              ;(expired as any).status = 401
              ;(expired as any).code = by_key
                ? 'apikey_invalid'
                : 'session_expired'
              throw expired
            }
            const serverMessage =
              res.data?.message || res.statusText || 'Unknown Error'
            // A 4xx with the api's own sentence is written for the user — say
            // just that ("New accounts can have up to 2 apps…"), the way the
            // dashboard does (`friendlyErrorMessage`). The "FaableApi <url>
            // <status>:" prefix is for us: it stays on 5xx and on bodies with
            // no sentence, and url/status ride on the error for --json and
            // for whoever catches it (backlog §390).
            const userFacing =
              res.status >= 400 && res.status < 500 && !!res.data?.message
            const wrapped = new Error(
              userFacing
                ? serverMessage
                : `FaableApi ${url} ${res.status}: ${serverMessage}`,
              { cause: error }
            )
            ;(wrapped as any).url = url
            // Surface the structured error contract (e.g. the repository-link
            // flow returns { code, action }) so callers can branch on it.
            ;(wrapped as any).status = res.status
            // The api's own code wins; a bare 403/404 still gets a stable one.
            if (res.data?.code) (wrapped as any).code = res.data.code
            else if (res.status === 403) (wrapped as any).code = 'forbidden'
            else if (res.status === 404) (wrapped as any).code = 'not_found'
            if (res.data?.action) (wrapped as any).action = res.data.action
            throw wrapped
          } else {
            throw new Error(`FaableApi ${url} ${e.message}`, { cause: error })
          }
        }
        throw error
      }
    )
  }

  static create<T>(config: FaableApiConfig<T> = {}) {
    return new FaableApi(config)
  }

  // A short-lived Management API token for ONE Faable Auth tenant, issued by
  // the deploy api after checking the caller belongs to the project that owns
  // it (phase 2 of arch/auth/management-api-tenant-isolation.md). `faable auth`
  // manages tenants with it instead of the `faable login` token, which stops
  // being platform-superadmin in phase 3.
  async issueAuthAccountToken(account_id: string) {
    return data(
      this.client.post<{ access_token: string; expires_in: number }>(
        `/auth-accounts/${account_id}/token`
      )
    )
  }

  // Every app the caller can see, across projects (`faable link` offers them
  // to pick from).
  async list() {
    return allPages<FaableApp>(next =>
      this.listApps({ pageSize: 200, next }, null)
    )
  }

  // The apps linked to `repository` (the `org/repo` slug), across projects —
  // filtered (and indexed) server side, so a staff session doesn't page
  // through the whole platform to match one repository.
  async appsByRepository(repository: string) {
    return allPages<FaableApp>(next =>
      data(
        this.client.get<Page<FaableApp>>(`/app`, {
          params: { repository, ...page_params({ pageSize: 200, next }) }
        })
      )
    )
  }

  // One page of apps, scoped to `project` (default: the active project).
  // `null` = unscoped. The api filters by the header, so an admin session
  // doesn't page through the whole platform.
  // `latest`: each app with its newest deployment, serving or not
  // (`?expand=latest_deployment`, api ≥ the release that added it).
  async listApps(
    params: PageParams,
    project: string | null = this.project ?? null,
    { latest = false }: { latest?: boolean } = {}
  ) {
    return data(
      this.client.get<Page<FaableApp>>(`/app`, {
        params: {
          ...page_params(params),
          ...(latest ? { expand: 'latest_deployment' } : {})
        },
        ...(project ? { headers: projectHeader(project) } : {})
      })
    )
  }

  // Projects the caller belongs to (an admin session sees all of them).
  // `q` searches name/description/slug; `user_id` keeps the ones they own.
  async listProjects(params: PageParams & { q?: string; user_id?: string }) {
    const { q, user_id, ...page } = params
    return data(
      this.client.get<Page<FaableProject>>(`/project`, {
        params: {
          ...page_params(page),
          ...(q ? { q } : {}),
          ...(user_id ? { user_id } : {})
        }
      })
    )
  }

  // ---- organizations (a person's session: api keys are refused) ----

  async listOrganizations() {
    return data(
      this.client.get<{ results: FaableOrganization[] }>(`/organization`)
    )
  }

  async getOrganization(id: string) {
    return data(this.client.get<FaableOrganization>(`/organization/${id}`))
  }

  async createOrganization(name: string, project_id: string) {
    return data(
      this.client.post<FaableOrganization>(`/organization`, {
        name,
        project_id
      })
    )
  }

  // Its projects become personal again; none is deleted and nobody loses
  // access. Its domains, auto-join and «Require SSO» go with it.
  async deleteOrganization(id: string) {
    return data(this.client.delete(`/organization/${id}`))
  }

  async addOrganizationProject(id: string, project_id: string) {
    return data(this.client.post(`/organization/${id}/project`, { project_id }))
  }

  async removeOrganizationProject(id: string, project_id: string) {
    return data(this.client.delete(`/organization/${id}/project/${project_id}`))
  }

  async addOrganizationAdmin(id: string, user_id: string) {
    return data(this.client.post(`/organization/${id}/admin`, { user_id }))
  }

  async removeOrganizationAdmin(id: string, user_id: string) {
    return data(this.client.delete(`/organization/${id}/admin/${user_id}`))
  }

  async getProject(project_id: string) {
    return data(this.client.get<FaableProject>(`/project/${project_id}`))
  }

  // The Faable Auth tenants of a project. Membership-checked by the api.
  async listProjectAuthAccounts(project_id: string, params: PageParams = {}) {
    return data(
      this.client.get<Page<FaableAuthAccount>>(
        `/project/${project_id}/auth-accounts`,
        { params: page_params(params) }
      )
    )
  }

  async getBySlug(slug: string) {
    return data(this.client.get<FaableApp>(`/app/slug/${slug}`))
  }

  async getApp(app_id: string) {
    return data(this.client.get<FaableApp>(`/app/${app_id}`))
  }

  // `image`/`type` are optional to support the failure path: a failed build
  // is recorded as a deployment without an image (and without `type`, which
  // would otherwise rewrite the app's runtime_strategy server-side).
  // `source` is the remote-build path (v2): content-addressed manifest +
  // serialized BuildPlan; the platform builds and completes the image.
  async createDeployment(params: {
    app_id: string
    type?: string
    image?: string
    source?: {
      manifest: { path: string; sha: string; size: number; mode?: number }[]
      plan?: unknown
    }
    release?: string
    github_commit?: string
    github_ref?: string
    github_actor?: string
    github_commit_message?: string
  }) {
    return data(this.client.post<{ id: string }>(`/deployment`, params))
  }

  // Remote builds: diff the source manifest against the CAS. Returns
  // presigned PUTs (sha-pinned by signature) for the missing blobs only.
  async uploadMissing(
    app_id: string,
    files: { path: string; sha: string; size: number }[]
  ) {
    return data(
      this.client.post<{
        uploads: { sha: string; url: string; headers: Record<string, string> }[]
      }>(
        `/upload/missing`,
        {
          app_id,
          files: files.map(({ path, sha, size }) => ({ path, sha, size }))
        },
        { timeout: 60_000 }
      )
    )
  }

  // Remote builds: read the build output the builder attaches to the
  // deployment (same endpoint the CLI writes to in local builds).
  async getDeploymentLogs(deployment_id: string) {
    return data(
      this.client.get<{ content: string; truncated: boolean; size: number }>(
        `/deployment/${deployment_id}/logs`
      )
    )
  }

  // Phase transitions the CLI owns (BUILDING when the build starts,
  // BUILD_ERROR on a failed build). Runtime phases stay controller-territory.
  async updateDeploymentStatus(
    deployment_id: string,
    status: { phase: string }
  ) {
    return data(this.client.post(`/status/${deployment_id}`, status))
  }

  // Complete a create-first deployment with the built image (write-once
  // server-side). Setting the image is what makes the controller claim the
  // deployment and materialize it.
  async completeDeployment(deployment_id: string, image: string) {
    return data(
      this.client.post<{ id: string }>(`/deployment/${deployment_id}`, {
        image
      })
    )
  }

  // Fetch a deployment with its runtime status, so the deploy command can
  // watch for a terminal failure (ERROR/BUILD_ERROR + reason) while polling
  // for promotion — and fail the run fast instead of timing out green.
  async getDeployment(deployment_id: string) {
    return data(
      this.client.get<FaableDeployment>(`/deployment/${deployment_id}`)
    )
  }

  // Whose failure it is (user | platform | unknown) and its stable code —
  // the api's own fault attribution. Older apis don't have it: callers treat
  // a 404 as "no verdict".
  async getDeploymentFault(deployment_id: string) {
    return data(
      this.client.get<{
        deployment_id: string
        phase: string | null
        failed: boolean
        fault_owner: 'user' | 'platform' | 'unknown' | null
        error_code: string | null
      }>(`/deployment/${deployment_id}/fault`)
    )
  }

  // Build payload of a deployment (runnable descriptor: runtime, profile,
  // size, checksum). Authorized by the caller's access to the parent
  // deployment, so no team header is needed — same posture as getDeployment.
  async getArtifact(artifact_id: string) {
    return data(this.client.get<FaableArtifact>(`/artifact/${artifact_id}`))
  }

  // Attach the captured build/deploy output to a deployment. The base client
  // timeout (10s) is too short for a multi-MB body on a slow uplink.
  async uploadDeploymentLogs(
    deployment_id: string,
    body: { content: string; truncated?: boolean }
  ) {
    return data(
      this.client.post<{ id: string; truncated: boolean; size: number }>(
        `/deployment/${deployment_id}/logs`,
        body,
        { timeout: 60_000, maxBodyLength: Infinity, maxContentLength: Infinity }
      )
    )
  }

  // With the app's project as `x-faable-project`: a user token carries no
  // project, and the api refuses secrets to a context without one
  // (`secrets_access_denied`) — `secrets list` failed for every `faable login`
  // user (backlog §374).
  async getAppSecrets(app_id: string, team: string) {
    return firstPage(
      data(
        this.client.get<Page<Secret>>(`/secret/${app_id}`, {
          headers: projectHeader(team)
        })
      )
    )
  }

  // Replace the app's whole secret set (the endpoint deletes and recreates).
  // The per-secret upsert/delete endpoints are not used by the CLI.
  // The endpoint stamps the created secrets with the team from the request
  // context, which a CLI user token does not carry — pass the app's team
  // (from getApp) so it travels as the `x-faable-project` header.
  //
  // `with_redeploy=true` (api §403): a running app restarts to apply the new
  // values, but an app with nothing running whose last deployment failed at
  // runtime has nothing to restart — the api relaunches that deployment and
  // says so in `redeploy`. An api that predates it ignores the parameter and
  // answers the bare array: read that as "no redeploy to report".
  async createSecretsBatch(
    context_id: string,
    team: string,
    secrets: { name: string; value: string }[]
  ): Promise<SecretsBatchResult> {
    const body = await data(
      this.client.post<Secret[] | Partial<SecretsBatchResult>>(
        `/secret/createbatch`,
        { context_id, secrets },
        { headers: projectHeader(team), params: { with_redeploy: true } }
      )
    )
    if (Array.isArray(body)) return { secrets: body, redeploy: null }
    return { secrets: body?.secrets ?? [], redeploy: body?.redeploy ?? null }
  }

  async updateApp(
    app_id: string,
    params: Partial<FaableApp> & { github_repo?: string }
  ) {
    return data(this.client.post<FaableApp>(`/app/${app_id}`, params))
  }

  // Team pinned via header: the api answers 400 team_required without it
  // (it needs the project to check the plan and the repository guard).
  async linkRepository(
    app_id: string,
    params: { repository: string; github_branch?: string },
    team: string
  ) {
    return data(
      this.client.post<FaableApp>(`/app/${app_id}/link-repository`, params, {
        headers: projectHeader(team)
      })
    )
  }

  // Native GitLab (api §393): link a gitlab.com project; the api creates the
  // push webhook with the caller's GitLab token.
  async linkGitlab(
    app_id: string,
    params: { project_id: string; branch?: string },
    team: string
  ) {
    return data(
      this.client.post<
        FaableApp & { gitlab_project_path?: string; gitlab_branch?: string }
      >(`/app/${app_id}/link-gitlab`, params, { headers: projectHeader(team) })
    )
  }

  // Organizations/accounts where the Faable GitHub App is installed.
  async listGithubInstallations() {
    return data(
      this.client.get<{ installations: GithubInstallation[] }>(
        `/github/installations`
      )
    ).then(res => res.installations)
  }

  // Top repositories for a single installation (org), optionally filtered.
  async listGithubRepos(
    installation_id: number,
    params: { q?: string; limit?: number } = {}
  ) {
    return data(
      this.client.get<{ repositories: GithubRepo[] }>(
        `/github/installations/${installation_id}/repositories`,
        { params }
      )
    ).then(res => res.repositories)
  }

  async getMe() {
    return data(this.client.get<{ email: string; id: string }>(`/auth/me`))
  }

  // Runtime logs of the app (Loki-backed; last 24h, up to 200 lines, newest
  // first). Optionally scoped to one deployment.
  async getAppLogs(app_id: string, params: { deployment_id?: string } = {}) {
    return data(
      this.client.get<AppLogLine[]>(`/app/${app_id}/logs`, { params })
    )
  }

  // Deployments of an app, newest first (the API's list index sorts
  // createdAt desc). Team pinned via header — same reason as domains.
  async listDeployments(app_id: string, team: string) {
    return firstPage(this.listDeploymentsPage(app_id, team))
  }

  async listDeploymentsPage(
    app_id: string,
    team: string,
    params: PageParams = {}
  ) {
    return data(
      this.client.get<Page<FaableDeployment>>(`/deployment`, {
        params: { app_id, ...page_params(params) },
        headers: projectHeader(team)
      })
    )
  }

  // Build and deploy the current head of the deploy branch server-side —
  // the same path a push webhook takes, same-commit dedupe included.
  async deployNow(app_id: string, team: string) {
    return data(
      // deployment_id: the build this call started (api ≥ the release that
      // added it; absent from older ones).
      this.client.post<{
        status: 'created'
        commit: string
        branch: string
        deployment_id?: string
      }>(`/app/${app_id}/deploy`, undefined, { headers: projectHeader(team) })
    )
  }

  // Rebuild a failed deployment from its recorded source (CAS manifest or
  // git ref). The API enforces the guards: failed phase only, never older
  // than what production serves.
  // Tasks (one-off commands in a copy of the app's pod; api `task/`).
  async createTask(
    team: string,
    body: { app_id: string; argv: string[]; timeout_s?: number }
  ) {
    return data(
      this.client.post<FaableTask>(`/task`, body, {
        headers: projectHeader(team)
      })
    )
  }

  async listTaskSchedules(team: string, app_id: string) {
    return data(
      this.client.get<{ results: FaableTaskSchedule[] }>(`/taskschedule`, {
        params: { app_id },
        headers: projectHeader(team)
      })
    )
  }

  async createTaskSchedule(
    team: string,
    body: {
      app_id: string
      cron: string
      argv: string[]
      name?: string
      timeout_s?: number
    }
  ) {
    return data(
      this.client.post<FaableTaskSchedule>(`/taskschedule`, body, {
        headers: projectHeader(team)
      })
    )
  }

  async updateTaskSchedule(
    team: string,
    id: string,
    body: Partial<
      Pick<
        FaableTaskSchedule,
        'cron' | 'argv' | 'name' | 'timeout_s' | 'enabled'
      >
    >
  ) {
    return data(
      this.client.post<FaableTaskSchedule>(`/taskschedule/${id}`, body, {
        headers: projectHeader(team)
      })
    )
  }

  async deleteTaskSchedule(team: string, id: string) {
    return data(
      this.client.delete<FaableTaskSchedule>(`/taskschedule/${id}`, {
        headers: projectHeader(team)
      })
    )
  }

  async listVolumes(team: string, app_id: string) {
    return data(
      this.client.get<{ results: FaableVolume[] }>(`/volume`, {
        params: { app_id },
        headers: projectHeader(team)
      })
    )
  }

  async listVolumeBackups(team: string, volume_id: string) {
    return data(
      this.client.get<FaableVolumeBackups>(`/volume/${volume_id}/backups`, {
        headers: projectHeader(team)
      })
    )
  }

  // backup, export, import and put: each queues (or, an import or a put,
  // opens) one operation of the volume.
  async createVolumeOperation(
    team: string,
    volume_id: string,
    kind: 'backup' | 'export' | 'import' | 'put'
  ) {
    return data(
      this.client.post<FaableVolumeOperation>(
        `/volume/${volume_id}/${kind}`,
        undefined,
        { headers: projectHeader(team) }
      )
    )
  }

  // An export of the whole volume, or of one file or directory of it.
  async exportVolume(team: string, volume_id: string, path?: string) {
    return data(
      this.client.post<FaableVolumeOperation>(
        `/volume/${volume_id}/export`,
        undefined,
        { params: path ? { path } : {}, headers: projectHeader(team) }
      )
    )
  }

  // Queues a read of one directory; its entries come with the completed op.
  async listVolumeFiles(team: string, volume_id: string, path?: string) {
    return data(
      this.client.post<FaableVolumeOperation>(
        `/volume/${volume_id}/list-files`,
        undefined,
        { params: path ? { path } : {}, headers: projectHeader(team) }
      )
    )
  }

  // rm: the paths go to the volume's trash (7 days), never deleted at once.
  async removeVolumePaths(team: string, volume_id: string, paths: string[]) {
    return data(
      this.client.post<FaableVolumeOperation>(
        `/volume/${volume_id}/remove`,
        { paths },
        { headers: projectHeader(team) }
      )
    )
  }

  // rm --undo: what a remove sent to the trash comes back.
  async undoVolumeOperation(team: string, operation_id: string) {
    return data(
      this.client.post<FaableVolumeOperation>(
        `/volume-operation/${operation_id}/undo`,
        undefined,
        { headers: projectHeader(team) }
      )
    )
  }

  async listDatabases(team: string, app_id: string) {
    return data(
      this.client.get<{ results: FaableDatabase[] }>(`/database`, {
        params: { app_id },
        headers: projectHeader(team)
      })
    )
  }

  /**
   * Gives a code app its managed database (idempotent). Postgres waits until
   * the server has created it (~30 s), hence the long timeout.
   */
  async attachDatabase(
    team: string,
    app_id: string,
    body: { engine?: 'mariadb' | 'postgres' | 'redis'; tier?: string }
  ) {
    return data(
      this.client.post<FaableDatabase>(`/app/${app_id}/database`, body, {
        headers: projectHeader(team),
        timeout: 120_000
      })
    )
  }

  /** Another app of the project uses it too (D-13): same connection. */
  async linkDatabase(team: string, database_id: string, app_id: string) {
    return data(
      this.client.post<FaableDatabase>(
        `/database/${database_id}/link`,
        { app_id },
        { headers: projectHeader(team), timeout: 60_000 }
      )
    )
  }

  /** The app stops using it: its variables go, and it restarts. */
  async unlinkDatabase(team: string, database_id: string, app_id: string) {
    return data(
      this.client.delete<FaableDatabase>(
        `/database/${database_id}/link/${app_id}`,
        { headers: projectHeader(team), timeout: 60_000 }
      )
    )
  }

  /**
   * A single-use ticket for one connection to the database through the
   * db-relay of its cluster (D-31). With `credentials`, also the user,
   * password and CA the app gets; the CLI asks for them once.
   */
  async openDatabaseTunnel(
    team: string,
    database_id: string,
    credentials: boolean
  ) {
    return data(
      this.client.post<FaableDatabaseTunnel>(
        `/database/${database_id}/tunnel`,
        { credentials },
        { headers: projectHeader(team) }
      )
    )
  }

  async getDatabase(team: string, database_id: string) {
    return data(
      this.client.get<FaableDatabase>(`/database/${database_id}`, {
        headers: projectHeader(team)
      })
    )
  }

  async getDatabaseUsage(team: string, database_id: string) {
    return data(
      this.client.get<FaableDatabaseUsage>(`/database/${database_id}/usage`, {
        headers: projectHeader(team)
      })
    )
  }

  async exportDatabase(team: string, database_id: string) {
    return data(
      this.client.post<{ export_id: string }>(
        `/database/${database_id}/export`,
        undefined,
        { headers: projectHeader(team) }
      )
    )
  }

  async getDatabaseExport(
    team: string,
    database_id: string,
    export_id: string
  ) {
    return data(
      this.client.get<FaableDatabaseExport>(
        `/database/${database_id}/export/${export_id}`,
        { headers: projectHeader(team) }
      )
    )
  }

  async importDatabase(team: string, database_id: string) {
    return data(
      this.client.post<{
        import_id: string
        upload_url: string
        expires_at: string
      }>(`/database/${database_id}/import`, undefined, {
        headers: projectHeader(team)
      })
    )
  }

  async getDatabaseImport(
    team: string,
    database_id: string,
    import_id: string
  ) {
    return data(
      this.client.get<FaableDatabaseImport>(
        `/database/${database_id}/import/${import_id}`,
        { headers: projectHeader(team) }
      )
    )
  }

  async applyDatabaseImport(
    team: string,
    database_id: string,
    import_id: string
  ) {
    return data(
      this.client.post<{ accepted: true }>(
        `/database/${database_id}/import/${import_id}/apply`,
        undefined,
        { headers: projectHeader(team) }
      )
    )
  }

  async restoreVolume(team: string, volume_id: string, backup_id: string) {
    return data(
      this.client.post<FaableVolumeOperation>(
        `/volume/${volume_id}/restore`,
        { backup_id },
        { headers: projectHeader(team) }
      )
    )
  }

  async getVolumeOperation(team: string, operation_id: string) {
    return data(
      this.client.get<FaableVolumeOperation>(
        `/volume-operation/${operation_id}`,
        { headers: projectHeader(team) }
      )
    )
  }

  async applyVolumeImport(team: string, operation_id: string) {
    return data(
      this.client.post<FaableVolumeOperation>(
        `/volume-operation/${operation_id}/apply`,
        undefined,
        { headers: projectHeader(team) }
      )
    )
  }

  async getTask(task_id: string, team: string) {
    return data(
      this.client.get<FaableTask>(`/task/${task_id}`, {
        headers: projectHeader(team)
      })
    )
  }

  async redeployDeployment(deployment_id: string, team: string) {
    return data(
      this.client.post<FaableDeployment>(
        `/deployment/${deployment_id}/redeploy`,
        undefined,
        { headers: projectHeader(team) }
      )
    )
  }

  // Give up on a build still in the pre-handoff window (QUEUED/BUILDING).
  // A route of its own rather than a `{phase: 'CANCELED'}` status write:
  // phase transitions belong to the controller, and the api only lets a user
  // token touch the phases the CLI owns.
  async cancelDeployment(deployment_id: string, team: string) {
    return data(
      this.client.post<FaableDeployment>(
        `/deployment/${deployment_id}/cancel`,
        undefined,
        { headers: projectHeader(team) }
      )
    )
  }

  // Domains are team-scoped rows; a CLI user token carries no default team,
  // so every call pins the app's project via `x-faable-project` (same pattern
  // as createSecretsBatch).
  async listDomains(app_id: string, team: string) {
    return firstPage(this.listDomainsPage(app_id, team))
  }

  // Without `app_id`, every domain of the project.
  async listDomainsPage(
    app_id: string | undefined,
    team: string,
    params: PageParams = {}
  ) {
    return data(
      this.client.get<Page<FaableDomain>>(`/domain`, {
        params: { ...(app_id ? { app_id } : {}), ...page_params(params) },
        headers: projectHeader(team)
      })
    )
  }

  async createDomain(
    team: string,
    params: { fqdn: string; app_id: string; tls?: boolean; www?: boolean }
  ) {
    return data(
      this.client.post<FaableDomain>(`/domain`, params, {
        headers: projectHeader(team)
      })
    )
  }

  async getDomain(domain_id: string, team: string) {
    return data(
      this.client.get<FaableDomain>(`/domain/${domain_id}`, {
        headers: projectHeader(team)
      })
    )
  }

  // Relink a domain to another app of its project (`app_id`, or `null` to
  // unlink it), or make it redirect to another domain of the project
  // (`redirect`, `null` to serve again). Keeps the row: same id, same CNAME
  // target, same certificate.
  async updateDomain(
    domain_id: string,
    team: string,
    params: {
      app_id?: string | null
      redirect?: string | null
      https_redirect?: boolean | null
    }
  ) {
    return data(
      this.client.post<FaableDomain>(`/domain/${domain_id}`, params, {
        headers: projectHeader(team)
      })
    )
  }

  async deleteDomain(domain_id: string, team: string) {
    return data(
      this.client.delete(`/domain/${domain_id}`, {
        headers: projectHeader(team)
      })
    )
  }

  // ── catalogue: apps Faable installs and runs (WordPress…) ────────────────

  // The published blueprints any signed-in user may list (GET /catalog/blueprints).
  async listBlueprints() {
    const res = await data(
      this.client.get<{ results: FaableCatalogBlueprint[] }>(
        `/catalog/blueprints`
      )
    )
    return res.results
  }

  // Installs one in a project: its App, Volume and Database (Hobby and Pro).
  async createInstallation(
    project: string,
    params: {
      blueprint: string
      name: string
      tier?: string
      inputs?: Record<string, string>
      // The site's production domain (not faable.link); its DNS is the user's.
      domain?: string
    }
  ) {
    return data(
      this.client.post<FaableInstallation>(`/installation`, params, {
        headers: projectHeader(project),
        // The api answers once the app, its volume and its database exist:
        // a Postgres one alone may take 90 s to be ready. With the client's
        // 10 s the call failed while the installation went on being created.
        timeout: INSTALL_TIMEOUT_MS
      })
    )
  }

  async getInstallation(id: string, team: string) {
    return data(
      this.client.get<FaableInstallation>(`/installation/${id}`, {
        headers: projectHeader(team)
      })
    )
  }

  async listInstallations(team: string) {
    return data(
      this.client.get<{ results: FaableInstallation[] }>(`/installation`, {
        headers: projectHeader(team)
      })
    ).then(res => res.results)
  }

  // Brings an uninstalled one back as a new app (§550): its files, a copy of
  // its database, its Auth tenant and its own domain. Answers at once.
  async restoreInstallation(id: string, team: string) {
    return data(
      this.client.post<FaableInstallation>(
        `/installation/${id}/restore`,
        {},
        { headers: projectHeader(team) }
      )
    )
  }

  // ── apps: create, configure, observe ─────────────────────────────────────

  // A bare app in a project; `linkRepository` gives it something to build.
  async createApp(
    project: string,
    params: { name: string; description?: string }
  ) {
    return data(
      this.client.post<FaableApp>(`/app`, params, {
        headers: projectHeader(project)
      })
    )
  }

  async deleteApp(app_id: string, team: string) {
    return data(
      this.client.delete(`/app/${app_id}`, { headers: projectHeader(team) })
    )
  }

  async setDeployBranch(app_id: string, github_branch: string) {
    return data(
      this.client.post<{ github_branch: string }>(
        `/app/${app_id}/deploy-branch`,
        { github_branch }
      )
    )
  }

  // The GitLab project (numeric id) whose CI may deploy the app keyless; null
  // revokes it.
  async setCiTrust(app_id: string, gitlab_project_id: string | null) {
    return data(
      this.client.post<FaableApp>(`/app/${app_id}/ci-trust`, {
        gitlab_project_id
      })
    )
  }

  // null clears the platform override (faable.json's rootDir applies again).
  async setRootDir(app_id: string, root_dir: string | null) {
    return data(
      this.client.post<FaableApp>(`/app/${app_id}/root-dir`, { root_dir })
    )
  }

  // push: every push deploys · ci: deploys once CI tags a release ·
  // workflow: the repo's own GitHub workflow runs `faable deploy`.
  async setDeployMode(app_id: string, mode: 'push' | 'ci' | 'workflow') {
    return data(
      this.client.post<FaableApp>(`/app/${app_id}/deploy-mode`, { mode })
    )
  }

  // Edge traffic of one app (ClickHouse, trails reality by up to 15 min).
  // from/to are unix seconds.
  async getAppTraffic(
    app_id: string,
    team: string,
    params: { from?: number; to?: number; deployment_id?: string } = {}
  ) {
    return data(
      this.client.get<Record<string, unknown>>(`/app/${app_id}/traffic`, {
        params,
        headers: projectHeader(team)
      })
    )
  }

  // The project's usage this billing period. `traffic: false` keeps it to
  // the database (the Stripe-backed traffic figures are the slow half).
  async getUsageSummary(project: string, params: { traffic?: boolean } = {}) {
    return data(
      this.client.get<Record<string, unknown>>(`/usage/summary`, {
        params,
        headers: projectHeader(project)
      })
    )
  }

  async getDeployQuota(project: string) {
    return data(
      this.client.get<{
        limited: boolean
        over: boolean
        used: number
        limit: number | null
        resets_at: string
        held: number
      }>(`/deploy-quota`, { headers: projectHeader(project) })
    )
  }

  // ── per-app WAF ───────────────────────────────────────────────────────────
  //
  // No `x-faable-project` header on any of these: the routes are scoped by the
  // app in the path (the server reads the project off the App row), and sending
  // a project override would only narrow the lookup.

  async getAppWaf(app_id: string) {
    return data(this.client.get<FaableAppWaf>(`/app/${app_id}/waf`))
  }

  async addAppWafRule(
    app_id: string,
    params: {
      pattern?: string
      user_agent?: string
      query?: string
      client_ip?: string
      action: 'deny' | 'sink' | 'allow' | 'monitor' | 'limit'
      description?: string
      force?: boolean
      rate?: { average: number; period: string; burst?: number }
      per?: 'ip' | 'rule'
    }
  ) {
    return data(
      this.client.post<FaableAppWaf>(`/app/${app_id}/waf/rules`, params)
    )
  }

  /**
   * What the app's `monitor` rules WOULD have stopped (GET /app/:id/waf/activity,
   * `would_block`): the same rules checked against the traffic it served.
   * Absent on a server without monitor rules, or for an app with none.
   */
  async appWafWouldBlock(app_id: string, from: number, to: number) {
    const body = await data(
      this.client.get<{
        would_block?: {
          total: number
          top_rules: Array<{ rule: string; requests: number }>
        }
        rules?: Array<{
          id: string
          action: string
          pattern?: string
          user_agent?: string
          query?: string
          client_ip?: string
        }>
      }>(`/app/${app_id}/waf/activity`, {
        params: { from, to, interval: 86400 }
      })
    )
    return body
  }

  async removeAppWafRule(
    app_id: string,
    params: {
      pattern?: string
      user_agent?: string
      query?: string
      client_ip?: string
      action?: 'deny' | 'sink' | 'allow' | 'monitor' | 'limit'
    }
  ) {
    return data(
      this.client.delete<FaableAppWaf>(`/app/${app_id}/waf/rules`, {
        data: params
      })
    )
  }
}
