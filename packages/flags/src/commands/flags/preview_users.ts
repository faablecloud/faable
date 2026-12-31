import {
  CliError,
  as_list,
  log,
  print,
  print_json,
  table_lines
} from '@faable/cli-kit'
import { Argv, CommandModule } from 'yargs'
import { PreviewUser, changePreviewUsers } from '../../api/flags'
import {
  SpaceArgs,
  once,
  read_space,
  space_option,
  space_ref
} from './context'

const print_users = (users: PreviewUser[]) => {
  for (const line of table_lines(
    ['USER', 'LABEL'],
    users.map(u => [u.sub, u.label ?? ''])
  ))
    print(line)
}

const list: CommandModule<unknown, SpaceArgs> = {
  command: 'list',
  aliases: ['ls'],
  describe: 'List who gets the flags in preview',
  builder: yargs => space_option(yargs).showHelpOnFail(false) as any,
  handler: async args => {
    const { space } = await read_space(args.space)
    if (args.json)
      return print_json({
        ...as_list(space.preview_users),
        space: space_ref(space)
      })
    if (space.preview_users.length === 0)
      return log.info(
        `📭 No preview users in ${space.name}: a flag in preview is seen by nobody. Add one with: faable flags preview-users add <user id>`
      )
    print_users(space.preview_users)
  }
}

interface ChangeArgs extends SpaceArgs {
  users?: string[]
  add?: string[]
  remove?: string[]
  label?: string
}

// add, remove and update are one change of the list, which the service takes
// whole: the users it does not name stay (changePreviewUsers).
const change = async (args: ChangeArgs, add: string[], remove: string[]) => {
  const label = once('label', args.label)
  if (!add.length && !remove.length)
    throw new CliError('usage', 'Nothing to change: pass --add or --remove.')
  if (label !== undefined && add.length !== 1)
    throw new CliError('usage', '--label names one user: add them one by one.')
  const { api, project, space } = await read_space(args.space)
  const { changed, users } = await changePreviewUsers(api, project, space, {
    add: [...new Set(add)].map(sub => ({
      sub,
      ...(label !== undefined ? { label } : {})
    })),
    remove
  })
  const reason = 'the preview users were already like that'
  if (args.json)
    return print_json({
      ...(changed ? {} : { result: 'noop', reason }),
      space: space_ref(space),
      before: space.preview_users,
      preview_users: users
    })
  log.info(
    changed
      ? `✅ Preview users of ${space.name}: ${space.preview_users.length} → ${users.length}`
      : `Nothing to do: ${reason}.`
  )
  print_users(users)
}

const label_option = <T>(yargs: Argv<T>) =>
  yargs.option('label', {
    type: 'string',
    description:
      'A name to tell the user by, when adding only one (not their email)'
  })

const users_positional = <T>(yargs: Argv<T>) =>
  yargs.positional('users', {
    type: 'string',
    array: true,
    demandOption: true,
    describe: "User ids (the `sub` of the app's users, e.g. user_…)"
  })

const add: CommandModule<unknown, ChangeArgs> = {
  command: 'add <users..>',
  describe: 'Let users in on the flags in preview (the others stay)',
  builder: yargs =>
    label_option(users_positional(space_option(yargs))).showHelpOnFail(
      false
    ) as any,
  handler: args => change(args, args.users ?? [], [])
}

const remove: CommandModule<unknown, ChangeArgs> = {
  command: 'remove <users..>',
  aliases: ['rm'],
  describe: 'Take users out of the flags in preview (the others stay)',
  builder: yargs =>
    users_positional(space_option(yargs)).showHelpOnFail(false) as any,
  handler: args => change(args, [], args.users ?? [])
}

const update: CommandModule<unknown, ChangeArgs> = {
  command: 'update',
  describe: 'Add and remove preview users in one change (the others stay)',
  builder: yargs =>
    label_option(
      space_option(yargs)
        .option('add', {
          type: 'string',
          array: true,
          description: 'A user id to add (repeatable)'
        })
        .option('remove', {
          type: 'string',
          array: true,
          description: 'A user id to remove (repeatable)'
        })
    ).showHelpOnFail(false) as any,
  handler: args => change(args, args.add ?? [], args.remove ?? [])
}

export const preview_users: CommandModule = {
  command: 'preview-users',
  describe: 'Who gets the flags in preview: list, add, remove, update',
  builder: yargs =>
    yargs
      .command(list)
      .command(add)
      .command(remove)
      .command(update)
      .demandCommand(1)
      .showHelpOnFail(false) as any,
  handler: () => {}
}
