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
import { CONNECTION_TYPES } from './commands/auth/connections/body'

// The MCP tools of Faable Auth: each one is a CLI command (cli-mcp's run_cli.ts)
// with its flags and what of its JSON the agent gets back. Descriptions are
// written for the model choosing a tool: what the task is, not which endpoint
// answers it (arch/deploy/mcp-server-faable.md).

// ── Faable Auth ─────────────────────────────────────────────────────────────

const tenant = z
  .string()
  .optional()
  .describe(
    "Auth tenant id (account_…). Defaults to the project's tenant (list_auth_tenants when it has several)."
  )

const auth_scope = (a: Args) => [...opt('--account', a.tenant), ...scope(a)]

const user_ref = z.string().describe('User id (user_…) or exact email')

const time = z.string().regex(/^(\d+[mhd]|\d{4}-\d{2}-\d{2}|\d{10,})$/)

const limit_flag = (a: Args, d = 50) => ['--limit', String(a.limit ?? d)]

const limit = z
  .number()
  .int()
  .min(1)
  .max(200)
  .optional()
  .describe('How many (default 50)')

const user_row = (u: any) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  email_verified: u.email_verified,
  suspended: !!u.suspended,
  suspended_reason: u.suspended ? u.suspended_reason : undefined,
  last_login: u.last_login ?? null,
  logins_count: u.logins_count,
  created_at: u.createdAt
})

const log_user = (l: any) =>
  typeof l.user === 'string'
    ? { user_id: l.user }
    : l.user
      ? { user_id: l.user.id, email: l.user.email, name: l.user.name }
      : {}

const AUTH_READ = { ...READ } as const

// A connection as the agent needs it: never its client secret.
const connection_row = (c: any) => ({
  id: c.id,
  connection_name: c.connection_name,
  connection_type: c.connection_type,
  enabled: !!c.enabled
})

// ── Auth APIs: the settings create_auth_api and update_auth_api take ────────
// Same names as the API fields; the CLI flag is the field in kebab case
// (src/commands/auth/apis/settings.ts).
const API_BOOLEANS = [
  'allow_offline_access',
  'skip_consent',
  'include_roles_in_access_token',
  'include_teams_in_access_token',
  'include_roles_in_id_token',
  'include_teams_in_id_token',
  'enforce_policies'
] as const

const api_settings_input = {
  token_lifetime: z
    .number()
    .int()
    .min(60)
    .max(60 * 60 * 24 * 30)
    .optional()
    .describe(
      'Access token lifetime in seconds, 60–2592000 (30 days). A new API gets 86400'
    ),
  description: z.string().max(512).optional(),
  rbac: z
    .boolean()
    .optional()
    .describe(
      'User tokens carry only the requested permissions their roles grant. On create it also sets the access_token_authz dialect'
    ),
  allow_offline_access: z
    .boolean()
    .optional()
    .describe('Clients may request offline_access and get a refresh_token'),
  skip_consent: z
    .boolean()
    .optional()
    .describe('Skip the consent screen for first-party clients'),
  include_roles_in_access_token: z
    .boolean()
    .optional()
    .describe("Access tokens carry a `roles` claim with the user's role names"),
  include_teams_in_access_token: z
    .boolean()
    .optional()
    .describe("Access tokens carry a `teams` claim with the user's team slugs"),
  include_roles_in_id_token: z
    .boolean()
    .optional()
    .describe(
      'id_tokens issued with an access token for this API carry `roles`'
    ),
  include_teams_in_id_token: z
    .boolean()
    .optional()
    .describe(
      'id_tokens issued with an access token for this API carry `teams`'
    ),
  enforce_policies: z
    .boolean()
    .optional()
    .describe(
      'Filter requested scopes against the permission catalog at issuance'
    )
}

const api_settings_flags = (a: Args) => [
  ...opt('--token-lifetime', a.token_lifetime),
  ...optText('--description', a.description),
  ...(a.rbac === undefined ? [] : [a.rbac ? '--rbac' : '--no-rbac']),
  ...API_BOOLEANS.flatMap(f => {
    const flag = f.replace(/_/g, '-')
    return a[f] === undefined ? [] : [a[f] ? `--${flag}` : `--no-${flag}`]
  })
]

const api_detail = (a: any) => ({
  id: a.id,
  name: a.name,
  identifier: a.identifier,
  description: a.description,
  token_lifetime: a.token_lifetime,
  token_dialect: a.token_dialect,
  rbac: !!a.rbac,
  ...Object.fromEntries(API_BOOLEANS.map(f => [f, !!a[f]])),
  permissions: (a.permissions ?? []).map((p: any) => p.value)
})

const AUTH_WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true
} as const

export const TOOLS: ToolDef[] = [
  // ── Faable Auth: the users of the project's Auth tenant ───────────────────
  {
    name: 'list_auth_tenants',
    title: 'List Auth tenants',
    description:
      'The Faable Auth tenants (user directories) of a project. Most projects have one and every Auth tool uses it; with several, pass the right one as `tenant`. A `disabled` tenant refuses every sign-in and change (reads still work); disabled_by `staff` means only support@faable.com can restore it, `owner` that it is enabled again from the dashboard.',
    input: { project },
    command: ['auth', 'accounts', 'list'],
    flags: scope,
    shape: page((a: any) => ({
      id: a.id,
      name: a.name,
      domain: a.domain,
      // Disabled: nobody signs in and writes get 403 account_disabled; reads
      // work. `staff`: only support@faable.com restores it.
      disabled: !!a.disabled_at,
      disabled_by: a.disabled_at ? (a.disabled_by ?? 'owner') : undefined
    })),
    annotations: AUTH_READ,
    example: { project: 'p' }
  },
  {
    name: 'list_auth_logins',
    title: 'Recent logins',
    description:
      "Who logged in to the app's Faable Auth, newest first: one row per login with the user's email, when, from which IP and with which method. Answers 'who logged in recently?' or 'did X log in today?'. For 'how many', use count_auth_users.",
    input: {
      since: time
        .optional()
        .describe('How far back: 30m, 24h, 7d, a date (default 24h)'),
      status: z
        .enum(['success', 'failed'])
        .optional()
        .describe('Only successful or only failed attempts (default: both)'),
      limit,
      tenant,
      project
    },
    command: ['auth', 'logs', 'list'],
    flags: a => [
      '--type',
      'user.login',
      '--since',
      a.since ?? '24h',
      ...opt('--status', a.status),
      '--expand-user',
      ...limit_flag(a),
      ...auth_scope(a)
    ],
    untrusted: true,
    shape: (d: any) => ({
      logins: (d?.data ?? []).map((l: any) => ({
        at: l.createdAt,
        ...log_user(l),
        status: l.status,
        ip: l.data?.ip,
        connection_type: l.data?.connection_type,
        client_id: l.data?.client_id
      })),
      has_more: !!d?.has_more
    }),
    annotations: AUTH_READ,
    example: { since: '7d', status: 'success', limit: 20, tenant: 'account_1' }
  },
  {
    name: 'count_auth_users',
    title: 'Count users',
    description:
      "How many users of the Auth tenant match: logged in since a time ('how many users logged in today / this week'), signed up since a time ('how many sign-ups this month'), suspended, or all of them. Counts users, not logins.",
    input: {
      last_login_since: time
        .optional()
        .describe('Logged in at or after: 24h, 7d, a date'),
      created_since: time
        .optional()
        .describe('Signed up at or after: 24h, 7d, a date'),
      created_until: time.optional().describe('Signed up at or before'),
      suspended: z.boolean().optional(),
      tenant,
      project
    },
    command: ['auth', 'users', 'list'],
    flags: a => [
      '--count',
      ...opt('--last-login-since', a.last_login_since),
      ...opt('--created-since', a.created_since),
      ...opt('--created-until', a.created_until),
      ...(a.suspended === undefined
        ? []
        : [a.suspended ? '--suspended' : '--no-suspended']),
      ...auth_scope(a)
    ],
    annotations: AUTH_READ,
    example: { last_login_since: '24h', created_since: '7d', suspended: false }
  },
  {
    name: 'list_auth_users',
    title: 'List users',
    description:
      'Users of the Auth tenant. Find one by email or text, list the suspended ones, or sort: `-last_login` (most recent login first), `last_login` (longest without logging in), `-logins_count` (most active), `-createdAt` (newest sign-ups, the default). Sorting by last_login leaves out users who never logged in.',
    input: {
      search: z.string().optional().describe('Text in name, email or phone'),
      email: z.string().optional().describe('Exact email'),
      suspended: z.boolean().optional(),
      sort: z
        .enum([
          '-last_login',
          'last_login',
          '-logins_count',
          '-createdAt',
          'createdAt'
        ])
        .optional(),
      last_login_since: time
        .optional()
        .describe('Logged in at or after: 24h, 7d, a date'),
      created_since: time.optional().describe('Signed up at or after'),
      limit,
      cursor,
      tenant,
      project
    },
    command: ['auth', 'users', 'list'],
    flags: a => [
      ...optText('-q', a.search),
      ...opt('--email', a.email),
      ...(a.suspended === undefined
        ? []
        : [a.suspended ? '--suspended' : '--no-suspended']),
      // `--sort=-x`: as two words yargs would read `-last_login` as flags.
      ...(a.sort ? [`--sort=${a.sort}`] : []),
      ...opt('--last-login-since', a.last_login_since),
      ...opt('--created-since', a.created_since),
      ...limit_flag(a),
      ...opt('--starting-after', a.cursor),
      ...auth_scope(a)
    ],
    // Names and emails are typed by the end users themselves.
    untrusted: true,
    shape: page(user_row),
    annotations: AUTH_READ,
    example: {
      search: 'ana',
      suspended: false,
      created_since: '30d',
      email: 'ana@example.com',
      sort: '-last_login',
      last_login_since: '7d',
      limit: 10,
      cursor: 'c'
    }
  },
  {
    name: 'get_auth_user',
    title: 'Get a user',
    description:
      "One user of the Auth tenant by id or email: profile, verification, suspension (and why), last login and login count, the social identities they sign in with, and `credentials` — the email/username they actually TYPE at the database (password) login. That login identifier can differ from the profile `email`; when it does, a login failing with the profile email is the bug. Use it to confirm who a user is before suspending them, or to see why they can't log in (together with list_auth_logs).",
    input: { user: user_ref, tenant, project },
    command: ['auth', 'users', 'get'],
    flags: a => [a.user, ...auth_scope(a)],
    untrusted: true,
    shape: (u: any) => ({
      ...user_row(u),
      phone: u.phone,
      last_ip: u.last_ip,
      // `auth users get --json` rows: { connection, connection_name,
      // identity_id, profile_data } — the provider account behind the user.
      identities: (u.identities ?? []).map((i: any) => ({
        connection: i.connection_name ?? i.connection,
        identity_id: i.identity_id,
        login: i.profile_data?.login,
        profile_url: i.profile_data?.html_url,
        account_created_at: i.profile_data?.created_at,
        provider_email: i.profile_data?.email
      })),
      credentials: (u.credentials ?? []).map((c: any) => ({
        connection: c.connection_name ?? c.connection,
        identifier: c.email ?? c.username
      }))
    }),
    annotations: AUTH_READ,
    example: { user: 'ana@example.com' }
  },
  {
    name: 'diagnose_auth_login',
    title: 'Diagnose a login identifier',
    description:
      "Given the exact email or username a person is trying to log in with, explain in one call whether it signs anyone in. `logs_in: true` → it is a real login identifier (so a failure is the password or a suspension, not the identifier). `logs_in: false` with `profile_email_only` populated → a user has that address as their PROFILE email but logs in with a different identifier (the usual trap: the address they were given is not the one on the account); `login_identifiers` lists what they must actually type. `suggestions` offers near matches when nothing matched. Use this first for 'X cannot log in'.",
    input: {
      identifier: z
        .string()
        .describe('The email or username the person is trying to log in with'),
      tenant,
      project
    },
    command: ['auth', 'users', 'diagnose'],
    flags: a => [a.identifier, ...auth_scope(a)],
    untrusted: true,
    annotations: AUTH_READ,
    example: { identifier: 'ana@personal.com' }
  },
  {
    name: 'list_auth_logs',
    title: 'Read the Auth audit log',
    description:
      "The Auth tenant's audit log, newest first: logins, failed logins (`status: failed`), sign-ups, password resets, admin changes (`type` prefix `admin.user`). Filter by user to answer 'why can't X log in?' — the failed attempts say why. On a failed login no user resolves, so each row also carries `attempted_identifier`: the email/username the person actually typed (diagnose_auth_login turns that into the account they should be using).",
    input: {
      email: z
        .string()
        .optional()
        .describe("Only this user's events (exact email)"),
      user: z.string().optional().describe('Only this user id (user_…)'),
      type: z
        .string()
        .optional()
        .describe('Exact event type, e.g. user.login, user.signup'),
      origin: z.string().optional().describe('Type prefix, e.g. oauth, admin'),
      status: z.enum(['success', 'failed', 'skipped', 'info']).optional(),
      since: time.optional().describe('30m, 24h, 7d or a date (default 7d)'),
      until: time.optional(),
      limit,
      tenant,
      project
    },
    command: ['auth', 'logs', 'list'],
    flags: a => [
      ...opt('--email', a.email),
      ...opt('--user', a.user),
      ...opt('--type', a.type),
      ...opt('--origin', a.origin),
      ...opt('--status', a.status),
      '--since',
      a.since ?? '7d',
      ...opt('--until', a.until),
      '--expand-user',
      ...limit_flag(a),
      ...auth_scope(a)
    ],
    untrusted: true,
    shape: (d: any) => ({
      events: (d?.data ?? []).map((l: any) => {
        const resolved = log_user(l)
        // The identifier the person TYPED. On a failed login no user resolves,
        // so this is the only record of who tried and with what address —
        // surface it when it adds something the resolved user does not.
        const tried = l.data?.email
        return {
          at: l.createdAt,
          type: l.type,
          status: l.status,
          ...resolved,
          ...(tried && tried !== (resolved as { email?: string }).email
            ? { attempted_identifier: tried }
            : {}),
          message: l.message,
          ip: l.data?.ip
        }
      }),
      has_more: !!d?.has_more
    }),
    annotations: AUTH_READ,
    example: {
      email: 'ana@example.com',
      type: 'user.login',
      origin: 'oauth',
      status: 'failed',
      since: '24h',
      until: '2026-10-05',
      limit: 20
    }
  },
  {
    name: 'list_auth_sessions',
    title: "List a user's sessions",
    description:
      'The devices a user is signed in on (one row per login session): IP, device, last activity and whether it is still active.',
    input: {
      user: user_ref,
      active: z
        .boolean()
        .optional()
        .describe('Only active sessions (default true)'),
      tenant,
      project
    },
    command: ['auth', 'sessions', 'list'],
    flags: a => [
      '--user',
      a.user,
      ...(a.active === false ? [] : ['--active']),
      '--limit',
      '50',
      ...auth_scope(a)
    ],
    untrusted: true,
    shape: page((s: any) => ({
      id: s.id,
      status: s.status,
      ip: s.ip,
      device: s.device_name ?? s.user_agent,
      last_seen_at: s.last_seen_at,
      created_at: s.createdAt
    })),
    annotations: AUTH_READ,
    example: { user: 'ana@example.com', active: true }
  },
  {
    name: 'list_auth_connections',
    title: 'List login methods',
    description:
      'How users can log in to the Auth tenant: social providers (Google, GitHub…), passwordless (email or SMS codes) and username/password, and which are enabled.',
    input: { tenant, project },
    command: ['auth', 'connections', 'list'],
    flags: a => ['--limit', '100', ...auth_scope(a)],
    annotations: AUTH_READ,
    example: { tenant: 'account_1' }
  },
  {
    name: 'list_auth_clients',
    title: 'List Auth applications',
    description:
      'The applications (OAuth clients) of the Auth tenant: web apps, SPAs, native apps and machine-to-machine clients, with the signup bot protection each one applies (`signup_protection`) and whether its riskiest signups also hold a button (`signup_manual_challenge`).',
    input: { search: z.string().optional(), tenant, project },
    command: ['auth', 'clients', 'list'],
    flags: a => [
      ...optText('-q', a.search),
      '--limit',
      '100',
      ...auth_scope(a)
    ],
    shape: page((c: any) => ({
      id: c.id,
      client_id: c.client_id,
      name: c.name,
      application_type: c.application_type,
      grant_types: c.grant_types,
      // Absent on clients created before the setting existed: those are off.
      signup_protection: c.signup_protection ?? 'off',
      signup_manual_challenge: c.signup_manual_challenge ?? 'off'
    })),
    annotations: AUTH_READ,
    example: { search: 'web', tenant: 'account_1' }
  },

  // ── Faable Auth: roles and API permissions (RBAC) ─────────────────────────
  {
    name: 'list_auth_roles',
    title: 'List roles',
    description:
      'Roles of the Auth tenant and how many API permissions each grants. A role assigned to a user gives them its permissions in tokens for APIs with RBAC on; team roles grant none. Use get_auth_role for what one role grants and who holds it.',
    input: { limit, cursor, tenant, project },
    command: ['auth', 'roles', 'list'],
    flags: a => [
      ...limit_flag(a),
      ...opt('--starting-after', a.cursor),
      ...auth_scope(a)
    ],
    shape: page((r: any) => ({
      id: r.id,
      name: r.name,
      description: r.description || undefined,
      permissions: r.permissions?.length ?? 0
    })),
    annotations: AUTH_READ,
    example: { limit: 10, cursor: 'c' }
  },
  {
    name: 'get_auth_role',
    title: 'Get a role',
    description:
      'One role of the Auth tenant, by id or exact name: the API permissions it grants (with their API) and the users it is assigned to.',
    input: {
      role: z.string().describe('Role id (role_…) or exact name'),
      tenant,
      project
    },
    command: ['auth', 'roles', 'get'],
    flags: a => [a.role, ...auth_scope(a)],
    untrusted: true,
    shape: (r: any) => ({
      id: r.id,
      name: r.name,
      description: r.description || undefined,
      permissions: (r.permissions ?? []).map((p: any) => ({
        value: p.value,
        api: p.api_identifier
      })),
      users: r.users
    }),
    annotations: AUTH_READ,
    example: { role: 'support' }
  },
  {
    name: 'get_auth_user_access',
    title: "Get a user's roles and permissions",
    description:
      "What a user of the Auth tenant may do: the roles assigned to them and the API permissions those roles grant, with the role behind each one. Answers 'why can (or can't) X do Y?'. A token carries the permissions the client requests that the user holds, for APIs with RBAC on.",
    input: { user: user_ref, tenant, project },
    command: ['auth', 'users', 'permissions'],
    flags: a => [a.user, ...auth_scope(a)],
    shape: (rows: any) =>
      (Array.isArray(rows) ? rows : []).map((p: any) => ({
        value: p.value,
        api: p.api_identifier,
        roles: (p.roles ?? []).map((r: any) => r.name)
      })),
    annotations: AUTH_READ,
    example: { user: 'ana@example.com' }
  },
  {
    name: 'list_auth_apis',
    title: 'List APIs',
    description:
      'APIs (resource servers) of the Auth tenant: the audience each token is issued for, its token dialect, whether RBAC is on and how many permissions its catalog has.',
    input: { limit, cursor, tenant, project },
    command: ['auth', 'apis', 'list'],
    flags: a => [
      ...limit_flag(a),
      ...opt('--starting-after', a.cursor),
      ...auth_scope(a)
    ],
    shape: page((a: any) => ({
      id: a.id,
      name: a.name,
      identifier: a.identifier,
      token_dialect: a.token_dialect,
      rbac: !!a.rbac,
      permissions: (a.permissions ?? []).map((p: any) => p.value)
    })),
    annotations: AUTH_READ,
    example: { limit: 10, cursor: 'c' }
  },
  // ── Faable Auth writes: only with `faable mcp --writes` ───────────────────
  {
    name: 'create_auth_role',
    title: 'Create a role',
    description:
      'Create a role in the Auth tenant. It grants nothing until you give it permissions with update_auth_role_permissions.',
    input: {
      name: z.string().min(1).max(120).describe('Role name, e.g. support'),
      description: z.string().max(512).optional(),
      tenant,
      project
    },
    command: ['auth', 'roles', 'create'],
    flags: a => [
      // A name may start with "-": glued with "=" it can only be the value.
      `--name=${a.name}`,
      ...optText('--description', a.description),
      ...auth_scope(a)
    ],
    write: true,
    // Role writes hand permissions to end users: never on the hosted
    // server, whose token only reads roles (api tenant_access.ts).
    local_only: true,
    annotations: { ...AUTH_WRITE, idempotentHint: false },
    example: { name: 'support', description: 'Support staff' }
  },
  {
    name: 'update_auth_role_permissions',
    title: "Change a role's permissions",
    description:
      "Grant (`add`) or revoke (`remove`) permissions of ONE API on a role. Each must be in that API's catalog (see list_auth_apis). Everyone who holds the role gets the change in their next tokens, refreshes included.",
    input: {
      role: z.string().describe('Role id (role_…) or exact name'),
      api: z
        .string()
        .describe(
          'API id (api_…) or identifier (audience URL) the permissions belong to'
        ),
      add: z.array(z.string()).optional(),
      remove: z.array(z.string()).optional(),
      tenant,
      project
    },
    command: ['auth', 'roles', 'permissions'],
    flags: a => [
      a.role,
      '--api',
      a.api,
      ...(a.add ?? []).flatMap((p: string) => ['--add', p]),
      ...(a.remove ?? []).flatMap((p: string) => ['--rm', p]),
      ...auth_scope(a)
    ],
    write: true,
    // Role writes hand permissions to end users: never on the hosted
    // server, whose token only reads roles (api tenant_access.ts).
    local_only: true,
    shape: (rows: any) =>
      (Array.isArray(rows) ? rows : []).map((p: any) => ({
        value: p.value,
        api: p.api_identifier
      })),
    annotations: AUTH_WRITE,
    example: {
      role: 'support',
      api: 'https://api.example.com',
      add: ['tickets:write'],
      remove: ['tickets:admin']
    }
  },
  {
    name: 'create_auth_api',
    title: 'Create an API',
    description:
      'Create an API (resource server) in the Auth tenant: the audience clients request tokens for. The identifier becomes the `aud` claim and cannot change later. Settings left out take the defaults (tokens last 86400 s, no roles or teams claims).',
    input: {
      identifier: z
        .string()
        .regex(/^[^-]/, 'cannot start with "-"')
        .describe(
          'Audience URL, e.g. https://api.example.com (cannot change later)'
        ),
      name: z
        .string()
        .max(120)
        .optional()
        .describe('Display name (defaults to the identifier)'),
      permissions: z
        .array(z.string())
        .optional()
        .describe('Its permission catalog, e.g. tickets:read'),
      ...api_settings_input,
      tenant,
      project
    },
    command: ['auth', 'apis', 'create'],
    flags: a => [
      a.identifier,
      ...optText('--name', a.name),
      ...(a.permissions ?? []).flatMap((p: string) => [`--permission=${p}`]),
      ...api_settings_flags(a),
      ...auth_scope(a)
    ],
    shape: api_detail,
    write: true,
    // API writes change what every token of the tenant carries: never on the
    // hosted server, whose token only reads APIs (api tenant_access.ts).
    local_only: true,
    annotations: { ...AUTH_WRITE, idempotentHint: false },
    example: {
      identifier: 'https://api.example.com',
      permissions: ['tickets:read'],
      token_lifetime: 3600,
      include_roles_in_access_token: true
    }
  },
  {
    name: 'update_auth_api',
    title: "Change an API's settings",
    description:
      "Change an API's token settings: token lifetime, RBAC, the roles and teams claims, offline access, consent, description. Only the settings passed change. Applies to tokens issued from now on; tokens already issued keep theirs until they expire. The identifier cannot change. The permission catalog is not edited here.",
    input: {
      api: z.string().describe('API id (api_…) or identifier (audience URL)'),
      ...api_settings_input,
      tenant,
      project
    },
    command: ['auth', 'apis', 'update'],
    flags: a => [a.api, ...api_settings_flags(a), ...auth_scope(a)],
    shape: api_detail,
    write: true,
    // See create_auth_api.
    local_only: true,
    annotations: AUTH_WRITE,
    example: {
      api: 'https://api.example.com',
      token_lifetime: 3600,
      include_teams_in_access_token: true
    }
  },
  {
    name: 'update_auth_user_roles',
    title: "Change a user's roles",
    description:
      "Assign (`add`) or remove (`remove`) roles of a user of the Auth tenant. Their permissions reach the user's next tokens, refreshes included; tokens already issued keep theirs until they expire. Confirm with get_auth_user that it is the right person first.",
    input: {
      user: user_ref,
      add: z.array(z.string()).optional().describe('Role ids or exact names'),
      remove: z
        .array(z.string())
        .optional()
        .describe('Role ids or exact names'),
      tenant,
      project
    },
    command: ['auth', 'users', 'roles'],
    flags: a => [
      a.user,
      ...(a.add ?? []).flatMap((r: string) => ['--add', r]),
      ...(a.remove ?? []).flatMap((r: string) => ['--rm', r]),
      ...auth_scope(a)
    ],
    write: true,
    // Role writes hand permissions to end users: never on the hosted
    // server, whose token only reads roles (api tenant_access.ts).
    local_only: true,
    shape: (rows: any) =>
      (Array.isArray(rows) ? rows : []).map((r: any) => ({
        id: r.id,
        name: r.name
      })),
    annotations: AUTH_WRITE,
    example: { user: 'ana@example.com', add: ['support'], remove: ['viewer'] }
  },
  {
    name: 'suspend_auth_user',
    title: 'Suspend a user',
    description:
      'Suspend one user of the Auth tenant: they can no longer log in, and their sessions and refresh tokens stop working (access tokens already issued live until they expire). Reversible with reinstate_auth_user. Confirm with get_auth_user that it is the right person first, and say why in `reason` — it is recorded on the user.',
    input: {
      user: user_ref,
      reason: z.string().max(512).describe('Why — recorded on the user'),
      tenant,
      project
    },
    command: ['auth', 'users', 'suspend'],
    flags: a => [
      a.user,
      ...optText('--reason', a.reason),
      '--yes',
      ...auth_scope(a)
    ],
    write: true,
    annotations: AUTH_WRITE,
    example: { user: 'ana@example.com', reason: 'chargeback' }
  },
  {
    name: 'reinstate_auth_user',
    title: 'Reinstate a user',
    description: 'Lift the suspension of a user: they can log in again.',
    input: { user: user_ref, tenant, project },
    command: ['auth', 'users', 'reinstate'],
    flags: a => [a.user, '--yes', ...auth_scope(a)],
    write: true,
    annotations: AUTH_WRITE,
    example: { user: 'ana@example.com' }
  },
  {
    name: 'revoke_auth_sessions',
    title: 'Sign a user out everywhere',
    description:
      "End every active session of a user (the 'sign out of all devices' button): they have to log in again on each device. Access tokens already issued live until they expire.",
    input: { user: user_ref, tenant, project },
    command: ['auth', 'sessions', 'revoke'],
    flags: a => ['--user', a.user, '--yes', ...auth_scope(a)],
    write: true,
    annotations: AUTH_WRITE,
    example: { user: 'ana@example.com' }
  },
  {
    name: 'update_auth_client_fields',
    title: "Change an app's profile fields",
    description:
      "Declare which custom profile fields the users of one Auth application may write on themselves (auth-js `updateProfile`, stored in user_metadata[\"faable.com/fields\"]). `add` takes `key`, `key:string:120` or `key:enum:a,b,c`; re-adding a key replaces it. `inherit: true` drops the app's own list and uses the tenant's again. An app's own list replaces the tenant's for that app. Only the fields: the app's URLs and settings are not changed here.",
    input: {
      client: z
        .string()
        .describe(
          'The application: client resource id (client_…) or OAuth client_id'
        ),
      add: z
        .array(z.string())
        .max(20)
        .optional()
        .describe(
          'Fields to declare: key, key:string[:max_length] or key:enum:a,b,c'
        ),
      remove: z
        .array(z.string())
        .max(20)
        .optional()
        .describe('Field keys to stop accepting'),
      inherit: z
        .boolean()
        .optional()
        .describe("Drop the app's own list and use the tenant's"),
      tenant,
      project
    },
    command: ['auth', 'clients', 'update'],
    flags: a => [
      a.client,
      ...(a.add ?? []).flatMap((f: string) => ['--add-field', f]),
      ...(a.remove ?? []).flatMap((k: string) => ['--remove-field', k]),
      ...(a.inherit ? ['--inherit-fields'] : []),
      ...auth_scope(a)
    ],
    shape: (c: any) => ({
      id: c.id,
      client_id: c.client_id,
      name: c.name,
      profile_fields: c.profile_fields ?? null
    }),
    write: true,
    annotations: AUTH_WRITE,
    example: {
      client: 'client_1',
      add: ['profile:enum:student,teacher'],
      remove: ['school']
    }
  },
  {
    name: 'update_auth_client_login',
    title: 'Change how users sign in to an app',
    description:
      "Choose which login methods one Auth application offers: which connections (by id or name, as list_auth_connections shows them) and whether the passkey button appears. `only` keeps exactly those connections and removes the rest; `disable`/`enable` change one at a time. A removed connection is refused at /authorize too, not just hidden. `passkey` needs the Pro plan. `inherit: true` drops the app's own settings and follows the tenant's again. Settings not mentioned keep their current value.",
    input: {
      client: z
        .string()
        .describe(
          'The application: client resource id (client_…) or OAuth client_id'
        ),
      only: z
        .array(z.string())
        .max(50)
        .optional()
        .describe('Offer exactly these connections (id or name)'),
      disable: z
        .array(z.string())
        .max(50)
        .optional()
        .describe('Connections (id or name) to stop offering'),
      enable: z
        .array(z.string())
        .max(50)
        .optional()
        .describe('Removed connections (id or name) to offer again'),
      passkey: z
        .enum(['on', 'off', 'inherit'])
        .optional()
        .describe('Passkey sign-in button; inherit follows the tenant'),
      inherit: z
        .boolean()
        .optional()
        .describe("Drop the app's own login methods and use the tenant's"),
      tenant,
      project
    },
    command: ['auth', 'clients', 'update'],
    flags: a => [
      a.client,
      ...(a.only ?? []).flatMap((c: string) => ['--only-connections', c]),
      ...(a.disable ?? []).flatMap((c: string) => ['--disable-connection', c]),
      ...(a.enable ?? []).flatMap((c: string) => ['--enable-connection', c]),
      ...opt('--passkey-login', a.passkey),
      ...(a.inherit ? ['--inherit-login-methods'] : []),
      ...auth_scope(a)
    ],
    shape: (c: any) => ({
      id: c.id,
      client_id: c.client_id,
      name: c.name,
      login_methods: c.login_methods ?? null
    }),
    write: true,
    annotations: AUTH_WRITE,
    example: {
      client: 'client_1',
      only: ['OTP'],
      passkey: 'on'
    }
  },
  {
    name: 'create_auth_connection',
    title: 'Add a login method',
    description:
      'Create a login method (connection) in the Auth tenant: `passwordless_email` (a code by email), `database` (username and password), a social provider (google_oauth2, github, microsoft, apple…) or `oidc` (any OpenID Connect identity provider, with `issuer`, `client_id` and `client_secret`). Apple takes `client_id` (its Services ID), the .p8 key as `client_secret`, `apple_team_id` and `apple_key_id`. A tenant created since 2026-12-14 starts with `email` (passwordless_email) and `database`; an older one may have none, and its apps fail at login with "has no login method available" until one exists. Google, GitHub and Microsoft work without a client_id (Faable\'s shared app). Every app of the tenant offers it unless it removed it (update_auth_client_login). Check list_auth_connections first so you do not create a duplicate.',
    input: {
      name: z
        .string()
        .min(1)
        .max(120)
        .describe('Connection name, e.g. email or google'),
      type: z.enum(CONNECTION_TYPES),
      enabled: z.boolean().optional().describe('Create it on (default) or off'),
      client_id: z
        .string()
        .optional()
        .describe("Social/oidc: the client id of the user's own OAuth app"),
      client_secret: z
        .string()
        .optional()
        .describe(
          "Social/oidc: the client secret of the user's own OAuth app (Apple: the .p8 key). Sent on stdin; never returned"
        ),
      issuer: z.string().optional().describe('oidc: the issuer URL'),
      apple_team_id: z
        .string()
        .optional()
        .describe('apple: the Apple Developer Team ID'),
      apple_key_id: z
        .string()
        .optional()
        .describe(
          "apple: the Key ID of the .p8 key passed as client_secret. Faable signs Apple's client secret with that key"
        ),
      scope: z
        .array(z.string())
        .max(30)
        .optional()
        .describe("OAuth scopes (default: the provider's)"),
      disable_signup: z
        .boolean()
        .optional()
        .describe('Only existing users may log in with it'),
      tenant,
      project
    },
    command: ['auth', 'connections', 'create'],
    flags: a => [
      // A name may start with "-": glued with "=" it can only be the value.
      `--name=${a.name}`,
      '--type',
      a.type,
      ...(a.enabled === false ? ['--no-enabled'] : []),
      ...optText('--client-id', a.client_id),
      // The secret goes on stdin, never in argv.
      ...(a.client_secret ? ['--client-secret-file', '-'] : []),
      ...optText('--issuer', a.issuer),
      ...optText('--apple-team-id', a.apple_team_id),
      ...optText('--apple-key-id', a.apple_key_id),
      ...(a.scope ?? []).flatMap((s: string) => [`--scope=${s}`]),
      ...(a.disable_signup === undefined
        ? []
        : [a.disable_signup ? '--disable-signup' : '--no-disable-signup']),
      ...auth_scope(a)
    ],
    stdin: a => a.client_secret ?? '',
    shape: connection_row,
    write: true,
    // The hosted token only reads connections (api tenant_access.ts): a
    // login method decides who gets into every app of the tenant.
    local_only: true,
    annotations: { ...AUTH_WRITE, idempotentHint: false },
    example: { name: 'email', type: 'passwordless_email' }
  },
  {
    name: 'update_auth_connection',
    title: 'Turn a login method on or off',
    description:
      'Enable or disable one login method (connection) of the Auth tenant, by id or name as list_auth_connections shows them. Off is reversible: the connection and the identities linked to it stay, but nobody can log in with it until it is on again — confirm with the user before turning off the only one an app offers. To hide it on a single app instead, use update_auth_client_login.',
    input: {
      connection: z.string().describe('Connection id (connection_…) or name'),
      enabled: z.boolean(),
      tenant,
      project
    },
    command: ['auth', 'connections', 'update'],
    flags: a => [
      a.connection,
      a.enabled ? '--enabled' : '--no-enabled',
      ...auth_scope(a)
    ],
    shape: connection_row,
    write: true,
    // See create_auth_connection.
    local_only: true,
    annotations: AUTH_WRITE,
    example: { connection: 'email', enabled: false }
  },
  {
    name: 'update_auth_client_signup_protection',
    title: "Change an app's signup bot protection",
    description:
      "Set how one Auth application protects its signups and passwordless codes from bots: `off` relies on Actions only; `on_risk` asks for a proof-of-work challenge when the request looks automated (Tor, datacenter, odd user agent); `always` makes every signup and code to a new address solve it, and refuses client libraries older than @faable/auth-js 3.4.0 — check the app's auth-js version before choosing it. `manual_challenge: high_band` also asks the riskiest of those requests to press and hold a button for 1.5 s (only while `mode` is not `off`; libraries older than auth-js 3.22.0 get the hardest proof of work instead). Pass `mode`, `manual_challenge` or both. Nothing else on the app changes.",
    input: {
      client: z
        .string()
        .describe(
          'The application: client resource id (client_…) or OAuth client_id'
        ),
      mode: z
        .enum(['off', 'on_risk', 'always'])
        .optional()
        .describe('off, on_risk (new apps start here) or always'),
      manual_challenge: z
        .enum(['off', 'high_band'])
        .optional()
        .describe(
          'off (default) or high_band: the riskiest signups and codes also hold a button'
        ),
      tenant,
      project
    },
    command: ['auth', 'clients', 'update'],
    flags: a => [
      a.client,
      ...opt('--signup-protection', a.mode),
      ...opt('--manual-challenge', a.manual_challenge),
      ...auth_scope(a)
    ],
    shape: (c: any) => ({
      id: c.id,
      client_id: c.client_id,
      name: c.name,
      signup_protection: c.signup_protection ?? 'off',
      signup_manual_challenge: c.signup_manual_challenge ?? 'off'
    }),
    write: true,
    annotations: AUTH_WRITE,
    example: { client: 'client_1', mode: 'always' }
  },
  {
    name: 'send_password_setup',
    title: 'Send a password setup email',
    description:
      'Send a user the email (or code) to set or reset their password — to invite a user created by hand, or to unblock one who forgot it.',
    input: {
      user: user_ref,
      channel: z.enum(['email', 'sms', 'whatsapp']).optional(),
      tenant,
      project
    },
    command: ['auth', 'users', 'password-setup'],
    flags: a => [
      a.user,
      ...opt('--channel', a.channel),
      '--yes',
      ...auth_scope(a)
    ],
    write: true,
    annotations: { ...AUTH_WRITE, idempotentHint: false },
    example: { user: 'ana@example.com', channel: 'email' }
  },
  {
    name: 'update_auth_user',
    title: 'Update a user profile',
    description:
      "Change a user's profile: `email`, `name`, `email_verified`. Changing `email` also moves their database login identifier (the email they type at the password login) so sign-in keeps working — pass `profile_only: true` to change only the profile email and leave the login identifier. Use this when someone cannot log in because the address they were given is not the one on their account. Confirm the person first with get_auth_user.",
    input: {
      user: user_ref,
      email: z
        .string()
        .optional()
        .describe(
          'New email — also the database login identifier unless profile_only'
        ),
      name: z.string().optional(),
      email_verified: z
        .boolean()
        .optional()
        .describe(
          'Mark the email verified (true) or clear verification (false)'
        ),
      profile_only: z
        .boolean()
        .optional()
        .describe(
          'With email, change only the profile email, not the login identifier'
        ),
      connection: z
        .string()
        .optional()
        .describe(
          'Database connection id or name, when the user has more than one credential'
        ),
      tenant,
      project
    },
    command: ['auth', 'users', 'update'],
    flags: a => [
      a.user,
      ...opt('--email', a.email),
      ...opt('--name', a.name),
      ...(a.email_verified === undefined
        ? []
        : [a.email_verified ? '--email-verified' : '--no-email-verified']),
      ...(a.profile_only ? ['--profile-only'] : []),
      ...opt('--connection', a.connection),
      '--yes',
      ...auth_scope(a)
    ],
    write: true,
    annotations: { ...AUTH_WRITE, idempotentHint: true },
    example: { user: 'ana@example.com', email: 'ana@new.com' }
  },
  {
    name: 'set_auth_user_password',
    title: "Set a user's password",
    description:
      "Set a user's database password directly, to a value you choose or one this tool generates. Use it only when the person cannot receive a password-setup link at all (e.g. the email on the account does not exist) — with a link they pick their own password and it never passes through anyone else. Pass `generate: true` to get a strong password back once, or put the exact password in `password`. The password is sent to the CLI over stdin, never in the command line; it is returned only when generated.",
    input: {
      user: user_ref,
      password: z
        .string()
        .optional()
        .describe(
          'The exact new password. Omit and set generate:true to have one made.'
        ),
      generate: z
        .boolean()
        .optional()
        .describe('Generate a strong password and return it once'),
      connection: z
        .string()
        .optional()
        .describe(
          'Database connection id or name, when the user has more than one credential'
        ),
      tenant,
      project
    },
    command: ['auth', 'users', 'set-password'],
    flags: a => [
      a.user,
      ...(a.generate ? ['--generate'] : []),
      ...opt('--connection', a.connection),
      '--yes',
      ...auth_scope(a)
    ],
    // The password goes on stdin, never in argv. Nothing is piped for the
    // generate path (the CLI makes its own and never reads stdin then).
    stdin: a => (a.generate ? undefined : (a.password as string | undefined)),
    write: true,
    annotations: { ...AUTH_WRITE, idempotentHint: false },
    example: { user: 'ana@example.com', generate: true }
  },
  {
    name: 'get_auth_recovery_link',
    title: 'Get a password-reset link',
    description:
      'Mint a fresh password-reset link for a user and return it, so you can hand it over by another channel when the reset email will not reach them (e.g. the address on the account is not a real inbox). This ALSO sends the standard reset email. The link lets whoever holds it set the password, so treat it like a password; it works once, until used or expired. Returns `link` (email channel only), `ticket_id` and `channel`.',
    input: { user: user_ref, tenant, project },
    command: ['auth', 'users', 'password-setup'],
    flags: a => [a.user, '--print', '--yes', ...auth_scope(a)],
    shape: (r: any) => ({
      link: r.link,
      ticket_id: r.ticket_id,
      channel: r.channel,
      user_id: r.user_id
    }),
    write: true,
    annotations: { ...AUTH_WRITE, idempotentHint: false },
    example: { user: 'ana@example.com' }
  }
]
