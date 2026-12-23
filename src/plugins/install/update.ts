import { CliError } from '../../lib/errors'
import { CONTRACT } from '../contract'
import { report_failure } from '../telemetry'
import { type Env, get, registry_url } from './fetch'
import { type Packument, choose_float, compare } from './float'
import { install, where_installed } from './install'
import { read_state, write_state } from './state'
import { verify_published } from './verify'

// Versions of a product that are not the lock's (arch/cli/plan-subpaquetes.md,
// phase 5): one someone fixed (FAABLE_PLUGIN_<P>, faable.json), and the newer
// one a person's CLI floats to. Each is installed only once verify.ts trusts
// it: the registry's signature and our Release's provenance. What the lock
// pins never comes through here.

export const fetch_packument = async (
  name: string,
  env: Env = process.env
): Promise<Packument> =>
  JSON.parse(
    (
      await get(`${registry_url(env)}/${name.replace('/', '%2f')}`, {
        env,
        timeout_ms: 30_000
      })
    ).toString('utf8')
  )

interface Where {
  dir: string
  also?: string[]
  env?: Env
}

// `version` of `name`, from the registry, trusted or refused.
export const install_verified = async (
  name: string,
  version: string,
  { dir, also = [], env = process.env }: Where,
  packument?: Packument
) => {
  const found = where_installed([dir, ...also], name, version)
  if (found) return found
  const doc_of = packument ?? (await fetch_packument(name, env))
  const doc = doc_of.versions?.[version]
  if (!doc || doc.name !== name || doc.version !== version)
    throw new CliError(
      'plugin_unavailable',
      `The registry has no ${name} ${version}.`,
      { action: 'check_version' }
    )
  // Its package.json says which contract it speaks: refused before anything
  // is fetched or trusted.
  if (doc.faable?.contract !== CONTRACT)
    throw new CliError(
      'plugin_incompatible',
      `${name} ${version} speaks contract ${doc.faable?.contract ?? 'none'}; this CLI speaks ${CONTRACT}.`,
      { action: 'upgrade_cli' }
    )
  const published = new Date(doc_of.time?.[version] ?? NaN)
  await verify_published(
    doc,
    Number.isFinite(published.getTime()) ? published : new Date(),
    { env }
  )
  return install(
    name,
    { version, integrity: doc.dist.integrity },
    { dir, also, env }
  )
}

export type UpdateOutcome =
  'updated' | 'current' | 'withdrawn' | 'refused' | 'unavailable'

export interface UpdateResult {
  name: string
  // The version runs load after this: the lock's or one above it.
  version: string
  previous: string
  outcome: UpdateOutcome
  reason?: string
}

// One check of the registry for `name`: back to the lock if the active
// version was withdrawn (deprecated), onto the newest compatible one if there
// is one. A version that cannot be trusted is left alone; the runs keep what
// they have. Never throws for the registry or for trust: it says so.
export const update_product = async (
  name: string,
  locked: string,
  {
    dir,
    also = [],
    env = process.env,
    now = Date.now()
  }: Where & {
    now?: number
  }
): Promise<UpdateResult> => {
  const state = read_state(dir, name)
  const usable = (v?: string) =>
    !!v &&
    /^\d+\.\d+\.\d+$/.test(v) &&
    compare(v, locked) > 0 &&
    !!where_installed([dir, ...also], name, v)
  let active = usable(state.active) ? state.active! : locked
  const previous = active
  write_state(dir, name, { checked_at: new Date(now).toISOString() })
  let packument: Packument
  try {
    packument = await fetch_packument(name, env)
  } catch (e) {
    return {
      name,
      version: active,
      previous,
      outcome: 'unavailable',
      reason: (e as Error).message
    }
  }
  let outcome: UpdateOutcome = 'current'
  if (active !== locked && packument.versions?.[active]?.deprecated) {
    write_state(dir, name, {
      active: undefined,
      notice: { from: active, to: locked, why: 'withdrawn' }
    })
    active = locked
    outcome = 'withdrawn'
  }
  const candidate = choose_float(packument, name, locked, { now })
  if (!candidate || compare(candidate.doc.version, active) <= 0)
    return { name, version: active, previous, outcome }
  const version = candidate.doc.version
  try {
    await install_verified(name, version, { dir, also, env }, packument)
  } catch (e) {
    if (e instanceof CliError) await report_failure(name, version, e.code, env)
    return {
      name,
      version: active,
      previous,
      outcome: 'refused',
      reason: `${version}: ${(e as Error).message}`
    }
  }
  write_state(dir, name, {
    active: version,
    notice: { from: active, to: version, why: 'newer' }
  })
  return { name, version, previous, outcome: 'updated' }
}
