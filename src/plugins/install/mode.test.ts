import test from 'ava'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { explicit_version, plugins_mode } from './mode'

const root = '/usr/lib/node_modules/@faable/faable'
const mode = (
  env: Record<string, string>,
  argv: string[] = [],
  tty = true,
  at = root
) => plugins_mode(env, ['node', 'faable', ...argv], tty, at)

test('only a person at a terminal floats', t => {
  t.deepEqual(mode({}), { mode: 'float', why: 'terminal' })
  t.deepEqual(mode({}, [], false), { mode: 'frozen', why: 'no_terminal' })
  for (const ci of ['CI', 'GITHUB_ACTIONS', 'GITLAB_CI'])
    t.like(mode({ [ci]: 'true' }), { mode: 'frozen', why: 'ci' })
  t.like(mode({ CI: 'false' }), { mode: 'float' })
  t.like(mode({}, ['--json']), { mode: 'frozen', why: 'non_interactive' })
  t.like(mode({}, ['--non-interactive']), { why: 'non_interactive' })
  t.like(mode({ FAABLE_NONINTERACTIVE: '1' }), { why: 'non_interactive' })
  t.like(mode({ npm_command: 'exec' }), { mode: 'frozen', why: 'npx' })
  t.like(
    mode({}, [], true, '/home/x/.npm/_npx/1a2b/node_modules/@faable/faable'),
    { mode: 'frozen', why: 'npx' }
  )
})

test('FAABLE_PLUGINS forces a mode, and FAABLE_PLUGINS_OFFLINE wins over it', t => {
  t.deepEqual(mode({ FAABLE_PLUGINS: 'float', CI: 'true' }, [], false), {
    mode: 'float',
    why: 'FAABLE_PLUGINS'
  })
  t.deepEqual(mode({ FAABLE_PLUGINS: 'frozen' }), {
    mode: 'frozen',
    why: 'FAABLE_PLUGINS'
  })
  t.deepEqual(mode({ FAABLE_PLUGINS: 'float', FAABLE_PLUGINS_OFFLINE: '1' }), {
    mode: 'frozen',
    why: 'FAABLE_PLUGINS_OFFLINE'
  })
})

test('a fixed version: FAABLE_PLUGIN_<P> first, then faable.json, never faable.json for a program', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'faable-mode-'))
  try {
    const argv = ['node', 'faable']
    t.is(explicit_version('challenge', {}, argv, dir), undefined)
    writeFileSync(
      path.join(dir, 'faable.json'),
      JSON.stringify({ name: 'app', cli: { challenge: '0.2.0' } })
    )
    t.deepEqual(explicit_version('challenge', {}, argv, dir), {
      version: '0.2.0',
      from: 'faable.json'
    })
    t.is(explicit_version('files', {}, argv, dir), undefined)
    t.deepEqual(
      explicit_version(
        'challenge',
        { FAABLE_PLUGIN_CHALLENGE: '0.3.1' },
        argv,
        dir
      ),
      { version: '0.3.1', from: 'FAABLE_PLUGIN_CHALLENGE' }
    )
    t.is(
      explicit_version('challenge', { FAABLE_NONINTERACTIVE: '1' }, argv, dir),
      undefined
    )
    t.throws(() =>
      explicit_version(
        'challenge',
        { FAABLE_PLUGIN_CHALLENGE: '^0.2' },
        argv,
        dir
      )
    )
    writeFileSync(
      path.join(dir, 'faable.json'),
      JSON.stringify({ cli: { challenge: 'latest' } })
    )
    t.throws(() => explicit_version('challenge', {}, argv, dir))
    writeFileSync(path.join(dir, 'faable.json'), '{ not json')
    t.is(explicit_version('challenge', {}, argv, dir), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
