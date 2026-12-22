import {
  FaableApiConfig,
  FaableApp,
  FaableClient,
  FaableDeployment,
  Page,
  PageParams,
  allPages,
  data,
  firstPage,
  page_params,
  projectHeader
} from './client'

export * from './client'

// POST /installation answers once the installation exists (createInstallation).
export const INSTALL_TIMEOUT_MS = 180_000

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

export class FaableApi<T = any> extends FaableClient<T> {
  static create<T>(config: FaableApiConfig<T> = {}) {
    return new FaableApi<T>(config)
  }

  // Deploy's methods on a client `context()` already opened.
  static from<T>(base: FaableClient<T>): FaableApi<T> {
    return base instanceof FaableApi ? base : new FaableApi<T>({ from: base })
  }

  // Every app the caller can see, across projects (`faable link` offers them
  // to pick from).
  async list() {
    return allPages<FaableApp>(next =>
      this.listApps({ pageSize: 200, next }, null)
    )
  }

  async getBySlug(slug: string) {
    return data(this.client.get<FaableApp>(`/app/slug/${slug}`))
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
