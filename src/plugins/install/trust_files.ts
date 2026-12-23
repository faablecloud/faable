import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { package_root } from '../../config'

// The npm registry's keys and Sigstore's trusted root, pinned in the core
// (scripts/trust-roots.mjs): dist/trust/ of a published core, the sources'
// copy in the repository. Files beside the code rather than inside the
// bundle, read only when a floating version is verified.
export const trust_file = (file: 'npm-keys.json' | 'sigstore-root.json') => {
  const at = [
    path.join(package_root, 'dist', 'trust', file),
    path.join(package_root, 'src', 'plugins', 'install', 'trust', file)
  ].find(f => existsSync(f))
  if (!at) throw new Error(`This CLI has no ${file}: reinstall it.`)
  return JSON.parse(readFileSync(at, 'utf8'))
}
