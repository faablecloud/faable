// Releases each product of the CLI (packages/<p>, @faable/cli-<p>) on its own,
// before the core (arch/cli/plan-subpaquetes.md, phase 3): a product's
// version moves only with the `fix:` and `feat:` commits that touch its folder,
// is tagged `cli-<p>-v<version>`, and is published from packages/<p> with
// npm's trusted publishing (OIDC), like the core. The core's own release, run
// after this and scripts/plugins-lock.mjs, still reads every commit: a product
// that moves takes the core with it, carrying the new plugins.lock.json.
//
//   node scripts/release-products.mjs              in the Release workflow
//   node scripts/release-products.mjs --dry-run    what would be released
import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import semanticRelease from 'semantic-release'
import { PRODUCTS } from './build-products.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const core = JSON.parse(readFileSync(path.join(root, '.releaserc'), 'utf8'))
const dry_run = process.argv.includes('--dry-run')

export const product_options = (p, overrides = {}) => ({
  branches: core.branches,
  repositoryUrl: core.repositoryUrl,
  tagFormat: `cli-${p}-v\${version}`,
  plugins: [
    [
      path.join(root, 'scripts', 'release', 'only-package.mjs'),
      { dir: `packages/${p}` }
    ],
    ['@semantic-release/npm', { npmPublish: true, pkgRoot: `packages/${p}` }]
  ],
  ...overrides
})

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const released = []
  for (const p of PRODUCTS) {
    process.stdout.write(`\n── @faable/cli-${p}\n`)
    const result = await semanticRelease(
      product_options(p, { dryRun: dry_run }),
      {
        cwd: root,
        env: process.env,
        stdout: process.stdout,
        stderr: process.stderr
      }
    )
    if (result && result.nextRelease)
      released.push(`@faable/cli-${p}@${result.nextRelease.version}`)
  }
  process.stdout.write(
    `\n${released.length ? `${dry_run ? 'Would release' : 'Released'}: ${released.join(', ')}` : 'No product to release'}\n`
  )
}
