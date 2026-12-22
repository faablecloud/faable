import test from 'ava'
import plugin from './plugin'

// `faable whoami` asks this product what it acts on. The core prints the line
// and puts the value under the key, so both are what whoami showed before the
// tenant moved here.
const api = (accounts: any[]): any => ({
  listProjects: async () => ({ results: [] }),
  listProjectAuthAccounts: async () => ({ results: accounts })
})

test.serial(
  'whoami: the tenant of the project, by name, id and domain',
  async t => {
    process.env.FAABLE_PROJECT = 'project_6a8ebd6160324d4631c12edc'
    const section = await plugin.whoami!(
      api([{ id: 'acct_1', name: 'Acme', domain: 'acme.auth.faable.link' }])
    )
    t.is(section.key, 'auth_tenant')
    t.like(section.value as any, {
      account: 'acct_1',
      name: 'Acme',
      domain: 'https://acme.auth.faable.link',
      source: 'project'
    })
    t.is(
      section.text,
      'Auth tenant:  Acme (acct_1) https://acme.auth.faable.link'
    )
  }
)

test.serial(
  'whoami: no tenant is a line that says why, not a failure',
  async t => {
    process.env.FAABLE_PROJECT = 'project_6a8ebd6160324d4631c12edc'
    const section = await plugin.whoami!(api([]))
    t.regex((section.value as any).error, /has no Faable Auth tenant/)
    t.regex(
      section.text,
      /^Auth tenant: {2}none — Project project_\w+ has no Faable Auth tenant/
    )
  }
)
