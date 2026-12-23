import test from 'ava'
import { in_ci, telemetry_url } from './telemetry'

// When a product failure is reported, and where (src/plugins/telemetry.ts).

test('by default, to the deploy API', t => {
  t.is(telemetry_url({}), 'https://api.faable.com/cli/telemetry')
  t.is(
    telemetry_url({ FAABLE_API_URL: 'https://deploy.staging.faable.com/' }),
    'https://deploy.staging.faable.com/cli/telemetry'
  )
})

test('FAABLE_TELEMETRY=0, DO_NOT_TRACK=1 and offline turn it off', t => {
  for (const env of [
    { FAABLE_TELEMETRY: '0' },
    { FAABLE_TELEMETRY: 'false' },
    { DO_NOT_TRACK: '1' },
    { DO_NOT_TRACK: 'true' },
    { FAABLE_PLUGINS_OFFLINE: '1' },
    { FAABLE_PLUGINS_OFFLINE: '1', FAABLE_TELEMETRY_URL: 'http://x/t' },
    { DO_NOT_TRACK: '1', FAABLE_TELEMETRY_URL: 'http://x/t' }
  ])
    t.is(telemetry_url(env), undefined, JSON.stringify(env))
  t.truthy(telemetry_url({ DO_NOT_TRACK: '0' }))
})

test('another registry says nothing about ours, unless a URL is given', t => {
  t.is(telemetry_url({ FAABLE_REGISTRY: 'http://127.0.0.1:4873' }), undefined)
  t.is(
    telemetry_url({ npm_config_registry: 'https://mirror.example/' }),
    undefined
  )
  t.truthy(
    telemetry_url({ npm_config_registry: 'https://registry.npmjs.org/' })
  )
  t.is(
    telemetry_url({
      FAABLE_REGISTRY: 'http://127.0.0.1:4873',
      FAABLE_TELEMETRY_URL: 'http://127.0.0.1:9/t'
    }),
    'http://127.0.0.1:9/t'
  )
})

test('ci', t => {
  t.false(in_ci({}))
  t.true(in_ci({ CI: 'true' }))
  t.true(in_ci({ GITHUB_ACTIONS: 'true' }))
  t.true(in_ci({ GITLAB_CI: 'true' }))
})
