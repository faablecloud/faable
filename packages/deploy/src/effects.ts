import type { EffectRule } from '@faable/cli-kit'

// What each command of `faable deploy` and `faable link` does to Faable — its part of the table
// src/lib/effects.ts explains. It goes to this package's manifest.json.

const R: EffectRule = { effect: 'read' }
const W: EffectRule = { effect: 'write' }
const D: EffectRule = { effect: 'destructive' }

export const EFFECTS: Record<string, EffectRule> = {
  'deploy launch': W,
  'deploy apps list': R,
  'deploy apps get': R,
  'deploy apps create': W,
  'deploy apps set': W,
  'deploy apps rm': D,
  // No app: the catalogue. `restore` with no installation: what can be
  // restored.
  'deploy install': {
    effect: 'write',
    read_if: [
      { absent: ['app'] },
      { equals: { app: 'restore' }, absent: ['installation'] }
    ],
    read_when: 'without <app>, or `restore` without <installation>'
  },
  'deploy github repos': R,
  'deploy secrets list': R,
  'deploy secrets set': W,
  'deploy secrets rm': D,
  'deploy domains list': R,
  'deploy domains add': W,
  'deploy domains attach': W,
  'deploy domains check': R,
  'deploy domains redirect': W,
  'deploy domains https-redirect': W,
  'deploy domains rm': D,
  'deploy waf list': R,
  'deploy waf block': W,
  'deploy waf sink': W,
  'deploy waf monitor': W,
  'deploy waf allow': W,
  'deploy waf limit': W,
  'deploy waf rm': W,
  'deploy waf add': W,
  'deploy logs': R,
  'deploy status': R,
  // Runs anything, against the live volumes and variables.
  'deploy run': W,
  'deploy schedule list': R,
  'deploy schedule add': W,
  'deploy schedule enable': W,
  'deploy schedule disable': W,
  'deploy schedule rm': D,
  'deploy databases list': R,
  'deploy databases info': R,
  // Creates a billed database (idempotent: a second call finds it).
  'deploy databases create': W,
  // Another app uses it too, or stops using it (D-13): its variables come
  // or go, and it restarts. Linking again brings them back.
  'deploy databases link': W,
  'deploy databases unlink': W,
  // A tunnel to the database from this computer (D-31): nothing in Faable
  // changes, but whoever holds it can change the data.
  'deploy databases connect': W,
  'deploy volumes list': R,
  'deploy volumes ls': R,
  'deploy volumes get': R,
  // To the trash: --undo brings it back for 7 days.
  'deploy volumes rm': W,
  'deploy volumes backups': R,
  'deploy volumes backup': W,
  'deploy volumes restore': D,
  'deploy volumes clone': D,
  'deploy volumes export': R,
  'deploy volumes import': D,
  'deploy volumes put': D,
  'deploy traffic': R,
  'deploy usage': R,
  'deploy quota': R,
  'deploy list': R,
  'deploy deployments': R,
  'deploy inspect': R,
  'deploy open': R,
  'deploy trigger': W,
  'deploy redeploy': W,
  'deploy cancel': W,
  'deploy link': W,
  link: W
}
