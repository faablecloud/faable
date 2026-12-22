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

export const firstPage = async <T, Q extends Promise<Page<T>>>(
  res: Q
): Promise<Awaited<Q>['results']> => {
  const items = (await res).results
  return items
}

// Walk the cursor to exhaustion. `list()` needs this instead of `firstPage`:
// a user who sees many apps (admins see all of them) gets a multi-page
// listing, and matching by repository against a truncated first page made
// every repo-resolved command answer "No app linked to this repository".
export const allPages = async <T>(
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
export const page_params = ({ pageSize, next }: PageParams) => ({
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

export const data = async <T, Q extends Promise<AxiosResponse<T>>>(
  res: Q
): Promise<Awaited<Q>['data']> => {
  const items = (await res).data
  return items
}

export type FaableClientConfig<T = any> = {
  authStrategy?: AuthStrategyBuilder<T>
  auth?: T
}

export type FaableApiConfig<T> = {} & FaableClientConfig<T>

// The Faable api client every product shares: the session, retries, the
// error contract, and what is not any one product's — projects,
// organizations, the caller, an Auth tenant's token, and an app with its
// secrets (`files connect` writes into them). Each product adds its own
// methods on top (FaableApi is Deploy's). arch/cli/plan-subpaquetes.md.
export class FaableClient<T = any> {
  client: AxiosInstance
  strategy?: AuthStrategy
  // The active project (`--project`, FAABLE_PROJECT, `faable project use`),
  // when there is one. Project-wide listings are scoped to it; calls about
  // one app keep using that app's own project.
  project?: string

  // `{ from }`: the same client, credential and project as another one — how a
  // product's api (DeployApi) is built on the session `context()` opened,
  // without a second set of interceptors.
  constructor(config: FaableApiConfig<T> | { from: FaableClient<T> }) {
    if ('from' in config) {
      this.client = config.from.client
      this.strategy = config.from.strategy
      this.project = config.from.project
      return
    }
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
    return new FaableClient(config)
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

  async getApp(app_id: string) {
    return data(this.client.get<FaableApp>(`/app/${app_id}`))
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

  async getMe() {
    return data(this.client.get<{ email: string; id: string }>(`/auth/me`))
  }
}
