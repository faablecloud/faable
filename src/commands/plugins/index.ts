import { existsSync, rmSync } from 'node:fs'
import { CommandModule } from 'yargs'
import { version } from '../../config'
import { CliError } from '../../lib/errors'
import { json_option, print, print_json, table_lines } from '../../lib/listing'
import type { Product } from '../../plugins/contract'
import { plugin_dirs, writable_plugins_dir } from '../../plugins/install/dirs'
import {
  check_installed,
  install,
  prune,
  version_dir,
  where_installed
} from '../../plugins/install/install'
import { plugins_mode } from '../../plugins/install/mode'
import { type UpdateResult, update_product } from '../../plugins/install/update'
import { PRODUCTS } from '../../plugins/products'
import { type PluginStatus, pin_of, plugins_status } from '../../plugins/status'

// `faable plugins` — the products of the CLI on this machine
// (arch/cli/plan-subpaquetes.md, phase 4). Some are inside @faable/faable;
// the others are packages of their own (@faable/cli-<p>), installed the first
// time a command of theirs runs, at the version this CLI's lock names. This is
// to see them, install them ahead (an image, a machine that will be offline),
// check them and clean up.

const short = (p: Product) => p.dir.replace('packages/', '')

const plugins_list: CommandModule<unknown, { json?: boolean }> = {
  command: ['list', 'ls'],
  describe: 'List the products of the CLI: inside it, or installed and where',
  builder: yargs => json_option(yargs) as any,
  handler: args => {
    const rows = plugins_status()
    if (args.json) return print_json({ plugins: rows, dirs: plugin_dirs() })
    const where = (r: PluginStatus) =>
      r.source === 'core'
        ? 'inside this CLI'
        : r.source === 'repository'
          ? `from the repository (${r.path})`
          : r.installed
            ? r.path
            : 'not installed: installs on first use'
    for (const line of table_lines(
      ['PRODUCT', 'COMMANDS', 'VERSION', 'WHERE'],
      rows.map(r => [r.name, r.commands.join(', '), r.version ?? '-', where(r)])
    ))
      print(line)
  }
}

// The installable products `names` means: every one with --all.
const pick = (names: string[], all: boolean) => {
  const installable = PRODUCTS.filter(p => p.source === 'installed')
  if (all) return installable
  if (!names.length)
    throw new CliError(
      'usage',
      `Name a product (${installable.map(short).join(', ')}) or pass --all.`
    )
  return names.map(n => {
    const product = PRODUCTS.find(p => short(p) === n || p.manifest.name === n)
    if (!product)
      throw new CliError(
        'usage',
        `No product named ${n}. See them with: faable plugins list`
      )
    return product
  })
}

interface InstallArgs {
  products?: string[]
  all?: boolean
  force?: boolean
  json?: boolean
}

const plugins_install: CommandModule<unknown, InstallArgs> = {
  command: 'install [products..]',
  describe:
    'Install products of the CLI now, before a command needs them, at the version this CLI was released with',
  builder: yargs =>
    json_option(yargs)
      .positional('products', {
        type: 'string',
        array: true,
        description: 'challenge, @faable/cli-challenge…'
      })
      .option('all', {
        type: 'boolean',
        default: false,
        description: 'Every product that is not inside the CLI'
      })
      .option('force', {
        type: 'boolean',
        default: false,
        description: 'Download and install again, even if it is installed'
      }) as any,
  handler: async args => {
    const results = []
    for (const p of pick(args.products ?? [], !!args.all)) {
      const name = p.manifest.name
      if (p.source === 'core') {
        results.push({ name, version, result: 'inside_cli' })
        continue
      }
      const pin = pin_of(p)
      if (!pin) {
        results.push({ name, result: 'repository', path: p.dir })
        continue
      }
      const dirs = plugin_dirs()
      const dir = writable_plugins_dir(dirs)
      if (args.force)
        rmSync(version_dir(dir, name, pin.version), {
          recursive: true,
          force: true
        })
      const got = await install(name, pin, {
        dir,
        also: args.force ? [] : dirs
      })
      results.push({
        name,
        version: pin.version,
        result: got.fresh ? 'installed' : 'already_installed',
        path: got.dir
      })
    }
    if (args.json) return print_json({ plugins: results })
    for (const r of results)
      print(
        r.result === 'inside_cli'
          ? `${r.name}: inside this CLI (${r.version})`
          : r.result === 'repository'
            ? `${r.name}: loads from the repository (${r.path})`
            : `${r.name} ${r.version}: ${r.result === 'installed' ? 'installed' : 'already installed'} in ${r.path}`
      )
  }
}

interface DoctorRow {
  name: string
  version: string
  ok: boolean
  installed: boolean
  path?: string
  problems?: string[]
}

const plugins_doctor: CommandModule<unknown, { json?: boolean }> = {
  command: 'doctor',
  describe:
    'Check that every installed product is the one this CLI was released with, file by file',
  builder: yargs => json_option(yargs) as any,
  handler: args => {
    const report = PRODUCTS.flatMap((p): DoctorRow[] => {
      const pin = pin_of(p)
      if (!pin) return []
      const name = p.manifest.name
      const found = where_installed(plugin_dirs(), name, pin.version)
      if (!found)
        return [{ name, version: pin.version, ok: true, installed: false }]
      const { integrity, changed } = check_installed(found)
      const problems = [
        ...(integrity === pin.integrity
          ? []
          : [`installed from ${integrity}, not ${pin.integrity}`]),
        ...changed.map(f => `${f} changed since it was installed`)
      ]
      return [
        {
          name,
          version: pin.version,
          ok: problems.length === 0,
          installed: true,
          path: found.dir,
          ...(problems.length && { problems })
        }
      ]
    })
    if (args.json) print_json({ plugins: report })
    else
      for (const r of report)
        print(
          !r.installed
            ? `${r.name} ${r.version}: not installed`
            : r.ok
              ? `${r.name} ${r.version}: ok (${r.path})`
              : `${r.name} ${r.version}: ${r.problems.join('; ')} (${r.path})`
        )
    const bad = report.filter(r => !r.ok)
    if (bad.length)
      throw new CliError(
        'plugin_verification_failed',
        `Not what this CLI was released with: ${bad.map(r => r.name).join(', ')}. Install it again with: faable plugins install --force ${bad.map(r => r.name).join(' ')}`,
        { action: 'reinstall' }
      )
  }
}

interface UpdateArgs {
  products?: string[]
  background?: boolean
  json?: boolean
}

// What `faable plugins update` reports for the products it does not check.
type Skipped = { name: string; outcome: 'inside_cli' | 'repository' }

// One check of the registry for each of `products` (faable plugins update,
// faable upgrade). Only in the floating mode: the caller checks it.
export const update_products = async (products: Product[] = PRODUCTS) => {
  const results: (UpdateResult | Skipped)[] = []
  for (const p of products) {
    const name = p.manifest.name
    if (p.source === 'core') {
      results.push({ name, outcome: 'inside_cli' })
      continue
    }
    const pin = pin_of(p)
    if (!pin) {
      results.push({ name, outcome: 'repository' })
      continue
    }
    const dirs = plugin_dirs()
    results.push(
      await update_product(name, pin.version, {
        dir: writable_plugins_dir(dirs),
        also: dirs
      })
    )
  }
  return results
}

export const update_line = (r: UpdateResult | Skipped) =>
  r.outcome === 'inside_cli'
    ? `${r.name}: inside this CLI`
    : r.outcome === 'repository'
      ? `${r.name}: loads from the repository`
      : r.outcome === 'updated'
        ? `${r.name}: ${r.previous} → ${r.version}`
        : r.outcome === 'withdrawn'
          ? `${r.name}: ${r.previous} was withdrawn, back to ${r.version}`
          : r.outcome === 'current'
            ? `${r.name} ${r.version}: up to date`
            : `${r.name} ${(r as UpdateResult).version}: kept (${(r as UpdateResult).reason})`

const plugins_update: CommandModule<unknown, UpdateArgs> = {
  command: 'update [products..]',
  describe:
    "Check now for newer versions of the installed products (a person's CLI does it once a day on its own); CI, npx and programs stay on the versions this CLI was released with",
  builder: yargs =>
    json_option(yargs)
      .positional('products', {
        type: 'string',
        array: true,
        description: 'challenge, @faable/cli-challenge… (default: all)'
      })
      // The daily check a run starts on its own, in a child it does not wait
      // for: no output.
      .option('background', { type: 'boolean', hidden: true }) as any,
  handler: async args => {
    const mode = plugins_mode()
    const chosen = args.products?.length
      ? pick(args.products, false)
      : PRODUCTS.filter(p => p.source === 'installed')
    if (mode.mode !== 'float') {
      if (args.background) return
      const why = `This CLI does not float here (${mode.why}): installed products stay at the versions it was released with.`
      if (args.json) return print_json({ mode, plugins: [] })
      return print(why)
    }
    const results = await update_products(chosen)
    if (args.background) return
    if (args.json) return print_json({ mode, plugins: results })
    for (const r of results) print(update_line(r))
  }
}

const plugins_prune: CommandModule<unknown, { json?: boolean }> = {
  command: 'prune',
  describe:
    'Delete installed versions this CLI no longer uses (never the one it uses, nor one used in the last 7 days)',
  builder: yargs => json_option(yargs) as any,
  handler: args => {
    const removed: { name: string; version: string; dir: string }[] = []
    for (const p of PRODUCTS) {
      if (p.source !== 'installed') continue
      const keep = pin_of(p)?.version
      for (const dir of plugin_dirs().filter(d => existsSync(d)))
        try {
          for (const v of prune(dir, p.manifest.name, keep ? [keep] : []))
            removed.push({ name: p.manifest.name, version: v, dir })
        } catch {
          // a folder this process cannot write: nothing to delete there
        }
    }
    if (args.json) return print_json({ removed })
    if (!removed.length) return print('Nothing to delete.')
    for (const r of removed) print(`Deleted ${r.name} ${r.version} (${r.dir})`)
  }
}

const plugins_path: CommandModule<unknown, { json?: boolean }> = {
  command: 'path',
  describe:
    'Where products are installed (FAABLE_PLUGINS_DIR moves it), and every folder they are looked for in',
  builder: yargs => json_option(yargs) as any,
  handler: args => {
    const dirs = plugin_dirs()
    let dir: string | undefined
    try {
      dir = writable_plugins_dir(dirs)
    } catch {
      dir = undefined
    }
    if (args.json) return print_json({ dir: dir ?? null, dirs })
    print(dir ?? `(none can be written: ${dirs.join(', ')})`)
  }
}

export const plugins: CommandModule = {
  command: 'plugins',
  describe:
    'The products of the CLI on this machine (list, install, doctor, update, prune, path)',
  builder: yargs =>
    yargs
      .command(plugins_list)
      .command(plugins_install)
      .command(plugins_doctor)
      .command(plugins_update)
      .command(plugins_prune)
      .command(plugins_path)
      .demandCommand(1)
      .showHelpOnFail(false) as any,
  handler: () => {}
}
