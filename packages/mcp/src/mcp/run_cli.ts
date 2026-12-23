import { plugins_resolved_env } from '@faable/cli-kit'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Every MCP tool is one run of this same CLI (arch/deploy/mcp-server-faable.md,
// Fase 1 — the contract in arch/deploy/mcp-cli-gaps.md):
//
//  - M1: it runs ITSELF — this node, these exec flags, this entry script —
//    never whatever `faable` is on the PATH, which can be another version;
//  - M2: always --json, FAABLE_NONINTERACTIVE=1 (no prompt, no app guessed
//    from the working directory, errors as JSON) and FAABLE_CLIENT_NAME so
//    the api counts this traffic as `faable-mcp`;
//  - M3: from a neutral directory, so no faable.json or git remote of
//    wherever the MCP client was started decides anything.

export interface CliError {
  message: string
  code?: string
  status?: number
  action?: string
}

export type CliResult =
  { ok: true; data: unknown } | { ok: false; error: CliError }

export interface RunOptions {
  // Written to the child's stdin (secrets travel here, never in argv).
  input?: string
  timeout_ms?: number
  // Tests point these elsewhere; by default, the running CLI itself.
  entry?: string
  env?: Record<string, string | undefined>
  // What the api counts this traffic as (`x-faable-client`); Code Mode's
  // calls are `faable-mcp-code`.
  client?: 'faable-mcp' | 'faable-mcp-code'
}

const DEFAULT_TIMEOUT_MS = 120_000

// import.meta.resolve where the runtime has it; where a transpiler shims
// import.meta (tsx under a test runner), the CommonJS resolver from the
// current directory finds the same file.
const resolve_loader = (spec: string): string => {
  try {
    if (typeof import.meta.resolve === 'function')
      return import.meta.resolve(spec)
  } catch {
    // fall through
  }
  return pathToFileURL(
    createRequire(path.join(process.cwd(), 'noop.js')).resolve(spec)
  ).href
}

// The child runs from the temp dir (M3), where a bare `--import tsx` (how the
// tests and `npm run cli` start this CLI) would no longer resolve. Resolve
// such loaders here, from the CLI's own location, before handing them on.
export const portable_exec_argv = (
  exec_argv: string[] = process.execArgv,
  resolve: (spec: string) => string = resolve_loader
): string[] => {
  const bare = (spec: string) => !/^(\.|\/|file:|node:|data:)/.test(spec)
  return exec_argv.map((arg, i) => {
    if (exec_argv[i - 1] === '--import' && bare(arg)) return resolve(arg)
    const inline = /^--import=(.+)$/.exec(arg)
    if (inline && bare(inline[1])) return `--import=${resolve(inline[1])}`
    return arg
  })
}

// The last JSON line on stderr is the error document; anything before it is
// the CLI's own log lines.
// The command's JSON document on stdout. Normally stdout IS the document; if
// a stray line got in front of it (a build log once did, and a deploy that
// went fine came back as an error — arch/deploy/cli-mcp-fallos-2026-10-16-plan.md,
// F1), the document is still the last thing printed: try each line that
// opens one at column 0, from the end, through to the end of the output.
export const parse_output = (
  stdout: string
): { ok: true; data: unknown } | { ok: false } => {
  try {
    return { ok: true, data: JSON.parse(stdout) }
  } catch {
    // look for the document after the stray lines
  }
  const lines = stdout.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/^[[{]/.test(lines[i])) continue
    try {
      return { ok: true, data: JSON.parse(lines.slice(i).join('\n')) }
    } catch {
      // not where the document starts: keep going up
    }
  }
  return { ok: false }
}

const parse_error = (stderr: string, code: number | null): CliError => {
  const lines = stderr.trim().split('\n').reverse()
  for (const line of lines) {
    try {
      const doc = JSON.parse(line) as { error?: CliError }
      if (doc.error?.message) return doc.error
    } catch {
      // not JSON: a log line
    }
  }
  return {
    message:
      stderr.trim().split('\n').slice(-5).join('\n') ||
      `faable exited with ${code}`
  }
}

export const run_cli = async (
  args: string[],
  opts: RunOptions = {}
): Promise<CliResult> => {
  // The product this command belongs to, resolved (and installed) once in
  // this process: the child loads that version and installs nothing.
  const resolved = await plugins_resolved_env(args)
  return new Promise(resolve => {
    const entry = opts.entry ?? process.argv[1]
    const child = spawn(
      process.execPath,
      [...portable_exec_argv(), entry, ...args, '--json'],
      {
        cwd: os.tmpdir(),
        env: {
          ...(opts.env ?? process.env),
          ...resolved,
          FAABLE_NONINTERACTIVE: '1',
          FAABLE_CLIENT_NAME: opts.client ?? 'faable-mcp',
          NO_COLOR: '1'
        },
        stdio: ['pipe', 'pipe', 'pipe']
      }
    )
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.stdin.end(opts.input ?? '')

    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      resolve({
        ok: false,
        error: {
          message: 'faable took too long to answer and was stopped',
          code: 'timeout'
        }
      })
    }, opts.timeout_ms ?? DEFAULT_TIMEOUT_MS)

    child.on('error', err => {
      clearTimeout(timer)
      resolve({
        ok: false,
        error: { message: err.message, code: 'spawn_failed' }
      })
    })
    child.on('close', code => {
      clearTimeout(timer)
      if (code !== 0)
        return resolve({ ok: false, error: parse_error(stderr, code) })
      const parsed = parse_output(stdout)
      resolve(
        parsed.ok
          ? { ok: true, data: parsed.data }
          : {
              ok: false,
              error: {
                message: `faable printed something that is not JSON: ${stdout.slice(0, 200)}`
              }
            }
      )
    })
  })
}
