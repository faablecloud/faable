import { existsSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { Argv, CommandModule } from 'yargs'
import { requireApi } from '../../api/context'
import {
  FilesApi,
  FilesToken,
  requireFilesToken,
  resolveStore
} from '../../api/files'
import { requireProject } from '../../api/project'
import { CliError } from '../../lib/errors'
import { confirm } from '../../lib/interactive'
import { json_option, print, print_json, table_lines } from '../../lib/listing'
import { log } from '../../log'
import { resolve_app_id } from '../deploy/resolve_app_id'
import { merge_app_secrets } from '../deploy/secrets/merge'

// `faable files` — Faable Files, file storage for a project's apps
// (arch/files/plan.md): its stores, their tokens and their files. The API is
// the files service's, not api.faable.com (src/api/files.ts); the project is
// the usual one (--project, FAABLE_PROJECT, `faable project use`).

interface FilesArgs {
  json?: boolean
}

const files_context = async () => {
  const token = await requireFilesToken()
  const { api } = await requireApi()
  const { id: project } = await requireProject(api)
  return { files: new FilesApi(token), project, api }
}

const bytes = (n: number) => {
  if (n < 1000) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n
  let u = -1
  while (v >= 1000 && u < units.length - 1) {
    v /= 1000
    u++
  }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, '')} ${units[u]}`
}

const store_positional = <T>(yargs: Argv<T>) =>
  yargs.positional('store', {
    type: 'string',
    demandOption: true,
    describe: 'Store id (store_…) or name'
  })

const yes_option = <T>(yargs: Argv<T>) =>
  yargs.option('yes', {
    alias: 'y',
    type: 'boolean',
    default: false,
    description: 'Skip the confirmation prompt'
  })

// ---------------------------------------------------------------- stores

const stores_list: CommandModule<unknown, FilesArgs> = {
  command: 'list',
  aliases: ['ls'],
  describe: "List the project's Faable Files stores",
  builder: yargs => json_option(yargs).showHelpOnFail(false) as any,
  handler: async args => {
    const { files, project } = await files_context()
    const stores = await files.listStores(project)
    if (args.json) {
      return print_json({
        object: 'list',
        data: stores,
        has_more: false,
        next_cursor: null
      })
    }
    if (stores.length === 0) {
      return log.info(
        '📭 No stores. Create one with: faable files stores create <name>'
      )
    }
    for (const line of table_lines(
      ['ID', 'NAME', 'USED', 'PUBLIC HOST'],
      stores.map(s => [
        s.id,
        s.name,
        `${bytes(s.used_bytes)} of ${bytes(s.quota_bytes)}`,
        s.public_host
      ])
    )) {
      print(line)
    }
  }
}

const stores_create: CommandModule<unknown, FilesArgs & { name: string }> = {
  command: 'create <name>',
  describe: 'Create a store: lowercase letters, digits and dashes',
  builder: yargs =>
    json_option(yargs)
      .positional('name', {
        type: 'string',
        demandOption: true,
        describe: 'e.g. uploads'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { files, project } = await files_context()
    const store = await files.createStore(project, args.name)
    if (args.json) return print_json(store)
    log.info(`✅ Created store ${store.name} (${store.id})`)
    print(`Public host: https://${store.public_host}`)
    log.info(
      `Give an app access with: faable files connect ${store.name} --app <app>`
    )
  }
}

const stores_delete: CommandModule<
  unknown,
  FilesArgs & { store: string; yes?: boolean }
> = {
  command: 'delete <store>',
  aliases: ['rm'],
  describe: 'Delete an empty store and its tokens (asks first; --yes to skip)',
  builder: yargs =>
    yes_option(store_positional(json_option(yargs))).showHelpOnFail(
      false
    ) as any,
  handler: async args => {
    const { files, project } = await files_context()
    const store = await resolveStore(files, project, args.store)
    const go = await confirm({
      message: `Delete store ${store.name} (${store.id})? Its tokens stop working at once.`,
      yes: args.yes
    })
    if (!go) return log.info('Cancelled.')
    await files.deleteStore(project, store.id)
    if (args.json) return print_json({ id: store.id, deleted: true })
    log.info(`🗑️ Deleted store ${store.name} (${store.id}).`)
  }
}

const stores: CommandModule = {
  command: 'stores',
  describe: 'Stores: list, create, delete',
  builder: yargs =>
    yargs
      .command(stores_list)
      .command(stores_create)
      .command(stores_delete)
      .demandCommand(1)
      .showHelpOnFail(false) as any,
  handler: () => {}
}

// ---------------------------------------------------------------- tokens

const token_row = (t: FilesToken) => [
  t.id,
  t.kind,
  t.label || '—',
  `…${t.last4}`,
  t.last_used_at ?? 'never'
]

const tokens_list: CommandModule<unknown, FilesArgs & { store: string }> = {
  command: 'list <store>',
  aliases: ['ls'],
  describe: "List a store's tokens (never their values)",
  builder: yargs =>
    store_positional(json_option(yargs)).showHelpOnFail(false) as any,
  handler: async args => {
    const { files, project } = await files_context()
    const store = await resolveStore(files, project, args.store)
    const tokens = await files.listTokens(project, store.id)
    if (args.json) {
      return print_json({
        object: 'list',
        data: tokens,
        has_more: false,
        next_cursor: null
      })
    }
    if (!tokens.length) {
      return log.info(
        `📭 No tokens. Create one with: faable files tokens create ${store.name}`
      )
    }
    for (const line of table_lines(
      ['ID', 'KIND', 'LABEL', 'ENDS', 'LAST USED'],
      tokens.map(token_row)
    )) {
      print(line)
    }
  }
}

interface TokenCreateArgs extends FilesArgs {
  store: string
  label?: string
  kind?: 'rw' | 'ro'
}

const tokens_create: CommandModule<unknown, TokenCreateArgs> = {
  command: 'create <store>',
  describe: 'Create a token: prints it, the only time it is shown',
  builder: yargs =>
    store_positional(json_option(yargs))
      .option('label', {
        type: 'string',
        description: 'What uses it, e.g. "api"'
      })
      // Not --read-only: that is the CLI's own read-only mode (src/index.ts).
      .option('kind', {
        choices: ['rw', 'ro'] as const,
        default: 'rw' as const,
        description: 'rw reads and writes; ro only reads'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { files, project } = await files_context()
    const store = await resolveStore(files, project, args.store)
    const created = await files.createToken(project, store.id, {
      kind: args.kind ?? 'rw',
      label: args.label ?? ''
    })
    if (args.json) return print_json(created)
    // The token goes to stdout (it is the data), the warning to stderr.
    print(created.token)
    log.warn(
      '⚠️ This is the only time the token is shown. Put it in your app as FAABLE_FILES_TOKEN (or let `faable files connect` do it).'
    )
  }
}

const tokens_revoke: CommandModule<
  unknown,
  FilesArgs & { store: string; token: string; yes?: boolean }
> = {
  command: 'revoke <store> <token>',
  describe:
    'Revoke a token: what uses it stops at once (asks first; --yes to skip)',
  builder: yargs =>
    yes_option(
      store_positional(json_option(yargs)).positional('token', {
        type: 'string',
        demandOption: true,
        describe: 'Token id (tok_…)'
      })
    ).showHelpOnFail(false) as any,
  handler: async args => {
    const { files, project } = await files_context()
    const store = await resolveStore(files, project, args.store)
    const go = await confirm({
      message: `Revoke token ${args.token} of ${store.name}? What uses it stops reaching the store at once.`,
      yes: args.yes
    })
    if (!go) return log.info('Cancelled.')
    await files.revokeToken(project, store.id, args.token)
    if (args.json) return print_json({ id: args.token, revoked: true })
    log.info(`🗑️ Revoked ${args.token}.`)
  }
}

const tokens: CommandModule = {
  command: 'tokens',
  describe: "A store's tokens: list, create, revoke",
  builder: yargs =>
    yargs
      .command(tokens_list)
      .command(tokens_create)
      .command(tokens_revoke)
      .demandCommand(1)
      .showHelpOnFail(false) as any,
  handler: () => {}
}

// ----------------------------------------------------------------- files

interface LsArgs extends FilesArgs {
  store: string
  prefix?: string
  limit?: number
  cursor?: string
}

const ls: CommandModule<unknown, LsArgs> = {
  command: 'ls <store> [prefix]',
  describe: 'List the files of a store, by pathname',
  builder: yargs =>
    store_positional(json_option(yargs))
      .positional('prefix', {
        type: 'string',
        describe: 'Only pathnames that start with it, e.g. renders/'
      })
      .option('limit', {
        type: 'number',
        description: 'At most this many (1000 by default)'
      })
      .option('cursor', {
        type: 'string',
        description: 'Where the previous page ended'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { files, project } = await files_context()
    const store = await resolveStore(files, project, args.store)
    const page = await files.listObjects(project, store.id, {
      prefix: args.prefix,
      limit: args.limit,
      cursor: args.cursor
    })
    if (args.json) {
      return print_json({
        object: 'list',
        data: page.results,
        has_more: page.has_more,
        next_cursor: page.cursor
      })
    }
    if (!page.results.length) return log.info('📭 No files.')
    for (const line of table_lines(
      ['PATHNAME', 'ACCESS', 'SIZE', 'TYPE', 'UPLOADED'],
      page.results.map(o => [
        o.pathname,
        o.access,
        bytes(o.size),
        o.content_type,
        o.uploaded_at
      ])
    )) {
      print(line)
    }
    if (page.has_more && page.cursor) {
      log.info(
        `More: faable files ls ${store.name}${args.prefix ? ` ${args.prefix}` : ''} --cursor ${page.cursor}`
      )
    }
  }
}

interface PutArgs extends FilesArgs {
  store: string
  file: string
  pathname?: string
  public?: boolean
  'random-suffix'?: boolean
  overwrite?: boolean
  'content-type'?: string
}

const put: CommandModule<unknown, PutArgs> = {
  command: 'put <store> <file> [pathname]',
  describe: 'Upload a file (private unless --public; up to 100 MB)',
  builder: yargs =>
    store_positional(json_option(yargs))
      .positional('file', {
        type: 'string',
        demandOption: true,
        describe: 'A file on this machine'
      })
      .positional('pathname', {
        type: 'string',
        describe: 'Where it goes in the store; its name by default'
      })
      .option('public', {
        type: 'boolean',
        default: false,
        description: 'Served to anyone from the store host'
      })
      .option('random-suffix', {
        type: 'boolean',
        default: false,
        description: 'Add 16 random characters before the extension'
      })
      .option('overwrite', {
        type: 'boolean',
        default: false,
        description: 'Replace a file at that pathname'
      })
      .option('content-type', {
        type: 'string',
        description: 'By default, from the extension'
      })
      .example('$0 files put uploads ./logo.png brand/logo.png --public', '')
      .showHelpOnFail(false) as any,
  handler: async args => {
    if (!existsSync(args.file) || !statSync(args.file).isFile()) {
      throw new CliError('usage', `${args.file} is not a file.`)
    }
    const { files, project } = await files_context()
    const store = await resolveStore(files, project, args.store)
    const o = await files.putFile(
      project,
      store.id,
      args.file,
      args.pathname ?? basename(args.file),
      {
        access: args.public ? 'public' : 'private',
        random_suffix: !!args['random-suffix'],
        overwrite: !!args.overwrite,
        content_type: args['content-type']
      }
    )
    if (args.json) return print_json(o)
    log.info(`✅ Uploaded ${o.pathname} (${bytes(o.size)}, ${o.access})`)
    if (o.url) print(o.url)
    else
      log.info(
        `Private: read it with faable files url ${store.name} ${o.pathname}`
      )
  }
}

const rm: CommandModule<
  unknown,
  FilesArgs & { store: string; pathnames: string[]; yes?: boolean }
> = {
  command: 'rm <store> <pathnames..>',
  describe: 'Delete files by pathname (asks first; --yes to skip)',
  builder: yargs =>
    yes_option(
      store_positional(json_option(yargs)).positional('pathnames', {
        type: 'string',
        array: true,
        demandOption: true,
        describe: 'One or more pathnames (up to 100)'
      })
    ).showHelpOnFail(false) as any,
  handler: async args => {
    if (args.pathnames.length > 100) {
      throw new CliError('usage', 'At most 100 pathnames at a time.')
    }
    const { files, project } = await files_context()
    const store = await resolveStore(files, project, args.store)
    const go = await confirm({
      message: `Delete ${args.pathnames.length} file(s) from ${store.name}? Their URLs stop working.`,
      yes: args.yes
    })
    if (!go) return log.info('Cancelled.')
    const { deleted } = await files.deleteObjects(
      project,
      store.id,
      args.pathnames
    )
    if (args.json) return print_json({ deleted })
    const missing = args.pathnames.filter(p => !deleted.includes(p))
    log.info(`🗑️ Deleted ${deleted.length} file(s).`)
    if (missing.length) log.warn(`Not there: ${missing.join(', ')}`)
  }
}

const url: CommandModule<
  unknown,
  FilesArgs & { store: string; pathname: string; 'expires-in'?: number }
> = {
  command: 'url <store> <pathname>',
  describe:
    'A signed URL that reads one file, private or public, until it expires',
  builder: yargs =>
    store_positional(json_option(yargs))
      .positional('pathname', { type: 'string', demandOption: true })
      .option('expires-in', {
        type: 'number',
        default: 3600,
        description: 'Seconds; 7 days (604800) at most'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { files, project } = await files_context()
    const store = await resolveStore(files, project, args.store)
    const signed = await files.signedUrl(
      project,
      store.id,
      args.pathname,
      args['expires-in'] ?? 3600
    )
    if (args.json) return print_json(signed)
    print(signed.url)
    log.info(`Expires ${signed.expires_at}`)
  }
}

// --------------------------------------------------------------- connect

/**
 * A store to an app, with no token to copy: a read-write token labelled for
 * the app, put in its secrets as FAABLE_FILES_TOKEN, which @faable/files
 * reads. Connecting again replaces it and revokes the one it had.
 */
const connect: CommandModule<
  unknown,
  FilesArgs & { store: string; app?: string }
> = {
  command: 'connect <store>',
  describe:
    'Give an app the store: a token in its secrets as FAABLE_FILES_TOKEN (restarts it)',
  builder: yargs =>
    store_positional(json_option(yargs))
      .option('app', {
        alias: 'a',
        type: 'string',
        description: 'App id, name or slug (defaults to the linked app)'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { files, project } = await files_context()
    const store = await resolveStore(files, project, args.store)
    const ctx = await requireApi()
    const app_id = await resolve_app_id(args.app, ctx.appId, ctx.api)
    const app = await ctx.api.getApp(app_id)
    // A store is its project's: an app of another project would get a token
    // to files that are not its own.
    if (app.team !== project) {
      throw new CliError(
        'usage',
        `${app.name ?? app.id} is in project ${app.team}, not in ${project}, the store's. Pass --project ${app.team} to use a store of that project.`
      )
    }
    const label = `app ${app.name ?? app.id}`
    // The token it had from a previous connect: found by its label.
    const before = (await files.listTokens(project, store.id)).filter(
      t => t.label === label
    )
    const created = await files.createToken(project, store.id, {
      kind: 'rw',
      label
    })
    const existing = await ctx.api.getAppSecrets(app.id, app.team)
    const merged = merge_app_secrets(existing, [
      { name: 'FAABLE_FILES_TOKEN', value: created.token }
    ])
    try {
      await ctx.api.createSecretsBatch(app.id, app.team, merged)
    } catch (e) {
      // Not left behind: a token nobody holds.
      await files.revokeToken(project, store.id, created.id).catch(() => {})
      throw e
    }
    for (const old of before) {
      await files.revokeToken(project, store.id, old.id).catch(() => {})
    }
    if (args.json) {
      return print_json({
        store: store.id,
        app_id: app.id,
        token_id: created.id,
        revoked: before.map(t => t.id)
      })
    }
    log.info(
      `🔗 ${store.name} connected to ${app.name ?? app.id}: FAABLE_FILES_TOKEN is set and the app restarts.`
    )
    if (before.length)
      log.info(`The token of the previous connection was revoked.`)
  }
}

export const files: CommandModule = {
  command: 'files',
  describe:
    'Faable Files: file storage for your apps (stores, tokens, ls, put, rm, url, connect)',
  builder: yargs =>
    yargs
      .command(stores)
      .command(tokens)
      .command(ls)
      .command(put)
      .command(rm)
      .command(url)
      .command(connect)
      .demandCommand(1)
      .showHelpOnFail(false) as any,
  handler: () => {}
}
