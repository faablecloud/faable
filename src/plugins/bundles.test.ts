import test from 'ava'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { REPO_ROOT } from '../test/cli'
import { CONTRACT } from './contract'
import { EMBEDDED } from './embedded'
import { provide_host } from './host'
import { build_manifest, manifest_json } from './manifest'

// Each product as it is published (packages/<p>/dist/plugin.js, built by
// scripts/build-products.mjs without the core): loaded with what the core
// hands it (src/plugins/host.ts), it is the plugin its manifest describes —
// the same commands, effects and MCP tools as the source.
if (process.env.FAABLE_TEST_SRC) {
  test('runs on the bundles only', t => t.pass())
} else {
  for (const product of EMBEDDED) {
    test(`${product.dir}/dist/plugin.js gives its manifest`, async t => {
      await provide_host()
      const { default: plugin } = await import(
        pathToFileURL(path.join(REPO_ROOT, product.dir, 'dist', 'plugin.js'))
          .href
      )
      t.is(plugin.name, product.manifest.name)
      t.is(plugin.contract, CONTRACT)
      t.is(
        manifest_json(await build_manifest(plugin)),
        readFileSync(path.join(REPO_ROOT, product.dir, 'manifest.json'), 'utf8')
      )
    })
  }
}
