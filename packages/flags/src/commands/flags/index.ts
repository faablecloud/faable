import { CommandModule } from 'yargs'
import { create, get, list, remove, set, update } from './flag'
import { history } from './history'
import { keys } from './keys'
import { preview_users } from './preview_users'
import { spaces } from './spaces'

// `faable flags` — Faable Flags, features turned on and off without a deploy
// (arch/flags/plan.md). A project has spaces, each with its flags, the users
// who see those in preview, and the keys its apps read them with. The API is
// the flags service's, not api.faable.com (src/api/flags.ts); the project is
// the usual one (--project, FAABLE_PROJECT, `faable project use`).
export const flags: CommandModule = {
  command: 'flags',
  describe: 'Faable Flags: turn features on and off without a deploy',
  builder: yargs =>
    yargs
      .command(list)
      .command(get)
      .command(set)
      .command(create)
      .command(update)
      .command(remove)
      .command(spaces)
      .command(preview_users)
      .command(keys)
      .command(history)
      .demandCommand(1)
      .showHelpOnFail(false) as any,
  handler: () => {}
}
