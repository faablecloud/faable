import path from 'node:path'
import { fileURLToPath } from 'node:url'

// How the end-to-end tests start the CLI: the published bundle (bin/faable.js
// → dist/, built by `npm test`'s pretest), so they test what `npx
// @faable/faable` runs (arch/cli/plan-subpaquetes.md, phase 0).
// FAABLE_TEST_SRC=1 runs the sources through tsx instead, to debug without a
// build.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const CLI_ARGV: string[] = process.env.FAABLE_TEST_SRC
  ? ['--import', 'tsx', path.join(root, 'src', 'index.ts')]
  : [path.join(root, 'bin', 'faable.js')]
