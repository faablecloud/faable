import { createHash, randomBytes } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  writeSync
} from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { CliError } from '../../lib/errors'
import { CONTRACT } from '../contract'
import type { Env } from './fetch'
import { get, registry_url } from './fetch'
import { TarRefused, read_tarball } from './tar'

// FAABLE_PLUGINS_OFFLINE=1 (or true): use what is installed, never fetch.
export const offline = (env: Env) =>
  /^(1|true)$/i.test(env.FAABLE_PLUGINS_OFFLINE ?? '')

// Installing a product of the CLI (arch/cli/plan-subpaquetes.md,
// «Instalación, caché y verificación»): the version the core's lock names,
// downloaded from the registry, checked against the lock's integrity, and
// extracted to <dir>/<name>/<version>/. Nothing of a tarball that does not
// check out is written. No npm, no install scripts: a product is files.

// The version of a product this core wants, and the sha512 of its tarball.
export interface Pin {
  version: string
  integrity: string
}

export interface Installed {
  name: string
  version: string
  // The folder it is in, and the module to import.
  dir: string
  main: string
}

// What install writes beside the files: that the folder is complete (it is
// written before the folder takes its name), what it came from, and the hash
// of each file — `faable plugins doctor` checks them.
const RECORD = '.faable-install.json'
// Its mtime is the last time a command loaded this version.
const USED = '.faable-used'

const NAME = /^@faable\/cli-[a-z]+$/
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

const folder = (dir: string, name: string) => {
  if (!NAME.test(name)) throw new Error(`Not a product of the CLI: ${name}`)
  return path.join(dir, ...name.split('/'))
}

export const version_dir = (dir: string, name: string, version: string) => {
  if (!VERSION.test(version))
    throw new Error(`Not a version: ${name}@${version}`)
  return path.join(folder(dir, name), version)
}

const sha512 = (buf: Buffer) =>
  `sha512-${createHash('sha512').update(buf).digest('base64')}`
const sha256 = (buf: Buffer) =>
  createHash('sha256').update(buf).digest('base64')

const refused = (name: string, version: string, why: string) =>
  new CliError(
    'plugin_verification_failed',
    `${name}@${version} from the registry is not the one this CLI was released with: ${why}. Nothing of it was installed.`,
    { action: 'contact_support' }
  )

// The product, when this version is installed in one of `dirs` (any, even
// one that cannot be written).
export const where_installed = (
  dirs: string[],
  name: string,
  version: string
): Installed | undefined => {
  for (const dir of dirs) {
    const at = version_dir(dir, name, version)
    try {
      const record = JSON.parse(readFileSync(path.join(at, RECORD), 'utf8'))
      if (record.name === name && record.version === version)
        return { name, version, dir: at, main: path.join(at, record.main) }
    } catch {
      // not here
    }
  }
  return undefined
}

// That a command loaded it, at most once a day — prune keeps what is used.
export const mark_used = (installed: Installed, now = Date.now()) => {
  const file = path.join(installed.dir, USED)
  try {
    if (now - statSync(file).mtimeMs < 24 * 3600_000) return
    utimesSync(file, new Date(now), new Date(now))
  } catch {
    // a folder this process cannot write: nothing to keep track of
  }
}

// One install at a time per product: the others wait for it and use what it
// installed. A lock left by a process that died is taken after 2 minutes.
// Correctness does not hang on it — the version folder appears with one
// rename, whole or not at all — it only keeps a burst of commands from
// downloading the same tarball ten times.
const STALE_MS = 120_000
const lock = async (file: string, wait_ms: number) => {
  const start = Date.now()
  for (;;) {
    try {
      const fd = openSync(file, 'wx')
      writeSync(fd, String(process.pid))
      closeSync(fd)
      return () => rmSync(file, { force: true })
    } catch (e) {
      if ((e as { code?: string }).code !== 'EEXIST') throw e
    }
    try {
      if (Date.now() - statSync(file).mtimeMs > STALE_MS) {
        const aside = `${file}.stale-${process.pid}-${randomBytes(4).toString('hex')}`
        renameSync(file, aside)
        rmSync(aside, { force: true })
        continue
      }
    } catch {
      continue
    }
    if (Date.now() - start > wait_ms)
      throw new CliError(
        'plugin_unavailable',
        `Another faable is installing ${path.basename(path.dirname(file))} and has not finished in ${Math.round(wait_ms / 1000)} s.`,
        { action: 'retry' }
      )
    await sleep(100)
  }
}

// The files a package may bring: what its package.json lists in `files`,
// and what npm always packs. Anything else in the tarball is refused.
const allowed = (pkg: { files?: string[] }) => {
  const listed = (pkg.files ?? []).map(f => f.replace(/^\.?\/+|\/+$/g, ''))
  return (rel: string) =>
    rel === 'package.json' ||
    /^(README|LICEN[CS]E)(\.[a-z]+)?$/i.test(rel) ||
    listed.some(f => rel === f || rel.startsWith(`${f}/`))
}

// The files of a product's tarball, each with its path inside the package,
// after every check that does not need the disk.
export const unpack = (
  name: string,
  version: string,
  tgz: Buffer,
  integrity: string
) => {
  if (sha512(tgz) !== integrity)
    throw refused(
      name,
      version,
      `its sha512 is ${sha512(tgz)}, not ${integrity}`
    )
  let entries
  try {
    entries = read_tarball(tgz)
  } catch (e) {
    if (e instanceof TarRefused) throw refused(name, version, e.message)
    throw e
  }
  const files = new Map<string, Buffer>()
  for (const e of entries) {
    const rel = path.posix.normalize(e.path).replace(/^package\//, '')
    if (
      !e.path.startsWith('package/') ||
      rel.startsWith('..') ||
      path.posix.isAbsolute(rel) ||
      rel.includes('\\') ||
      rel.split('/').some(s => s === '' || s === '.' || s === '..')
    )
      throw refused(name, version, `${e.path} is outside the package`)
    if (files.has(rel)) throw refused(name, version, `${rel} comes twice`)
    files.set(rel, e.data)
  }
  const json = (rel: string) => {
    try {
      return JSON.parse(files.get(rel)?.toString('utf8') ?? '')
    } catch {
      throw refused(name, version, `it has no ${rel}`)
    }
  }
  const pkg = json('package.json')
  if (pkg.name !== name || pkg.version !== version)
    throw refused(
      name,
      version,
      `its package.json is ${pkg.name}@${pkg.version}`
    )
  const ok = allowed(pkg)
  for (const rel of files.keys())
    if (!ok(rel)) throw refused(name, version, `${rel} is not one of its files`)
  const manifest = json(pkg.faable?.manifest ?? 'manifest.json')
  if (manifest.name !== name)
    throw refused(name, version, `its manifest is ${manifest.name}'s`)
  if (pkg.faable?.contract !== CONTRACT || manifest.contract !== CONTRACT)
    throw new CliError(
      'plugin_incompatible',
      `${name}@${version} speaks contract ${pkg.faable?.contract ?? manifest.contract}; this CLI speaks ${CONTRACT}.`,
      { action: 'upgrade_cli' }
    )
  if (
    typeof pkg.main !== 'string' ||
    !files.has(path.posix.normalize(pkg.main))
  )
    throw refused(name, version, `its main (${pkg.main}) is not in it`)
  return { files, main: path.posix.normalize(pkg.main) }
}

export interface InstallOptions {
  // Where to install (writable_plugins_dir), and the folders it may already
  // be in.
  dir: string
  also?: string[]
  env?: Env
  // How long to wait for the registry, and for another install.
  timeout_ms?: { document: number; tarball: number; lock: number }
}

const TIMEOUTS = { document: 30_000, tarball: 60_000, lock: 90_000 }

export const install = async (
  name: string,
  pin: Pin,
  { dir, also = [], env = process.env, timeout_ms = TIMEOUTS }: InstallOptions
): Promise<Installed & { fresh: boolean }> => {
  const found = () => where_installed([dir, ...also], name, pin.version)
  const before = found()
  if (before) return { ...before, fresh: false }
  // An image installs its products when it builds and then serves with no
  // way to npm (mcp.faable.com): one missing there is a broken build, not
  // something to fetch while answering a request.
  if (offline(env))
    throw new CliError(
      'plugin_unavailable',
      `${name} ${pin.version} is not installed in ${[dir, ...also].join(', ')} and FAABLE_PLUGINS_OFFLINE is set: install it where the image builds, with faable plugins install --all.`,
      { action: 'install_plugins_ahead' }
    )
  const home = folder(dir, name)
  mkdirSync(home, { recursive: true })
  const release = await lock(path.join(home, '.lock'), timeout_ms.lock)
  const tmp = path.join(
    home,
    `.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  )
  try {
    const meanwhile = found()
    if (meanwhile) return { ...meanwhile, fresh: false }
    const registry = registry_url(env)
    const doc = JSON.parse(
      (
        await get(`${registry}/${name.replace('/', '%2f')}/${pin.version}`, {
          env,
          timeout_ms: timeout_ms.document
        })
      ).toString('utf8')
    )
    const tarball = doc?.dist?.tarball
    if (typeof tarball !== 'string')
      throw refused(name, pin.version, 'the registry gives no tarball for it')
    const tgz = await get(tarball, { env, timeout_ms: timeout_ms.tarball })
    const { files, main } = unpack(name, pin.version, tgz, pin.integrity)
    const hashes: Record<string, string> = {}
    for (const [rel, data] of files) {
      const to = path.join(tmp, ...rel.split('/'))
      mkdirSync(path.dirname(to), { recursive: true })
      writeFileSync(to, data, { mode: 0o644 })
      hashes[rel] = sha256(data)
    }
    writeFileSync(path.join(tmp, USED), '')
    writeFileSync(
      path.join(tmp, RECORD),
      JSON.stringify(
        {
          name,
          version: pin.version,
          integrity: pin.integrity,
          main,
          registry,
          installed_at: new Date().toISOString(),
          files: hashes
        },
        null,
        2
      )
    )
    const at = version_dir(dir, name, pin.version)
    try {
      renameSync(tmp, at)
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code !== 'EEXIST' && code !== 'ENOTEMPTY' && code !== 'EPERM') throw e
      // Another process got there first, past a stale lock: theirs stays.
    }
    write_state(home, { active: pin.version })
    const installed = found()
    if (!installed) throw new Error(`${name}@${pin.version} did not install`)
    return { ...installed, fresh: true }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
    release()
  }
}

// <dir>/<name>/state.json: the version in use. Written whole or not at all.
const write_state = (home: string, state: { active: string }) => {
  const tmp = path.join(home, `.state-${process.pid}.json`)
  writeFileSync(tmp, JSON.stringify(state, null, 2))
  renameSync(tmp, path.join(home, 'state.json'))
}

// The files of an installed version that are not what was installed: none,
// or the list of what changed (`faable plugins doctor`).
export const check_installed = (installed: Installed) => {
  const record = JSON.parse(
    readFileSync(path.join(installed.dir, RECORD), 'utf8')
  )
  const bad: string[] = []
  for (const [rel, hash] of Object.entries<string>(record.files)) {
    const file = path.join(installed.dir, ...rel.split('/'))
    if (!existsSync(file) || sha256(readFileSync(file)) !== hash) bad.push(rel)
  }
  return { integrity: record.integrity as string, changed: bad }
}

const by_version = (a: string, b: string) => {
  const parts = (v: string) => v.split(/[.-]/).map(n => parseInt(n, 10) || 0)
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}

// The versions of a product in `dir`, oldest first.
export const installed_versions = (dir: string, name: string) => {
  let entries: string[]
  try {
    entries = readdirSync(folder(dir, name))
  } catch {
    return []
  }
  return entries
    .filter(
      v =>
        VERSION.test(v) && existsSync(path.join(folder(dir, name), v, RECORD))
    )
    .sort(by_version)
}

// What prune deletes of a product: never the version in use (`keep`, the
// lock's), the active one, one used in the last 7 days, nor the two newest.
// Leftovers of an install that died (.tmp-*) go too.
export const prune = (
  dir: string,
  name: string,
  keep: string[] = [],
  now = Date.now()
) => {
  const home = folder(dir, name)
  let active: string | undefined
  try {
    active = JSON.parse(
      readFileSync(path.join(home, 'state.json'), 'utf8')
    ).active
  } catch {
    // no state
  }
  const versions = installed_versions(dir, name)
  const newest = versions.slice(-2)
  const used = (v: string) => {
    try {
      return (
        now - statSync(path.join(home, v, USED)).mtimeMs < 7 * 24 * 3600_000
      )
    } catch {
      return false
    }
  }
  const removed = versions.filter(
    v => !keep.includes(v) && v !== active && !newest.includes(v) && !used(v)
  )
  for (const v of removed)
    rmSync(path.join(home, v), { recursive: true, force: true })
  try {
    for (const e of readdirSync(home))
      if (
        e.startsWith('.tmp-') &&
        now - statSync(path.join(home, e)).mtimeMs > STALE_MS
      )
        rmSync(path.join(home, e), { recursive: true, force: true })
  } catch {
    // nothing there
  }
  return removed
}
