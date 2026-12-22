import { CommandModule } from 'yargs'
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
}
