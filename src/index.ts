import yargs from 'yargs'
import { hideBin } from 'yargs/helpers'
import { configuredProject, setProjectFlag } from './api/project'
import { root_modules } from './commands/root'
import { version } from './config'
import { Configuration } from './lib/Configuration'
import { ContextStore } from './lib/ContextStore'
import { notifyIfUpdateAvailable } from './lib/UpdateChecker'
import { CliError, error_json, tenant_disabled_error } from './lib/errors'
import { is_non_interactive } from './lib/interactive'
import { guard_read_only, is_read_only, refuse } from './lib/read_only'
import { log } from './log'
import { refused_by_manifest, top_level_word } from './plugins/boot'
import { product_of_root } from './plugins/registry'

// Where the command acts, on the banner — read locally, never a request.
// The flag and the env show as typed; the stored one by the name it had when
// it was chosen.
const project_badge = async () => {
  const configured = await configuredProject().catch(() => undefined)
  if (!configured) return ''
  if (configured.source !== 'config') return ` · project ${configured.ref}`
  const { project_name } = await new ContextStore().load()
  return ` · project ${project_name ?? configured.ref}`
}

// A program is reading: errors go out as JSON on stderr.
const wants_json = () => process.argv.includes('--json') || is_non_interactive()

const fail_json = (err: unknown) => {
  process.stderr.write(JSON.stringify(error_json(err)) + '\n')
}

// An error of a command, said once: as JSON to a program, in red to a person.
const report = (raw: Error): never => {
  // A disabled Auth tenant says so, whichever command hit it.
  const err = tenant_disabled_error(raw) ?? raw
  // With --json the caller is a program: the error as JSON too, on stderr,
  // so it can tell a 404 from a 403 without parsing prose (codes in
  // lib/errors.ts).
  if (wants_json()) {
    fail_json(err)
  } else {
    log.error(`❌ ${err.message}`)
  }
  process.exit(1)
}

// Only the product of the command that runs is loaded (src/plugins/): the
// others are their manifests. In read-only mode, a command that always
// changes Faable is refused from the manifest, before its code is read.
const args = hideBin(process.argv)
const word = top_level_word(args)
const product = word === undefined ? undefined : product_of_root(word)
if (product) {
  const refused = refused_by_manifest(product.manifest, args)
  if (refused && is_read_only(refused.argv))
    report(refuse(refused.path, refused.effect))
}

// The product's code: installed now if it is not yet (src/plugins/installed.ts).
// A product that cannot be — no network, a tarball that does not check out —
// fails like any command, as JSON to a program.
const modules = await root_modules(product).catch(report)

// yargs re-runs before-validation middlewares once per nested command level
// (`deploy secrets` = 2 runs), so keep the banner and update check to one.
let banner_shown = false

const yg = yargs()
yg.scriptName('faable')
  // Keep CLI output in English regardless of the system locale
  .locale('en')
  // The package's own version. Left to yargs, it reads the package.json beside
  // the node_modules yargs sits in: npx's wrapper (no version: `unknown`), or
  // the host project's when yargs is hoisted (src/version.test.ts).
  .version(version)
  .middleware(async function (argv) {
    if (banner_shown) return
    banner_shown = true
    // This middleware runs before the one below that records --project.
    setProjectFlag(argv.project as string | undefined)
    // --json mode is for piping: keep stdout machine-clean (no banner, no
    // update-check notice). Same for `auth users export` without a file,
    // whose stdout IS the export.
    const exports_to_stdout =
      argv._.slice(0, 3).join(' ') === 'auth users export' && !argv.file
    // Nor when nobody is watching stderr (a script, the MCP server).
    if (
      argv.json ||
      exports_to_stdout ||
      !process.stderr.isTTY ||
      is_non_interactive()
    )
      return
    log.info(`Faable CLI ${version}${await project_badge()}`)
    // `upgrade` does its own (forced) check
    if (argv._[0] !== 'upgrade') {
      await notifyIfUpdateAvailable(version)
    }
  }, true)
  .option('c', {
    alias: 'config',
    description: 'Path to the local `faable.json` file',
    string: true
  })
  .option('non-interactive', {
    description:
      'Never prompt nor infer the app from the working directory; errors as JSON (env FAABLE_NONINTERACTIVE=1)',
    boolean: true,
    global: true
  })
  .option('read-only', {
    description:
      'Refuse every command that would change Faable, before it sends anything (env FAABLE_READONLY=1)',
    boolean: true,
    global: true
  })
  .option('p', {
    alias: 'project',
    description:
      'Project to act on, id or name (env FAABLE_PROJECT; default: `faable project use`)',
    string: true,
    global: true
  })
  .middleware(function (argv) {
    setProjectFlag(argv.project as string | undefined)
    if (argv.config) {
      Configuration.instance().setConfigFile(argv.config as any, {
        ignoreWarnings: false
      })
    } else {
      Configuration.instance()
    }
  }, true)
  // The same list `faable commands` describes (src/commands/root.ts), each
  // handler behind the read-only check of its own effect.
  .command(guard_read_only(modules))
  .demandCommand(1)
  // Reject unknown (sub)commands loudly. Without this, a typo'd or
  // not-yet-existing command (`faable secrets list` on a version where it
  // lived elsewhere) exited silently with just the version banner.
  .strictCommands()
  .help()
  .fail(function (msg, raw) {
    if (raw) return report(raw)
    if (msg) {
      // The one unknown command worth naming: an app id passed positionally.
      // `faable deploy <app_id> secrets list` used to deploy the working
      // directory instead of listing secrets, so the id now lives in a flag —
      // say so, or the migration reads as the CLI having lost a feature.
      const stray = /Unknown commands?: (app_[A-Za-z0-9_-]+)/.exec(msg)
      const hint = stray
        ? `The app id goes in a flag, not as an argument: faable deploy --app ${stray[1]} [subcommand]`
        : undefined
      if (wants_json()) {
        // A program built a bad argv: no help screen, just the reason.
        fail_json(new CliError('usage', hint ? `${msg}. ${hint}` : msg))
        process.exit(1)
      }
      // Validation failure (unknown command, missing subcommand…): show the
      // help, then fail red — a bad invocation must not exit 0.
      yg.showHelp()
      log.error(`❌ ${msg}`)
      if (hint) log.error(hint)
      process.exit(1)
    }
  })
  .parse(args, {})
