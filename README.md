<p align="center">
  <a href="https://faable.com/docs/cli">
    <img src="https://raw.githubusercontent.com/faablecloud/faable/main/.github/assets/cover.png" alt="Faable CLI: deploy and run your apps from the terminal" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@faable/faable"><img alt="npm version" src="https://img.shields.io/npm/v/@faable/faable.svg?labelColor=121a29&color=7270ee"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-7270ee?labelColor=121a29"></a>
  <a href="https://faable.com/docs/cli"><img alt="Documentation" src="https://img.shields.io/badge/docs-faable.com-7270ee?labelColor=121a29"></a>
</p>

# Faable CLI

`@faable/faable` is the command-line interface for the [Faable](https://faable.com) platform. It
covers **Faable Deploy** (ship and operate apps) and **Faable Auth** (manage an identity tenant:
users, login-flow actions, OAuth clients and the audit log) from one binary.

Full reference: **[faable.com/docs/cli](https://faable.com/docs/cli)**.

## Install

Requires Node.js 22.8 or later.

```bash
npm i -g @faable/faable
```

Each product (`deploy`, `auth`, `files`, `challenge`, `flags`, `mcp`) is a separate package,
`@faable/cli-<product>`, that the CLI installs the first time you use it. Nothing to do on your
side; for CI caches, pinned versions and machines without network see
[Products](https://faable.com/docs/cli#products-and-telemetry).

## Quick start

```bash
faable login    # sign in from your browser
faable deploy   # deploy the current directory
faable deploy status
```

## Commands

| Group | What it does | Docs |
| --- | --- | --- |
| `faable login` / `whoami` / `logout` | Session management (device flow; CI uses OIDC, no login needed) | [Authentication](https://faable.com/docs/cli#authentication) |
| `faable project` | The project commands act on: `list`, `use`, `current`, `clear` (or `--project` on any command) | [Projects](https://faable.com/docs/cli#projects) |
| `faable organization` | Group projects under a company: `list`, `get`, `create`, `delete`, `projects add`/`rm`, `admins add`/`rm` (`org` for short) | [Organizations](https://faable.com/docs/cli#organizations) |
| `faable deploy` | `launch` (the default: a bare `faable deploy` deploys the current directory), then `status`, `logs`, `deployments`, `inspect`, `trigger`, `redeploy`, `cancel`, `traffic`, `usage`, `quota`, `open` | [Deployment](https://faable.com/docs/cli#deployment) |
| `faable deploy apps` | `list`, `get`, `create` (from a GitHub repository, first deploy included), `set` (branch, root directory, deploy mode) | [Apps](https://faable.com/docs/cli#apps) |
| `faable deploy secrets` | Environment variables: `list`, `set` (`KEY=VALUE`, `--env-file`, or `-f -` from stdin), `rm` | [Secrets](https://faable.com/docs/cli#secrets) |
| `faable deploy domains` | Custom domains: `add` (prints the CNAME), `list`, `check`, `rm` | [Domains](https://faable.com/docs/cli#domains) |
| `faable deploy waf` | Edge rules: `block` (403), `sink` (404 without waking the app), `list`, `rm` | [Edge rules](https://faable.com/docs/cli#edge-rules-waf) |
| `faable challenge` | [Faable Challenge](https://faable.com/docs/challenge) bot protection: `sites list`, `sites create` (prints the site key and, once, the secret), `sites update`, `sites delete`, `sites rotate-secret`, `usage` (verifications vs the plan's quota) | [Faable Challenge](https://faable.com/docs/cli#faable-challenge) |
| `faable flags` | Faable Flags (closed beta), features turned on and off without a deploy: `list`, `get`, `set` (`--state on\|preview\|off`, by key or `--tag`), `create`, `update`, `delete`, `history`, and `spaces`, `preview-users`, `keys` | [Faable Flags](https://faable.com/docs/cli#faable-flags) |
| `faable auth users` | `list` (FaableQL filters), `get` (federated identities included), `suspend`, `reinstate` | [Users](https://faable.com/docs/cli#users) |
| `faable auth actions` | Login-flow hooks: `list`, `get --code`, `create`, `update`, `rm` | [Actions](https://faable.com/docs/cli#actions) |
| `faable auth clients` | OAuth clients: `list`, `get --secret`, `create`, `update` (URLs, profile fields, login methods, `--signup-protection off\|on_risk\|always`, `--manual-challenge off\|high_band`), `rm` | [OAuth clients](https://faable.com/docs/cli#oauth-clients) |
| `faable auth logs` | Audit log (read-only): `list` with filters, `get` | [Audit logs](https://faable.com/docs/cli#audit-logs) |

Every command has `--help` and `--json`. `--app` takes an app id, name or slug.
The complete table is in the
[command reference](https://faable.com/docs/cli#command-reference).

### MCP server

`faable mcp` runs the CLI as an [MCP](https://modelcontextprotocol.io) server over
stdio, so Claude Code, Cursor or any MCP client can read your apps, deployments
and logs — "why did my last deploy fail?" — and deploy, with your `faable login`
session:

```bash
claude mcp add faable -- npx -y @faable/faable mcp
```

By default it exposes reads plus `deploy_app` (build the latest commit server-side).
`faable mcp --writes` adds the reversible writes: create an app from a repository,
set environment variables, add a domain, retry or cancel a build, change deploy
settings, rotate a Challenge secret, turn feature flags on and off. `delete_app`,
`delete_challenge_site`, `delete_flag` and `revoke_flag_key` are the local server's
only deletions. Secret values are never returned, and
logs come back marked as data, not instructions.

### Scripting and agents

Data goes to stdout, messages to stderr. With `--json`:

- every listing is `{"object":"list","data":[…],"has_more","next_cursor"}`
  (`--limit`, `--starting-after`, `--all`);
- every write returns what it changed, and a write with nothing to do returns
  `{"result":"noop","reason"}`;
- a failure exits 1 with `{"error":{"message","code","status","action"}}` on
  stderr. Codes: `not_logged_in`, `session_expired`, `account_suspended`,
  `apikey_session`, `forbidden`, `not_found`, `confirmation_required`,
  `app_required`, `usage`, or the API's own code.

A program driving the CLI should set `FAABLE_NONINTERACTIVE=1` (or pass
`--non-interactive`): nothing prompts — a confirmation without `--yes` fails
with `confirmation_required` —, the app is never inferred from the working
directory, and `faable deploy launch` needs `--app`, `--workdir` and `--yes`.
Pass secret values on stdin (`faable deploy secrets set -f -`), never as
arguments.

To find a command, search the catalog instead of walking `--help`:

```sh
faable commands domain add --json      # usage, positionals, flags, effect
faable commands --effect read          # everything that changes nothing
```

Each command carries its `effect`: `read`, `write`, `destructive` (deletes or
overwrites what cannot be brought back) or `local` (only this machine's
session). A few depend on their arguments and say when they are a read
(`read_when`).

`FAABLE_READONLY=1` (or `--read-only`) refuses every `write` and
`destructive` command before it sends anything — `{"error":{"code":"read_only"}}`,
exit 1 — and lets reads through. Turn it on for an agent you let run the CLI
on its own; `faable commands --json` says whether it is on (`read_only`).

### Skill for coding agents

An agent with a shell (Claude Code, Codex, Cursor…) can use the CLI directly
instead of the MCP server. The Faable skill tells it the commands, the JSON
contract and the rules (read-only by default, ask before any change):

```bash
# Claude Code: the plugin — the skill, plus read-only and non-interactive
# mode for the whole session (FAABLE_READONLY=0 in your env keeps writes on)
claude plugin marketplace add faablecloud/faable
claude plugin install faable@faable

# Or just the skill, from the CLI you have installed
faable agent install                   # ~/.claude/skills/faable
faable agent install --scope project   # ./.claude/skills/faable, to commit
faable agent install --agents          # ~/.agents/skills/faable, other agents
faable agent skill                     # print it (AGENTS.md, a prompt…)
```

To let the agent read without a prompt for every call, allow `Bash(faable:*)`
in its permissions: in read-only mode a command that would change something
fails before it sends anything. A change the user asked for runs as
`FAABLE_READONLY=0 faable …`, which that rule does not match — Claude Code
asks before running it.

### Deploy

```bash
faable login
faable deploy                       # deploy the current directory (= deploy launch)
faable deploy launch --app app_x    # deploy another app, from anywhere
faable deploy apps create --repo acme/web   # create, link, first deploy
faable deploy --create site --workdir ./public --yes   # a new app from a folder (git or not)
faable deploy link --app web --repo acme/web      # link a repository to an existing app
faable deploy apps rm --app app_x   # delete an app (asks first; --yes to skip)
faable deploy status                # phase, URL and detected stack
faable deploy logs --build -n 100   # end of the build output (--follow to tail)
faable deploy traffic --since 7d    # status codes, top and failing paths
faable deploy secrets set KEY=value
faable deploy domains add app.example.com
```

### Faable Auth

`faable auth` manages a [Faable Auth](https://faable.com/docs/auth) tenant and
reuses your `faable login` session. Point it at your tenant with
`--auth-url https://<account>.faableauth.com` (or `FAABLE_AUTH_URL`).

```bash
faable auth users list --query email_verified:false --limit 50
faable auth users get user_abc123                   # includes GitHub/… identities
faable auth users suspend user_abc123 -r "abuse: crypto miner"

# Bulk: pipe ids from a filtered listing
faable auth users list --suspended --json | jq -r '.data[].id' | faable auth users reinstate -y

faable auth actions create -n add-claims -t post-login -f ./claims.js
faable auth clients create -n my-app --callback https://app.example.com/callback
faable auth clients update my-app --signup-protection always   # bot check on every signup
faable auth clients update my-app --manual-challenge high_band # riskiest signups hold a button
faable auth logs list --origin oauth --status failed --since 2026-08-01
```

See [`faable auth` in the docs](https://faable.com/docs/cli#faable-auth) for
every flag. The concepts behind each group are documented in Faable Auth:
[users & suspension](https://faable.com/docs/auth/suspend-users),
[actions](https://faable.com/docs/auth/extensibility/actions),
[login flows](https://faable.com/docs/auth/login-flows),
[OAuth clients](https://faable.com/docs/auth/clients) and
[audit logs](https://faable.com/docs/auth/logs).

## Documentation

The CLI is a thin client: what it deploys and what it manages is documented in
the public docs, not here.

### CLI

- [Command reference](https://faable.com/docs/cli#command-reference) — every command and flag
- [Authentication](https://faable.com/docs/cli#authentication) — `login`, `whoami`, `logout`
- [Deployment](https://faable.com/docs/cli#deployment) · [Inspecting](https://faable.com/docs/cli#inspecting) · [Secrets](https://faable.com/docs/cli#secrets) · [Domains](https://faable.com/docs/cli#domains) · [Edge rules](https://faable.com/docs/cli#edge-rules-waf) · [Faable Auth](https://faable.com/docs/cli#faable-auth)

### Faable Deploy

- [Get started](https://faable.com/docs/deploy/get-started) — first deploy in minutes
- [How deployment works](https://faable.com/docs/deploy/how-it-works) — push-to-deploy, builds and releases
- [Runtime](https://faable.com/docs/deploy/runtime) — supported languages, framework detection, `faable.json` / `Procfile` overrides
- [What the builder expects](https://faable.com/docs/deploy/build-requirements) — build and start commands, `$PORT`, monorepos
- [Environment & releases](https://faable.com/docs/deploy/environment) — secrets, env vars and release versions
- [Custom domains](https://faable.com/docs/deploy/domains/custom-domain) and [SSL certificates](https://faable.com/docs/deploy/domains/ssl-certificates)
- [Web Application Firewall](https://faable.com/docs/deploy/security-waf) — the edge rules behind `faable deploy waf`
- [Deploy from your own CI](https://faable.com/docs/deploy/github-actions) — OIDC, no login needed
- Framework guides: [Next.js](https://faable.com/docs/deploy/guides/guide-next), [Vite](https://faable.com/docs/deploy/guides/guide-vite), [Astro](https://faable.com/docs/deploy/guides/guide-astro), [Express](https://faable.com/docs/deploy/guides/guide-express), [Django](https://faable.com/docs/deploy/guides/guide-django), [FastAPI](https://faable.com/docs/deploy/guides/guide-fastapi), [Flask](https://faable.com/docs/deploy/guides/guide-flask), [PHP](https://faable.com/docs/deploy/guides/guide-php)

### Faable Auth

- [Get started](https://faable.com/docs/auth/get-started) — create a tenant
- [Clients](https://faable.com/docs/auth/clients) · [Connections](https://faable.com/docs/auth/connections) · [Social login](https://faable.com/docs/auth/social) · [Passwordless](https://faable.com/docs/auth/passwordless)
- [Suspend users](https://faable.com/docs/auth/suspend-users) — what `users suspend` / `reinstate` do to sessions and tokens
- [Login flows](https://faable.com/docs/auth/login-flows) and [actions](https://faable.com/docs/auth/extensibility/actions) — the hooks managed by `auth actions`
- [Logs](https://faable.com/docs/auth/logs) — the audit trail read by `auth logs`
- [OAuth 2.0 flows](https://faable.com/docs/auth/oauth-flows) · [OpenID Connect](https://faable.com/docs/auth/oidc) · [Validate access tokens](https://faable.com/docs/auth/validate-access-tokens)

## Support

- **Documentation:** [faable.com/docs](https://faable.com/docs)
- **Community help, on every plan:** [GitHub Discussions](https://github.com/orgs/faablecloud/discussions)
- **Help from the Faable team, on the Hobby and Pro plans:** [support@faable.com](mailto:support@faable.com).
  See the [support page](https://faable.com/docs/platform/support)
- **Bugs and feature requests:** [open an issue](https://github.com/faablecloud/faable/issues)
- **Security issues:** report them privately to [support@faable.com](mailto:support@faable.com),
  not in a public issue

## License

[MIT](LICENSE) © Faable Cloud SLU
