import { walk } from '../lib/catalog'
import type { Manifest, Plugin } from './contract'

const as_list = (v: unknown): string[] =>
  v === undefined ? [] : Array.isArray(v) ? v.map(String) : [String(v)]

// A plugin described as data: its root commands as the root help shows them,
// every command as `faable commands` lists it, with its effect. The same
// walk the catalog does (src/lib/catalog.ts), so the two cannot drift; and
// scripts/manifests.ts writes it to packages/<p>/manifest.json, which
// src/plugins/manifest.test.ts keeps in step with the code.
export const build_manifest = (plugin: Plugin): Manifest => {
  const groups: Manifest['groups'] = []
  const walked = walk(plugin.commands, [], false, groups)
  const paths = new Set(walked.map(c => c.path))
  const missing = walked.filter(c => !plugin.effects[c.path]).map(c => c.path)
  const unknown = Object.keys(plugin.effects).filter(p => !paths.has(p))
  if (missing.length || unknown.length)
    throw new Error(
      `${plugin.name}: ${missing.length ? `commands without an effect: ${missing.join(', ')}` : ''}${missing.length && unknown.length ? '; ' : ''}${unknown.length ? `effects of no command: ${unknown.join(', ')}` : ''}`
    )
  return {
    name: plugin.name,
    contract: plugin.contract,
    roots: plugin.commands.map(mod => {
      const forms = as_list(mod.command)
      const root: Manifest['roots'][number] = {
        name: (forms.find(f => !f.startsWith('$0')) ?? forms[0]).split(
          /\s+/
        )[0],
        command: mod.command as string | string[],
        aliases: as_list(mod.aliases),
        describe: mod.describe as string | false
      }
      if (mod.deprecated !== undefined) root.deprecated = mod.deprecated
      return root
    }),
    groups,
    commands: walked.map(({ module: _module, ...c }) => {
      const { effect, read_if, read_when } = plugin.effects[c.path]
      return {
        ...c,
        effect,
        ...(read_if && { read_if }),
        ...(read_when && { read_when })
      }
    }),
    whoami: Boolean(plugin.whoami)
  }
}

export const manifest_json = (manifest: Manifest) =>
  JSON.stringify(manifest, null, 2) + '\n'
