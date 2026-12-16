import { Argv, CommandModule } from 'yargs'
import { FaableDatabase } from '../../../api/FaableApi'
import { json_option, print, print_json } from '../../../lib/listing'
import { log } from '../../../log'
import { app_option, resolve_app } from '../schedule/shared'
import { format_bytes } from '../volumes/operation'
import { databases_connect } from './connect'
import { owns, pick_in_slot, slot_of, users_of, uses } from './pick'

// The managed database of a code app (api `/app/:id/database`, `/database`):
// MariaDB, or Postgres where the platform offers it. The app gets its
// connection as platform-managed FAABLE_DATABASE_* variables on its next
// deployment; the password is never shown. Moving data in and out:
// export and import are in the dashboard for now (arch/database D-10).
//
// And its Redis (D-14): the broker of its background jobs, in a slot of its
// own — an app can have its SQL database AND a Redis — with
// FAABLE_REDIS_* instead, billed in compute hours (no tier). `link` gives
// another app of the project the same one (D-13): the worker of a web app.

const ENGINE: Record<string, string> = {
  mariadb: 'MariaDB',
  postgres: 'PostgreSQL',
  redis: 'Redis'
}

const VARIABLES = {
  database:
    'FAABLE_DATABASE_URL (and _HOST, _PORT, _NAME, _USER, _PASSWORD, _CA_FILE)',
  redis: 'FAABLE_REDIS_URL (and _HOST, _PORT, _PASSWORD)'
}

const describe_db = (d: FaableDatabase) => {
  // A Redis' «name» is its database number (0): its id says more.
  const title = d.engine === 'redis' ? d.id : (d.name ?? d.id)
  print(`  ${title}  ${ENGINE[d.engine] ?? d.engine}  ${d.state}`)
  const users = users_of(d)
  const notes = [
    // Already the title of a Redis.
    d.engine === 'redis' ? null : d.id,
    d.engine === 'redis'
      ? 'billed in compute hours'
      : d.tier
        ? `tier ${d.tier}`
        : null,
    d.connections != null && d.engine !== 'redis'
      ? `up to ${d.connections} connections`
      : null,
    d.host ? `${d.host}:${d.port}` : null,
    users.length > 1 ? `used by ${users.length} apps` : null,
    d.state === 'retained' ? `RETAINED until ${d.retain_until ?? '?'}` : null
  ].filter(Boolean)
  print(`    ${notes.join(' · ')}`)
}

const engine_option = <T>(yargs: Argv<T>, describe: string) =>
  yargs.option('engine', {
    type: 'string',
    choices: ['mariadb', 'postgres', 'redis'] as const,
    description: describe
  })

interface Args {
  app?: string
  json?: boolean
}

const databases_list: CommandModule<unknown, Args> = {
  command: 'list',
  describe: 'List the databases of the app',
  builder: yargs =>
    app_option(json_option(yargs))
      .example('$0 deploy databases list -a my-api', 'Databases of my-api')
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { api, app, app_id, team } = await resolve_app(args.app)
    const { results } = await api.listDatabases(team, app_id)
    if (args.json) return print_json({ results })
    if (results.length === 0) {
      log.info(
        `🗄️  ${app.name} has no database. Create one with: faable deploy databases create -a ${app.name}`
      )
      return
    }
    log.info(`🗄️  ${results.length} database(s) of ${app.name}:`)
    results.forEach(describe_db)
  }
}

interface CreateArgs extends Args {
  engine?: 'mariadb' | 'postgres' | 'redis'
  tier?: string
}

const databases_create: CommandModule<unknown, CreateArgs> = {
  command: 'create',
  describe:
    'Give the app a managed database (MariaDB, or PostgreSQL where it is offered), or a Redis for its background jobs',
  builder: (yargs: Argv) =>
    engine_option(
      app_option(json_option(yargs)),
      'The server: mariadb (default), postgres, or redis — a broker for Celery, BullMQ or RQ, next to the SQL database'
    )
      .option('tier', {
        type: 'string',
        description:
          "The database tier (db-s, db-m…); the plan's default if omitted. A Redis has none: it is billed in compute hours"
      })
      .example(
        '$0 deploy databases create -a my-api --engine postgres',
        'A PostgreSQL database for my-api'
      )
      .example(
        '$0 deploy databases create -a my-api --engine redis',
        'A Redis for the background jobs of my-api'
      )
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { api, app, app_id, team } = await resolve_app(args.app)
    const redis = args.engine === 'redis'
    if (redis && args.tier)
      log.info(
        'ℹ️  A Redis has no tier (billed in compute hours): --tier ignored.'
      )
    if (args.engine === 'postgres')
      log.info('⏳ Creating the PostgreSQL database (about half a minute)…')
    const db = await api.attachDatabase(team, app_id, {
      ...(args.engine ? { engine: args.engine } : {}),
      ...(args.tier && !redis ? { tier: args.tier } : {})
    })
    if (args.json) return print_json(db)
    log.info(
      redis
        ? `✅ ${app.name} has its Redis:`
        : `✅ ${app.name} has its ${ENGINE[db.engine] ?? db.engine} database:`
    )
    describe_db(db)
    print('')
    print(`  Your app gets ${VARIABLES[slot_of(db.engine)]}`)
    if (redis) {
      print(
        '  on its next deployment. Billed in compute hours by the memory it really uses; no backups.'
      )
      print(
        `  Your worker needs it too: faable deploy databases link -a <worker> --from ${app.name} --engine redis`
      )
    } else {
      print(
        '  on its next deployment, with TLS verified against the server. Your own variables are not touched.'
      )
    }
  }
}

const databases_info: CommandModule<unknown, Args> = {
  command: 'info',
  describe: 'Where the app’s database connects and how big it is',
  builder: yargs =>
    app_option(json_option(yargs))
      .example('$0 deploy databases info -a my-api', 'The database of my-api')
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { api, app, app_id, team } = await resolve_app(args.app)
    const { results } = await api.listDatabases(team, app_id)
    // One per slot in use: its SQL database and its Redis (D-14).
    const shown = (['database', 'redis'] as const)
      .map(s => pick_in_slot(results, s))
      .filter((d): d is FaableDatabase => d !== null)
    if (shown.length === 0 && results[0]) shown.push(results[0])
    if (shown.length === 0) {
      log.info(`🗄️  ${app.name} has no database.`)
      return
    }
    const withUsage = await Promise.all(
      shown.map(async db => ({
        db,
        usage:
          db.state === 'ready'
            ? await api.getDatabaseUsage(team, db.id).catch(() => null)
            : null
      }))
    )
    if (args.json)
      return print_json(
        withUsage.length === 1
          ? { ...withUsage[0].db, usage: withUsage[0].usage }
          : { results: withUsage.map(x => ({ ...x.db, usage: x.usage })) }
      )
    for (const { db, usage } of withUsage) {
      describe_db(db)
      if (db.engine === 'redis') {
        print('    password managed by the platform · no TLS (private network)')
        print(
          usage
            ? `    ${format_bytes(usage.size_bytes)} in memory, ${usage.tables} key(s), measured ${usage.measured_at}`
            : '    memory not available right now'
        )
      } else {
        print(
          `    database ${db.name} · user ${db.user} · password managed by the platform`
        )
        print(
          usage
            ? `    ${format_bytes(usage.size_bytes)} in ${usage.tables} table(s), measured ${usage.measured_at}`
            : '    size not available right now'
        )
      }
    }
  }
}

interface LinkArgs extends Args {
  from?: string
  engine?: 'mariadb' | 'postgres' | 'redis'
}

const databases_link: CommandModule<unknown, LinkArgs> = {
  command: 'link',
  describe:
    'Give the app the database (or the Redis) of another app of the project: the same connection, one bill',
  builder: (yargs: Argv) =>
    engine_option(
      app_option(json_option(yargs)),
      'Which of the other app’s: redis for its Redis; anything else, or nothing, its SQL database'
    )
      .option('from', {
        type: 'string',
        demandOption: true,
        description: 'The app whose database (or Redis) to share'
      })
      .example(
        '$0 deploy databases link -a my-worker --from my-api --engine redis',
        "my-worker gets my-api's Redis (FAABLE_REDIS_*)"
      )
      .example(
        '$0 deploy databases link -a my-worker --from my-api',
        "my-worker gets my-api's database (FAABLE_DATABASE_*)"
      )
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { api, app, app_id, team } = await resolve_app(args.app)
    const from = await resolve_app(args.from)
    const slot = slot_of(args.engine)
    const { results } = await api.listDatabases(team, from.app_id)
    const db = pick_in_slot(results, slot)
    if (!db) {
      log.error(
        `❌ ${from.app.name} has no ${slot === 'redis' ? 'Redis' : 'database'} to share.`
      )
      process.exitCode = 1
      return
    }
    const linked = await api.linkDatabase(team, db.id, app_id)
    if (args.json) return print_json(linked)
    log.info(
      `✅ ${app.name} uses ${from.app.name}'s ${ENGINE[linked.engine] ?? linked.engine} now:`
    )
    describe_db(linked)
    print('')
    print(
      `  ${app.name} gets ${VARIABLES[slot_of(linked.engine)]} and restarts with them.`
    )
  }
}

interface UnlinkArgs extends Args {
  engine?: 'mariadb' | 'postgres' | 'redis'
}

const databases_unlink: CommandModule<unknown, UnlinkArgs> = {
  command: 'unlink',
  describe:
    'The app stops using a database (or Redis) it shares: its variables go, and it restarts',
  builder: (yargs: Argv) =>
    engine_option(
      app_option(json_option(yargs)),
      'redis for its Redis; anything else, or nothing, its SQL database'
    )
      .example(
        '$0 deploy databases unlink -a my-worker --engine redis',
        'my-worker stops using the Redis it shares'
      )
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { api, app, app_id, team } = await resolve_app(args.app)
    const slot = slot_of(args.engine)
    const { results } = await api.listDatabases(team, app_id)
    const db = pick_in_slot(results, slot)
    if (!db || !uses(db, app_id)) {
      log.error(
        `❌ ${app.name} uses no ${slot === 'redis' ? 'Redis' : 'database'}.`
      )
      process.exitCode = 1
      return
    }
    if (owns(db, app_id) && users_of(db).length > 1)
      log.info(
        `ℹ️  ${app.name} owns it: it passes to the next app that uses it.`
      )
    const after = await api.unlinkDatabase(team, db.id, app_id)
    if (args.json) return print_json(after)
    log.info(
      `✅ ${app.name} no longer uses ${db.name ?? db.id}: its ${slot === 'redis' ? 'FAABLE_REDIS_*' : 'FAABLE_DATABASE_*'} variables are gone and it restarts.`
    )
  }
}

export const databases: CommandModule = {
  command: 'databases <command>',
  describe:
    "Manage the app's managed database and Redis: list, create, info, link, unlink, connect",
  builder: yargs =>
    yargs
      .command(databases_list)
      .command(databases_create)
      .command(databases_info)
      .command(databases_link)
      .command(databases_unlink)
      .command(databases_connect)
      .demandCommand(
        1,
        'Specify a databases command: list, create, info, link, unlink or connect'
      ),
  handler: () => {
    // Unreachable: demandCommand(1) routes to a subcommand or fails.
  }
}
