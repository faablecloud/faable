// Writes each product's manifest.json from its plugin (src/plugins/manifest.ts):
//   npm run manifests
// src/plugins/manifest.test.ts fails while one is out of date.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { EMBEDDED } from '../src/plugins/embedded'
import { build_manifest, manifest_json } from '../src/plugins/manifest'

for (const product of EMBEDDED) {
  const file = path.join(
    import.meta.dirname,
    '..',
    product.dir,
    'manifest.json'
  )
  writeFileSync(file, manifest_json(await build_manifest(await product.load())))
  process.stdout.write(`${path.relative(process.cwd(), file)}\n`)
}
