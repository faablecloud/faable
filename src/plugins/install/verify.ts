import { Buffer } from 'node:buffer'
import { createPublicKey, verify as ecdsa_verify } from 'node:crypto'
import { CliError } from '../../lib/errors'
import { type Env, get, registry_url } from './fetch'
import type { Identity } from './sigstore'
import { trust_file } from './trust_files'

// How a version of a product that is not in the core's lock is trusted
// (arch/cli/plan-subpaquetes.md, phase 5: a person's CLI floats to the newest
// compatible one). A pinned version needs none of this: its sha512 is in the
// lock, which came with the core. A floating one needs both:
//   (a) the npm registry's ECDSA signature over name@version:integrity, with
//       the registry's keys pinned in the core (trust/npm-keys.json);
//   (b) its SLSA provenance, a Sigstore bundle signed by a certificate for
//       our Release workflow on main, whose statement is about this tarball.
// Anything that cannot be checked (a mirror without signatures or
// attestations, no network) is a refusal: the caller stays on its lock.

export const PUBLISHER: Identity = {
  san: 'https://github.com/faablecloud/faable/.github/workflows/release.yaml@refs/heads/main',
  issuer: 'https://token.actions.githubusercontent.com'
}

const PROVENANCE = 'https://slsa.dev/provenance/v1'

export interface NpmKey {
  keyid: string
  key: string
  expires: string | null
}

// The document of one version, as the registry gives it.
export interface VersionDoc {
  name: string
  version: string
  deprecated?: string
  faable?: { contract?: number }
  dist: {
    integrity: string
    tarball: string
    signatures?: { keyid: string; sig: string }[]
    attestations?: { url?: string; provenance?: { predicateType?: string } }
  }
}

const refused = (doc: VersionDoc, why: string) =>
  new CliError(
    'plugin_verification_failed',
    `${doc.name} ${doc.version} cannot be trusted: ${why}.`,
    { action: 'contact_support' }
  )

// (a) One signature of the registry, by a key that was valid when the
// version was published, over name@version:integrity.
export const verify_registry_signature = (
  doc: VersionDoc,
  published_at: Date,
  keys: NpmKey[] = trust_file('npm-keys.json')
) => {
  const message = Buffer.from(
    `${doc.name}@${doc.version}:${doc.dist.integrity}`
  )
  const signed = (doc.dist.signatures ?? []).some(s => {
    const key = keys.find(k => k.keyid === s.keyid)
    if (!key || (key.expires && new Date(key.expires) <= published_at))
      return false
    try {
      return ecdsa_verify(
        'sha256',
        message,
        createPublicKey({
          key: Buffer.from(key.key, 'base64'),
          format: 'der',
          type: 'spki'
        }),
        Buffer.from(s.sig, 'base64')
      )
    } catch {
      return false
    }
  })
  if (!signed)
    throw refused(
      doc,
      'the npm registry has not signed it with a key this CLI knows'
    )
}

export const purl = (name: string, version: string) =>
  `pkg:npm/${name.replace('@', '%40')}@${version}`

const sha512_hex = (integrity: string) =>
  /^sha512-/.test(integrity)
    ? Buffer.from(integrity.slice('sha512-'.length), 'base64').toString('hex')
    : undefined

interface Attestation {
  predicateType?: string
  bundle?: { dsseEnvelope?: { payload?: string } }
}

// (b) The provenance: signed by `identity` (our Release workflow on main),
// and its signed statement names this package, this version and this
// tarball's sha512.
export const verify_provenance = async (
  doc: VersionDoc,
  attestations: unknown,
  identity: Identity = PUBLISHER
) => {
  const list = (attestations as { attestations?: Attestation[] })?.attestations
  const provenance = Array.isArray(list)
    ? list.find(a => a?.predicateType === PROVENANCE)
    : undefined
  if (!provenance) throw refused(doc, 'it has no provenance attestation')
  const { verify_bundle } = await import('./sigstore')
  try {
    verify_bundle(provenance.bundle, identity)
  } catch (e) {
    throw refused(
      doc,
      `its provenance does not verify (${(e as Error).message})`
    )
  }
  let statement: {
    predicateType?: string
    subject?: { name?: string; digest?: { sha512?: string } }[]
  }
  try {
    statement = JSON.parse(
      Buffer.from(
        provenance.bundle?.dsseEnvelope?.payload ?? '',
        'base64'
      ).toString('utf8')
    )
  } catch {
    throw refused(doc, 'its provenance statement does not parse')
  }
  const hex = sha512_hex(doc.dist.integrity)
  const about = Array.isArray(statement.subject)
    ? statement.subject.find(s => s?.name === purl(doc.name, doc.version))
    : undefined
  if (
    statement.predicateType !== PROVENANCE ||
    !hex ||
    about?.digest?.sha512 !== hex
  )
    throw refused(doc, 'its provenance is about another package')
}

// Both, fetching the attestations from the registry the CLI uses.
export const verify_published = async (
  doc: VersionDoc,
  published_at: Date,
  {
    env = process.env,
    timeout_ms = 30_000
  }: { env?: Env; timeout_ms?: number } = {}
) => {
  verify_registry_signature(doc, published_at)
  const url = `${registry_url(env)}/-/npm/v1/attestations/${doc.name.replace('/', '%2f')}@${doc.version}`
  let attestations: unknown
  try {
    attestations = JSON.parse(
      (await get(url, { env, timeout_ms, retries: 1 })).toString('utf8')
    )
  } catch (e) {
    if (e instanceof CliError && e.code === 'plugin_unavailable') throw e
    throw refused(doc, 'its attestations do not parse')
  }
  await verify_provenance(doc, attestations)
}
