import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { compare } from './float'

// <dir>/<name>/state.json: what a person's CLI floats to
// (arch/cli/plan-subpaquetes.md, phase 5). Only the floating mode writes it:
// a pinned run uses its lock's version and never reads it.
export interface State {
  // The version a run of this product loads, above the lock's.
  active?: string
  // When the registry was last asked for a newer one (ISO).
  checked_at?: string
  // To say once, on the next run that can: what changed and why.
  notice?: { from: string; to: string; why: 'newer' | 'withdrawn' }
}

const NAME = /^@faable\/cli-[a-z]+$/

const file = (dir: string, name: string) => {
  if (!NAME.test(name)) throw new Error(`Not a product of the CLI: ${name}`)
  return path.join(dir, ...name.split('/'), 'state.json')
}

export const read_state = (dir: string, name: string): State => {
  try {
    const state = JSON.parse(readFileSync(file(dir, name), 'utf8'))
    return state && typeof state === 'object' ? state : {}
  } catch {
    return {}
  }
}

// Merged into what is there, written whole or not at all.
export const write_state = (dir: string, name: string, change: State) => {
  const to = file(dir, name)
  mkdirSync(path.dirname(to), { recursive: true })
  const next = { ...read_state(dir, name), ...change }
  for (const k of Object.keys(next) as (keyof State)[])
    if (next[k] === undefined) delete next[k]
  const tmp = `${to}.${process.pid}-${randomBytes(4).toString('hex')}`
  writeFileSync(tmp, JSON.stringify(next, null, 2))
  renameSync(tmp, to)
  return next
}

const RELEASE = /^\d+\.\d+\.\d+$/

// The version the floating mode loads instead of the lock's, if there is
// one: newer than the lock's, and installed in one of `dirs`.
export const floating_version = (
  dir: string,
  name: string,
  locked: string,
  installed: (version: string) => boolean
) => {
  const { active } = read_state(dir, name)
  return active &&
    RELEASE.test(active) &&
    RELEASE.test(locked) &&
    compare(active, locked) > 0 &&
    installed(active)
    ? active
    : undefined
}
