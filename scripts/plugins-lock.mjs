// Writes plugins.lock.json, which the core publishes with itself
// (arch/cli/plan-subpaquetes.md, «El núcleo trae un lock»): for each product,
// the version this core was released with, the integrity of its tarball, and a
// copy of its manifest — what a core that installs its products (phase 4)
// pins, verifies and describes without downloading anything. Run by the
// Release workflow after scripts/release-products.mjs and before the core's
// own release, so a product released in the same run is already in it.
//
// The version is the product's latest tag (`cli-<p>-v<version>`); integrity and
// manifest come from the registry, from the tarball itself, which is checked
// against its integrity before anything of it is read.
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { PRODUCTS } from './build-products.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// The newest released version of a product, by its tags.
export const latest_version = (p, cwd = root) => {
  const tags = execFileSync('git', ['tag', '--list', `cli-${p}-v*`], {
    cwd,
    encoding: 'utf8'
  })
    .split('\n')
    .map(t => t.trim().slice(`cli-${p}-v`.length))
    .filter(v => /^\d+\.\d+\.\d+$/.test(v))
  const key = v => v.split('.').map(Number)
  tags.sort((a, b) => {
    const [x, y] = [key(a), key(b)]
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
  })
  return tags.pop()
}

// One file out of a .tgz (ustar): npm packs everything under `package/`.
export const read_from_tarball = (tgz, name) => {
  const tar = gunzipSync(tgz)
  for (let off = 0; off + 512 <= tar.length;) {
    const header = tar.subarray(off, off + 512)
    if (header.every(b => b === 0)) break
    const field = (start, len) =>
      header
        .subarray(start, start + len)
        .toString('utf8')
        .replace(/\0.*$/s, '')
    const file = (field(345, 155) ? field(345, 155) + '/' : '') + field(0, 100)
    const size = parseInt(field(124, 12).trim() || '0', 8)
    const body = off + 512
    if (file === name) return tar.subarray(body, body + size)
    off = body + Math.ceil(size / 512) * 512
  }
  throw new Error(`${name} is not in the tarball`)
}

const sha512 = buf =>
  `sha512-${createHash('sha512').update(buf).digest('base64')}`

// A version just published can take a while to show in the registry.
/* global fetch */
const fetch_retry = async (url, { tries = 20, wait_ms = 15_000 } = {}) => {
  for (let i = 1; ; i++) {
    const res = await fetch(url)
    if (res.ok) return res
    if (res.status !== 404 || i >= tries)
      throw new Error(`${url}: ${res.status}`)
    await sleep(wait_ms)
  }
}

export const lock_entry = async (
  name,
  version,
  { registry = 'https://registry.npmjs.org', ...retry } = {}
) => {
  const meta = await (
    await fetch_retry(
      `${registry}/${name.replace('/', '%2f')}/${version}`,
      retry
    )
  ).json()
  const { integrity, tarball } = meta.dist
  const tgz = Buffer.from(
    await (await fetch_retry(tarball, retry)).arrayBuffer()
  )
  if (sha512(tgz) !== integrity)
    throw new Error(
      `${name}@${version}: the tarball is not the one its integrity names`
    )
  const manifest = JSON.parse(
    read_from_tarball(tgz, 'package/manifest.json').toString('utf8')
  )
  if (manifest.name !== name)
    throw new Error(`${name}@${version}: its manifest is ${manifest.name}'s`)
  return { version, integrity, manifest }
}

export const build_lock = async (opts = {}) => {
  const plugins = {}
  for (const p of PRODUCTS) {
    const name = `@faable/cli-${p}`
    const version = latest_version(p, opts.cwd)
    if (!version) throw new Error(`${name} has no release tag (cli-${p}-v…)`)
    plugins[name] = await lock_entry(name, version, opts)
  }
  return { lockfile: 1, plugins }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lock = await build_lock()
  writeFileSync(
    path.join(root, 'plugins.lock.json'),
    JSON.stringify(lock, null, 2) + '\n'
  )
  for (const [name, { version }] of Object.entries(lock.plugins))
    process.stdout.write(`${name}@${version}\n`)
}
