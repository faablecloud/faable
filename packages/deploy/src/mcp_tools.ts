import { type ToolDef } from '@faable/cli-kit'
import {
  READ,
  cursor,
  opt,
  optText,
  page,
  project,
  scope
} from '@faable/cli-kit/src/tools'
import type { Args } from '@faable/cli-kit/src/tools'
import { z } from 'zod'

// The MCP tools of Faable Deploy: each one is a CLI command (cli-mcp's run_cli.ts)
// with its flags and what of its JSON the agent gets back. Descriptions are
// written for the model choosing a tool: what the task is, not which endpoint
// answers it (arch/deploy/mcp-server-faable.md).

const app = z
  .string()
  .describe('App id (app_…), name or slug. Names are looked up in the project.')

const target = (a: Args) => ['--app', a.app, ...scope(a)]

// Domains are the project's: a tool that finds one needs no app.
const optional_app = app
  .optional()
  .describe(
    'App id (app_…), name or slug. Optional: without it, the whole project'
  )

const app_or_project = (a: Args) => (a.app ? target(a) : scope(a))

// A value as a double-quoted .env value, escaping exactly what parse_env
// (src/commands/deploy/secrets/parse_env.ts) unescapes — no more: JSON's
// \b, \f or \uXXXX would arrive as literal text.
export const env_quote = (value: string): string =>
  '"' +
  value.replace(/[\\"\n\r\t]/g, c =>
    c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : '\\' + c
  ) +
  '"'

const first_line = (text?: string) => (text ? text.split('\n')[0] : undefined)

const deployment_row = (d: any) => ({
  id: d.id,
  phase: d.status?.phase,
  reason: first_line(d.status?.reason),
  commit: d.github_commit?.slice(0, 7),
  message: first_line(d.github_commit_message),
  ref: d.github_ref,
  trigger: d.trigger,
  release: d.release,
  created_at: d.createdAt
})

const app_row = (a: any) => ({
  id: a.id,
  name: a.name,
  slug: a.slug,
  url: a.url ? `https://${a.url}` : undefined,
  // Whether it serves, as the api decided it (`display`): `phase` alone says
  // READY for an app that is paused or broken and asleep.
  state: a.display?.state,
  state_reason: a.display?.reason ?? null,
  state_until: a.display?.until ?? null,
  phase: a.status?.phase,
  live_deployment: a.status?.deployment ?? null,
  repository: a.repository || null,
  branch: a.github_branch,
  deploy_mode: a.deploy_trigger
})

export const TOOLS: ToolDef[] = [
  {
    name: 'list_apps',
    title: 'List apps',
    description:
      "The apps of a project, with their state, URL and linked repository. `state` says whether each serves: `ready`, `deploying`, `failed`, `waiting` (never deployed), `down` (broken, put to sleep by the platform until `state_until`), `paused` (`state_reason`: unpaid_invoice, over_free_limits until `state_until`, plan_required), `hibernating`, `disabled` (taken down), `stopping`; `phase` is the live deployment's and stays READY on a paused app. Start here to find the app the user means. With latest, also each app's newest deployment (serving or not): which apps' last deploy failed, in one call.",
    input: {
      project,
      cursor,
      latest: z
        .boolean()
        .optional()
        .describe(
          "Also each app's newest deployment — id, phase, when — even when an older one is what serves"
        )
    },
    command: ['deploy', 'apps', 'list'],
    flags: a => [
      '--limit',
      '100',
      ...scope(a),
      ...opt('--starting-after', a.cursor),
      ...(a.latest ? ['--latest'] : [])
    ],
    // No failure message: that text is the deployer's (get_deployment).
    shape: page((a: any) => ({
      ...app_row(a),
      ...(a.latest_deployment !== undefined
        ? {
            latest_deployment: a.latest_deployment
              ? {
                  id: a.latest_deployment.id,
                  phase: a.latest_deployment.status?.phase,
                  created_at: a.latest_deployment.createdAt,
                  commit: a.latest_deployment.github_commit
                }
              : null
          }
        : {})
    })),
    annotations: READ,
    example: { project: 'p', cursor: 'abc', latest: true }
  },
  {
    name: 'list_blueprints',
    title: 'List the apps Faable can install',
    description:
      'The Faable catalogue: apps Faable installs and runs for you (WordPress…), each with the plans that may install it (Hobby, Pro), its database tiers and the inputs it asks for. Use it before install_blueprint.',
    input: {},
    command: ['deploy', 'install'],
    flags: () => [],
    annotations: READ,
    example: {}
  },
  {
    name: 'get_app',
    title: 'Get an app',
    description:
      "One app: its state (see list_apps: `down`, `paused`… — read it, not `phase`, to say whether it is up), URL, repository, deploy branch and mode, detected stack, and its newest deployment (which may have failed while an older one keeps serving). Use it to answer 'is my app up?' or 'what is deployed?'.",
    input: { app, project },
    command: ['deploy', 'apps', 'get'],
    flags: target,
    untrusted: true,
    shape: (a: any) => ({
      ...app_row(a),
      root_dir: a.root_dir ?? null,
      detected: a.detected,
      latest_deployment: a.latest_deployment
        ? deployment_row(a.latest_deployment)
        : null
    }),
    annotations: READ,
    example: { app: 'web', project: 'p' }
  },
  {
    name: 'list_deployments',
    title: 'List deployments',
    description:
      "Recent deployments of an app, newest first, with phase, commit and the first line of any failure reason. Use it to find the deployment behind 'my last deploy failed'.",
    input: {
      app,
      project,
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .describe('How many (default 10)'),
      cursor
    },
    command: ['deploy', 'deployments'],
    flags: a => [
      ...target(a),
      '--limit',
      String(a.limit ?? 10),
      ...opt('--starting-after', a.cursor)
    ],
    untrusted: true,
    shape: page(deployment_row),
    annotations: READ,
    example: { app: 'web', limit: 5, cursor: 'abc' }
  },
  {
    name: 'get_deployment',
    title: 'Get a deployment',
    description:
      "Everything recorded about one deployment: phase, commit, detected stack, the runnable artifact, the FULL failure reason and, when it failed, `fault` — whether it is the user's to fix (`user`) or Faable's (`platform`). Without `deployment`, the newest one of the app.",
    input: {
      app,
      project,
      deployment: z.string().optional().describe('Deployment id (deployment_…)')
    },
    command: ['deploy', 'inspect'],
    flags: a => [...(a.deployment ? [a.deployment] : []), ...target(a)],
    untrusted: true,
    shape: (d: any) => ({
      ...deployment_row(d),
      reason: d.status?.reason,
      app_id: d.app_id,
      detected: d.detected,
      redeploy_of: d.redeploy_of,
      build_ms: d.build_ms,
      // user = the code/config/repository; platform = Faable's side.
      fault: d.fault ?? null,
      artifact: d.artifact?.artifact
        ? {
            profile: d.artifact.artifact.profile,
            runtime: d.artifact.artifact.runtime,
            start_command: d.artifact.artifact.start_command,
            size: d.artifact.artifact.size
          }
        : null
    }),
    annotations: READ,
    example: { app: 'web', deployment: 'deployment_1' }
  },
  {
    name: 'get_build_logs',
    title: 'Read build logs',
    description:
      'The build output of a deployment — the first thing to read when a deploy failed and the user asks why. The cause is usually at the end. Without `deployment`, the newest one that was not cancelled.',
    input: {
      app,
      project,
      deployment: z
        .string()
        .optional()
        .describe('Deployment id (deployment_…)'),
      tail: z
        .number()
        .int()
        .min(1)
        .max(2000)
        .optional()
        .describe('Last N lines (default 200)')
    },
    command: ['deploy', 'logs'],
    flags: a => [
      '--build',
      ...opt('--deployment', a.deployment),
      '--tail',
      String(a.tail ?? 200),
      ...target(a)
    ],
    untrusted: true,
    annotations: READ,
    example: { app: 'web', deployment: 'deployment_1', tail: 100 }
  },
  {
    name: 'get_runtime_logs',
    title: 'Read runtime logs',
    description:
      'What the running app printed (last 24 hours, up to 200 lines). Use it when the app is up but misbehaving, or crashes after starting. A deployment retired more than a day ago has none — read its build logs instead.',
    input: {
      app,
      project,
      deployment: z.string().optional().describe('Only this deployment'),
      tail: z.number().int().min(1).max(200).optional().describe('Last N lines')
    },
    command: ['deploy', 'logs'],
    flags: a => [
      ...opt('--deployment', a.deployment),
      ...opt('--tail', a.tail),
      ...target(a)
    ],
    untrusted: true,
    shape: (d: any) => d?.data ?? [],
    annotations: READ,
    example: { app: 'web', deployment: 'deployment_1', tail: 50 }
  },
  {
    name: 'get_app_traffic',
    title: 'Read app traffic',
    description:
      'Requests the app served: status codes, busiest paths, failing paths and `top_ips` — the client addresses that sent the most (with the user-agent each sent most, how many distinct paths, last_seen in unix seconds). One IP hitting one path thousands of times is usually a keepalive pinger keeping the app awake: add_waf_rule with action sink and that `client_ip` stops it. `blockable: false` is a platform-internal address no rule can name. Trails reality by up to 15 minutes.',
    input: {
      app,
      project,
      since: z
        .string()
        .regex(/^\d+[mhd]$/)
        .optional()
        .describe('How far back: 30m, 24h, 7d (default 24h)'),
      deployment: z
        .string()
        .optional()
        .describe('Only what this deployment served')
    },
    command: ['deploy', 'traffic'],
    flags: a => [
      ...opt('--since', a.since),
      ...opt('--deployment', a.deployment),
      ...target(a)
    ],
    untrusted: true,
    shape: (t: any) => ({
      range: t.range,
      status_codes: t.status_codes,
      top_endpoints: t.top_endpoints?.slice(0, 15),
      error_endpoints: t.error_endpoints?.slice(0, 15),
      top_ips: t.top_ips?.slice(0, 10),
      degraded: t.degraded
    }),
    annotations: READ,
    example: { app: 'web', since: '7d', deployment: 'deployment_1' }
  },
  {
    name: 'list_waf_rules',
    title: 'List firewall rules',
    description:
      "The app's own WAF rules (what each matches — path `pattern`, `user_agent`, `query` or `client_ip` — and its action: deny = 403 at the edge, sink = 404 from Faable without waking the app, monitor = blocks nothing, limit = 429 over `rate`, allow = a path Faable blocks for every app reaches this one) and the names of the platform rulesets protecting it. `enabled: false` means none of them is enforced.",
    input: { app, project },
    command: ['deploy', 'waf', 'list'],
    flags: target,
    // Patterns and descriptions are free text the app's owners wrote.
    untrusted: true,
    shape: (w: any) => ({
      enabled: w.enabled,
      rules: w.rules ?? [],
      platform_profiles: (w.platform_profiles ?? []).map((p: any) => ({
        name: p.name,
        action: p.action,
        match: p.match,
        rule_count: p.rule_count
      }))
    }),
    annotations: READ,
    example: { app: 'web' }
  },
  {
    name: 'get_usage',
    title: 'Read project usage',
    description:
      "This billing period's usage of a project: plan, apps, domains, deployments and egress.",
    input: { project },
    command: ['deploy', 'usage'],
    flags: scope,
    annotations: READ,
    example: { project: 'p' }
  },
  {
    name: 'get_quota',
    title: 'Read deploy quota',
    description:
      "Today's deploy allowance of a project and the builds held waiting for it. Use it when a deploy did not start: a held build is waiting, not failing.",
    input: { project },
    command: ['deploy', 'quota'],
    flags: scope,
    annotations: READ,
    example: { project: 'p' }
  },
  {
    name: 'list_domains',
    title: 'List custom domains',
    description:
      'Custom domains of an app and whether their DNS is verified. Without `app`, every domain of the project with the app it serves: `app_id: null` is a domain linked to no app (its app was deleted), which answers DOMAIN_NOT_LINKED until attach_domain links it. `redirect` names the domain it sends every request to (the www half of a pair, or an alias); null when it serves its app.',
    input: { app: optional_app, project },
    command: ['deploy', 'domains', 'list'],
    flags: app_or_project,
    shape: page((d: any) => ({
      id: d.id,
      fqdn: d.fqdn,
      app_id: d.app_id ?? null,
      verified: d.verified,
      tls: d.tls,
      redirect: d.redirect ?? null,
      dns_message: d.status?.dns_message
    })),
    annotations: READ,
    example: { app: 'web' }
  },
  {
    name: 'check_domain',
    title: 'Check a domain',
    description:
      'DNS diagnostic of one custom domain: the CNAME it expects, what DNS answers today, and why it is not verified yet. `prevalidation_cname.ready` says whether the optional `_acme-challenge` record is in place, so the certificate is issued without waiting for the CNAME; `status.tls_state` is `ok` once the edge serves a valid certificate for the domain (`status.tls_expires_at`).',
    input: {
      app: optional_app,
      project,
      fqdn: z.string().describe('The domain, e.g. www.example.com')
    },
    command: ['deploy', 'domains', 'check'],
    flags: a => [a.fqdn, ...app_or_project(a)],
    shape: (d: any) => ({
      fqdn: d.fqdn,
      app_id: d.app_id ?? null,
      verified: d.verified,
      redirect: d.redirect ?? null,
      expected_cname: d.expected_cname,
      observed: d.status?.dns_observed ?? [],
      diagnostic: d.status?.dns_message,
      checked_at: d.status?.dns_checked_at
    }),
    annotations: READ,
    example: { app: 'web', fqdn: 'www.example.com' }
  },
  {
    name: 'list_secrets',
    title: 'List secret names',
    description:
      'The environment variables set on an app. Names only — values are masked and this tool can never reveal them. Use it to check whether a variable the app needs is set.',
    input: { app, project },
    command: ['deploy', 'secrets', 'list'],
    // Never --show.
    flags: target,
    shape: page((s: any) => ({
      name: s.name,
      inherited_from_project: s.related_model === 'profile'
    })),
    annotations: READ,
    example: { app: 'web' }
  },
  {
    name: 'list_github_repos',
    title: 'List deployable GitHub repositories',
    description:
      'The GitHub repositories Faable can deploy: those the Faable GitHub App is installed on. Use it before create_app to find the repository the user means. When the app is not installed (or the repository is missing), give the user `install_url` — installing it is a step in their browser.',
    input: {
      query: z.string().optional().describe('Filter by repository name'),
      limit: z.number().int().min(1).max(100).optional()
    },
    command: ['deploy', 'github', 'repos'],
    flags: a => [...optText('-q', a.query), ...opt('--limit', a.limit)],
    annotations: READ,
    example: { query: 'web', limit: 10 }
  },
  {
    name: 'deploy_app',
    title: 'Deploy an app',
    description:
      "Build and deploy the latest commit of the app's deploy branch on Faable's servers — the same as a git push. Nothing is uploaded from this machine. With `wait`, returns once it is live (with the URL) or failed (with the reason and whether it is the user's code or Faable's); without it, returns the deployment id at once. Only for apps with push-to-deploy.",
    input: {
      app,
      project,
      wait: z
        .boolean()
        .optional()
        .describe('Wait until live or failed, up to 5 minutes (default false)')
    },
    command: ['deploy', 'trigger'],
    flags: a => [
      ...target(a),
      ...(a.wait ? ['--wait', '--timeout', '300'] : [])
    ],
    timeout_ms: 330_000,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: { app: 'web' }
  },
  // ── Reversible writes: only with `faable mcp --writes` ────────────────────
  {
    name: 'create_app',
    title: 'Create an app from a repository',
    description:
      "Create an app from a GitHub repository in a project, link it and start its first deploy (the dashboard's Create & connect). Needs the Faable GitHub App installed on the repository; if the link fails, the new app is removed and the error says what to fix.",
    input: {
      repo: z.string().describe('GitHub repository, owner/repo'),
      name: z
        .string()
        .optional()
        .describe('App name (defaults to the repository name)'),
      branch: z
        .string()
        .optional()
        .describe('Branch to deploy (defaults to the repository default)'),
      deploy: z
        .boolean()
        .optional()
        .describe('Start the first deploy (default true)'),
      wait: z
        .boolean()
        .optional()
        .describe(
          'Wait for the first deploy to be live (returns the URL) or to fail, up to 5 minutes'
        ),
      project
    },
    command: ['deploy', 'apps', 'create'],
    flags: a => [
      '--repo',
      a.repo,
      ...optText('--name', a.name),
      ...opt('--branch', a.branch),
      ...(a.deploy === false ? ['--no-deploy'] : []),
      ...(a.wait && a.deploy !== false ? ['--wait', '--timeout', '300'] : []),
      ...scope(a)
    ],
    timeout_ms: 330_000,
    write: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: { repo: 'acme/web', name: 'web', branch: 'main', wait: true }
  },
  {
    name: 'install_blueprint',
    title: 'Install an app from the catalogue',
    description:
      "Install an app of the Faable catalogue (WordPress…) in a project: its app, a volume for its files and a database with daily backups, with sign-in through Faable Auth (the dashboard's Install an app). Needs a Hobby or Pro project; the database is billed per month. list_blueprints says what each app asks for in `inputs`. The user installing it is the site's admin, by their verified email. With `domain`, the site lives on that domain: the result's `dns` is the record the user must create at their DNS provider — tell them, the site does not load there until it points at Faable.",
    input: {
      blueprint: z.string().describe('Catalogue app, e.g. wordpress'),
      name: z
        .string()
        .optional()
        .describe(
          'Name of the app it creates: lowercase letters, digits and dashes. Defaults to the site title as a slug'
        ),
      inputs: z
        .record(z.string(), z.string())
        .optional()
        .describe(
          'What the app asks for (list_blueprints), e.g. { "title": "My blog", "locale": "es_ES" }'
        ),
      domain: z
        .string()
        .optional()
        .describe(
          "The site's production domain, e.g. www.example.com (not under faable.link). The user configures its DNS"
        ),
      tier: z
        .string()
        .optional()
        .describe("Database tier (db-s, db-m); defaults to the plan's"),
      wait: z
        .boolean()
        .optional()
        .describe(
          'Wait until the installation is ready (returns the URL) or fails, up to 10 minutes'
        ),
      project
    },
    command: ['deploy', 'install'],
    flags: a => [
      a.blueprint,
      ...optText('--name', a.name),
      ...Object.entries((a.inputs ?? {}) as Record<string, string>).map(
        ([k, v]) => `--input=${k}=${v}`
      ),
      ...opt('--tier', a.tier),
      ...optText('--domain', a.domain),
      ...(a.wait ? ['--wait', '--timeout', '600'] : []),
      ...scope(a)
    ],
    timeout_ms: 630_000,
    write: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: {
      blueprint: 'wordpress',
      name: 'blog',
      inputs: { title: 'My blog' },
      domain: 'www.example.com',
      wait: true
    }
  },
  {
    name: 'restore_installation',
    title: 'Restore an uninstalled app',
    description:
      'Bring back an app installed from the catalogue (WordPress…) that the user uninstalled, while its data is kept: 30 days, and only if its database was not deleted with it. It comes back as a new app with its files, a copy of its database, sign-in in the same Faable Auth tenant (same users) and its own domain if it had one (same DNS record). Without its own domain it gets a new faable.link address and the links in its content move there. Without `installation`, lists the uninstalled ones that can be restored. Needs a Hobby or Pro project.',
    input: {
      installation: z
        .string()
        .optional()
        .describe(
          'The uninstalled installation, by name or id; omit it to list what can be restored'
        ),
      wait: z
        .boolean()
        .optional()
        .describe(
          'Wait until it is restored (returns the URL) or fails, up to 10 minutes'
        ),
      project
    },
    command: ['deploy', 'install', 'restore'],
    flags: a => [
      ...(a.installation ? [String(a.installation)] : []),
      ...(a.wait && a.installation ? ['--wait', '--timeout', '600'] : []),
      ...scope(a)
    ],
    timeout_ms: 630_000,
    write: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: { installation: 'my-blog', wait: true }
  },
  {
    name: 'redeploy',
    title: 'Retry a failed deployment',
    description:
      'Rebuild a failed deployment from the source it recorded. Without `deployment`, the newest failed one. Refused for code older than what production serves.',
    input: { app, project, deployment: z.string().optional() },
    command: ['deploy', 'redeploy'],
    flags: a => [...(a.deployment ? [a.deployment] : []), ...target(a)],
    write: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: { app: 'web', deployment: 'deployment_1' }
  },
  {
    name: 'cancel_deployment',
    title: 'Cancel a build',
    description:
      'Stop a deployment that is still queued or building. Production keeps serving what it served. Without `deployment`, the one in flight.',
    input: { app, project, deployment: z.string().optional() },
    command: ['deploy', 'cancel'],
    flags: a => [...(a.deployment ? [a.deployment] : []), ...target(a)],
    write: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    example: { app: 'web', deployment: 'deployment_1' }
  },
  {
    name: 'set_secrets',
    title: 'Set environment variables',
    description:
      'Add or update environment variables of an app. When the app is running, it restarts to apply them (only if a value changed); if its last deployment failed at runtime and nothing is running, Faable redeploys it with the new variables. Returns the names added, updated and unchanged — never the values — and `redeploy`: null when there was nothing to relaunch; otherwise `status` is `started` (follow `deployment_id` with get_deployment), `needs_rebuild` (the last deployment failed to build: retry `failed_deployment_id` with redeploy) or `not_started` (the platform refused the relaunch: retry it with redeploy to see why).',
    input: {
      app,
      project,
      variables: z
        .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string())
        .describe('NAME → value')
    },
    command: ['deploy', 'secrets', 'set'],
    // The values go on stdin, as a .env document — never in argv.
    flags: a => ['-f', '-', ...target(a)],
    stdin: a =>
      Object.entries(a.variables as Record<string, string>)
        .map(([k, v]) => `${k}=${env_quote(v)}`)
        .join('\n') + '\n',
    write: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    example: { app: 'web', variables: { API_URL: 'https://x' } }
  },
  {
    name: 'add_domain',
    title: 'Add a custom domain',
    description:
      'Attach a custom domain to an app. Returns the CNAME record the user must create at their DNS provider; Faable verifies it and issues the certificate on its own. If the domain already serves traffic somewhere else, tell the user to create `prevalidation_cname` (`_acme-challenge.<fqdn>` CNAME) FIRST and switch the main CNAME only once check_domain shows it ready: the certificate then exists before traffic moves, with no TLS gap. If it says the domain is already in this project, use attach_domain instead: adding it again cannot work.',
    input: {
      app,
      project,
      fqdn: z.string().describe('e.g. www.example.com'),
      www: z
        .boolean()
        .optional()
        .describe(
          'Also add the www (or root) counterpart, redirecting to this domain: example.com and www.example.com. Only for a root domain or its www. Both need their DNS record.'
        )
    },
    command: ['deploy', 'domains', 'add'],
    flags: a => [a.fqdn, ...(a.www ? ['--www'] : []), ...target(a)],
    write: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: { app: 'web', fqdn: 'www.example.com' }
  },
  {
    name: 'attach_domain',
    title: 'Link a domain to an app',
    description:
      "Link a custom domain of the project to an app: one left linked to no app (deleting an app leaves its domains in the project, answering DOMAIN_NOT_LINKED), or one moving from another of the project's apps. It keeps its id, its CNAME target and its certificate: nothing changes at the DNS provider. Use it instead of add_domain when add_domain says the domain is already in this project.",
    input: { app, project, fqdn: z.string().describe('e.g. app.example.com') },
    command: ['deploy', 'domains', 'attach'],
    // --yes: the model was asked to move it; the CLI prompt has no one to ask.
    flags: a => [a.fqdn, '--yes', ...target(a)],
    write: true,
    shape: (d: any) => ({ id: d.id, fqdn: d.fqdn, app_id: d.app_id ?? null }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    example: { app: 'web', fqdn: 'app.example.com' }
  },
  {
    name: 'set_domain_redirect',
    title: 'Redirect a domain to another',
    description:
      'Make a custom domain send every request to another domain of the same project (GET → 301, other methods → 308, path and query kept), e.g. www.example.com to example.com, or an old name to the new one. `target: null` stops it: the domain serves its app again. The target must be a domain of the project that serves (no chains). Deleting the target later deletes the domains that redirect to it. DNS and certificate do not change.',
    input: {
      app: optional_app,
      project,
      fqdn: z
        .string()
        .describe('The domain that redirects, e.g. www.example.com'),
      target: z
        .string()
        .nullable()
        .describe(
          'The domain it redirects to, e.g. example.com; null to stop redirecting'
        )
    },
    command: ['deploy', 'domains', 'redirect'],
    flags: a => [
      a.fqdn,
      ...(a.target ? [a.target] : ['--off']),
      ...app_or_project(a)
    ],
    write: true,
    shape: (d: any) => ({
      id: d.id,
      fqdn: d.fqdn,
      app_id: d.app_id ?? null,
      redirect: d.redirect ?? null
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    example: { fqdn: 'www.example.com', target: 'example.com' }
  },
  {
    name: 'set_app_https_redirect',
    title: 'Redirect HTTP to HTTPS for an app',
    description:
      "Turn on or off the redirect of plain HTTP to HTTPS on the same host, path and query (GET → 301, other methods → 308) for an app's faable.link and every custom domain that follows the app (set_domain_https_redirect can override one). New apps have it on. Takes effect within a couple of minutes; the app does not restart.",
    input: {
      app,
      project,
      on: z.boolean().describe('true: redirect plain HTTP; false: serve it')
    },
    command: ['deploy', 'apps', 'set'],
    flags: a => ['--https-redirect', a.on ? 'on' : 'off', ...target(a)],
    write: true,
    shape: (d: any) => ({
      id: d.id,
      name: d.name,
      url: d.url,
      https_redirect: d.https_redirect ?? false
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    example: { app: 'web', on: true }
  },
  {
    name: 'set_domain_https_redirect',
    title: 'Redirect HTTP to HTTPS on a domain',
    description:
      "A custom domain's own HTTP→HTTPS setting: `on` always redirects plain HTTP to HTTPS on the same host, `off` never does, `inherit` follows the app (the default). Not set_domain_redirect, which sends a domain to another one. A domain without a certificate yet is not redirected.",
    input: {
      app: optional_app,
      project,
      fqdn: z.string().describe('The domain, e.g. shop.example.com'),
      value: z.enum(['on', 'off', 'inherit'])
    },
    command: ['deploy', 'domains', 'https-redirect'],
    flags: a => [a.fqdn, a.value, ...app_or_project(a)],
    write: true,
    shape: (d: any) => ({
      id: d.id,
      fqdn: d.fqdn,
      app_id: d.app_id ?? null,
      https_redirect: d.https_redirect ?? null
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    example: { fqdn: 'shop.example.com', value: 'on' }
  },
  {
    name: 'add_waf_rule',
    title: 'Add a firewall rule',
    description:
      "Stop requests to an app at Faable's edge, before they reach (or wake) it. `action`: deny → 403 at the edge; sink → 404 answered by Faable without waking the app — use it to stop a keepalive pinger (find its IP with get_app_traffic `top_ips`) from keeping a free app awake, or for paths the app would 404 anyway; monitor → blocks nothing and reports what the rule would have stopped (list_waf_rules, the dashboard's Firewall tab), the safe first step; limit → requests over `rate` get a 429; allow → a path Faable blocks for every app (e.g. *.zip) reaches this app (path only). Select by `pattern` (anchored path regex), `user_agent`, `query` (a parameter name) or `client_ip` (address or CIDR, at most a /16 or an IPv6 /48), or a pattern AND one of them. `client_ip` is the connecting address, never X-Forwarded-For; when a custom domain sits behind the user's own proxy (Cloudflare's orange cloud) that address is the proxy's, and blocking it blocks part of every visitor. `client_ip` is not for limit or allow, nor with user_agent or query. Takes ~20 s to reach the edge. Returns the app's rules after the write.",
    input: {
      app,
      project,
      action: z.enum(['deny', 'sink', 'monitor', 'limit', 'allow']),
      pattern: z
        .string()
        .optional()
        .describe('Anchored path regex, e.g. ^/wp-admin or ^/$'),
      user_agent: z
        .string()
        .optional()
        .describe('RE2 fragment matched against User-Agent, e.g. YisouSpider'),
      query: z
        .string()
        .optional()
        .describe('Literal query parameter name, e.g. rest_route'),
      client_ip: z
        .string()
        .optional()
        .describe(
          'IPv4/IPv6 address or CIDR, e.g. 203.0.113.7 or 203.0.113.0/24'
        ),
      rate: z
        .string()
        .regex(/^\d+\/[a-z]+$/i)
        .optional()
        .describe(
          'limit only (required there): requests per second or minute, e.g. 10/m or 5/s'
        ),
      per: z
        .enum(['ip', 'rule'])
        .optional()
        .describe(
          'limit only: one count per client IP (default) or one shared by all clients'
        ),
      description: z
        .string()
        .max(500)
        .optional()
        .describe('Why the rule exists'),
      force: z
        .boolean()
        .optional()
        .describe(
          'Accept a user_agent that also matches a known search/AI crawler or uptime monitor, or a query parameter that carries an auth flow. Only when the user confirmed it.'
        )
    },
    command: ['deploy', 'waf', 'add'],
    flags: a => [
      '--action',
      a.action,
      ...optText('--pattern', a.pattern),
      ...optText('--user-agent', a.user_agent),
      ...optText('--query', a.query),
      ...optText('--ip', a.client_ip),
      ...opt('--rate', a.rate),
      ...opt('--per', a.per),
      ...optText('--description', a.description),
      ...(a.force ? ['--force'] : []),
      ...target(a)
    ],
    write: true,
    untrusted: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    example: {
      app: 'web',
      action: 'sink',
      pattern: '^/$',
      client_ip: '203.0.113.7',
      description: 'keepalive pinger'
    }
  },
  {
    name: 'remove_waf_rule',
    title: 'Remove a firewall rule',
    description:
      "Remove one of the app's own WAF rules, addressed by everything that defines it: the same `pattern`, `user_agent`, `query` and `client_ip` it has in list_waf_rules (an address may be given as typed: 203.0.113.7/32 finds 203.0.113.7). `action` only when the same selector exists with two actions. Matching requests reach the app again within ~20 s.",
    input: {
      app,
      project,
      pattern: z
        .string()
        .regex(/^[^-]/, 'cannot start with "-"')
        .optional()
        .describe('The exact pattern of the rule'),
      user_agent: z.string().optional(),
      query: z.string().optional(),
      client_ip: z.string().optional(),
      action: z.enum(['deny', 'sink', 'monitor', 'limit', 'allow']).optional()
    },
    command: ['deploy', 'waf', 'rm'],
    flags: a => [
      ...(a.pattern ? [a.pattern] : []),
      ...optText('--user-agent', a.user_agent),
      ...optText('--query', a.query),
      ...optText('--ip', a.client_ip),
      ...opt('--action', a.action),
      ...target(a)
    ],
    write: true,
    untrusted: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: { app: 'web', pattern: '^/$', client_ip: '203.0.113.7' }
  },
  {
    name: 'configure_repo',
    title: 'Configure how an app deploys',
    description:
      'Change the deploy branch, the monorepo root directory ("" clears it) or the deploy mode (push: every push; ci: once CI tags a release; workflow: the repo\'s own GitHub workflow). Applies to the next deploy.',
    input: {
      app,
      project,
      branch: z.string().optional(),
      root_dir: z.string().optional(),
      mode: z.enum(['push', 'ci', 'workflow']).optional()
    },
    command: ['deploy', 'apps', 'set'],
    flags: a => [
      ...opt('--branch', a.branch),
      ...(a.root_dir !== undefined ? ['--root-dir', a.root_dir] : []),
      ...opt('--mode', a.mode),
      ...target(a)
    ],
    write: true,
    shape: app_row,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: {
      app: 'web',
      branch: 'release',
      root_dir: 'apps/web',
      mode: 'push'
    }
  },
  {
    name: 'link_repo',
    title: 'Link a repository to an app',
    description:
      'Link a GitHub repository to an app that already exists, so a push deploys it (for a new app, create_app does both). What is live keeps serving until the next push — linking starts no deploy. Needs the Faable GitHub App installed on the repository; if not, the error says what to fix.',
    input: {
      app,
      repo: z.string().describe('GitHub repository, owner/repo'),
      branch: z
        .string()
        .optional()
        .describe('Branch to deploy (defaults to the repository default)'),
      project
    },
    command: ['deploy', 'link'],
    flags: a => ['--repo', a.repo, ...opt('--branch', a.branch), ...target(a)],
    write: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: { app: 'web', repo: 'acme/web', branch: 'main' }
  },
  {
    name: 'delete_app',
    title: 'Delete an app',
    description:
      "Delete an app, as the dashboard's Delete app does: its deployments, domains and secrets go with it and its URL stops being served. It cannot be undone — confirm with the user which app (get_app) before calling it. Only on the local server with `faable mcp --writes`.",
    input: { app, project },
    command: ['deploy', 'apps', 'rm'],
    flags: a => ['--yes', ...target(a)],
    write: true,
    // The hosted server deletes nothing (docs/cli.md and the landing say so):
    // deleting stays with whoever runs the MCP on their own machine and
    // passed --writes.
    local_only: true,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: true
    },
    example: { app: 'web' }
  },
  {
    name: 'deploy_directory',
    title: 'Deploy a local directory',
    description:
      "Upload a directory of this machine and deploy it (`faable deploy`): Faable builds it and serves it. Any folder works, a git repository or not — in a plain folder its .gitignore files apply, and node_modules and .env files stay out. Pass `app` to deploy to an existing app, or `create` to make a new one with that name: a name already used in the project is refused (deploy to that app instead), and if the deploy cannot start the new app is removed, so a retry never leaves an empty one. Waits until it is live and returns the URL — or why it failed and whether that is the user's code (`user`) or Faable (`platform`). Only on the local server (`npx @faable/faable mcp`). Prefer create_app/deploy_app when the code is on GitHub: a push then deploys on its own.",
    input: {
      workdir: z
        .string()
        .regex(/^\//, 'an absolute path')
        .describe('Absolute path of the directory to deploy'),
      app: z.string().optional().describe('Existing app id, name or slug'),
      create: z
        .string()
        .optional()
        .describe(
          'Name of a NEW app to create and deploy to (instead of `app`)'
        ),
      project
    },
    command: ['deploy', 'launch'],
    flags: a => [
      '--workdir',
      a.workdir,
      ...opt('--app', a.app),
      ...optText('--create', a.create),
      '--yes',
      ...scope(a)
    ],
    write: true,
    local_only: true,
    timeout_ms: 900_000,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true
    },
    example: { workdir: '/home/me/web', app: 'web' }
  }
]
