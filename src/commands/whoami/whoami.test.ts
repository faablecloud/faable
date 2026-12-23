import test from 'ava'
import { FaableClient } from '../../api/client'
import { CliError } from '../../lib/errors'
import type { Plugin, Product } from '../../plugins/contract'
import { product_sections } from './index'

// whoami's lines from the products (cli-auth: the tenant). One that cannot be
// had is a note, never a failed whoami (4.69.0 took cli-auth out of the core).
const api = FaableClient.create({})
const product = (name: string) =>
  ({
    manifest: { name, whoami: true },
    source: 'installed',
    dir: '',
    load: async () => ({})
  }) as unknown as Product

test("a product's own section", async t => {
  const r = await product_sections(
    api,
    [product('@faable/cli-auth')],
    async () =>
      ({
        whoami: async () => ({
          key: 'auth_tenant',
          value: { id: 't' },
          text: 'Auth tenant: t'
        })
      }) as unknown as Plugin
  )
  t.deepEqual(r, {
    sections: [
      { key: 'auth_tenant', value: { id: 't' }, text: 'Auth tenant: t' }
    ],
    notes: []
  })
})

test('a product that cannot be installed is a note, and the rest still answer', async t => {
  const r = await product_sections(
    api,
    [product('@faable/cli-auth'), product('@faable/cli-x')],
    async p => {
      if (p.manifest.name === '@faable/cli-auth')
        throw new CliError(
          'plugin_unavailable',
          '@faable/cli-auth 0.1.0 is not installed and FAABLE_PLUGINS_OFFLINE is set.',
          { action: 'retry' }
        )
      return {
        whoami: async () => ({ key: 'x', value: 1, text: 'X: 1' })
      } as unknown as Plugin
    }
  )
  t.deepEqual(r.sections, [{ key: 'x', value: 1, text: 'X: 1' }])
  t.deepEqual(r.notes, [
    '@faable/cli-auth: not shown — @faable/cli-auth 0.1.0 is not installed and FAABLE_PLUGINS_OFFLINE is set.'
  ])
})

test('any other error is still an error', async t => {
  await t.throwsAsync(
    product_sections(api, [product('@faable/cli-auth')], async () => {
      throw new Error('boom')
    }),
    { message: 'boom' }
  )
})
