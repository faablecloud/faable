import { bundleFromJSON } from '@sigstore/bundle'
import { TrustedRoot } from '@sigstore/protobuf-specs'
import { Verifier, toSignedEntity, toTrustMaterial } from '@sigstore/verify'
import { trust_file } from './trust_files'

// Sigstore's verifier, against the trusted root pinned in the core
// (trust_files.ts): no TUF and no network here. Only verify.ts
// imports it, and only when a version that is not in the lock is checked, so
// a command that runs a pinned product never loads it.

let verifier: Verifier | undefined

export interface Identity {
  // The Fulcio certificate's SAN: the workflow that signed, at its ref.
  san: string
  // The OIDC issuer that vouched for that workflow.
  issuer: string
}

// Throws (PolicyError, VerificationError) unless the bundle is signed by a
// certificate for `identity`, logged in Rekor and in a CT log.
export const verify_bundle = (bundle: unknown, identity: Identity) => {
  verifier ??= new Verifier(
    toTrustMaterial(TrustedRoot.fromJSON(trust_file('sigstore-root.json'))),
    {
      tlogThreshold: 1,
      ctlogThreshold: 1,
      timestampThreshold: 1
    }
  )
  verifier.verify(toSignedEntity(bundleFromJSON(bundle)), {
    subjectAlternativeName: identity.san,
    extensions: { issuer: identity.issuer }
  })
}
