// What `faable deploy databases connect` prints (D-31): the local port it
// listens on and how each client uses it. Pure, so it is tested alone.

export type Engine = 'mariadb' | 'postgres' | 'redis'

/** Next to each engine's own port, so it does not clash with a local server. */
export const DEFAULT_PORT: Record<Engine, number> = {
  postgres: 15432,
  mariadb: 13306,
  redis: 16379
}

export type LocalConnection = {
  engine: Engine
  host: string
  port: number
  name: string | null
  user: string | null
  password: string | null
  /** Where the CA was written (Postgres, MariaDB), or null. */
  ca_file: string | null
}

const enc = encodeURIComponent

/**
 * The URL to paste. TLS is the database's own, end to end through the
 * tunnel: verify-ca, because the certificate names the internal host, not
 * localhost.
 */
export const connection_url = (c: LocalConnection): string => {
  const auth = `${enc(c.user ?? '')}:${enc(c.password ?? '')}@${c.host}:${c.port}`
  if (c.engine === 'redis') return `redis://${auth}/0`
  const db = enc(c.name ?? '')
  if (c.engine === 'postgres') {
    const q = c.ca_file
      ? `?sslmode=verify-ca&sslrootcert=${enc(c.ca_file)}`
      : '?sslmode=require'
    return `postgresql://${auth}/${db}${q}`
  }
  const q = c.ca_file
    ? `?ssl-mode=VERIFY_CA&ssl-ca=${enc(c.ca_file)}`
    : '?ssl-mode=REQUIRED'
  return `mysql://${auth}/${db}${q}`
}

/** One command line for the engine's own client. */
export const client_command = (c: LocalConnection): string => {
  if (c.engine === 'redis') {
    return `redis-cli -h ${c.host} -p ${c.port} --user default --askpass`
  }
  if (c.engine === 'postgres') {
    return `psql "${connection_url({ ...c, password: null }).replace(':@', '@')}"`
  }
  const ssl = c.ca_file
    ? `--ssl-mode=VERIFY_CA --ssl-ca=${c.ca_file}`
    : '--ssl-mode=REQUIRED'
  return `mysql -h ${c.host} -P ${c.port} -u ${c.user} -p ${ssl} ${c.name}`
}

/** Fields for a desktop client (TablePlus, DBeaver…). */
export const client_fields = (c: LocalConnection): Array<[string, string]> =>
  [
    ['Host', c.host],
    ['Port', String(c.port)],
    ...(c.engine === 'redis'
      ? []
      : ([['Database', c.name ?? '']] as Array<[string, string]>)),
    ['User', c.user ?? ''],
    ['Password', c.password ?? ''],
    ...(c.ca_file
      ? ([['SSL', `verify CA, CA file ${c.ca_file}`]] as Array<
          [string, string]
        >)
      : [])
  ] as Array<[string, string]>

/** Why the relay closed a connection (its close codes). */
export const CLOSE_REASON: Record<number, string> = {
  4001: 'closed after 30 minutes without traffic',
  4002: 'the session reached its limit (8 hours)',
  4003: 'the database dropped the connection',
  4004: 'the database closed the connection'
}

/** Why the relay refused one (its HTTP answers). */
export const REFUSED_REASON: Record<number, string> = {
  401: 'the relay refused the ticket (expired or already used)',
  403: 'the relay does not allow that destination',
  429: 'too many connections open through the tunnel at once',
  502: 'the database did not answer'
}
