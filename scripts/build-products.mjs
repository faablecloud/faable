// Each product as the package it is published as (arch/cli/plan-subpaquetes.md,
// phase 3): packages/<p>/dist/plugin.js, one bundle with what it uses — but
// not the core. A product gets the core from the core that loads it, through
// @faable/cli-kit: here the kit (and zod, SHARED below) is a module that reads
// what the core hands over (src/plugins/host.ts), so one CLI has one session,
// one ~/.faable and one zod. yargs is only types to a product: it must not be
// in the bundle.
import { build } from 'esbuild'
import { chmodSync, copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
export const PRODUCTS = ['deploy', 'auth', 'files', 'challenge', 'flags', 'mcp']
// The modules the core hands a product instead of the product bundling its
// own copy: the kit, and zod — which the kit's tool inputs are made of, and
// which the MCP SDK reads them with, so there must be one. Must match
// src/plugins/host.ts.
export const SHARED = {
  '@faable/cli-kit': 'packages/kit/src/index.ts',
  '@faable/cli-kit/src/tools': 'packages/kit/src/tools.ts',
  zod: 'zod',
  'zod/v3': 'zod/v3',
  'zod/v4': 'zod/v4',
  'zod/v4-mini': 'zod/v4-mini',
  'zod/v4/core': 'zod/v4/core'
}
const HOST_GLOBAL = "Symbol.for('@faable/cli-kit')"

// The names each shared module exports, as esbuild sees them (types are not).
const shared_exports = async () => {
  const names = {}
  for (const [spec, from] of Object.entries(SHARED)) {
    const r = await build({
      absWorkingDir: root,
      stdin: {
        contents: `export * from '${from.endsWith('.ts') ? './' + from : from}'`,
        resolveDir: root,
        loader: 'ts'
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      metafile: true,
      outfile: 'shared.js',
      logLevel: 'silent'
    })
    names[spec] = Object.values(r.metafile.outputs)[0].exports
  }
  return names
}

const shared_plugin = names => ({
  name: 'faable-shared',
  setup(b) {
    const filter = new RegExp(
      `^(${Object.keys(SHARED)
        .map(s => s.replace(/[/.-]/g, c => `\\${c}`))
        .join('|')})$`
    )
    b.onResolve({ filter }, args => ({
      path: args.path,
      namespace: 'faable-shared'
    }))
    b.onLoad({ filter: /.*/, namespace: 'faable-shared' }, args => ({
      loader: 'js',
      contents: [
        `const host = globalThis[${HOST_GLOBAL}]`,
        `if (!host) throw new Error('This product of the Faable CLI runs inside @faable/faable, which hands it the core (@faable/cli-kit).')`,
        `const m = host[${JSON.stringify(args.path)}]`,
        ...names[args.path].map(
          (n, i) =>
            `const s${i} = m[${JSON.stringify(n)}]; export { s${i} as ${n} }`
        )
      ].join('\n')
    }))
    // Only its types are used: an import of it left in the bundle is a bug.
    b.onResolve({ filter: /^yargs(\/.*)?$/ }, args => ({
      errors: [{ text: `${args.importer} imports ${args.path} at run time` }]
    }))
  }
})

// Files a bundled module reads from beside itself.
const ASSETS = {
  mcp: [
    {
      from: () => require.resolve('@jitl/quickjs-wasmfile-release-sync/wasm'),
      name: 'emscripten-module.wasm',
      beside: '@jitl/quickjs-wasmfile-release-sync'
    }
  ],
  deploy: [
    {
      from: () => path.join(path.dirname(require.resolve('open')), 'xdg-open'),
      name: 'xdg-open',
      beside: 'node_modules/open/',
      mode: 0o755
    }
  ]
}

export const build_products = async () => {
  const names = await shared_exports()
  for (const p of PRODUCTS) {
    const out = path.join(root, 'packages', p, 'dist')
    rmSync(out, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })
    const result = await build({
      absWorkingDir: root,
      entryPoints: { plugin: `packages/${p}/src/plugin.ts` },
      outdir: out,
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'node',
      target: 'node22',
      chunkNames: 'chunks/[name]-[hash]',
      minify: true,
      keepNames: true,
      legalComments: 'none',
      metafile: true,
      logLevel: 'warning',
      plugins: [shared_plugin(names)],
      banner: {
        js: "import { createRequire as __faable_createRequire } from 'node:module';\nconst require = __faable_createRequire(import.meta.url);"
      }
    })
    // Its own code and third-party modules only: the core comes through the
    // kit, and another product never.
    const foreign = Object.values(result.metafile.outputs)
      .flatMap(o => Object.keys(o.inputs))
      .filter(
        i =>
          i.startsWith('src/') ||
          // What the core hands over (SHARED), had it been bundled anyway.
          i.startsWith('node_modules/zod/') ||
          (i.startsWith('packages/') && !i.startsWith(`packages/${p}/`))
      )
    if (foreign.length)
      throw new Error(
        `packages/${p}: the bundle holds ${[...new Set(foreign)].join(', ')}`
      )
    // Next to the output that holds the module that reads it.
    for (const a of ASSETS[p] ?? []) {
      const [file] =
        Object.entries(result.metafile.outputs).find(([, o]) =>
          Object.keys(o.inputs).some(i => i.includes(a.beside))
        ) ?? []
      if (!file) throw new Error(`${p}: no output holds ${a.beside}`)
      const dest = path.join(root, path.dirname(file), a.name)
      copyFileSync(a.from(), dest)
      if (a.mode) chmodSync(dest, a.mode)
    }
    const bytes = Object.values(result.metafile.outputs).reduce(
      (n, o) => n + o.bytes,
      0
    )
    process.stdout.write(
      `packages/${p}/dist/: ${Object.keys(result.metafile.outputs).length} files, ${(bytes / 1e6).toFixed(2)} MB of JS\n`
    )
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await build_products()
