import type { FaableAuthApi } from '@faable/auth-sdk'
import { CliError } from '../../../lib/errors'
import { ConnectionRef, resolve_connection } from '../clients/login_methods'

// A connection by id or by name (case-insensitive), from the whole list: a
// tenant has a handful, and a name two of them share is refused, not guessed.
// The list comes back too, for checks that need the other connections.
export const find_connection = async (
  api: Pick<FaableAuthApi, 'connectionList'>,
  ref: string
): Promise<{
  found: ConnectionRef & { enabled?: boolean }
  all: ConnectionRef[]
}> => {
  const all = (await api.connectionList().all()) as any[]
  return { found: resolve_connection(all, ref), all }
}

/**
 * The name a connection is renamed to, trimmed, or a CliError. Until
 * faablecloud/auth#81 the auth server never refused a taken name, so a rename
 * could leave two connections with one name, and every lookup by that name
 * would then fail as ambiguous. Compared case-insensitively, as
 * `resolve_connection` looks names up (the server compares exactly).
 */
export const new_connection_name = (
  all: ConnectionRef[],
  id: string,
  name: string
): string => {
  const next = name.trim()
  if (!next) throw new CliError('usage', 'The new connection name is empty.')
  const clash = all.find(
    c => c.id !== id && c.connection_name?.toLowerCase() === next.toLowerCase()
  )
  if (clash) {
    throw new CliError(
      'name_taken',
      `Connection "${clash.connection_name}" (${clash.id}) already has that name.`
    )
  }
  return next
}
