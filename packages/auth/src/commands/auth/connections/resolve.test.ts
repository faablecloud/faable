import test from 'ava'
import { CliError } from '../../../../../../src/lib/errors'
import { new_connection_name } from './resolve'

const ALL = [
  { id: 'connection_email', connection_name: 'email' },
  { id: 'connection_google', connection_name: 'Google' },
  { id: 'connection_github', connection_name: 'github' }
]

test('a rename to a free name passes, trimmed', t => {
  t.is(new_connection_name(ALL, 'connection_github', '  gh '), 'gh')
})

test("a rename to another connection's name is refused, in any case", t => {
  for (const name of ['Google', 'google', ' GOOGLE ']) {
    const err = t.throws(() =>
      new_connection_name(ALL, 'connection_github', name)
    ) as CliError
    t.is(err.code, 'name_taken', name)
    t.regex(err.message, /connection_google/, name)
  }
})

test('a connection may keep its own name or change only its case', t => {
  t.is(new_connection_name(ALL, 'connection_google', 'google'), 'google')
  t.is(new_connection_name(ALL, 'connection_google', 'Google'), 'Google')
})

test('an empty name is a usage error', t => {
  for (const name of ['', '   ']) {
    const err = t.throws(() =>
      new_connection_name(ALL, 'connection_github', name)
    ) as CliError
    t.is(err.code, 'usage')
  }
})
