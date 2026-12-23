// What the core hands a product that was not bundled with it — a published
// @faable/cli-<p> (arch/cli/plan-subpaquetes.md, phase 3): the modules its
// bundle leaves out and reads from here instead (scripts/build-products.mjs,
// SHARED): the kit, which is the core itself, so there is one session and one
// ~/.faable; and zod, so that the tools' inputs and the MCP SDK that reads them
// are one zod. A product embedded in the core does not need it.
export const HOST_GLOBAL = Symbol.for('@faable/cli-kit')

export const provide_host = async () => {
  const g = globalThis as Record<symbol, unknown>
  if (g[HOST_GLOBAL]) return
  g[HOST_GLOBAL] = {
    '@faable/cli-kit': await import('@faable/cli-kit'),
    '@faable/cli-kit/src/tools': await import('@faable/cli-kit/src/tools'),
    zod: await import('zod'),
    'zod/v3': await import('zod/v3'),
    'zod/v4': await import('zod/v4'),
    'zod/v4-mini': await import('zod/v4-mini'),
    'zod/v4/core': await import('zod/v4/core')
  }
}
