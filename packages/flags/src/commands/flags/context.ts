import {
  CliError,
  json_option,
  requireApi,
  requireProject
} from '@faable/cli-kit'
import { Argv } from 'yargs'
import {
  FlagsApi,
  Space,
  requireFlagsToken,
  resolveSpace
} from '../../api/flags'

export interface FlagsArgs {
  json?: boolean
}

export interface SpaceArgs extends FlagsArgs {
  space?: string
}

// Who and where, once per command: the Faable token Flags takes, and the
// project (resolved by the deploy api, like every other command).
export const flags_context = async () => {
  const token = await requireFlagsToken()
  const { api } = await requireApi()
  const { id: project } = await requireProject(api)
  return { api: new FlagsApi(token), project }
}

export const space_context = async (ref?: string) => {
  const { api, project } = await flags_context()
  const space = await resolveSpace(api, project, ref)
  return { api, project, space }
}

/** The same, with the space's flags and preview users read. */
export const read_space = async (ref?: string) => {
  const { api, project, space } = await space_context(ref)
  return { api, project, space: await api.getSpace(project, space.id) }
}

export const space_ref = (s: Pick<Space, 'id' | 'name'>) => ({
  id: s.id,
  name: s.name
})

export const space_option = <T>(yargs: Argv<T>) =>
  json_option(yargs).option('space', {
    alias: 's',
    type: 'string',
    description:
      'Space id (space_…) or name; not needed when the project has only one'
  })

export const yes_option = <T>(yargs: Argv<T>) =>
  yargs.option('yes', {
    alias: 'y',
    type: 'boolean',
    default: false,
    description: 'Skip the confirmation prompt'
  })

/** An option meant once: yargs makes a list of it when it is repeated. */
export const once = (name: string, value: unknown): string | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !value.trim())
    throw new CliError('usage', `--${name} takes one value.`)
  return value
}
