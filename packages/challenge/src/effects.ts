import type { EffectRule } from '@faable/cli-kit'

// What each command of `faable challenge` does to Faable — its part of the table
// src/lib/effects.ts explains. It goes to this package's manifest.json.

const R: EffectRule = { effect: 'read' }
const W: EffectRule = { effect: 'write' }
const D: EffectRule = { effect: 'destructive' }

export const EFFECTS: Record<string, EffectRule> = {
  'challenge sites list': R,
  'challenge sites create': W,
  'challenge sites update': W,
  'challenge sites delete': D,
  // The old secret stops working at once.
  'challenge sites rotate-secret': D,
  'challenge usage': R
}
