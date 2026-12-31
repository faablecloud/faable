import {
  CliError,
  as_list,
  json_option,
  log,
  print,
  print_json,
  table_lines
} from '@faable/cli-kit'
import { CommandModule } from 'yargs'
import { FLAG_STATES } from '../../api/flags'
import { FlagsArgs, flags_context, once, read_space } from './context'

const list: CommandModule<unknown, FlagsArgs> = {
  command: 'list',
  aliases: ['ls'],
  describe: "List the project's Flags spaces",
  builder: yargs => json_option(yargs).showHelpOnFail(false) as any,
  handler: async args => {
    const { api, project } = await flags_context()
    const spaces = await api.listSpaces(project)
    if (args.json) return print_json(as_list(spaces))
    if (spaces.length === 0)
      return log.info(
        '📭 No Flags spaces. Create one with: faable flags spaces create --name <name>'
      )
    for (const line of table_lines(
      ['ID', 'NAME', 'FLAGS', 'UPDATED'],
      spaces.map(s => [s.id, s.name, String(s.flags), s.updated_at])
    ))
      print(line)
  }
}

const get: CommandModule<unknown, FlagsArgs & { space?: string }> = {
  command: 'get [space]',
  describe: 'One space: its flags by state, preview users and web access',
  builder: yargs =>
    json_option(yargs)
      .positional('space', {
        type: 'string',
        describe:
          'Space id (space_…) or name; not needed when the project has only one'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const { space } = await read_space(args.space)
    if (args.json) return print_json(space)
    print(`Space:          ${space.name} (${space.id})`)
    print(
      `Flags:          ${space.flags.length} (${FLAG_STATES.map(s => `${space.flags.filter(f => f.state === s).length} ${s}`).join(', ')})`
    )
    print(`Preview users:  ${space.preview_users.length}`)
    print(`Web access:     ${space.web ? 'configured' : 'not configured'}`)
    print(`Updated:        ${space.updated_at}`)
  }
}

const create: CommandModule<unknown, FlagsArgs & { name?: string }> = {
  command: 'create',
  describe: 'Create a space: a set of flags with its own keys and preview users',
  builder: yargs =>
    json_option(yargs)
      .option('name', {
        type: 'string',
        description: 'A name for the space, e.g. "Shop"'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const name = once('name', args.name)
    if (!name) throw new CliError('usage', 'A space needs --name.')
    const { api, project } = await flags_context()
    const space = await api.createSpace(project, name)
    if (args.json) return print_json(space)
    log.info(`✅ Created Flags space ${space.name}`)
    print(space.id)
  }
}

export const spaces: CommandModule = {
  command: 'spaces',
  describe: 'Flags spaces: list, get, create',
  builder: yargs =>
    yargs
      .command(list)
      .command(get)
      .command(create)
      .demandCommand(1)
      .showHelpOnFail(false) as any,
  handler: () => {}
}
