import type { ToolDef } from '@faable/cli-kit'

// A tool's arguments come from an agent, and an agent can be talked into
// anything by the text it reads. They become words of a command line, where
// a value that starts with "-" may be read as an option of the CLI instead:
// `search: "--auth-url=http://host"` once sent the caller's token to that
// host. So the line is built twice, with the real values and with those
// values made harmless, and both must carry the same options. It holds for
// every tool, however it builds its flags, so a new one cannot forget it.

const neutral = (value: unknown): unknown => {
  if (typeof value === 'string') return value.replace(/^[\s-]+/, 'x')
  if (Array.isArray(value)) return value.map(neutral)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [neutral(k), neutral(v)])
    )
  return value
}

// The options of a command line, without their values. A lone "-" is stdin.
const options_of = (argv: string[]) =>
  argv
    .filter(word => word.startsWith('-') && word !== '-')
    .map(word => word.replace(/=[\s\S]*$/, ''))

export const tool_argv = (
  tool: Pick<ToolDef, 'name' | 'command' | 'flags'>,
  args: Record<string, unknown>
): string[] => {
  const flags = tool.flags(args)
  const expected = options_of(
    tool.flags(neutral(args) as Record<string, unknown>)
  )
  const actual = options_of(flags)
  if (
    actual.length !== expected.length ||
    actual.some((option, i) => option !== expected[i])
  )
    throw new Error(
      `Invalid arguments for tool ${tool.name}: a value cannot start with "-" here.`
    )
  return [...tool.command, ...flags]
}
