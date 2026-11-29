import { CommandModule } from 'yargs'
import { requireApi } from '../../../api/context'
import { CliError } from '../../../lib/errors'
import { json_option, print_json } from '../../../lib/listing'
import { log } from '../../../log'
import { find_by_fqdn } from './format'
import { domain_scope, not_in_project, project_domains } from './locate'

const CHOICES = ['on', 'off', 'inherit'] as const
type Choice = (typeof CHOICES)[number]

interface DomainsHttpsRedirectArgs {
  fqdn: string
  value: Choice
  app?: string
  json?: boolean
}

const toValue = (c: Choice): boolean | null =>
  c === 'inherit' ? null : c === 'on'

const describe = (v: boolean | null | undefined): string =>
  v === true
    ? 'always redirects plain HTTP to HTTPS'
    : v === false
      ? 'never redirects plain HTTP'
      : "follows its app's setting"

// `faable deploy domains https-redirect <fqdn> on|off|inherit` — the domain's
// own HTTP→HTTPS value. Not `redirect`, which sends a domain to ANOTHER one;
// this keeps the host and only moves plain HTTP to HTTPS.
export const domains_https_redirect: CommandModule<
  unknown,
  DomainsHttpsRedirectArgs
> = {
  command: 'https-redirect <fqdn> <value>',
  describe:
    "Redirect plain HTTP to HTTPS on a domain: on, off, or inherit (follow the app's setting)",
  builder: yargs =>
    json_option(yargs)
      .positional('fqdn', {
        type: 'string',
        demandOption: true,
        description: 'The domain'
      })
      .positional('value', {
        type: 'string',
        choices: CHOICES,
        demandOption: true,
        description:
          "on: always redirect · off: never · inherit: follow the app's setting (the default)"
      })
      .option('app', {
        alias: 'a',
        type: 'string',
        description:
          'App id, name or slug. Optional: the domain is looked up in the project'
      })
      .example(
        '$0 deploy domains https-redirect shop.example.com on',
        'http://shop.example.com/x?q → https://shop.example.com/x?q'
      )
      .example(
        '$0 deploy domains https-redirect shop.example.com inherit',
        "Follow the app's setting again"
      )
      .epilog(
        "GET gets a 301, every other method (HEAD included) a 308: host, path and query are kept. The app's own setting is `faable deploy apps set --https-redirect on|off`. A domain without a certificate yet, or one that redirects to another domain, is not redirected."
      )
      .showHelpOnFail(false) as any,
  handler: async args => {
    const ctx = await requireApi()
    const scope = await domain_scope(ctx.api, args.app, ctx.appId)
    const all = await project_domains(ctx.api, scope.team)
    const domain = find_by_fqdn(all, args.fqdn)
    if (!domain) throw not_in_project(args.fqdn, scope.team)
    if (domain.redirect) {
      throw new CliError(
        'usage',
        `${domain.fqdn} redirects to ${domain.redirect}, which already sends everything to HTTPS. Stop that first with "faable deploy domains redirect ${domain.fqdn} --off".`
      )
    }

    const value = toValue(args.value)
    const updated =
      (domain.https_redirect ?? null) === value
        ? domain
        : await ctx.api.updateDomain(domain.id, scope.team, {
            https_redirect: value
          })
    if (args.json) return print_json(updated)
    log.info(`🔒 ${updated.fqdn} ${describe(updated.https_redirect)}.`)
  }
}
