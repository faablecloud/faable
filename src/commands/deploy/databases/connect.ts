import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Argv, CommandModule } from 'yargs'
import { FaableApi, FaableDatabase } from '../../../api/FaableApi'
import { requireApi } from '../../../api/context'
import { CliError } from '../../../lib/errors'
import { json_option, print, print_json } from '../../../lib/listing'
import { log } from '../../../log'
import { app_option, resolve_app } from '../schedule/shared'
import { bridge } from './connect_bridge'
import {
  DEFAULT_PORT,
  Engine,
  LocalConnection,
  client_command,
  client_fields,
  connection_url
} from './connect_info'
import { pick_in_slot, slot_of } from './pick'

// `faable deploy databases connect` (arch/database/planes/tunel.md, D-31):
// the app's database — Postgres, MariaDB or Redis — on a local port, through
// the db-relay of its cluster. The database is never exposed: each local
// connection asks the api for a single-use ticket and opens a websocket to the
// relay with it; the database's own TLS travels inside, end to end.

interface ConnectArgs {
  database?: string
  app?: string
  engine?: string
  port?: number
  json?: boolean
}

const ENGINE_NAME: Record<Engine, string> = {
  postgres: 'PostgreSQL',
  mariadb: 'MariaDB',
  redis: 'Redis'
}

/** The database the user means, and the project its calls go to. */
const target = async (
  args: ConnectArgs
): Promise<{ api: FaableApi; team: string; db: FaableDatabase }> => {
  if (args.database) {
    const { api } = await requireApi()
    const team = api.project
    if (!team) {
      throw new CliError(
        'project_required',
        'A database id needs its project: pass --project, or use -a <app>.'
      )
    }
    return { api, team, db: await api.getDatabase(team, args.database) }
  }
  const { api, app, app_id, team } = await resolve_app(args.app)
  const slot = slot_of(args.engine)
  const { results } = await api.listDatabases(team, app_id)
  const db = pick_in_slot(results, slot)
  if (!db) {
    throw new CliError(
      'not_found',
      `${app.name} has no ${slot === 'redis' ? 'Redis' : 'database'}. Create one with: faable deploy databases create -a ${app.name}${slot === 'redis' ? ' --engine redis' : ''}`
    )
  }
  return { api, team, db }
}

/** Listens on `port`, or the next free one when it was not asked for. */
const listen = async (
  server: net.Server,
  port: number,
  fixed: boolean
): Promise<number> => {
  for (let p = port; p < port + 20; p++) {
    const ok = await new Promise<boolean>(resolve => {
      server.once('error', () => resolve(false))
      server.listen(p, '127.0.0.1', () => resolve(true))
    })
    if (ok) return p
    if (fixed) break
  }
  throw new CliError(
    'usage',
    fixed
      ? `Port ${port} is in use: choose another with --port.`
      : `No free port from ${port} to ${port + 19}: choose one with --port.`
  )
}

const write_ca = (db_id: string, pem: string): string => {
  const dir = path.join(os.homedir(), '.faable', 'db-ca')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, `${db_id}.pem`)
  fs.writeFileSync(file, pem, { mode: 0o600 })
  return file
}

export const databases_connect: CommandModule<unknown, ConnectArgs> = {
  command: 'connect [database]',
  describe:
    'Open the app’s database (PostgreSQL, MariaDB or Redis) on a local port, to use it from this computer with psql, mysql, redis-cli, TablePlus or DBeaver',
  builder: (yargs: Argv) =>
    app_option(json_option(yargs))
      .positional('database', {
        type: 'string',
        description:
          'A database id (database_…) of the active project, instead of --app'
      })
      .option('engine', {
        type: 'string',
        choices: ['sql', 'redis'] as const,
        description:
          'Which of the app’s two: its SQL database (default) or its Redis'
      })
      .option('port', {
        type: 'number',
        description:
          'Local port (default: 15432 Postgres, 13306 MariaDB, 16379 Redis, or the next free one)'
      })
      .example(
        '$0 deploy databases connect -a my-api',
        'Its database on localhost'
      )
      .example(
        '$0 deploy databases connect -a my-api --engine redis',
        'Its Redis on localhost'
      )
      .example(
        '$0 deploy databases connect database_6b22… -p my-project',
        'A database by id'
      )
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { api, team, db } = await target(args)
    if (db.state !== 'ready') {
      throw new CliError(
        'usage',
        `The database is ${db.state}: there is nothing to connect to yet.`
      )
    }
    // The first ticket brings the credential; it is not used for a
    // connection (it would expire before most clients connect).
    const first = await api.openDatabaseTunnel(team, db.id, true)
    const engine = first.engine
    const ca_file = first.ca ? write_ca(db.id, first.ca) : null

    const server = net.createServer()
    const port = await listen(
      server,
      args.port ?? DEFAULT_PORT[engine],
      args.port !== undefined
    )
    const c: LocalConnection = {
      engine,
      host: '127.0.0.1',
      port,
      name: first.name,
      user: first.user,
      password: first.password,
      ca_file
    }

    let open_count = 0
    server.on('connection', socket => {
      open_count++
      void bridge(
        socket,
        () => api.openDatabaseTunnel(team, db.id, false),
        why => {
          open_count--
          if (why) log.warn(`⚠️  A connection closed: ${why}.`)
        }
      )
    })

    if (args.json) {
      print_json({
        database_id: db.id,
        ...c,
        url: connection_url(c),
        session_expires_at: first.session_expires_at
      })
    } else {
      log.info(
        `🔌 ${ENGINE_NAME[engine]} ${db.id} on ${c.host}:${port} — Ctrl-C to close.`
      )
      print('')
      print(`  ${connection_url(c)}`)
      print('')
      print(`  ${client_command(c)}`)
      print('')
      for (const [k, v] of client_fields(c)) print(`  ${k.padEnd(9)} ${v}`)
      print('')
      log.info(
        engine === 'redis'
          ? 'Each connection is one of the tunnel’s; they close after 30 minutes without traffic.'
          : `Connections from here count against the app’s${db.connections ? ` (${db.connections} for its tier)` : ''}: a desktop client opens several. They close after 30 minutes without traffic.`
      )
    }

    await new Promise<void>(resolve => {
      const stop = () => {
        server.close()
        if (!args.json)
          log.info(`Tunnel closed (${open_count} open connection(s) dropped).`)
        resolve()
      }
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
    })
    process.exit(0)
  }
}
