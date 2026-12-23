import test from 'ava'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { REPO_ROOT } from '../test/cli'

// plugins.lock.json (scripts/plugins-lock.mjs): what the core says of each
// product it was released with comes from the registry's tarball, checked
// against its integrity first. A registry of our own serves a real tarball of
// packages/files, and then one that was tampered with.
const tarball = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'faable-lock-'))
  const stage = path.join(dir, 'stage')
  cpSync(path.join(REPO_ROOT, 'packages', 'files'), stage, {
    recursive: true,
    filter: src => !src.includes('node_modules')
  })
  const pkg = JSON.parse(readFileSync(path.join(stage, 'package.json'), 'utf8'))
  writeFileSync(
    path.join(stage, 'package.json'),
    JSON.stringify({ ...pkg, version: '0.1.1' }, null, 2)
  )
  execFileSync('npm', ['pack', stage, '--pack-destination', dir, '--silent'], {
    cwd: dir
  })
  return {
    dir,
    tgz: readFileSync(path.join(dir, 'faable-cli-files-0.1.1.tgz'))
  }
}

const registry = async (tgz: Buffer, integrity_of: Buffer) => {
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    if (req.url === '/@faable%2fcli-files/0.1.1') {
      res.setHeader('content-type', 'application/json')
      return res.end(
        JSON.stringify({
          name: '@faable/cli-files',
          version: '0.1.1',
          dist: {
            tarball: `${base}/files.tgz`,
            integrity: `sha512-${createHash('sha512').update(integrity_of).digest('base64')}`
          }
        })
      )
    }
    if (req.url === '/files.tgz') return res.end(tgz)
    res.statusCode = 404
    res.end()
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => server.close()
  }
}

test('a lock entry: the version, its integrity, and the manifest inside the tarball', async t => {
  const { lock_entry } = await import('../../scripts/plugins-lock.mjs')
  const { dir, tgz } = tarball()
  const reg = await registry(tgz, tgz)
  try {
    const entry = await lock_entry('@faable/cli-files', '0.1.1', {
      registry: reg.url
    })
    t.is(entry.version, '0.1.1')
    t.regex(entry.integrity, /^sha512-/)
    t.deepEqual(
      entry.manifest,
      JSON.parse(
        readFileSync(
          path.join(REPO_ROOT, 'packages', 'files', 'manifest.json'),
          'utf8'
        )
      )
    )
  } finally {
    reg.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a tarball that is not the one its integrity names is refused', async t => {
  const { lock_entry } = await import('../../scripts/plugins-lock.mjs')
  const { dir, tgz } = tarball()
  const tampered = Buffer.concat([tgz, Buffer.from([0])])
  const reg = await registry(tampered, tgz)
  try {
    await t.throwsAsync(
      lock_entry('@faable/cli-files', '0.1.1', { registry: reg.url }),
      { message: /is not the one its integrity names/ }
    )
  } finally {
    reg.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a version that never shows up fails, after its retries', async t => {
  const { lock_entry } = await import('../../scripts/plugins-lock.mjs')
  const { dir, tgz } = tarball()
  const reg = await registry(tgz, tgz)
  try {
    await t.throwsAsync(
      lock_entry('@faable/cli-files', '9.9.9', {
        registry: reg.url,
        tries: 2,
        wait_ms: 10
      }),
      { message: /404/ }
    )
  } finally {
    reg.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
