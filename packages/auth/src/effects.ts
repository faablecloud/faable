import type { EffectRule } from '@faable/cli-kit'

// What each command of `faable auth` does to Faable — its part of the table
// src/lib/effects.ts explains. It goes to this package's manifest.json.

const R: EffectRule = { effect: 'read' }
const W: EffectRule = { effect: 'write' }
const D: EffectRule = { effect: 'destructive' }
const L: EffectRule = { effect: 'local' }

// `--add` / `--rm` change; without them the command lists.
const lists_unless_add_rm: EffectRule = {
  effect: 'write',
  read_if: [{ absent: ['add', 'rm'] }],
  read_when: 'without --add or --rm'
}

export const EFFECTS: Record<string, EffectRule> = {
  'auth users list': R,
  'auth users get': R,
  'auth users diagnose': R,
  'auth users update': W,
  'auth users suspend': W,
  'auth users reinstate': W,
  'auth users set-password': W,
  'auth users password-setup': W,
  'auth users tickets list': R,
  'auth users tickets revoke': W,
  'auth users roles': lists_unless_add_rm,
  'auth users permissions': R,
  'auth users import': W,
  'auth users export': R,
  'auth roles list': R,
  'auth roles get': R,
  'auth roles create': W,
  'auth roles permissions': lists_unless_add_rm,
  'auth roles rm': D,
  'auth apis list': R,
  'auth apis get': R,
  'auth apis create': W,
  'auth apis update': W,
  'auth actions list': R,
  'auth actions get': R,
  'auth actions create': W,
  'auth actions update': W,
  'auth actions rm': D,
  'auth clients list': R,
  'auth clients get': R,
  'auth clients create': W,
  'auth clients update': W,
  'auth clients rm': D,
  'auth logs list': R,
  'auth logs get': R,
  'auth sessions list': R,
  'auth sessions revoke': W,
  'auth connections list': R,
  'auth connections create': W,
  'auth connections update': W,
  'auth connections enable': W,
  // Reversible: the connection and its identities stay.
  'auth connections disable': W,
  // Its identities and database credentials go with it (auth cascades).
  'auth connections rm': D,
  'auth webhooks list': R,
  'auth webhooks get': R,
  'auth webhooks create': W,
  'auth webhooks update': W,
  'auth webhooks test': W,
  // The old secret stays valid 24 h.
  'auth webhooks rotate-secret': W,
  'auth webhooks rm': D,
  'auth email-subscriptions list': R,
  'auth email-subscriptions create': W,
  'auth email-subscriptions update': W,
  'auth email-subscriptions rm': D,
  'auth accounts list': R,
  'auth use': L
}
