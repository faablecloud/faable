import test from 'ava'
import { z } from 'zod'
import { permission_of } from './oauth'
import { call_tool, create_server, tools_for } from './server'
import { TOOLS } from '../../../../src/test/tools'

const tool = (name: string) => TOOLS.find(t => t.name === name)!
const READS = ['list_flag_spaces', 'list_flags', 'list_flag_changes']
const WRITES = [
  'set_flags_state',
  'create_flag',
  'update_flag',
  'update_flag_preview_users'
]
const LOCAL = ['delete_flag', 'revoke_flag_key']

test('Flags: reads always; writes with --writes; deletions only local', t => {
  const names = (o: Parameters<typeof tools_for>[0]) =>
    tools_for(o)
      .map(x => x.name)
      .filter(n => [...READS, ...WRITES, ...LOCAL].includes(n))
      .sort()
  t.deepEqual(names({}), [...READS].sort())
  t.deepEqual(names({ readonly: true, writes: true }), [...READS].sort())
  t.deepEqual(names({ hosted: true }), [...READS].sort())
  t.deepEqual(
    names({ hosted: true, writes: true }),
    [...READS, ...WRITES].sort()
  )
  t.deepEqual(names({ writes: true }), [...READS, ...WRITES, ...LOCAL].sort())
  for (const n of READS) t.is(permission_of(tool(n)), 'deploy:read', n)
  for (const n of WRITES) t.is(permission_of(tool(n)), 'deploy:write', n)
})

test('set_flags_state: by keys or by tag, one run of the CLI', t => {
  const { flags } = tool('set_flags_state')
  t.deepEqual(flags({ keys: ['a', 'b'], state: 'on', space: '-x' }), [
    'a',
    'b',
    '--state',
    'on',
    '--space=-x'
  ])
  t.deepEqual(flags({ tag: 'q1', state: 'off', project: 'p' }), [
    '--tag=q1',
    '--state',
    'off',
    '--project',
    'p'
  ])
})

test('the three states and the reach of `on` are in the descriptions', t => {
  for (const n of ['list_flags', 'set_flags_state'])
    t.regex(tool(n).description, /`off`.*`preview`.*`on`/, n)
  t.regex(
    tool('set_flags_state').description,
    /within seconds, with no deploy: `on` opens the feature to all/
  )
  const { _instructions } = create_server().server as never as {
    _instructions: string
  }
  t.regex(_instructions, /turn on the flags tagged X/)
})

test('update_flag: [] clears the tags, no tags leaves them; "" empties the text', t => {
  const { flags } = tool('update_flag')
  t.deepEqual(flags({ key: 'k', tags: [] }), ['k', '--clear-tags'])
  t.deepEqual(flags({ key: 'k', description: '' }), ['k', '--description='])
  t.deepEqual(flags({ key: 'k', tags: ['a', 'b'] }), [
    'k',
    '--tag=a',
    '--tag=b'
  ])
})

test('nothing that starts with "-" gets in as a flag of the CLI', t => {
  const bad = (name: string, field: string, value: unknown) =>
    t.false(
      (tool(name).input[field] as unknown as z.ZodType).safeParse(value)
        .success,
      `${name}.${field}`
    )
  bad('set_flags_state', 'keys', ['--yes'])
  bad('create_flag', 'key', '--yes')
  bad('delete_flag', 'key', '--space=x')
  bad('revoke_flag_key', 'key', '--yes')
  bad('update_flag_preview_users', 'add', ['--remove'])
})

test('a conflict tells the agent not to retry on its own', async t => {
  const r = await call_tool(
    tool('set_flags_state'),
    { tag: 'q1', state: 'on' },
    async () => ({
      ok: false,
      error: { code: 'state_changed', message: 'a: preview → off' }
    })
  )
  t.true(r.isError)
  t.regex(r.content[0].text, /a: preview → off[\s\S]*Do not retry/)
})
