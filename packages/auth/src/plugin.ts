import { definePlugin } from '@faable/cli-kit'
import { type Tenant, resolveTenant } from './api/auth_admin'
import { auth } from './commands/auth'
import { EFFECTS } from './effects'

// What @faable/cli-auth hands the core (src/plugins/contract.ts).
export default definePlugin({
  contract: 1,
  name: '@faable/cli-auth',
  commands: [auth],
  effects: EFFECTS,
  mcp_tools: async () => (await import('./mcp_tools')).TOOLS,
  // `faable whoami`: the Auth tenant `faable auth` would manage. Best-effort:
  // a missing one is something to show, not a reason to fail.
  whoami: async api => {
    let tenant: Tenant | { error: string }
    try {
      tenant = await resolveTenant({}, api)
    } catch (e) {
      tenant = { error: (e as Error).message }
    }
    const text =
      'error' in tenant
        ? `Auth tenant:  none — ${tenant.error}`
        : `Auth tenant:  ${[tenant.name, tenant.account && `(${tenant.account})`, tenant.domain].filter(Boolean).join(' ')}`
    return { key: 'auth_tenant', value: tenant, text }
  }
})
