import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { walk } from '../lib/catalog'
import type { Manifest, Plugin, ToolDef, ToolMeta } from './contract'

const as_list = (v: unknown): string[] =>
  v === undefined ? [] : Array.isArray(v) ? v.map(String) : [String(v)]

// A plugin described as data: its root commands as the root help shows them,
// every command as `faable commands` lists it, with its effect. The same
// walk the catalog does (src/lib/catalog.ts), so the two cannot drift; and
// scripts/manifests.ts writes it to packages/<p>/manifest.json, which
// src/plugins/manifest.test.ts keeps in step with the code.
// The tools as `faable mcp` lists them, written down by the MCP SDK itself:
// they are registered as cli-mcp's server does (server.ts) and its tools/list
// handler is asked, so the manifest holds what that list would send.
export const tool_metas = async (tools: ToolDef[]): Promise<ToolMeta[]> => {
  const server = new McpServer({ name: 'manifest', version: '0' })
  for (const tool of tools)
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: { title: tool.title, ...tool.annotations }
      },
      (() => ({ content: [] })) as never
    )
  const list = (server.server as any)._requestHandlers.get('tools/list')
  const { tools: listed } = await list({ method: 'tools/list', params: {} }, {})
  return tools.map((tool, i) => {
    const meta: ToolMeta = {
      name: tool.name,
      title: tool.title,
      description: tool.description,
      command: tool.command,
      annotations: tool.annotations,
      listed: JSON.parse(JSON.stringify(listed[i])),
      input_schema: z.toJSONSchema(z.object(tool.input)) as Record<
        string,
        unknown
      >
    }
    if (tool.write) meta.write = true
    if (tool.local_only) meta.local_only = true
    if (tool.untrusted) meta.untrusted = true
    return meta
  })
}

export const build_manifest = async (plugin: Plugin): Promise<Manifest> => {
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
    whoami: Boolean(plugin.whoami),
    mcp_tools: plugin.mcp_tools
      ? await tool_metas(await plugin.mcp_tools())
      : []
  }
}

export const manifest_json = (manifest: Manifest) =>
  JSON.stringify(manifest, null, 2) + '\n'
