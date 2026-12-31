import {
  ListArgs,
  fetch_page,
  list_options,
  log,
  more_hint,
  print,
  print_json,
  table_lines
} from '@faable/cli-kit'
import { CommandModule } from 'yargs'
import { selectFlags } from '../../api/flags'
import { SpaceArgs, once, space_context, space_ref } from './context'

// What the service gives at most in one page.
const MAX_PAGE = 100

const text = (v: unknown) =>
  v === null || v === undefined
    ? '—'
    : typeof v === 'string'
      ? v || '""'
      : JSON.stringify(v)

export const history: CommandModule<
  unknown,
  SpaceArgs & ListArgs & { flag?: string }
> = {
  command: 'history',
  describe: 'Who changed what in a space, newest first (of one flag: --flag)',
  builder: yargs =>
    list_options(yargs, { default_limit: 50 })
      .option('space', {
        alias: 's',
        type: 'string',
        description:
          'Space id (space_…) or name; not needed when the project has only one'
      })
      .option('flag', {
        type: 'string',
        description: 'Only the changes of this flag'
      })
      .showHelpOnFail(false) as any,
  handler: async args => {
    const flag = once('flag', args.flag)
    const { api, project, space } = await space_context(args.space)
    const page = await fetch_page(
      ({ pageSize, next }) =>
        api.listChanges(project, space.id, {
          limit: Math.min(pageSize, MAX_PAGE),
          before: next,
          flag
        }),
      args
    )
    // A deleted flag keeps its history; one that never was has none.
    if (flag && !page.data.length && !args.startingAfter)
      selectFlags(await api.getSpace(project, space.id), { keys: [flag] })
    if (args.json) return print_json({ ...page, space: space_ref(space) })
    if (page.data.length === 0) return log.info('📭 No changes.')
    for (const line of table_lines(
      ['WHEN', 'WHO', 'WHAT', 'FLAG', 'CHANGE'],
      page.data.map(c => [
        c.at,
        c.actor,
        c.action,
        c.flag ?? '',
        `${text(c.before)} → ${text(c.after)}`
      ])
    ))
      print(line)
    const hint = more_hint(page)
    if (hint) log.info(hint)
  }
}
