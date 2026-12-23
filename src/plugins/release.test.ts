import test from 'ava'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'

// The release of a monorepo (scripts/release-products.mjs): a product moves
// only with the `fix:` / `feat:` commits that touch its folder; the core reads
// them all. A dry run of semantic-release, analysis only, on a repository of
// its own (the CI's checkout is shallow and has no tags).
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' })

const repo = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'faable-release-'))
  const remote = path.join(dir, 'remote.git')
  const work = path.join(dir, 'work')
  git(dir, 'init', '-q', '--bare', '-b', 'main', remote)
  git(dir, 'clone', '-q', remote, work)
  for (const f of ['src/index.ts', 'packages/files/a', 'packages/deploy/a']) {
    mkdirSync(path.dirname(path.join(work, f)), { recursive: true })
    writeFileSync(path.join(work, f), '0\n')
  }
  const commit = (message: string, file: string) => {
    writeFileSync(path.join(work, file), `${message}\n`, { flag: 'a' })
    git(work, 'add', '-A')
    git(
      work,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.invalid',
      'commit',
      '-q',
      '-m',
      message
    )
    git(work, 'push', '-q', 'origin', 'HEAD:main')
  }
  commit('chore: start', 'src/index.ts')
  for (const t of ['v4.64.0', 'cli-files-v0.1.0', 'cli-deploy-v0.1.0'])
    git(work, 'tag', t)
  git(work, 'push', '-q', '--tags', 'origin')
  return { dir, work, url: `file://${remote}`, commit }
}

// semantic-release takes the branch from the CI's variables when there are
// any (env-ci): on a pull request that is the PR's branch, not this
// repository's main. None of them reach the run.
const local_env = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !/^(CI|GITHUB_|RUNNER_|ACTIONS_)/.test(k)
    )
  )

const next = async (
  work: string,
  url: string,
  options: Record<string, unknown>
) => {
  const { default: semanticRelease } = await import('semantic-release')
  const quiet = new Writable({ write: (_c, _e, cb) => cb() })
  const r = await semanticRelease(
    { ...options, dryRun: true, ci: false, repositoryUrl: url },
    {
      cwd: work,
      env: local_env(),
      stdout: quiet as any,
      stderr: quiet as any
    }
  )
  return r ? r.nextRelease.version : undefined
}

const versions = async (work: string, url: string) => {
  const { product_options } = await import('../../scripts/release-products.mjs')
  const out: Record<string, string | undefined> = {}
  for (const p of ['files', 'deploy']) {
    const o = product_options(p)
    // Analysis only: publishing is the npm plugin's, not under test.
    out[p] = await next(work, url, { ...o, plugins: [o.plugins[0]] })
  }
  out.core = await next(work, url, {
    branches: [{ name: 'main', channel: 'latest' }],
    plugins: ['@semantic-release/commit-analyzer']
  })
  return out
}

test('a fix in packages/files releases cli-files and the core, and nothing else', async t => {
  const { dir, work, url, commit } = repo()
  try {
    t.deepEqual(await versions(work, url), {
      files: undefined,
      deploy: undefined,
      core: undefined
    })
    commit('fix(files): a fix', 'packages/files/a')
    t.deepEqual(await versions(work, url), {
      files: '0.1.1',
      deploy: undefined,
      core: '4.64.1'
    })
    commit('feat(deploy): a feature', 'packages/deploy/a')
    commit('refactor: the core, no release', 'src/index.ts')
    t.deepEqual(await versions(work, url), {
      files: '0.1.1',
      deploy: '0.2.0',
      core: '4.65.0'
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
