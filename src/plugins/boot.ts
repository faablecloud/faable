import { Parser } from 'yargs/helpers'
import type { Manifest } from './contract'

// What the core decides from argv before it loads any product: which
// top-level command runs, and — for --read-only — which command of the
// product it is, by its manifest.

// The options src/index.ts declares at the top level: yargs parses argv with
// them to route the first word, so this reads the same word yargs will.
const TOP_LEVEL = {
  boolean: ['non-interactive', 'read-only', 'help', 'version'],
  string: ['config', 'project'],
  alias: { config: ['c'], project: ['p'] }
}

// The first word after the options: `faable -p x deploy apps` → `deploy`.
export const top_level_word = (args: string[]) => {
  const first = Parser(args, TOP_LEVEL)._[0]
  return first === undefined ? undefined : String(first)
}

// The command of `manifest` that `args` calls, canonical (`deploy apps rm`),
// or undefined when the manifest cannot tell — a group with nothing under it,
// a word it does not know. The product's boolean flags are declared so that
// `--yes apps rm` does not take `apps` as the value of --yes.
export const command_of = (manifest: Manifest, args: string[]) => {
  const booleans = new Set(TOP_LEVEL.boolean)
  for (const c of manifest.commands)
    for (const o of c.options)
      if (o.type === 'boolean') {
        booleans.add(o.name)
        o.aliases.forEach(a => booleans.add(a))
      }
  const parsed = Parser(args, { ...TOP_LEVEL, boolean: [...booleans] })
  const words = parsed._.map(String)
  const root = manifest.roots.find(
    r => r.name === words[0] || r.aliases.includes(words[0])
  )
  if (!root) return undefined
  const leaves = new Map(manifest.commands.map(c => [c.path, c]))
  const groups = new Map(manifest.groups.map(g => [g.path, g]))
  let path = root.name
  for (let i = 1; ; i++) {
    if (leaves.has(path)) return { command: leaves.get(path), parsed }
    if (!groups.has(path)) return undefined
    const word = words[i]
    const under = (p: string) =>
      p.startsWith(`${path} `) && !p.slice(path.length + 1).includes(' ')
    const named = (p: string, aliases: string[]) =>
      p.slice(path.length + 1) === word || aliases.includes(word)
    const next =
      word === undefined
        ? undefined
        : ([...leaves.values()].find(
            c => under(c.path) && named(c.path, c.aliases)
          )?.path ??
          [...groups.values()].find(
            g => under(g.path) && named(g.path, g.aliases)
          )?.path)
    if (next) {
      path = next
      continue
    }
    // Not a command of the group: its default command, with this word as an
    // argument.
    const fallback = [...leaves.values()].find(
      c => under(c.path) && c.default_of_group
    )
    return fallback ? { command: fallback, parsed } : undefined
  }
}

// The read-only check, from the manifest alone: a command that always
// changes Faable is refused before its product is loaded. One whose effect
// depends on its arguments (`read_if`) is left to the check on the loaded
// command (src/lib/read_only.ts), which has yargs' parse — the two agree, or
// the stricter wins.
export const refused_by_manifest = (manifest: Manifest, args: string[]) => {
  const found = command_of(manifest, args)
  if (!found || found.parsed.help || found.parsed.version) return undefined
  const { command } = found
  if (command.read_if) return undefined
  if (command.effect === 'write' || command.effect === 'destructive')
    return { path: command.path, effect: command.effect, argv: found.parsed }
  return undefined
}
