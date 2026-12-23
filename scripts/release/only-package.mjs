// A semantic-release plugin: the commit analyzer and the release notes of one
// package of the monorepo, from the commits that touch its folder
// (`{ dir: 'packages/files' }`) and no other. scripts/release-products.mjs
// gives it to each product's release.
import { analyzeCommits as analyze } from '@semantic-release/commit-analyzer'
import { generateNotes as notes } from '@semantic-release/release-notes-generator'
import { execFileSync } from 'node:child_process'

// The files a commit changes, against its first parent (a squash merge is
// one commit; a merge commit counts what it brought in).
const files_of = (hash, cwd) =>
  execFileSync(
    'git',
    ['show', '--name-only', '--format=', '-m', '--first-parent', hash],
    { cwd, encoding: 'utf8' }
  )
    .split('\n')
    .filter(Boolean)

export const touches = (files, dir) => files.some(f => f.startsWith(`${dir}/`))

const only = ({ dir }, context) => {
  const commits = context.commits.filter(c =>
    touches(files_of(c.hash, context.cwd), dir)
  )
  context.logger.log(
    `${commits.length} of ${context.commits.length} commits touch ${dir}`
  )
  return { ...context, commits }
}

export const analyzeCommits = (config, context) =>
  analyze(config, only(config, context))

export const generateNotes = (config, context) =>
  notes(config, only(config, context))
