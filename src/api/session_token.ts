import { CredentialsStore } from '../lib/CredentialsStore'
import { CliError, NOT_LOGGED_IN } from '../lib/errors'
import { loadLiveCredentials } from './session'

// The session bearer: FAABLE_TOKEN, else `faable login` (auto-refreshed).
// The services that take a Faable login and not the deploy api's credentials
// (Auth management, Challenge, Files) all start here.
export const requireSessionToken = async (): Promise<string> => {
  if (process.env.FAABLE_TOKEN) return process.env.FAABLE_TOKEN
  const config = await loadLiveCredentials(new CredentialsStore())
  if (config?.apikey && !config.token) {
    // Deploy API keys are not Auth management credentials.
    throw new CliError(
      'apikey_session',
      "You are logged in with an API key, but `faable auth` needs a browser session. Run 'faable login' (without --apikey) first."
    )
  }
  if (!config?.token) throw new CliError('not_logged_in', NOT_LOGGED_IN)
  return config.token
}

// A deploy API key in the environment (FAABLE_API_KEY without FAABLE_TOKEN)
// is not a Faable login: the service that needs one says so, in `message`.
export const refuse_api_key = (
  env: Record<string, string | undefined>,
  message: string
) => {
  if (!env.FAABLE_TOKEN && env.FAABLE_API_KEY)
    throw new CliError('apikey_session', message)
}

export const subject = (token: string): string | undefined => {
  try {
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString()
    )
    return typeof claims.sub === 'string' ? claims.sub : undefined
  } catch {
    return undefined
  }
}
