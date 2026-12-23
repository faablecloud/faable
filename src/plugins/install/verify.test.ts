import test from 'ava'
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Packument, choose_float, compare } from './float'
import {
  PUBLISHER,
  type VersionDoc,
  verify_provenance,
  verify_published,
  verify_registry_signature
} from './verify'

// Real documents and attestations, saved from registry.npmjs.org: cli-files
// 0.1.1 (published by our Release, with provenance) and @sigstore/verify
// 4.1.5 (provenance of another repository). Verified offline, against the
// trust pinned in trust/.
const fixture = (f: string) =>
  JSON.parse(
    readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        '..',
        '..',
        'test',
        'registry-fixtures',
        f
      ),
      'utf8'
    )
  )

const ours: VersionDoc = fixture('cli-files-0.1.1.json')
const ours_att = fixture('cli-files-0.1.1.attestations.json')
const foreign: VersionDoc = fixture('sigstore-verify-4.1.5.json')
const foreign_att = fixture('sigstore-verify-4.1.5.attestations.json')
const PUBLISHED = new Date('2026-12-23T12:00:00Z')

const code = (e: unknown) => (e as { code?: string }).code

test('the registry signature of a real version verifies with the pinned keys', t => {
  t.notThrows(() => verify_registry_signature(ours, PUBLISHED))
})

test('the registry signature: another integrity, an unknown key or an expired one is refused', t => {
  const other = {
    ...ours,
    dist: { ...ours.dist, integrity: foreign.dist.integrity }
  }
  t.is(
    code(t.throws(() => verify_registry_signature(other, PUBLISHED))),
    'plugin_verification_failed'
  )
  t.throws(() => verify_registry_signature(ours, PUBLISHED, []))
  const expired = (
    JSON.parse(
      readFileSync(
        path.join(
          path.dirname(fileURLToPath(import.meta.url)),
          'trust',
          'npm-keys.json'
        ),
        'utf8'
      )
    ) as { keyid: string; key: string }[]
  ).map(k => ({ ...k, expires: '2026-01-01T00:00:00Z' }))
  t.throws(() => verify_registry_signature(ours, PUBLISHED, expired))
  t.throws(() =>
    verify_registry_signature(
      { ...ours, dist: { ...ours.dist, signatures: [] } },
      PUBLISHED
    )
  )
  // A key of our own making signs: still not the registry's.
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256'
  })
  const forged = {
    ...ours,
    dist: {
      ...ours.dist,
      signatures: [
        {
          keyid: ours.dist.signatures![0].keyid,
          sig: sign(
            'sha256',
            Buffer.from(`${ours.name}@${ours.version}:${ours.dist.integrity}`),
            privateKey
          ).toString('base64')
        }
      ]
    }
  }
  t.throws(() => verify_registry_signature(forged, PUBLISHED))
  t.notThrows(() =>
    verify_registry_signature(forged, PUBLISHED, [
      {
        keyid: ours.dist.signatures![0].keyid,
        key: publicKey
          .export({ format: 'der', type: 'spki' })
          .toString('base64'),
        expires: null
      }
    ])
  )
})

test('the provenance of a real version: our Release workflow on main, about this tarball', async t => {
  await t.notThrowsAsync(verify_provenance(ours, ours_att))
})

test('provenance from another repository is refused, even for its own package', async t => {
  const own = await t.throwsAsync(verify_provenance(foreign, foreign_att))
  t.is(code(own), 'plugin_verification_failed')
  t.regex(own!.message, /does not verify/)
  // The same bundle with the identity it does have verifies: the refusal is
  // the identity, nothing else.
  await t.notThrowsAsync(
    verify_provenance(foreign, foreign_att, {
      san: 'https://github.com/sigstore/sigstore-js/.github/workflows/release.yml@refs/heads/main',
      issuer: PUBLISHER.issuer
    })
  )
  // Passed off as ours.
  await t.throwsAsync(verify_provenance(ours, foreign_att))
})

test('our provenance passed off for another version or tarball is refused', async t => {
  const e = await t.throwsAsync(
    verify_provenance({ ...ours, version: '0.1.2' }, ours_att)
  )
  t.regex(e!.message, /about another package/)
  await t.throwsAsync(
    verify_provenance(
      { ...ours, dist: { ...ours.dist, integrity: foreign.dist.integrity } },
      ours_att
    )
  )
  await t.throwsAsync(
    verify_provenance({ ...ours, name: '@faable/cli-auth' }, ours_att)
  )
})

test('no provenance, or a tampered bundle, is refused', async t => {
  const publish_only = {
    attestations: ours_att.attestations.filter(
      (a: { predicateType: string }) =>
        a.predicateType !== 'https://slsa.dev/provenance/v1'
    )
  }
  const none = await t.throwsAsync(verify_provenance(ours, publish_only))
  t.regex(none!.message, /no provenance/)
  await t.throwsAsync(verify_provenance(ours, {}))
  await t.throwsAsync(verify_provenance(ours, null))
  // Another statement in the same envelope: the signature no longer covers it.
  const tampered = structuredClone(ours_att)
  const prov = tampered.attestations.find(
    (a: { predicateType: string }) =>
      a.predicateType === 'https://slsa.dev/provenance/v1'
  )
  const statement = JSON.parse(
    Buffer.from(prov.bundle.dsseEnvelope.payload, 'base64').toString('utf8')
  )
  statement.subject[0].name = 'pkg:npm/%40faable/cli-files@0.1.2'
  prov.bundle.dsseEnvelope.payload = Buffer.from(
    JSON.stringify(statement)
  ).toString('base64')
  await t.throwsAsync(
    verify_provenance({ ...ours, version: '0.1.2' }, tampered)
  )
})

test('verify_published fetches the attestations from the registry the CLI uses', async t => {
  const requests: string[] = []
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? '')
    if (req.url === '/-/npm/v1/attestations/@faable%2fcli-files@0.1.1')
      return res.end(JSON.stringify(ours_att))
    res.statusCode = 404
    res.end()
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const env = {
    FAABLE_REGISTRY: `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }
  try {
    await t.notThrowsAsync(verify_published(ours, PUBLISHED, { env }))
    t.deepEqual(requests, ['/-/npm/v1/attestations/@faable%2fcli-files@0.1.1'])
    // No attestations there (a mirror that does not serve them): no trust.
    const missing = await t.throwsAsync(
      verify_published({ ...foreign }, PUBLISHED, { env })
    )
    t.truthy(missing)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(r => server.close(() => r()))
  }
})

// --- choose_float --------------------------------------------------------

const NAME = '@faable/cli-challenge'
const NOW = Date.parse('2026-12-24T12:00:00Z')
const hours_ago = (h: number) => new Date(NOW - h * 3600_000).toISOString()

const doc = (version: string, extra: Partial<VersionDoc> = {}): VersionDoc => ({
  name: NAME,
  version,
  faable: { contract: 1 },
  dist: {
    integrity: 'sha512-x',
    tarball: `https://r/${version}.tgz`,
    attestations: {
      provenance: { predicateType: 'https://slsa.dev/provenance/v1' }
    }
  },
  ...extra
})

const packument = (
  versions: [string, number, Partial<VersionDoc>?][],
  latest = versions.at(-1)![0]
): Packument => ({
  name: NAME,
  'dist-tags': { latest },
  versions: Object.fromEntries(versions.map(([v, , x]) => [v, doc(v, x)])),
  time: Object.fromEntries(versions.map(([v, h]) => [v, hours_ago(h)]))
})

const chosen = (p: Packument, pinned = '0.1.0') =>
  choose_float(p, NAME, pinned, { now: NOW, contract: 1 })?.doc.version

test('choose_float: the newest compatible version past the cooldown', t => {
  t.is(
    chosen(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 30],
        ['0.2.0', 7]
      ])
    ),
    '0.2.0'
  )
  t.is(
    choose_float(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 7]
      ]),
      NAME,
      '0.1.0',
      {
        now: NOW,
        contract: 1
      }
    )?.published_at.toISOString(),
    hours_ago(7)
  )
})

test('choose_float: within the cooldown, deprecated, another contract or without provenance is skipped', t => {
  t.is(
    chosen(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 30],
        ['0.2.0', 5]
      ])
    ),
    '0.1.1'
  )
  t.is(
    chosen(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 30],
        ['0.2.0', 10, { deprecated: 'bad' }]
      ])
    ),
    '0.1.1'
  )
  t.is(
    chosen(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 30],
        ['0.2.0', 10, { faable: { contract: 2 } }]
      ])
    ),
    '0.1.1'
  )
  t.is(
    chosen(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 30],
        ['0.2.0', 10, { dist: { integrity: 'sha512-x', tarball: 't' } }]
      ])
    ),
    '0.1.1'
  )
  t.is(
    chosen(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 30, { faable: {} }]
      ])
    ),
    undefined
  )
})

test('choose_float: never at or below the lock, above latest, a prerelease or another package', t => {
  t.is(
    chosen(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 30]
      ]),
      '0.1.1'
    ),
    undefined
  )
  t.is(
    chosen(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 30]
      ]),
      '0.2.0'
    ),
    undefined
  )
  t.is(
    chosen(
      packument(
        [
          ['0.1.0', 48],
          ['0.1.1', 30],
          ['0.2.0', 20]
        ],
        '0.1.1'
      )
    ),
    '0.1.1'
  )
  t.is(
    chosen(
      packument(
        [
          ['0.1.0', 48],
          ['0.2.0-beta.1', 30]
        ],
        '0.1.0'
      )
    ),
    undefined
  )
  t.is(
    chosen({
      ...packument([
        ['0.1.0', 48],
        ['0.1.1', 30]
      ]),
      name: '@faable/cli-auth'
    }),
    undefined
  )
  t.is(
    chosen(
      packument([
        ['0.1.0', 48],
        ['0.1.1', 30, { name: '@faable/cli-auth' }]
      ])
    ),
    undefined
  )
  t.is(chosen({ name: NAME }), undefined)
})

test('compare orders releases', t => {
  t.true(compare('0.10.0', '0.9.9') > 0)
  t.true(compare('1.0.0', '1.0.1') < 0)
  t.is(compare('2.3.4', '2.3.4'), 0)
  t.throws(() => compare('1.0.0-rc.1', '1.0.0'))
})
