import type { EffectRule } from '@faable/cli-kit'

// What each command of `faable mcp` does to Faable — its part of the table
// src/lib/effects.ts explains. It goes to this package's manifest.json.

const R: EffectRule = { effect: 'read' }

export const EFFECTS: Record<string, EffectRule> = {
  // Serves tools; each tool call is a CLI run of its own, governed by its
  // own command's effect.
  mcp: R
}
