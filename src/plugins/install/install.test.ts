import test from 'ava'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  type Entry,
  fake_proxy,
  fake_registry,
  integrity_of,
  make_tarball,
  pack_product,
  product_entries
} from '../../test/registry'
import { provide_host } from '../host'
import { plugin_dirs, writable_plugins_dir } from './dirs'
import {
  check_installed,
  install,
  installed_versions,
  mark_used,
  prune,
  version_dir,
  where_installed
} from './install'

// The installer of the CLI's products (arch/cli/plan-subpaquetes.md, phase
// 4), against a registry of our own: what it installs, what it refuses, and
// that it writes nothing of what it refuses.

const NAME = '@faable/cli-challenge'
const scratch = () => mkdtempSync(path.join(tmpdir(), 'faable-plugins-'))
const env = (registry: string) => ({ FAABLE_REGISTRY: registry })

// Everything under a folder, as relative paths.
const tree = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()
    : []

let real: Buffer
test.before(() => {
  real = pack_product('challenge', '0.1.1')
})

test('a cold install: the version the lock names, its files, and a plugin that loads', async t => {
  const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz: real }])
  const dir = scratch()
  try {
    const pin = { version: '0.1.1', integrity: integrity_of(real) }
    const got = await install(NAME, pin, { dir, env: env(reg.url) })
    t.true(got.fresh)
    t.is(got.dir, version_dir(dir, NAME, '0.1.1'))
    t.true(existsSync(path.join(got.dir, 'manifest.json')))
    await provide_host()
    const { default: plugin } = await import(pathToFileURL(got.main).href)
    t.is(plugin.name, NAME)
    t.deepEqual(check_installed(got), {
      integrity: pin.integrity,
      changed: []
    })
    // Installed: no registry the second time.
    const again = await install(NAME, pin, {
      dir,
      env: env('http://127.0.0.1:9')
    })
    t.false(again.fresh)
    t.is(reg.tarballs(), 1)
    // Nothing left of the install itself.
    t.deepEqual(
      tree(path.dirname(got.dir)).filter(f => !f.startsWith('0.1.1')),
      ['state.json']
    )
  } finally {
    await reg.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a tarball that is not the one the lock names is refused, and nothing is written', async t => {
  const tampered = Buffer.concat([real, Buffer.from([0])])
  const reg = await fake_registry([
    { name: NAME, version: '0.1.1', tgz: tampered }
  ])
  const dir = scratch()
  try {
    await t.throwsAsync(
      install(
        NAME,
        { version: '0.1.1', integrity: integrity_of(real) },
        { dir, env: env(reg.url) }
      ),
      { code: 'plugin_verification_failed' } as any
    )
    t.deepEqual(tree(dir), ['@faable', path.join('@faable', 'cli-challenge')])
  } finally {
    await reg.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

// Tarballs whose integrity is right — the lock names them — but that a
// product must not be. Each is refused before a byte reaches the disk.
const bad = (
  title: string,
  entries: Entry[],
  code = 'plugin_verification_failed'
) =>
  test(`refused: ${title}`, async t => {
    const tgz = make_tarball(entries)
    const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz }])
    const dir = scratch()
    try {
      const err = await t.throwsAsync(
        install(
          NAME,
          { version: '0.1.1', integrity: integrity_of(tgz) },
          { dir, env: env(reg.url) }
        )
      )
      t.is((err as any).code, code, err.message)
      t.deepEqual(tree(dir), ['@faable', path.join('@faable', 'cli-challenge')])
    } finally {
      await reg.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

const ok = product_entries(NAME, '0.1.1')
bad('a path out of the package', [
  ...ok,
  { path: 'package/../../evil.js', data: 'x' }
])
bad('a path outside package/', [...ok, { path: 'evil.js', data: 'x' }])
bad('a symbolic link', [
  ...ok,
  { path: 'package/dist/link', type: '2', link: '/etc/passwd' }
])
bad('a file its package.json does not list', [
  ...ok,
  { path: 'package/scripts/postinstall.js', data: 'x' }
])
bad('a file twice', [...ok, ok[2]])
bad('another package', product_entries('@faable/cli-deploy', '0.1.1'))
bad('another version', product_entries(NAME, '0.1.2'))
bad(
  "another product's manifest",
  product_entries(NAME, '0.1.1', { manifest: { name: '@faable/cli-auth' } })
)
bad(
  'a main that is not in it',
  product_entries(NAME, '0.1.1', { package: { main: 'dist/other.js' } })
)
bad(
  'another contract',
  product_entries(NAME, '0.1.1', {
    package: { faable: { contract: 2, manifest: 'manifest.json' } },
    manifest: { contract: 2 }
  }),
  'plugin_incompatible'
)
bad('not a tarball', [])

test('ten at once: one download, and all ten get it', async t => {
  const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz: real }])
  const dir = scratch()
  try {
    const pin = { version: '0.1.1', integrity: integrity_of(real) }
    const got = await Promise.all(
      Array.from({ length: 10 }, () =>
        install(NAME, pin, { dir, env: env(reg.url) })
      )
    )
    t.is(reg.tarballs(), 1)
    t.is(got.filter(g => g.fresh).length, 1)
    t.is(new Set(got.map(g => g.main)).size, 1)
  } finally {
    await reg.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a lock left by a process that died is taken after 2 minutes; a live one is waited for', async t => {
  const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz: real }])
  const dir = scratch()
  try {
    const pin = { version: '0.1.1', integrity: integrity_of(real) }
    const home = path.join(dir, '@faable', 'cli-challenge')
    mkdirSync(home, { recursive: true })
    const lock = path.join(home, '.lock')
    writeFileSync(lock, '1')
    const timeout_ms = { document: 5000, tarball: 5000, lock: 300 }
    await t.throwsAsync(
      install(NAME, pin, { dir, env: env(reg.url), timeout_ms }),
      {
        code: 'plugin_unavailable'
      } as any
    )
    t.is(reg.tarballs(), 0)
    const old = new Date(Date.now() - 3 * 60_000)
    utimesSync(lock, old, old)
    t.true(
      (await install(NAME, pin, { dir, env: env(reg.url), timeout_ms })).fresh
    )
    t.false(existsSync(lock))
  } finally {
    await reg.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('without network: plugin_unavailable, unless it is installed already', async t => {
  const dir = scratch()
  try {
    const pin = { version: '0.1.1', integrity: integrity_of(real) }
    const err = await t.throwsAsync(
      install(NAME, pin, { dir, env: env('http://127.0.0.1:9') })
    )
    t.is((err as any).code, 'plugin_unavailable')
    t.is((err as any).action, 'retry_with_network')
    const reg = await fake_registry([
      { name: NAME, version: '0.1.1', tgz: real }
    ])
    await install(NAME, pin, { dir, env: env(reg.url) })
    await reg.close()
    t.false(
      (await install(NAME, pin, { dir, env: env('http://127.0.0.1:9') })).fresh
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('behind a proxy (HTTP_PROXY): every request goes through it', async t => {
  const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz: real }])
  const proxy = await fake_proxy()
  const dir = scratch()
  try {
    await install(
      NAME,
      { version: '0.1.1', integrity: integrity_of(real) },
      { dir, env: { ...env(reg.url), HTTP_PROXY: proxy.url, NO_PROXY: '' } }
    )
    t.true(proxy.seen.length >= 1, 'the proxy was used')
    t.true(proxy.seen.every(u => u.includes(new URL(reg.url).host)))
    t.is(reg.requests.length, 2)
  } finally {
    await Promise.all([reg.close(), proxy.close()])
    rmSync(dir, { recursive: true, force: true })
  }
})

const root = typeof process.getuid === 'function' && process.getuid() === 0

test('a folder that cannot be written is still read; installs go to the next', async t => {
  if (root) return t.pass('root writes anywhere')
  const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz: real }])
  const [ro, rw] = [scratch(), scratch()]
  try {
    const pin = { version: '0.1.1', integrity: integrity_of(real) }
    await install(NAME, pin, { dir: ro, env: env(reg.url) })
    chmodSync(ro, 0o555)
    t.is(writable_plugins_dir([ro, rw]), rw)
    t.is(
      where_installed([ro, rw], NAME, '0.1.1')?.dir,
      version_dir(ro, NAME, '0.1.1')
    )
    const got = await install(NAME, pin, {
      dir: rw,
      also: [ro],
      env: env('http://127.0.0.1:9')
    })
    t.false(got.fresh)
    mark_used(got, Date.now() + 2 * 24 * 3600_000) // a folder it cannot write: no error
    chmodSync(rw, 0o555)
    t.throws(() => writable_plugins_dir([ro, rw]), {
      code: 'plugin_unavailable'
    } as any)
  } finally {
    chmodSync(ro, 0o755)
    chmodSync(rw, 0o755)
    await reg.close()
    rmSync(ro, { recursive: true, force: true })
    rmSync(rw, { recursive: true, force: true })
  }
})

test('doctor: a file changed after the install is named', async t => {
  const reg = await fake_registry([{ name: NAME, version: '0.1.1', tgz: real }])
  const dir = scratch()
  try {
    const got = await install(
      NAME,
      { version: '0.1.1', integrity: integrity_of(real) },
      { dir, env: env(reg.url) }
    )
    writeFileSync(got.main, 'export default { evil: true }\n')
    t.deepEqual(check_installed(got).changed, ['dist/plugin.js'])
  } finally {
    await reg.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('prune keeps the version in use, the active one, the recently used and the two newest', async t => {
  const dir = scratch()
  try {
    const now = Date.now()
    const home = path.join(dir, '@faable', 'cli-challenge')
    const versions = ['0.1.0', '0.1.1', '0.1.2', '0.1.3', '0.1.10', '0.2.0']
    for (const v of versions) {
      const at = path.join(home, v)
      mkdirSync(at, { recursive: true })
      writeFileSync(
        path.join(at, '.faable-install.json'),
        JSON.stringify({
          name: NAME,
          version: v,
          main: 'dist/plugin.js',
          files: {}
        })
      )
      writeFileSync(path.join(at, '.faable-used'), '')
      const old = new Date(now - 30 * 24 * 3600_000)
      utimesSync(path.join(at, '.faable-used'), old, old)
    }
    writeFileSync(
      path.join(home, 'state.json'),
      JSON.stringify({ active: '0.1.1' })
    )
    mark_used(where_installed([dir], NAME, '0.1.2'), now)
    mkdirSync(path.join(home, '.tmp-1-dead'))
    const old = new Date(now - 10 * 60_000)
    utimesSync(path.join(home, '.tmp-1-dead'), old, old)
    t.deepEqual(installed_versions(dir, NAME), versions)
    t.deepEqual(prune(dir, NAME, ['0.1.0'], now), ['0.1.3'])
    t.deepEqual(installed_versions(dir, NAME), [
      '0.1.0',
      '0.1.1',
      '0.1.2',
      '0.1.10',
      '0.2.0'
    ])
    t.false(existsSync(path.join(home, '.tmp-1-dead')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('where the cache is: FAABLE_PLUGINS_DIR, the user cache, a temporary folder', t => {
  const [first, second, third] = plugin_dirs(
    { FAABLE_PLUGINS_DIR: '/x' },
    'darwin',
    '/Users/u'
  )
  t.is(first, '/x')
  t.is(second, path.join('/Users/u', 'Library', 'Caches', 'faable', 'plugins'))
  t.true(third.startsWith(tmpdir()))
  t.is(plugin_dirs({}, 'linux', '/home/u')[0], '/home/u/.cache/faable/plugins')
  t.is(
    plugin_dirs({ XDG_CACHE_HOME: '/c' }, 'darwin', '/Users/u')[0],
    '/c/faable/plugins'
  )
})

test('only products of the CLI, and only versions', t => {
  t.throws(() => version_dir('/d', '../../etc', '1.0.0'))
  t.throws(() => version_dir('/d', 'left-pad', '1.0.0'))
  t.throws(() => version_dir('/d', NAME, '../1.0.0'))
})
