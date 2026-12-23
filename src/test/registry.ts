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
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { REPO_ROOT } from './cli'
import { type FakeSigstore, OTHER_WORKFLOW, OUR_WORKFLOW } from './sigstore'

// A registry of our own for the tests of the products' installer, in the line
// of the fake API servers (src/test/stub_api.ts): it serves a version
// document and its tarball, and counts what it is asked.

export const integrity_of = (tgz: Buffer) =>
  `sha512-${createHash('sha512').update(tgz).digest('base64')}`

// The tarball `npm publish` would upload for packages/<p>, at this version:
// built from its dist/ (npm test's pretest builds it).
export const pack_product = (product: string, version: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'faable-pack-'))
  try {
    const stage = path.join(dir, 'stage')
    cpSync(path.join(REPO_ROOT, 'packages', product), stage, {
      recursive: true,
      filter: src => !src.includes('node_modules')
    })
    const file = path.join(stage, 'package.json')
    const pkg = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify({ ...pkg, version }, null, 2))
    const out = execFileSync(
      'npm',
      ['pack', stage, '--pack-destination', dir, '--json'],
      { cwd: dir, encoding: 'utf8' }
    )
    return readFileSync(path.join(dir, JSON.parse(out)[0].filename))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// A gzip'd ustar of these entries, for tarballs npm would never make.
export interface Entry {
  path: string
  data?: string | Buffer
  // '0' a file (default), '2' a symbolic link, '5' a directory.
  type?: string
  link?: string
}

export const make_tarball = (entries: Entry[]) => {
  const blocks: Buffer[] = []
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '')
    const h = Buffer.alloc(512)
    const put = (s: string, at: number, len: number) =>
      h.write(s.slice(0, len), at, len, 'utf8')
    const octal = (n: number, len: number) =>
      n.toString(8).padStart(len - 1, '0') + '\0'
    put(e.path, 0, 100)
    put(octal(0o644, 8), 100, 8)
    put(octal(0, 8), 108, 8)
    put(octal(0, 8), 116, 8)
    put(octal(e.type && e.type !== '0' ? 0 : data.length, 12), 124, 12)
    put(octal(0, 12), 136, 12)
    put('        ', 148, 8)
    put(e.type ?? '0', 156, 1)
    put(e.link ?? '', 157, 100)
    put('ustar\0', 257, 6)
    put('00', 263, 2)
    let sum = 0
    for (const b of h) sum += b
    put(octal(sum, 7) + ' ', 148, 8)
    blocks.push(h)
    if (!e.type || e.type === '0') {
      blocks.push(data, Buffer.alloc((512 - (data.length % 512)) % 512))
    }
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}

// The files of a product that passes every check, to start a bad one from.
export const product_entries = (
  name: string,
  version: string,
  extra: Partial<Record<'package' | 'manifest', object>> = {}
): Entry[] => [
  {
    path: 'package/package.json',
    data: JSON.stringify({
      name,
      version,
      type: 'module',
      main: 'dist/plugin.js',
      files: ['dist', 'manifest.json'],
      faable: { contract: 1, manifest: 'manifest.json' },
      ...extra.package
    })
  },
  {
    path: 'package/manifest.json',
    data: JSON.stringify({ name, contract: 1, ...extra.manifest })
  },
  { path: 'package/dist/plugin.js', data: 'export default {}\n' }
]

export interface Published {
  name: string
  version: string
  tgz: Buffer
}

export const fake_registry = async (packages: Published[]) => {
  const requests: string[] = []
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? '')
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    for (const p of packages) {
      const id = `${p.name.replace('/', '%2f')}/${p.version}`
      if (req.url === `/${id}`) {
        res.setHeader('content-type', 'application/json')
        return res.end(
          JSON.stringify({
            name: p.name,
            version: p.version,
            dist: {
              tarball: `${base}/tarballs/${id}.tgz`,
              integrity: integrity_of(p.tgz)
            }
          })
        )
      }
      if (req.url === `/tarballs/${id}.tgz`) return res.end(p.tgz)
    }
    res.statusCode = 404
    res.end()
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    tarballs: () => requests.filter(r => r.startsWith('/tarballs/')).length,
    close: () =>
      new Promise<void>(r => {
        server.closeAllConnections()
        server.close(() => r())
      })
  }
}

// A registry for the floating mode: the packument of each product (versions,
// publication times, deprecations, dist-tags), each version's document with
// the registry's signature, npm's attestations document and the tarballs,
// all made with `sigstore` (src/test/sigstore.ts). `versions` can be changed
// while it runs (deprecate one, publish another): `publish` recomputes.
export interface FloatPublished {
  name: string
  version: string
  tgz: Buffer
  // When it was published, in hours before now.
  hours_ago: number
  contract?: number
  deprecated?: string
  // Whose Release signed its provenance; none for a version without one.
  provenance?: 'ours' | 'other' | 'none'
}

export const fake_float_registry = async (
  versions: FloatPublished[],
  sigstore: FakeSigstore
) => {
  const requests: string[] = []
  let docs = new Map<string, object>()
  let attestations = new Map<string, object>()
  let packuments = new Map<string, object>()
  const server = http.createServer((req, res) => {
    const url = req.url ?? ''
    requests.push(url)
    const json = (o: object) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(o))
    }
    const found = packuments.get(url) ?? docs.get(url) ?? attestations.get(url)
    if (found) return json(found)
    const tgz = versions.find(
      v => url === `/tarballs/${v.name.replace('/', '%2f')}/${v.version}.tgz`
    )
    if (tgz) return res.end(tgz.tgz)
    res.statusCode = 404
    res.end()
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const publish = async () => {
    const d = new Map<string, object>()
    const a = new Map<string, object>()
    const p = new Map<string, object>()
    for (const name of new Set(versions.map(v => v.name))) {
      const id = name.replace('/', '%2f')
      const mine = versions.filter(v => v.name === name)
      const entries: Record<string, object> = {}
      const time: Record<string, string> = {}
      for (const v of mine) {
        const integrity = integrity_of(v.tgz)
        const provenance = v.provenance ?? 'ours'
        const doc = {
          name,
          version: v.version,
          faable: { contract: v.contract ?? 1, manifest: 'manifest.json' },
          ...(v.deprecated && { deprecated: v.deprecated }),
          dist: {
            integrity,
            tarball: `${base}/tarballs/${id}/${v.version}.tgz`,
            signatures: [
              sigstore.registry_signature(name, v.version, integrity)
            ],
            ...(provenance !== 'none' && {
              attestations: {
                url: `${base}/-/npm/v1/attestations/${id}@${v.version}`,
                provenance: { predicateType: 'https://slsa.dev/provenance/v1' }
              }
            })
          }
        }
        entries[v.version] = doc
        time[v.version] = new Date(
          Date.now() - v.hours_ago * 3600_000
        ).toISOString()
        d.set(`/${id}/${v.version}`, doc)
        if (provenance !== 'none')
          a.set(
            `/-/npm/v1/attestations/${id}@${v.version}`,
            await sigstore.attestations(
              name,
              v.version,
              integrity,
              provenance === 'ours' ? OUR_WORKFLOW : OTHER_WORKFLOW
            )
          )
      }
      const latest = mine
        .map(v => v.version)
        .sort((x, y) => {
          const [a1, b1] = [x, y].map(v => v.split('.').map(Number))
          return a1[0] - b1[0] || a1[1] - b1[1] || a1[2] - b1[2]
        })
        .at(-1)!
      p.set(`/${id}`, {
        name,
        'dist-tags': { latest },
        versions: entries,
        time
      })
    }
    docs = d
    attestations = a
    packuments = p
  }
  await publish()
  return {
    url: base,
    requests,
    versions,
    publish,
    // How many times a tarball of `version` was downloaded.
    downloads: (version: string) =>
      requests.filter(
        r => r.startsWith('/tarballs/') && r.endsWith(`/${version}.tgz`)
      ).length,
    close: () =>
      new Promise<void>(r => {
        server.closeAllConnections()
        server.close(() => r())
      })
  }
}

// An HTTP proxy that forwards what it is asked and counts it: plain requests,
// and the CONNECT tunnels undici's ProxyAgent opens for every target.
export const fake_proxy = async () => {
  const seen: string[] = []
  const server = http.createServer((req, res) => {
    seen.push(req.url ?? '')
    const up = http.request(
      req.url ?? '',
      { method: req.method, headers: req.headers },
      r => {
        res.writeHead(r.statusCode ?? 502, r.headers)
        r.pipe(res)
      }
    )
    up.on('error', () => {
      res.statusCode = 502
      res.end()
    })
    req.pipe(up)
  })
  server.on('connect', (req, client, head) => {
    seen.push(`CONNECT ${req.url}`)
    const [host, port] = (req.url ?? '').split(':')
    const up = net.connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      up.write(head)
      up.pipe(client)
      client.pipe(up)
    })
    const drop = () => {
      up.destroy()
      client.destroy()
    }
    up.on('error', drop)
    client.on('error', drop)
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    close: () =>
      new Promise<void>(r => {
        server.closeAllConnections()
        server.close(() => r())
      })
  }
}

// A copy of the published core (bin/, dist/, package.json) with the
// plugins.lock.json the Release workflow would give it: `pins` are the
// installed products' versions and integrities; each manifest is the
// repository's. Without packages/ beside it, it can only install them.
export const core_copy = (
  pins: Record<string, { version: string; integrity: string }>,
  // In place of the real npm keys and Sigstore root (src/test/sigstore.ts).
  { trust }: { trust?: FakeSigstore['trust'] } = {}
) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'faable-core-'))
  for (const f of ['bin', 'dist', 'package.json'])
    cpSync(path.join(REPO_ROOT, f), path.join(dir, f), { recursive: true })
  if (trust) {
    writeFileSync(
      path.join(dir, 'dist', 'trust', 'npm-keys.json'),
      JSON.stringify(trust.npm_keys)
    )
    writeFileSync(
      path.join(dir, 'dist', 'trust', 'sigstore-root.json'),
      JSON.stringify(trust.sigstore_root)
    )
  }
  const plugins = Object.fromEntries(
    Object.entries(pins).map(([short, pin]) => [
      `@faable/cli-${short}`,
      {
        ...pin,
        manifest: JSON.parse(
          readFileSync(
            path.join(REPO_ROOT, 'packages', short, 'manifest.json'),
            'utf8'
          )
        )
      }
    ])
  )
  writeFileSync(
    path.join(dir, 'plugins.lock.json'),
    JSON.stringify({ lockfile: 1, plugins }, null, 2)
  )
  return dir
}
