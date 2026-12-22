// The core as the products see it — the only module of the core that
// src/commands/{deploy,auth,files,challenge}, link, src/mcp and the products'
// api modules may import (eslint: faable/product-boundaries). Today it
// re-exports the core, in the same bundle; once products are packages of their
// own it is `@faable/cli-kit`, and the core hands its instances over at run
// time (one session, one ~/.faable): arch/cli/plan-subpaquetes.md, phase 1
// step 3. What is here is the contract: adding to it is a decision.

// The api: the session-opened client, the project, the app a command is about.
export { find_app_id, resolve_app_id, resolve_app_ref } from '../api/app'
export {
  allPages,
  data,
  FaableClient,
  firstPage,
  page_params,
  projectHeader
} from '../api/client'
export type {
  FaableApiConfig,
  FaableApp,
  FaableAuthAccount,
  FaableDeployment,
  Page,
  PageParams,
  SecretsRedeploy
} from '../api/client'
export { requireApi } from '../api/context'
export { requireProject } from '../api/project'
export { merge_app_secrets, remove_app_secret } from '../api/secrets'
export type { SecretPair } from '../api/secrets'

// The session, for the products that call other Faable services (Auth, Challenge, Files).
export {
  AUTH_DOMAIN,
  createAnonymousAuthApi,
  createBearerAuthApi
} from '../api/auth'
export { CLI_CLIENT } from '../api/client_id'
export { isTokenLive } from '../api/session'
export {
  refuse_api_key,
  requireSessionToken,
  subject
} from '../api/session_token'
export { apikey_strategy } from '../api/strategies/apikey.strategy'
export { bearer_strategy } from '../api/strategies/bearer.strategy'
export { ContextStore } from '../lib/ContextStore'

// Errors.
export { CliError, tenant_disabled_error } from '../lib/errors'

// Output and input: logging, listings, prompts, stdin.
export { cmd } from '../lib/cmd'
export { confirm, is_non_interactive } from '../lib/interactive'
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
} from '../lib/listing'
export type { ListArgs } from '../lib/listing'
export { read_stdin } from '../lib/stdin'
export { log } from '../log'

// Configuration and the machine.
export { version } from '../config'
export { Configuration } from '../lib/Configuration'
export { dashboardAppUrl } from '../lib/dashboard_url'
export { getGitRemoteUrl } from '../lib/git_remote'

// The command catalog and effects (the MCP reads them).
export { root_commands } from '../commands/tree'
export { matches, walk } from '../lib/catalog'
export type { CatalogArg, CatalogCommand } from '../lib/catalog'
export { effect_of, EFFECTS } from '../lib/effects'
export type { Effect } from '../lib/effects'
