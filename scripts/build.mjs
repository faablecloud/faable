// The published CLI is one bundle with no dependencies (arch/cli/plan-subpaquetes.md,
// phase 0): `npx @faable/faable` downloads one package, not ~180.
//
// - ESM with code splitting: what is imported lazily (the MCP server, quickjs
//   for code mode, `deploy databases connect`'s ws) stays in its own chunk and
//   costs nothing until it is used.
// - Node built-ins stay external; everything else is inside.
// - CommonJS dependencies inside an ESM bundle still call `require` (for
//   built-ins): the banner gives them one.
// - quickjs finds its WASM next to the module that loads it
//   (`new URL('emscripten-module.wasm', import.meta.url)`): it is copied beside
//   the chunks. So is `open`'s xdg-open.
import { build } from 'esbuild'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync
} from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, 'dist')
const require = createRequire(import.meta.url)

// The products that are packages of their own, installed by the core
// (src/plugins/installed.json): not in dist/.
const INSTALLED = JSON.parse(
  readFileSync(path.join(root, 'src', 'plugins', 'installed.json'), 'utf8')
)
const EMBEDDED = ['deploy', 'auth', 'challenge', 'flags', 'files', 'mcp'].filter(
  p => !INSTALLED.includes(p)
)

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const result = await build({
  absWorkingDir: root,
  // Each product is an entry of its own, dist/plugins/<p>.js, which the core
  // imports when a command of it runs (src/plugins/embedded.ts): what a
  // command does not use is never read.
  entryPoints: {
    index: 'src/index.ts',
    ...Object.fromEntries(
      EMBEDDED.map(p => [`plugins/${p}`, `packages/${p}/src/plugin.ts`])
    )
  },
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  packages: 'bundle',
  chunkNames: 'chunks/[name]-[hash]',
  sourcemap: false,
  minify: true,
  keepNames: true,
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
  banner: {
    js: "import { createRequire as __faable_createRequire } from 'node:module';\nconst require = __faable_createRequire(import.meta.url);"
  }
})

// An installed product reaches the core only through its manifest in the
// lock: none of its code may be in dist/.
const leaked = Object.keys(result.metafile.inputs).filter(f =>
  INSTALLED.some(p => f.startsWith(`packages/${p}/`))
)
if (leaked.length)
  throw new Error(
    `dist/ has code of products the core installs: ${leaked.join(', ')}`
  )

// What a floating product version is checked against (scripts/trust-roots.mjs):
// files beside the code, read when a version is verified.
mkdirSync(path.join(out, 'trust'), { recursive: true })
for (const f of ['npm-keys.json', 'sigstore-root.json'])
  copyFileSync(
    path.join(root, 'src', 'plugins', 'install', 'trust', f),
    path.join(out, 'trust', f)
  )

// The WASM goes where the chunk that loads it looks: dist/chunks/. Only
// while the MCP (its code mode) is inside the core; installed, cli-mcp
// carries its own (scripts/build-products.mjs).
if (EMBEDDED.includes('mcp')) {
  const wasm = require.resolve('@jitl/quickjs-wasmfile-release-sync/wasm')
  copyFileSync(wasm, path.join(out, 'chunks', 'emscripten-module.wasm'))
}
// `open` runs its own copy of xdg-open, from beside the chunk, when the system
// has none (a bare Linux): it keeps its execute bit.
const xdg = path.join(path.dirname(require.resolve('open')), 'xdg-open')
const xdg_out = path.join(out, 'chunks', 'xdg-open')
copyFileSync(xdg, xdg_out)
chmodSync(xdg_out, 0o755)

const outputs = Object.entries(result.metafile.outputs)
const total = outputs.reduce((n, [, o]) => n + o.bytes, 0)
const entry = statSync(path.join(out, 'index.js')).size
process.stdout.write(
  `dist/: ${outputs.length} files, ${(total / 1e6).toFixed(1)} MB of JS (entry ${(entry / 1e6).toFixed(1)} MB)${EMBEDDED.includes('mcp') ? ' + quickjs WASM' : ''}` +
    '\n'
)

// And each product as the package it is published as.
const { build_products } = await import('./build-products.mjs')
await build_products()
