import {
  CliError,
  as_list,
  confirm,
  log,
  print,
  print_json,
  table_lines
} from '@faable/cli-kit'
import { Argv, CommandModule } from 'yargs'
import {
  FLAG_STATES,
  Flag,
  FlagState,
  selectFlags,
  setFlagsState
} from '../../api/flags'
import {
  SpaceArgs,
  once,
  read_space,
  space_context,
  space_option,
  space_ref,
  yes_option
} from './context'

const key_positional = <T>(yargs: Argv<T>) =>
  yargs.positional('key', {
    type: 'string',
    demandOption: true,
    describe: 'Flag key, e.g. new-checkout'
  })

const flag_lines = (f: Flag) => [
  `Flag:         ${f.key}`,
  `State:        ${f.state}`,
  `Description:  ${f.description || '—'}`,
  `Tags:         ${f.tags.join(', ') || '—'}`,
  `Updated:      ${f.updated_at}${f.updated_by ? ` by ${f.updated_by}` : ''}`
]

interface ListArgs extends SpaceArgs {
  tag?: string
  state?: FlagState
}

export const list: CommandModule<unknown, ListArgs> = {
  command: 'list',
  aliases: ['ls'],
  describe: "List a space's flags with their state, by tag or state",
  builder: yargs =>
    space_option(yargs)
      .option('tag', {
        type: 'string',
        description: 'Only the flags with this tag'
      })
      .option('state', {
        type: 'string',
        choices: FLAG_STATES,
        description: 'Only the flags in this state'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const tag = once('tag', args.tag)
    const state = once('state', args.state)
    const { space } = await read_space(args.space)
    const flags = space.flags.filter(
      f =>
        (tag === undefined || f.tags.includes(tag)) &&
        (state === undefined || f.state === state)
    )
    if (args.json)
      return print_json({
        ...as_list(flags),
        space: space_ref(space),
        preview_users: space.preview_users
      })
    if (flags.length === 0)
      return log.info(
        space.flags.length
          ? `📭 None of the ${space.flags.length} flags of ${space.name} matches.`
          : `📭 No flags in ${space.name}. Create one with: faable flags create <key>`
      )
    for (const line of table_lines(
      ['KEY', 'STATE', 'TAGS', 'DESCRIPTION'],
      flags.map(f => [f.key, f.state, f.tags.join(', '), f.description])
    ))
      print(line)
  }
}

export const get: CommandModule<unknown, SpaceArgs & { key: string }> = {
  command: 'get <key>',
  describe: 'One flag: its state, description, tags and last change',
  builder: yargs =>
    key_positional(space_option(yargs)).showHelpOnFail(false) as any,
  handler: async args => {
    const { space } = await read_space(args.space)
    const [flag] = selectFlags(space, { keys: [args.key] })
    if (args.json) return print_json({ ...flag, space: space_ref(space) })
    for (const line of flag_lines(flag)) print(line)
  }
}

interface SetArgs extends SpaceArgs {
  keys?: string[]
  tag?: string
  state?: FlagState
}

export const set: CommandModule<unknown, SetArgs> = {
  command: 'set [keys..]',
  describe:
    'Set the state of flags, by key or by tag, all or none: on is everybody, live in seconds, with no deploy',
  builder: yargs =>
    space_option(yargs)
      .positional('keys', {
        type: 'string',
        array: true,
        describe: 'Flag keys (or --tag)'
      })
      .option('state', {
        type: 'string',
        choices: FLAG_STATES,
        description:
          'off: nobody; preview: only the preview users of the space; on: every user'
      })
      .option('tag', {
        type: 'string',
        description: 'Every flag with this tag, instead of keys'
      })
      .example('$0 flags set new-checkout new-cart --state preview', '')
      .example('$0 flags set --tag checkout --state on', '')
      .showHelpOnFail(false) as any,
  handler: async args => {
    const tag = once('tag', args.tag)
    const state = once('state', args.state) as FlagState | undefined
    const keys = args.keys ?? []
    if (!state)
      throw new CliError('usage', 'Say the state: --state on|preview|off.')
    if (!keys.length === (tag === undefined))
      throw new CliError(
        'usage',
        'Say which flags: their keys, or --tag <tag> (one of the two).'
      )
    const { api, project, space } = await read_space(args.space)
    const results = await setFlagsState(
      api,
      project,
      space,
      selectFlags(space, { keys, tag }),
      state
    )
    const changed = results.filter(r => r.changed).length
    const reason =
      results.length === 1
        ? `${results[0].key} was already ${state}`
        : `the ${results.length} flags were already ${state}`
    if (args.json)
      return print_json({
        ...(changed ? { changed } : { result: 'noop', reason }),
        state,
        space: space_ref(space),
        flags: results
      })
    for (const line of table_lines(
      ['KEY', 'BEFORE', '', 'AFTER'],
      results.map(r => [
        r.key,
        r.before,
        '→',
        r.changed ? r.after : `${r.after} (no change)`
      ])
    ))
      print(line)
    if (!changed) return log.info(`Nothing to do: ${reason}.`)
    log.info(
      `✅ ${changed} flag${changed === 1 ? '' : 's'} of ${space.name} set to ${state}${state === 'on' ? ': every user gets them within seconds' : ''}.`
    )
  }
}

interface EditArgs extends SpaceArgs {
  key: string
  description?: string
  tag?: string[]
  clearTags?: boolean
}

const edit_options = <T>(yargs: Argv<T>, tags: string) =>
  key_positional(space_option(yargs))
    .option('description', {
      type: 'string',
      description: 'What the flag turns on'
    })
    .option('tag', { type: 'string', array: true, description: tags })

export const create: CommandModule<unknown, EditArgs> = {
  command: 'create <key>',
  describe: 'Create a flag; it starts off',
  builder: yargs =>
    edit_options(yargs, 'A tag (repeatable, up to 10)').showHelpOnFail(
      false
    ) as any,
  handler: async args => {
    const description = args.description
    const { api, project, space } = await space_context(args.space)
    const flag = await api.createFlag(project, space.id, {
      key: args.key,
      ...(description !== undefined ? { description } : {}),
      ...(args.tag?.length ? { tags: args.tag } : {})
    })
    if (args.json) return print_json({ ...flag, space: space_ref(space) })
    log.info(`✅ Created flag ${flag.key} in ${space.name}`)
    for (const line of flag_lines(flag)) print(line)
  }
}

export const update: CommandModule<unknown, EditArgs> = {
  command: 'update <key>',
  describe: "Change a flag's description or tags (its state: flags set)",
  builder: yargs =>
    edit_options(
      yargs,
      'The full new list of tags (repeatable; replaces the current one)'
    )
      .option('clear-tags', {
        type: 'boolean',
        default: false,
        description: 'Leave it without tags'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    if (args.clearTags && args.tag?.length)
      throw new CliError('usage', 'Pass --tag or --clear-tags, not both.')
    const tags = args.clearTags ? [] : args.tag?.length ? args.tag : undefined
    if (args.description === undefined && tags === undefined)
      throw new CliError(
        'usage',
        'Nothing to change: pass --description, --tag or --clear-tags.'
      )
    const { api, project, space } = await space_context(args.space)
    const flag = await api.updateFlag(project, space.id, args.key, {
      ...(args.description !== undefined
        ? { description: args.description }
        : {}),
      ...(tags ? { tags } : {})
    })
    if (args.json) return print_json({ ...flag, space: space_ref(space) })
    log.info(`✅ Updated flag ${flag.key}`)
    for (const line of flag_lines(flag)) print(line)
  }
}

export const remove: CommandModule<
  unknown,
  SpaceArgs & { key: string; yes?: boolean }
> = {
  command: 'delete <key>',
  aliases: ['rm'],
  describe: 'Delete a flag, which has to be off (asks first; --yes to skip)',
  builder: yargs =>
    yes_option(key_positional(space_option(yargs))).showHelpOnFail(
      false
    ) as any,
  handler: async args => {
    const { api, project, space } = await read_space(args.space)
    const [flag] = selectFlags(space, { keys: [args.key] })
    if (flag.state !== 'off')
      throw new CliError(
        'flag_not_off' as never,
        `${flag.key} is ${flag.state}: deleting it would turn it off. Turn it off first: faable flags set ${flag.key} --state off`
      )
    const go = await confirm({
      message: `Delete flag ${flag.key} of ${space.name}? It cannot be undone.`,
      yes: args.yes
    })
    if (!go) return log.info('Cancelled.')
    await api.deleteFlag(project, space.id, flag.key)
    if (args.json)
      return print_json({
        deleted: true,
        key: flag.key,
        space: space_ref(space)
      })
    log.info(`🗑️ Deleted flag ${flag.key} of ${space.name}.`)
  }
}
