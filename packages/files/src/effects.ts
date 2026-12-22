import type { EffectRule } from '@faable/cli-kit'

// What each command of `faable files` does to Faable — its part of the table
// src/lib/effects.ts explains. It goes to this package's manifest.json.

const R: EffectRule = { effect: 'read' }
const W: EffectRule = { effect: 'write' }
const D: EffectRule = { effect: 'destructive' }

export const EFFECTS: Record<string, EffectRule> = {
  'files stores list': R,
  'files stores create': W,
  // Only an empty store; its tokens stop working at once.
  'files stores delete': D,
  'files tokens list': R,
  'files tokens create': W,
  'files tokens revoke': D,
  'files ls': R,
  'files put': W,
  'files rm': D,
  'files url': R,
  // Sets FAABLE_FILES_TOKEN (restarts the app) and revokes the token of a
  // previous connect, which the app no longer holds.
  'files connect': W
}
