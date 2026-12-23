import { CommandModule } from 'yargs'
import type { z } from 'zod'
import type { FaableClient } from '../api/client'
import type { CatalogArg } from '../lib/catalog'
import type { Effect, EffectRule, ReadCondition } from '../lib/effects'

// What a product of the CLI hands the core (arch/cli/plan-subpaquetes.md,
// «El contrato entre núcleo y producto»). Each package's src/plugin.ts
// exports one, and its manifest.json is generated from it
// (scripts/manifests.ts): the manifest says what the plugin would say,
// without loading its code.
export const CONTRACT = 1

// One more line of `faable whoami`: what this product acts on.
export interface WhoamiSection {
  // Its key in `whoami --json`.
  key: string
  value: unknown
  // Its line in the text output.
  text: string
}

export type Args = Record<string, any>

// One tool of `faable mcp`: one CLI command, with the flags for a call and
// what of its JSON the agent gets back (arch/deploy/mcp-server-faable.md).
export interface ToolDef {
  name: string
  title: string
  description: string
  input: z.ZodRawShape
  // The CLI command, without flags — the contract test checks it exists.
  command: string[]
  // The flags for one call (the command and --json are added by the caller).
  flags: (a: Args) => string[]
  stdin?: (a: Args) => string
  // Reversible writes: registered only with `faable mcp --writes`.
  write?: boolean
  // Stdio only, never on the hosted server: works on the user's own disk
  // (uploads a directory), or needs more than the hosted token may do (role
  // writes).
  local_only?: boolean
  // How long the CLI may take (default 120 s): a deploy that waits for its
  // build needs minutes.
  timeout_ms?: number
  // The output carries text a third party wrote (build/runtime logs, commit
  // messages, failure reasons): it goes back wrapped as data (riesgo de
  // inyección del plan).
  untrusted?: boolean
  // What of the CLI's JSON the agent needs; the rest is context it pays for.
  shape?: (data: any, a: Args) => unknown
  // readOnlyHint, destructiveHint and openWorldHint are required, not
  // optional: ChatGPT's app review rejects a tool where any of the three is
  // missing rather than an explicit boolean (and Claude's directory flags it).
  annotations: {
    readOnlyHint: boolean
    destructiveHint: boolean
    idempotentHint?: boolean
    openWorldHint: boolean
  }
  // Arguments for the contract test.
  example: Args
}

// A tool as the manifest describes it: all `faable mcp` needs to list it, to
// decide whether a connection may see it, and to group it (/tools.json) —
// without loading the product. `listed` is the tool as the MCP SDK lists it
// (tools/list), `input_schema` its arguments as /tools.json gives them; a call
// loads the product for the rest (flags, shape).
export interface ToolMeta {
  name: string
  title: string
  description: string
  command: string[]
  write?: boolean
  local_only?: boolean
  untrusted?: boolean
  annotations: ToolDef['annotations']
  listed: Record<string, unknown>
  input_schema: Record<string, unknown>
}

export interface Plugin {
  contract: typeof CONTRACT
  // The package: `@faable/cli-deploy`.
  name: string
  // Its top-level commands, as yargs runs them.
  commands: CommandModule<any, any>[]
  // What each of its commands does to Faable (src/lib/effects.ts): every
  // command has one, and nothing else does.
  effects: Record<string, EffectRule>
  whoami?: (api: FaableClient) => Promise<WhoamiSection>
  // Its tools for `faable mcp`, loaded only to call one (they bring zod).
  mcp_tools?: () => Promise<ToolDef[]>
}

export const definePlugin = (plugin: Plugin) => plugin

// A top-level command as the root help shows it, before it is loaded.
export interface ManifestRoot {
  name: string
  command: string | string[]
  aliases: string[]
  describe: string | false
  deprecated?: boolean | string
}

export interface ManifestCommand {
  path: string
  aliases: string[]
  describe: string
  positionals: CatalogArg[]
  options: CatalogArg[]
  default_of_group: boolean
  hidden: boolean
  effect: Effect
  read_if?: ReadCondition[]
  read_when?: string
}

export interface Manifest {
  name: string
  contract: number
  roots: ManifestRoot[]
  // The groups of commands (`deploy apps`) and their aliases, to tell which
  // command an argv calls without loading it.
  groups: { path: string; aliases: string[] }[]
  commands: ManifestCommand[]
  // It adds to `faable whoami`.
  whoami: boolean
  mcp_tools: ToolMeta[]
}

// A product as the core knows it: its manifest, read without loading it, and
// how to load its code. `core`: bundled into @faable/faable
// (src/plugins/embedded.ts); `installed`: a package of its own, which the
// core installs the first time a command of it runs (src/plugins/installed.ts).
export interface Product {
  manifest: Manifest
  // Its folder in the repository: packages/<p>.
  dir: string
  source: 'core' | 'installed'
  load: () => Promise<Plugin>
}
