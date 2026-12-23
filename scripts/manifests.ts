// Writes each product's manifest.json from its plugin (src/plugins/manifest.ts):
//   npm run manifests
// src/plugins/manifest.test.ts fails while one is out of date.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { build_manifest, manifest_json } from '../src/plugins/manifest'
import { PRODUCTS, source_plugin } from '../src/plugins/products'

for (const product of PRODUCTS) {
  const file = path.join(
    import.meta.dirname,
    '..',
    product.dir,
    'manifest.json'
  )
  writeFileSync(
    file,
    manifest_json(await build_manifest(await source_plugin(product)))
  )
  process.stdout.write(`${path.relative(process.cwd(), file)}\n`)
}
