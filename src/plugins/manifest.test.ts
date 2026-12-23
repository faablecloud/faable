import test from 'ava'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../test/cli'
import { CONTRACT } from './contract'
import { build_manifest, manifest_json } from './manifest'
import { PRODUCTS, source_plugin } from './products'

// What the core knows of a product without loading it is its manifest: it has
// to say what the code says, or `faable commands`, the read-only check and
// the root help would describe another CLI.
for (const product of PRODUCTS) {
  test(`${product.dir}/manifest.json is the one its plugin gives`, async t => {
    const plugin = await source_plugin(product)
    t.is(plugin.contract, CONTRACT)
    const committed = readFileSync(
      path.join(REPO_ROOT, product.dir, 'manifest.json'),
      'utf8'
    )
    t.is(
      committed,
      manifest_json(await build_manifest(plugin)),
      'out of date: npm run manifests'
    )
  })
}

test('every top-level word belongs to one product at most', t => {
  const words = PRODUCTS.flatMap(p =>
    p.manifest.roots.flatMap(r => [r.name, ...r.aliases])
  )
  t.deepEqual(
    words.filter((w, i) => words.indexOf(w) !== i),
    []
  )
})

test('a plugin with a command and no effect has no manifest', t => {
  const [deploy] = PRODUCTS
  return deploy.load().then(async plugin => {
    const effects = { ...plugin.effects }
    delete effects['deploy apps rm']
    await t.throwsAsync(() => build_manifest({ ...plugin, effects }), {
      message: /commands without an effect: deploy apps rm/
    })
    await t.throwsAsync(
      () =>
        build_manifest({
          ...plugin,
          effects: { ...plugin.effects, 'deploy nope': { effect: 'read' } }
        }),
      { message: /effects of no command: deploy nope/ }
    )
  })
})
