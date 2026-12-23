import { readFileSync } from 'node:fs'
import path from 'node:path'
import { package_root } from '../../config'
import { CliError } from '../../lib/errors'
import { is_non_interactive } from '../../lib/interactive'
import type { Env } from './fetch'
import { offline } from './install'

// Who floats and who stays on the lock (arch/cli/plan-subpaquetes.md, "Modos";
// Decidido 3). Only a person at a terminal floats: CI, `npx`, a program
// driving the CLI and an image are always the lock's, so the same core gives
// the same products there.

export type Mode =
  | { mode: 'float'; why: 'terminal' | 'FAABLE_PLUGINS' }
  | {
      mode: 'frozen'
      why:
        | 'FAABLE_PLUGINS'
        | 'FAABLE_PLUGINS_OFFLINE'
        | 'ci'
        | 'non_interactive'
        | 'npx'
        | 'no_terminal'
    }

const truthy = (v: string | undefined) =>
  !!v && !/^(0|false|no)$/i.test(v.trim())

export const plugins_mode = (
  env: Env = process.env,
  argv: string[] = process.argv,
  terminal: boolean = !!process.stderr.isTTY,
  root: string = package_root
): Mode => {
  if (offline(env)) return { mode: 'frozen', why: 'FAABLE_PLUGINS_OFFLINE' }
  const forced = env.FAABLE_PLUGINS?.trim().toLowerCase()
  if (forced === 'frozen') return { mode: 'frozen', why: 'FAABLE_PLUGINS' }
  if (forced === 'float') return { mode: 'float', why: 'FAABLE_PLUGINS' }
  if (truthy(env.CI) || truthy(env.GITHUB_ACTIONS) || truthy(env.GITLAB_CI))
    return { mode: 'frozen', why: 'ci' }
  if (is_non_interactive(env, argv) || argv.includes('--json'))
    return { mode: 'frozen', why: 'non_interactive' }
  if (env.npm_command === 'exec' || root.split(path.sep).includes('_npx'))
    return { mode: 'frozen', why: 'npx' }
  if (!terminal) return { mode: 'frozen', why: 'no_terminal' }
  return { mode: 'float', why: 'terminal' }
}

const RELEASE = /^\d+\.\d+\.\d+$/

export interface Explicit {
  version: string
  from: string
}

// A version someone fixed for a product, in any mode:
// FAABLE_PLUGIN_<PRODUCT>=x.y.z, or "cli": {"<product>": "x.y.z"} in the
// faable.json of the directory it runs in. A program driving the CLI
// (non-interactive) runs anywhere: the directory's faable.json is not its.
export const explicit_version = (
  short: string,
  env: Env = process.env,
  argv: string[] = process.argv,
  cwd: string = process.cwd()
): Explicit | undefined => {
  const variable = `FAABLE_PLUGIN_${short.toUpperCase()}`
  const from_env = env[variable]?.trim()
  if (from_env) {
    if (!RELEASE.test(from_env))
      throw new CliError(
        'usage',
        `${variable}=${from_env}: a product's version is x.y.z.`
      )
    return { version: from_env, from: variable }
  }
  if (is_non_interactive(env, argv)) return undefined
  let config: { cli?: Record<string, unknown> }
  try {
    config = JSON.parse(readFileSync(path.join(cwd, 'faable.json'), 'utf8'))
  } catch {
    return undefined
  }
  const pinned = config?.cli?.[short]
  if (pinned === undefined) return undefined
  if (typeof pinned !== 'string' || !RELEASE.test(pinned))
    throw new CliError(
      'usage',
      `faable.json: "cli": {"${short}": ${JSON.stringify(pinned)}}: a product's version is x.y.z.`
    )
  return { version: pinned, from: 'faable.json' }
}
