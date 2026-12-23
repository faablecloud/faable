// prepublishOnly of @faable/faable: the package carries a plugins.lock.json
// with every product the core installs (src/plugins/installed.json), or it
// would be a core that cannot describe, nor install, them. The Release
// workflow writes it (scripts/plugins-lock.mjs) right before publishing.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const installed = JSON.parse(
  readFileSync(path.join(root, 'src', 'plugins', 'installed.json'), 'utf8')
)

let lock
try {
  lock = JSON.parse(readFileSync(path.join(root, 'plugins.lock.json'), 'utf8'))
} catch (e) {
  process.stderr.write(
    `plugins.lock.json: ${e.message}. Write it first: node scripts/plugins-lock.mjs\n`
  )
  process.exit(1)
}
const missing = installed
  .map(p => `@faable/cli-${p}`)
  .filter(name => {
    const e = lock.plugins?.[name]
    return !(e?.version && e.integrity?.startsWith('sha512-') && e.manifest)
  })
if (lock.lockfile !== 1 || missing.length) {
  process.stderr.write(
    `plugins.lock.json does not pin ${missing.join(', ') || `(lockfile ${lock.lockfile})`}\n`
  )
  process.exit(1)
}
process.stdout.write(
  `plugins.lock.json: ${installed.map(p => `@faable/cli-${p}@${lock.plugins[`@faable/cli-${p}`].version}`).join(', ')}\n`
)
