import { CONTRACT } from '../contract'
import type { VersionDoc } from './verify'

// Which version a person's CLI floats to (arch/cli/plan-subpaquetes.md,
// phase 5; Decidido 3): the newest one of the product that
//   - is a release (x.y.z, no prerelease) and not above `latest`,
//   - is newer than the one the core's lock pins (never below it),
//   - speaks this core's contract (`faable.contract` in its package.json),
//   - is not deprecated (deprecating a version is the switch that sends
//     clients back to their lock),
//   - says it has provenance (verify.ts checks it after this choice),
//   - has been published for the cooldown (6 h): time to deprecate a bad
//     one before anyone adopts it.
// Only the registry's packument is read; nothing here is trusted yet.

export const COOLDOWN_MS = 6 * 3600_000

export interface Packument {
  name?: string
  'dist-tags'?: Record<string, string>
  versions?: Record<string, VersionDoc>
  time?: Record<string, string>
}

const release = (v: string): [number, number, number] | undefined => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined
}

// <0, 0, >0 as a is older, the same or newer than b; releases only.
export const compare = (a: string, b: string) => {
  const x = release(a)
  const y = release(b)
  if (!x || !y) throw new Error(`not a release version: ${!x ? a : b}`)
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}

export interface Candidate {
  doc: VersionDoc
  published_at: Date
}

export const choose_float = (
  packument: Packument,
  name: string,
  pinned: string,
  {
    now = Date.now(),
    contract = CONTRACT,
    cooldown_ms = COOLDOWN_MS
  }: { now?: number; contract?: number; cooldown_ms?: number } = {}
): Candidate | undefined => {
  const latest = packument['dist-tags']?.latest
  if (
    packument.name !== name ||
    !latest ||
    !release(latest) ||
    !release(pinned)
  )
    return undefined
  let best: Candidate | undefined
  for (const [version, doc] of Object.entries(packument.versions ?? {})) {
    const published = Date.parse(packument.time?.[version] ?? '')
    if (
      !release(version) ||
      doc?.name !== name ||
      doc.version !== version ||
      compare(version, pinned) <= 0 ||
      compare(version, latest) > 0 ||
      doc.deprecated ||
      doc.faable?.contract !== contract ||
      !doc.dist?.attestations?.provenance ||
      !Number.isFinite(published) ||
      now - published < cooldown_ms
    )
      continue
    if (!best || compare(version, best.doc.version) > 0)
      best = { doc, published_at: new Date(published) }
  }
  return best
}
