// What each CLI command does to Faable — the one place it is written down.
//
//   read         only reads (it may write files HERE: `volumes get`, `users export`)
//   write        changes something in Faable that can be changed back
//   destructive  deletes or overwrites what cannot be brought back, or breaks
//                something at once (a rotated secret)
//   local        changes only this machine's CLI state (session, active project)
//
// `faable commands` publishes it, the read-only mode refuses everything that
// is not `read` or `local` before any request (FAABLE_READONLY), and the MCP
// catalog has to agree with it (src/mcp/effects.test.ts). A command missing
// from here fails src/lib/effects.test.ts: a new command declares what it does.
// A product's commands declare it in their package (packages/<p>/src/effects.ts):
// its manifest carries it, so the effect of a call is known without loading the
// product.
import { MANIFESTS } from '../plugins/products'

export type Effect = 'read' | 'write' | 'destructive' | 'local'

// One way for a call to be only a read: every option in `absent` is not
// given, and each one in `equals` has that value. Data, not code, so that a
// command's effect can be decided from a manifest without loading the command
// (arch/cli/plan-subpaquetes.md).
export interface ReadCondition {
  absent?: string[]
  equals?: Record<string, string | number | boolean>
}

export interface EffectRule {
  // The most a call can do — what the catalog shows.
  effect: Effect
  // When the effect depends on the arguments: the call is a read when any of
  // these holds, and `effect` otherwise.
  read_if?: ReadCondition[]
  // For the catalog, in words: when the call is only a read.
  read_when?: string
}

const R: EffectRule = { effect: 'read' }
const W: EffectRule = { effect: 'write' }
const D: EffectRule = { effect: 'destructive' }
const L: EffectRule = { effect: 'local' }

// Given: not missing, not a false flag, not an empty list. Anything else
// (an empty string, null) counts as given: when in doubt, not a read.
const has = (v: unknown) =>
  v !== undefined && v !== false && !(Array.isArray(v) && v.length === 0)

const holds = (c: ReadCondition, argv: Record<string, any>) =>
  (c.absent ?? []).every(k => !has(argv[k])) &&
  Object.entries(c.equals ?? {}).every(([k, v]) => argv[k] === v)

// The core's own commands. Each product's are in its package
// (packages/<p>/src/effects.ts) and reach the core through its manifest.
const CORE_EFFECTS: Record<string, EffectRule> = {
  'project list': R,
  'project use': L,
  'project clear': L,
  'project current': R,
  'organization list': R,
  'organization get': R,
  'organization create': W,
  // Irreversible: its domains, auto-join and «Require SSO» go with it.
  'organization delete': D,
  'organization projects add': W,
  'organization projects rm': W,
  'organization admins add': W,
  'organization admins rm': W,

  login: L,
  logout: L,
  whoami: R,
  commands: R,
  // Writes the skill on this machine (~/.claude/skills or the project).
  'agent install': L,
  'agent skill': R,
  upgrade: L,
  // The products of the CLI on this machine (src/commands/plugins): their
  // cache, nothing in Faable.
  'plugins list': R,
  'plugins install': L,
  'plugins doctor': R,
  'plugins update': L,
  'plugins prune': L,
  'plugins path': R
}

export const EFFECTS: Record<string, EffectRule> = {
  ...CORE_EFFECTS,
  ...Object.fromEntries(
    MANIFESTS.flatMap(m =>
      m.commands.map(({ path, effect, read_if, read_when }) => [
        path,
        { effect, ...(read_if && { read_if }), ...(read_when && { read_when }) }
      ])
    )
  )
}

export const effect_of = (path: string, argv: Record<string, any> = {}) => {
  const rule = EFFECTS[path]
  if (!rule) return undefined
  return rule.read_if?.some(c => holds(c, argv)) ? 'read' : rule.effect
}
