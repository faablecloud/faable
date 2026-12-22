// faable/product-boundaries: the boundaries the product packages will have
// once each one is published on its own (arch/cli/plan-subpaquetes.md, phase
// 1 steps 3 and 4), enforced while they are still bundled into @faable/faable.
//
//   - A product (packages/<p>, @faable/cli-<p>) imports the core only through
//     @faable/cli-kit, and never another product.
//   - The core (src/) never imports @faable/cli-kit, which re-exports it.
//   - The core imports a product only where it is listed below: each one is a
//     place where the loader of phase 2 takes over.
//
// Tests (*.test.ts, src/test) are exempt: they assemble the whole CLI.
import path from 'node:path'

// Known crossings, each with the step that removes it.
const PRODUCT_TO_PRODUCT = {
  // The MCP's Auth tools need the connection types until the tools move to
  // the Auth product (each product exports its own MCP tools, phase 2).
  'mcp -> @faable/cli-auth/src/commands/auth/connections/body': true
}
const CORE_TO_PRODUCT = {
  // The root command list: the loader registers products in phase 2.
  'commands/root.ts': true,
  // `faable whoami` shows the Auth tenant: in phase 2 it asks the product.
  'commands/whoami/index.ts': true
}

const is_test = rel => /\.test\.ts$/.test(rel) || rel.startsWith('src/test/')
// 'kit', a product name, or 'core' for src/.
const owner_of = rel => {
  const m = rel.match(/^packages\/([^/]+)\//)
  if (m) return m[1]
  return rel.startsWith('src/') ? 'core' : undefined
}

export default {
  rules: {
    'product-boundaries': {
      meta: {
        type: 'problem',
        messages: {
          core: '{{product}} imports the core ({{target}}): import it from @faable/cli-kit (and add it there if it is new: that is the contract).',
          product:
            "{{product}} imports {{target}}, which is {{other}}'s: a product never imports another one.",
          kit: 'The core imports @faable/cli-kit, which re-exports the core: a cycle. Import the core module itself.',
          core_to_product:
            'The core imports the product {{other}} ({{target}}) from a place not listed in eslint/product-boundaries.js: the core reaches products through the registration only (phase 2: the loader).'
        },
        schema: []
      },
      create(context) {
        const repo = context.cwd
        const file = context.filename
        const rel = path.relative(repo, file).split(path.sep).join('/')
        const owner = owner_of(rel)
        if (!owner || owner === 'kit' || is_test(rel)) return {}
        const check = node => {
          const spec = node.source?.value
          if (typeof spec !== 'string') return
          let target_owner, target
          const pkg = spec.match(/^@faable\/cli-([^/]+)(\/.*)?$/)
          if (pkg) {
            target_owner = pkg[1]
            target = spec
          } else if (spec.startsWith('.')) {
            target = path
              .relative(repo, path.resolve(path.dirname(file), spec))
              .split(path.sep)
              .join('/')
            target_owner = owner_of(target + '/')
          } else return
          if (!target_owner || target_owner === owner) return
          const report = (messageId, data = {}) =>
            context.report({ node: node.source, messageId, data })
          if (owner === 'core') {
            if (target_owner === 'kit') return report('kit')
            if (!CORE_TO_PRODUCT[rel.replace(/^src\//, '')])
              report('core_to_product', { other: target_owner, target })
            return
          }
          if (target_owner === 'kit') return
          if (target_owner === 'core')
            return report('core', { product: owner, target })
          if (PRODUCT_TO_PRODUCT[`${owner} -> ${target}`]) return
          report('product', { product: owner, target, other: target_owner })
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
