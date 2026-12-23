import { bundleToJSON } from '@sigstore/bundle'
import {
  fulcioHandler,
  initializeCA,
  initializeCTLog,
  initializeTLog,
  rekorHandler
} from '@sigstore/mock'
import { DSSEBundleBuilder, FulcioSigner, RekorWitness } from '@sigstore/sign'
import { Buffer } from 'node:buffer'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

// A Sigstore and an npm registry key of the tests' own, so that a floating
// version can be published that the core trusts end to end: a Fulcio CA with
// its CT log and a Rekor (@sigstore/mock, served on 127.0.0.1), the bundles
// @sigstore/sign makes with them, and the trusted root and npm keys a copy of
// the core is given in place of the real ones (core_copy's `trust`). The
// verifier is the real one: only what it trusts changes.

export const OUR_WORKFLOW =
  'https://github.com/faablecloud/faable/.github/workflows/release.yaml@refs/heads/main'
export const OTHER_WORKFLOW =
  'https://github.com/someone/else/.github/workflows/release.yaml@refs/heads/main'
const ISSUER = 'https://token.actions.githubusercontent.com'
const PROVENANCE = 'https://slsa.dev/provenance/v1'

const key_pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
const spki = (k: ReturnType<typeof key_pair>) =>
  k.publicKey.export({ format: 'der', type: 'spki' })
const key_id = (k: ReturnType<typeof key_pair>) =>
  createHash('sha256').update(spki(k)).digest('base64')

const serve = (handler: {
  fn: (body: string) => Promise<{
    statusCode: number
    response: string | ArrayBufferView
    contentType?: string
  }>
}) =>
  new Promise<http.Server>(resolve => {
    const server = http.createServer((req, res) => {
      let body = ''
      req.on('data', d => (body += d))
      req.on('end', async () => {
        const out = await handler.fn(body)
        res.writeHead(out.statusCode, {
          'content-type': out.contentType ?? 'application/json'
        })
        res.end(out.response)
      })
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })

const url_of = (s: http.Server) =>
  `http://127.0.0.1:${(s.address() as AddressInfo).port}`

const b64url = (o: object) =>
  Buffer.from(JSON.stringify(o)).toString('base64url')

export const fake_sigstore = async () => {
  const ct_keys = key_pair()
  const ca_keys = key_pair()
  const tlog_keys = key_pair()
  const npm_keys = key_pair()
  const ctlog = await initializeCTLog(ct_keys)
  const ca = await initializeCA(ca_keys, ctlog)
  const tlog = await initializeTLog('http://rekor.test', tlog_keys)
  const fulcio = await serve(fulcioHandler(ca))
  const rekor = await serve(rekorHandler(tlog))
  const valid = { start: '2000-01-01T00:00:00Z' }

  const sigstore_root = {
    mediaType: 'application/vnd.dev.sigstore.trustedroot+json;version=0.1',
    tlogs: [
      {
        baseUrl: 'http://rekor.test',
        hashAlgorithm: 'SHA2_256',
        publicKey: {
          rawBytes: spki(tlog_keys).toString('base64'),
          keyDetails: 'PKIX_ECDSA_P256_SHA_256',
          validFor: valid
        },
        logId: { keyId: key_id(tlog_keys) }
      }
    ],
    certificateAuthorities: [
      {
        subject: { organization: 'test', commonName: 'test' },
        uri: url_of(fulcio),
        certChain: {
          certificates: [
            {
              rawBytes: Buffer.from(
                ca.rootCertificate.buffer,
                ca.rootCertificate.byteOffset,
                ca.rootCertificate.byteLength
              ).toString('base64')
            }
          ]
        },
        validFor: valid
      }
    ],
    ctlogs: [
      {
        baseUrl: 'http://ct.test',
        hashAlgorithm: 'SHA2_256',
        publicKey: {
          rawBytes: spki(ct_keys).toString('base64'),
          keyDetails: 'PKIX_ECDSA_P256_SHA_256',
          validFor: valid
        },
        logId: { keyId: key_id(ct_keys) }
      }
    ],
    timestampAuthorities: []
  }
  const NPM_KEYID = 'SHA256:faable-test-registry'
  const npm_keys_json = [
    {
      keyid: NPM_KEYID,
      keytype: 'ecdsa-sha2-nistp256',
      scheme: 'ecdsa-sha2-nistp256',
      key: spki(npm_keys).toString('base64'),
      expires: null
    }
  ]

  return {
    // What core_copy writes as the copy's dist/trust/.
    trust: { npm_keys: npm_keys_json, sigstore_root },
    // The registry's signature over name@version:integrity.
    registry_signature: (name: string, version: string, integrity: string) => ({
      keyid: NPM_KEYID,
      sig: sign(
        'sha256',
        Buffer.from(`${name}@${version}:${integrity}`),
        npm_keys.privateKey
      ).toString('base64')
    }),
    // npm's attestations document for a version: its SLSA provenance, signed
    // through Fulcio for `workflow` and logged in Rekor.
    attestations: async (
      name: string,
      version: string,
      integrity: string,
      workflow = OUR_WORKFLOW
    ) => {
      const token = `${b64url({ alg: 'none' })}.${b64url({ sub: workflow, iss: ISSUER, aud: 'sigstore' })}.x`
      const builder = new DSSEBundleBuilder({
        signer: new FulcioSigner({
          fulcioBaseURL: url_of(fulcio),
          identityProvider: { getToken: async () => token }
        }),
        witnesses: [
          new RekorWitness({ rekorBaseURL: url_of(rekor), entryType: 'intoto' })
        ]
      })
      const statement = {
        _type: 'https://in-toto.io/Statement/v1',
        subject: [
          {
            name: `pkg:npm/${name.replace('@', '%40')}@${version}`,
            digest: {
              sha512: Buffer.from(
                integrity.slice('sha512-'.length),
                'base64'
              ).toString('hex')
            }
          }
        ],
        predicateType: PROVENANCE,
        predicate: { buildDefinition: { externalParameters: { workflow } } }
      }
      const bundle = await builder.create({
        data: Buffer.from(JSON.stringify(statement)),
        type: 'application/vnd.in-toto+json'
      })
      return {
        attestations: [
          { predicateType: PROVENANCE, bundle: bundleToJSON(bundle) }
        ]
      }
    },
    close: async () => {
      for (const s of [fulcio, rekor]) {
        s.closeAllConnections()
        await new Promise<void>(r => s.close(() => r()))
      }
    }
  }
}

export type FakeSigstore = Awaited<ReturnType<typeof fake_sigstore>>
