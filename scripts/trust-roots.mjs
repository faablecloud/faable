/* global fetch, console */
// What a floating product version is checked against, pinned in the core
// (arch/cli/plan-subpaquetes.md, phase 5): the npm registry's signing keys and
// Sigstore's trusted root (Fulcio, Rekor, CT logs, timestamp authorities). The
// root comes through Sigstore's TUF repository, which checks it against its
// own signed metadata. The Release refreshes both before it builds; a core
// with a root older than a key rotation stops floating and stays on its lock.
//
//   node scripts/trust-roots.mjs
import { getTrustedRoot } from '@sigstore/tuf'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'plugins',
  'install',
  'trust'
)
const cache = mkdtempSync(path.join(tmpdir(), 'faable-tuf-'))
try {
  const root = await getTrustedRoot({ cachePath: cache })
  writeFileSync(
    path.join(dir, 'sigstore-root.json'),
    JSON.stringify(root, null, 1) + '\n'
  )
  const res = await fetch('https://registry.npmjs.org/-/npm/v1/keys')
  if (!res.ok) throw new Error(`npm keys: HTTP ${res.status}`)
  const { keys } = await res.json()
  if (!Array.isArray(keys) || !keys.length) throw new Error('npm keys: none')
  writeFileSync(
    path.join(dir, 'npm-keys.json'),
    JSON.stringify(keys, null, 1) + '\n'
  )
  console.log(
    `trust: ${keys.length} npm keys, sigstore root with ${root.tlogs.length} tlogs and ${root.certificateAuthorities.length} CAs`
  )
} finally {
  rmSync(cache, { recursive: true, force: true })
}
