import type { EffectRule } from '@faable/cli-kit'

// What each command of `faable flags` does to Faable — its part of the table
// src/lib/effects.ts explains. It goes to this package's manifest.json.

const R: EffectRule = { effect: 'read' }
const W: EffectRule = { effect: 'write' }
const D: EffectRule = { effect: 'destructive' }

export const EFFECTS: Record<string, EffectRule> = {
  'flags spaces list': R,
  'flags spaces get': R,
  'flags spaces create': W,
  'flags list': R,
  'flags get': R,
  // Live in seconds, for everybody with `on`; the state before is printed, and
  // setting it again undoes it.
  'flags set': W,
  'flags create': W,
  'flags update': W,
  'flags delete': D,
  'flags preview-users list': R,
  'flags preview-users add': W,
  'flags preview-users remove': W,
  'flags preview-users update': W,
  'flags keys list': R,
  'flags keys create': W,
  // Whatever reads its flags with the key stops being able to.
  'flags keys revoke': D,
  'flags history': R
}
