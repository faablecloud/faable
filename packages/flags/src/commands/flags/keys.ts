import {
  CliError,
  as_list,
  confirm,
  log,
  print,
  print_json,
  table_lines
} from '@faable/cli-kit'
import { CommandModule } from 'yargs'
import { FlagsKey, pick } from '../../api/flags'
import {
  SpaceArgs,
  once,
  space_context,
  space_option,
  space_ref,
  yes_option
} from './context'

const KINDS = ['server', 'web'] as const

// What a listing says of a key, field by field: never a secret, even if the
// service sent one.
const listed = (k: FlagsKey) => ({
  id: k.id,
  name: k.name,
  kind: k.kind,
  environment: k.environment,
  last4: k.last4,
  public_key: k.public_key,
  created_at: k.created_at,
  created_by: k.created_by,
  last_used_at: k.last_used_at
})

const list: CommandModule<unknown, SpaceArgs> = {
  command: 'list',
  aliases: ['ls'],
  describe: 'List the keys apps read a space with (never their secret)',
  builder: yargs => space_option(yargs).showHelpOnFail(false) as any,
  handler: async args => {
    const { api, project, space } = await space_context(args.space)
    const keys = (await api.listKeys(project, space.id)).map(listed)
    if (args.json)
      return print_json({ ...as_list(keys), space: space_ref(space) })
    if (keys.length === 0)
      return log.info(
        `📭 No keys in ${space.name}. Create one with: faable flags keys create --name <name>`
      )
    for (const line of table_lines(
      ['ID', 'NAME', 'KIND', 'KEY', 'LAST USED'],
      keys.map(k => [
        k.id,
        k.name,
        k.kind,
        k.public_key ?? `flk_…${k.last4 ?? ''}`,
        k.last_used_at ?? 'never'
      ])
    ))
      print(line)
  }
}

const create: CommandModule<
  unknown,
  SpaceArgs & { name?: string; kind: FlagsKey['kind'] }
> = {
  command: 'create',
  describe:
    'Create a key: a server one prints its secret (shown only once), a web one is public',
  builder: yargs =>
    space_option(yargs)
      .option('name', {
        type: 'string',
        description: 'What reads with it, e.g. "shop api"'
      })
      .option('kind', {
        type: 'string',
        choices: KINDS,
        default: 'server',
        description:
          'server: a secret, reads every flag; web: public, for a site without a backend'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const name = once('name', args.name)
    if (!name) throw new CliError('usage', 'A key needs --name.')
    const { api, project, space } = await space_context(args.space)
    const key = await api.createKey(project, space.id, {
      name,
      kind: args.kind
    })
    if (args.json) return print_json({ ...key, space: space_ref(space) })
    log.info(`✅ Created ${key.kind} key ${key.name} in ${space.name}`)
    print(`Key:     ${key.name} (${key.id})`)
    if (key.public_key) print(`Public:  ${key.public_key}`)
    if (key.secret) {
      print(`Secret:  ${key.secret}`)
      log.warn(
        "⚠️ This is the only time the secret is shown. Store it now in your server's environment; it cannot be read again. Never put it in browser code."
      )
    }
  }
}

const revoke: CommandModule<
  unknown,
  SpaceArgs & { key: string; yes?: boolean }
> = {
  command: 'revoke <key>',
  aliases: ['rm'],
  describe:
    'Revoke a key: whatever reads flags with it stops being able to (asks first; --yes to skip)',
  builder: yargs =>
    yes_option(
      space_option(yargs).positional('key', {
        type: 'string',
        demandOption: true,
        describe: 'Key id (key_…) or name'
      })
    ).showHelpOnFail(false) as any,
  handler: async args => {
    const { api, project, space } = await space_context(args.space)
    const key = pick(await api.listKeys(project, space.id), args.key, {
      one: `key in ${space.name}`,
      list: 'faable flags keys list'
    })
    const go = await confirm({
      message: `Revoke key ${key.name} (${key.id}) of ${space.name}? Apps that read their flags with it stop getting changes. It cannot be undone.`,
      yes: args.yes
    })
    if (!go) return log.info('Cancelled.')
    await api.revokeKey(project, space.id, key.id)
    if (args.json)
      return print_json({
        revoked: true,
        id: key.id,
        name: key.name,
        space: space_ref(space)
      })
    log.info(`🗑️ Revoked key ${key.name} (${key.id}) of ${space.name}.`)
  }
}

export const keys: CommandModule = {
  command: 'keys',
  describe: 'The keys apps read their flags with: list, create, revoke',
  builder: yargs =>
    yargs
      .command(list)
      .command(create)
      .command(revoke)
      .demandCommand(1)
      .showHelpOnFail(false) as any,
  handler: () => {}
}
