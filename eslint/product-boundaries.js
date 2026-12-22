// faable/product-boundaries: a product sees the core only through src/kit, and
// never another product; the core never imports src/kit (a cycle). Phase 1,
// step 3 of arch/cli/plan-subpaquetes.md: the boundary each product package
// will have, enforced before the packages exist. Tests (and src/test) are
// exempt: they assemble the whole CLI.
import path from 'node:path'

// Who owns what under src/. Everything else is the core.
export const PRODUCTS = {
  deploy: ['commands/deploy', 'commands/link', 'api/FaableApi.ts'],
  // api/auth.ts is the core's: Faable's own login (device code, refresh).
  auth: ['commands/auth', 'api/auth_admin.ts'],
  files: ['commands/files', 'api/files.ts'],
  challenge: ['commands/challenge', 'api/challenge.ts'],
  mcp: ['mcp', 'commands/mcp']
}

// Known crossings, each with the step that removes it.
const ALLOWED = {
  // The MCP's Auth tools need the connection types; the tools move into the
  // Auth product in step 4.
  'mcp -> commands/auth/connections/body': true
}

export const owner_of = rel =>
  Object.entries(PRODUCTS).find(([, paths]) =>
    paths.some(
      p =>
        rel === p ||
        rel === p.replace(/\.ts$/, '') ||
        rel.startsWith(p.replace(/\.ts$/, '') + '/')
    )
  )?.[0]

const is_test = rel => /\.test\.ts$/.test(rel) || rel.startsWith('test/')

export default {
  rules: {
    'product-boundaries': {
      meta: {
        type: 'problem',
        messages: {
          core: '{{product}} imports the core module {{target}}: import it from src/kit (and add it there if it is new: that is the contract).',
          product:
            "{{product}} imports {{target}}, which is {{other}}'s: a product never imports another one.",
          kit: 'The core imports src/kit, which re-exports the core: a cycle. Import the core module itself.'
        },
        schema: []
      },
      create(context) {
        const src = path.join(context.cwd, 'src')
        const file = context.filename
        if (!file.startsWith(src + path.sep)) return {}
        const rel = path.relative(src, file).split(path.sep).join('/')
        const product = owner_of(rel)
        if (is_test(rel) || rel === 'kit' || rel.startsWith('kit/')) return {}
        const check = node => {
          const spec = node.source?.value
          if (typeof spec !== 'string' || !spec.startsWith('.')) return
          const target = path
            .relative(src, path.resolve(path.dirname(file), spec))
            .split(path.sep)
            .join('/')
            .replace(/\.(ts|js)$/, '')
          if (target.startsWith('..')) return
          const to_kit = target === 'kit' || target.startsWith('kit/')
          if (!product) {
            if (to_kit) context.report({ node: node.source, messageId: 'kit' })
            return
          }
          const other = owner_of(target)
          if (other === product) return
          if (other) {
            if (ALLOWED[`${product} -> ${target}`]) return
            context.report({
              node: node.source,
              messageId: 'product',
              data: { product, target, other }
            })
            return
          }
          if (to_kit) return
          context.report({
            node: node.source,
            messageId: 'core',
            data: { product, target }
          })
        }
        return {
          ImportDeclaration: check,
          ExportNamedDeclaration: check,
          ExportAllDeclaration: check,
          ImportExpression: check
        }
      }
    }
  }
}
