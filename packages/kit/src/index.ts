// The core as the products see it — the only module of the core that
// src/commands/{deploy,auth,files,challenge}, link, src/mcp and the products'
// api modules may import (eslint: faable/product-boundaries). Today it
// re-exports the core, in the same bundle; once products are packages of their
// own it is `@faable/cli-kit`, and the core hands its instances over at run
// time (one session, one ~/.faable): arch/cli/plan-subpaquetes.md, phase 1
// step 3. What is here is the contract: adding to it is a decision.

// The api: the session-opened client, the project, the app a command is about.
export {
  find_app_id,
  resolve_app_id,
  resolve_app_ref
} from '../../../src/api/app'
export {
  allPages,
  data,
  FaableClient,
  firstPage,
  page_params,
  projectHeader
} from '../../../src/api/client'
export type {
  FaableApiConfig,
  FaableApp,
  FaableAuthAccount,
  FaableDeployment,
  Page,
  PageParams,
  SecretsRedeploy
} from '../../../src/api/client'
export { requireApi } from '../../../src/api/context'
export { requireProject } from '../../../src/api/project'
export { merge_app_secrets, remove_app_secret } from '../../../src/api/secrets'
export type { SecretPair } from '../../../src/api/secrets'

// The session, for the products that call other Faable services (Auth, Challenge, Files).
export {
  AUTH_DOMAIN,
  createAnonymousAuthApi,
  createBearerAuthApi
} from '../../../src/api/auth'
export { CLI_CLIENT } from '../../../src/api/client_id'
export { isTokenLive } from '../../../src/api/session'
export {
  refuse_api_key,
  requireSessionToken,
  subject
} from '../../../src/api/session_token'
export { apikey_strategy } from '../../../src/api/strategies/apikey.strategy'
export { bearer_strategy } from '../../../src/api/strategies/bearer.strategy'
export { ContextStore } from '../../../src/lib/ContextStore'

// Errors.
export { CliError, tenant_disabled_error } from '../../../src/lib/errors'

// Output and input: logging, listings, prompts, stdin.
export { cmd } from '../../../src/lib/cmd'
export { confirm, is_non_interactive } from '../../../src/lib/interactive'
export {
  as_list,
  fetch_page,
  from_paginator,
  json_option,
  list_options,
  more_hint,
  print,
  print_json,
  print_noop,
  table_lines
} from '../../../src/lib/listing'
export type { ListArgs } from '../../../src/lib/listing'
export { read_stdin } from '../../../src/lib/stdin'
export { log } from '../../../src/log'

// Configuration and the machine.
export { version } from '../../../src/config'
export { Configuration } from '../../../src/lib/Configuration'
export { dashboardAppUrl } from '../../../src/lib/dashboard_url'
export { getGitRemoteUrl } from '../../../src/lib/git_remote'

// The command catalog and effects (the MCP reads them).
export { command_catalog } from '../../../src/commands/tree'
export { matches } from '../../../src/lib/catalog'
export type { CatalogArg, CatalogCommand } from '../../../src/lib/catalog'
export { effect_of, EFFECTS } from '../../../src/lib/effects'
export type {
  Effect,
  EffectRule,
  ReadCondition
} from '../../../src/lib/effects'

// The contract of a product (each package's src/plugin.ts).
export { CONTRACT, definePlugin } from '../../../src/plugins/contract'
export type {
  Plugin,
  ToolDef,
  ToolMeta,
  WhoamiSection
} from '../../../src/plugins/contract'
// The MCP tools of every product, from the manifests; a tool's code to call it.
export { load_tool, tool_catalog } from '../../../src/plugins/registry'
// The versions a process that starts a CLI per call resolved, for its
// children (FAABLE_PLUGINS_RESOLVED).
export { plugins_resolved_env } from '../../../src/plugins/resolved'
// What each product is on this machine: `faable plugins list`, /healthz.
export { plugins_status } from '../../../src/plugins/status'
export type { PluginStatus } from '../../../src/plugins/status'
