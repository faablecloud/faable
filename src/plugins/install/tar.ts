import { gunzipSync } from 'node:zlib'

// The files of a package tarball (npm's: gzip'd ustar, with pax headers for
// long names). Only regular files come out; directories are implied by their
// paths. Anything else — a link, a device — is refused: a product is a few
// .js files and their data, and a link is how a tarball writes outside the
// folder it is extracted to.
export interface TarFile {
  path: string
  data: Buffer
}

export class TarRefused extends Error {}

const field = (h: Buffer, from: number, to: number) => {
  const s = h.subarray(from, to).toString('utf8')
  const nul = s.indexOf('\0')
  return nul === -1 ? s : s.slice(0, nul)
}

// "<len> <key>=<value>\n" records.
const pax = (data: Buffer) => {
  const out: Record<string, string> = {}
  let off = 0
  while (off < data.length) {
    const space = data.indexOf(0x20, off)
    if (space === -1) break
    const len = parseInt(data.subarray(off, space).toString(), 10)
    if (!(len > 0)) break
    const record = data.subarray(space + 1, off + len - 1).toString('utf8')
    const eq = record.indexOf('=')
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1)
    off += len
  }
  return out
}

export const read_tarball = (tgz: Buffer): TarFile[] => {
  let tar: Buffer
  try {
    tar = gunzipSync(tgz)
  } catch (e) {
    throw new TarRefused(`not a gzip'd tarball: ${(e as Error).message}`)
  }
  const files: TarFile[] = []
  let next: Record<string, string> = {}
  let global: Record<string, string> = {}
  for (let off = 0; off + 512 <= tar.length;) {
    const h = tar.subarray(off, off + 512)
    if (h.every(b => b === 0)) break
    const size = parseInt(field(h, 124, 136).trim() || '0', 8)
    if (!Number.isFinite(size) || size < 0)
      throw new TarRefused('a header with no size')
    const type = h[156] === 0 ? '0' : String.fromCharCode(h[156])
    const prefix = field(h, 345, 500)
    const name = prefix ? `${prefix}/${field(h, 0, 100)}` : field(h, 0, 100)
    const data = tar.subarray(off + 512, off + 512 + size)
    if (data.length !== size) throw new TarRefused(`${name}: cut short`)
    off += 512 + Math.ceil(size / 512) * 512
    if (type === 'x') {
      next = pax(data)
      continue
    }
    if (type === 'g') {
      global = { ...global, ...pax(data) }
      continue
    }
    const full = next.path ?? global.path ?? name
    next = {}
    if (type === '5') continue
    if (type !== '0' && type !== '7')
      throw new TarRefused(`${full}: not a regular file (type ${type})`)
    files.push({ path: full, data: Buffer.from(data) })
  }
  return files
}
