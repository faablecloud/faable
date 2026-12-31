import { type ToolDef } from '@faable/cli-kit'
import {
  READ,
  cursor,
  opt,
  optText,
  page,
  project,
  scope
} from '@faable/cli-kit/src/tools'
import { z } from 'zod'

// The MCP tools of Faable Flags: each one is a CLI command (cli-mcp's
// run_cli.ts) with its flags and what of its JSON the agent gets back.
// Descriptions are written for the model choosing a tool.

const STATES =
  'A flag is `off` (nobody gets the feature), `preview` (only the preview users of its space do) or `on` (EVERY user does).'

const space = z
  .string()
  .optional()
  .describe(
    'Space id (space_…) or name — list_flag_spaces shows them. Only needed when the project has several.'
  )

const flag_key = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,62}$/, 'not a flag key')
  .describe('Flag key, e.g. "new-checkout" — list_flags shows them')

const tag = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,31}$/, 'not a tag')

const tags = z.array(tag).max(10)

const state = z.enum(['off', 'preview', 'on'])

const user_id = z.string().regex(/^[^\s-]\S{0,127}$/, 'not a user id')

const where = (a: Record<string, any>) => [
  ...optText('--space', a.space),
  ...scope(a)
]

const each = (flag: string, values?: string[]) =>
  (values ?? []).flatMap(v => optText(flag, v))

// '' is a value here: it empties the description (optText would drop it).
const description_flag = (d?: string) =>
  d === undefined ? [] : [`--description=${d}`]

const with_space = (pick: (item: any) => unknown) => (data: any) => ({
  space: data?.space,
  ...page(pick)(data)
})

const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: true
} as const

export const TOOLS: ToolDef[] = [
  {
    name: 'list_flag_spaces',
    title: 'List Flags spaces',
    description:
      "The project's Faable Flags spaces (feature flags): id, name and how many flags each has. A space is a set of flags with its own preview users. Faable Flags is in closed beta: `not_available` means the project is not in it.",
    input: { project },
    command: ['flags', 'spaces', 'list'],
    flags: scope,
    shape: page((s: any) => ({
      id: s.id,
      name: s.name,
      flags: s.flags,
      updated_at: s.updated_at
    })),
    annotations: READ,
    example: { project: 'p' }
  },
  {
    name: 'list_flags',
    title: 'List feature flags',
    description: `The feature flags of a Faable Flags space with their state, description and tags, all or only those with a \`tag\` or in a \`state\`; also the space's preview users. ${STATES}`,
    input: {
      project,
      space,
      tag: tag.optional().describe('Only the flags with this tag'),
      state: state.optional().describe('Only the flags in this state')
    },
    command: ['flags', 'list'],
    flags: a => [
      ...optText('--tag', a.tag),
      ...opt('--state', a.state),
      ...where(a)
    ],
    shape: (d: any) => ({
      ...with_space((f: any) => ({
        key: f.key,
        state: f.state,
        description: f.description,
        tags: f.tags,
        updated_at: f.updated_at
      }))(d),
      preview_users: d?.preview_users ?? []
    }),
    annotations: READ,
    example: { tag: 'checkout', state: 'preview' }
  },
  {
    name: 'list_flag_changes',
    title: 'Read the history of the flags',
    description:
      'Who changed what in a Faable Flags space and when, newest first, with the value before and after: "who turned X on?", "what changed this morning?". `actor` is the Faable user id. Of one flag with `flag`.',
    input: {
      project,
      space,
      flag: flag_key.optional(),
      limit: z.number().int().min(1).max(100).optional(),
      cursor
    },
    command: ['flags', 'history'],
    flags: a => [
      ...optText('--flag', a.flag),
      ...opt('--limit', a.limit),
      ...optText('--starting-after', a.cursor),
      ...where(a)
    ],
    shape: with_space((c: any) => ({
      at: c.at,
      actor: c.actor,
      action: c.action,
      flag: c.flag,
      before: c.before,
      after: c.after
    })),
    annotations: READ,
    example: { flag: 'new-checkout', limit: 20 }
  },
  {
    name: 'set_flags_state',
    title: 'Turn feature flags on or off',
    description: `Set the state of several feature flags at once, by \`keys\` or by \`tag\` (one of the two), all or none. ${STATES} It is live in the user's apps within seconds, with no deploy: \`on\` opens the feature to all their users, and \`off\` takes it away from those who had it. Look at the flags with list_flags first, and set \`on\` only when the user asked for exactly that. Returns \`before\` and \`after\` of each flag — tell the user. If somebody changed one meanwhile it fails with state_changed and nothing is set: do not retry without telling the user what changed.`,
    input: {
      project,
      space,
      keys: z
        .array(flag_key)
        .min(1)
        .max(200)
        .optional()
        .describe('The flags to set'),
      tag: tag.optional().describe('Every flag with this tag, instead of keys'),
      state: state.describe(
        'off: nobody; preview: only the preview users; on: every user'
      )
    },
    command: ['flags', 'set'],
    flags: a => [
      ...(a.keys ?? []),
      ...optText('--tag', a.tag),
      ...opt('--state', a.state),
      ...where(a)
    ],
    write: true,
    annotations: { ...WRITE, idempotentHint: true },
    example: { tag: 'checkout', state: 'on' }
  },
  {
    name: 'create_flag',
    title: 'Create a feature flag',
    description:
      "Create a feature flag in a Faable Flags space. It starts `off`: nobody gets the feature until set_flags_state. The app's code has to read it by its key (@faable/flags).",
    input: {
      project,
      space,
      key: flag_key.describe(
        'Its key, which the code reads: lowercase letters, digits and dashes, e.g. "new-checkout". It cannot be changed.'
      ),
      description: z
        .string()
        .max(300)
        .optional()
        .describe('What the flag turns on'),
      tags: tags.optional().describe('Tags to handle flags together')
    },
    command: ['flags', 'create'],
    flags: a => [
      a.key,
      ...description_flag(a.description),
      ...each('--tag', a.tags),
      ...where(a)
    ],
    write: true,
    annotations: { ...WRITE, idempotentHint: false },
    example: { key: 'new-checkout', tags: ['checkout'] }
  },
  {
    name: 'update_flag',
    title: 'Edit a feature flag',
    description:
      "Change a feature flag's description or tags. `tags` is the FULL new list (read it with list_flags and add or drop entries; [] removes them all). Its state does not change: that is set_flags_state.",
    input: {
      project,
      space,
      key: flag_key,
      description: z.string().max(300).optional(),
      tags: tags.optional()
    },
    command: ['flags', 'update'],
    flags: a => [
      a.key,
      ...description_flag(a.description),
      ...(a.tags?.length === 0 ? ['--clear-tags'] : each('--tag', a.tags)),
      ...where(a)
    ],
    write: true,
    annotations: { ...WRITE, idempotentHint: true },
    example: { key: 'new-checkout', tags: ['checkout', 'q1'] }
  },
  {
    name: 'update_flag_preview_users',
    title: 'Add or remove preview users',
    description:
      "Add or remove the users who get the flags in `preview` of a Faable Flags space; the others stay. It applies to EVERY flag in preview of that space, within seconds. Users are ids of the user's own app (`sub`, e.g. user_… — list_auth_users finds them), not emails.",
    input: {
      project,
      space,
      add: z.array(user_id).max(100).optional().describe('User ids to add'),
      remove: z
        .array(user_id)
        .max(100)
        .optional()
        .describe('User ids to remove'),
      label: z
        .string()
        .max(60)
        .optional()
        .describe('A name to tell the user by, when adding one; not an email')
    },
    command: ['flags', 'preview-users', 'update'],
    flags: a => [
      ...each('--add', a.add),
      ...each('--remove', a.remove),
      ...optText('--label', a.label),
      ...where(a)
    ],
    write: true,
    annotations: { ...WRITE, idempotentHint: true },
    example: { add: ['user_1'] }
  },
  {
    name: 'delete_flag',
    title: 'Delete a feature flag',
    description:
      'Delete a feature flag, which has to be `off`. It cannot be undone, and code that still reads it gets it as off — confirm with the user first. Only on the local server with `faable mcp --writes`.',
    input: { project, space, key: flag_key },
    command: ['flags', 'delete'],
    flags: a => [a.key, '--yes', ...where(a)],
    write: true,
    // Like delete_app: the hosted server deletes nothing.
    local_only: true,
    annotations: { ...WRITE, destructiveHint: true },
    example: { key: 'new-checkout' }
  },
  {
    name: 'revoke_flag_key',
    title: 'Revoke a Flags key',
    description:
      'Revoke a key an app reads its Faable Flags with, e.g. when it leaked. Whatever uses it stops getting changes, and it cannot be undone — confirm with the user which key first (if the name is wrong, the error lists the keys there are). Only on the local server with `faable mcp --writes`.',
    input: {
      project,
      space,
      key: z
        .string()
        .regex(/^[^-]/, 'cannot start with "-"')
        .describe('Key id (key_…) or name')
    },
    command: ['flags', 'keys', 'revoke'],
    flags: a => [a.key, '--yes', ...where(a)],
    write: true,
    local_only: true,
    annotations: { ...WRITE, destructiveHint: true },
    example: { key: 'key_1' }
  }
]
