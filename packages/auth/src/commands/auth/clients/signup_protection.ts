// Bot protection of a client's signups and passwordless codes (auth
// SignupProtection, backlog §543). `off`: only Actions stop a signup;
// `on_risk`: a proof-of-work challenge when the request looks automated;
// `always`: every signup and OTP to a new address solves it, and client
// libraries older than @faable/auth-js 3.4.0 are refused. Clients created
// before the field existed have none, which the server reads as `off`; new
// clients are created `on_risk`.
export const SIGNUP_PROTECTION_MODES = ['off', 'on_risk', 'always'] as const
export type SignupProtection = (typeof SIGNUP_PROTECTION_MODES)[number]

export const SIGNUP_PROTECTION_HELP =
  'Bot protection for signups and email codes: off (Actions only), on_risk (proof-of-work when the request looks automated), always (every signup; auth-js < 3.4.0 is refused)'

export const effective_signup_protection = (
  client: unknown
): SignupProtection =>
  (client as { signup_protection?: SignupProtection | null } | null)
    ?.signup_protection ?? 'off'

export const signup_protection_patch = (
  mode: SignupProtection | undefined
): { signup_protection: SignupProtection } | Record<string, never> =>
  mode ? { signup_protection: mode } : {}

// The «hold to continue» challenge on top of the proof of work (auth §672 F2,
// `signup_manual_challenge`): `high_band` asks the riskiest signups and codes
// to hold a button for 1.5 s. Only asked while signup protection is not
// `off`. Absent = `off`. auth takes it on `POST /client/:id` only, so only
// `clients update` sets it.
export const MANUAL_CHALLENGE_MODES = ['off', 'high_band'] as const
export type ManualChallenge = (typeof MANUAL_CHALLENGE_MODES)[number]

export const MANUAL_CHALLENGE_HELP =
  'Hold-to-continue challenge: off, or high_band (the riskiest signups and email codes also hold a button for 1.5 s; needs --signup-protection on_risk or always)'

export const effective_manual_challenge = (client: unknown): ManualChallenge =>
  (client as { signup_manual_challenge?: ManualChallenge | null } | null)
    ?.signup_manual_challenge ?? 'off'

export const manual_challenge_patch = (
  mode: ManualChallenge | undefined
): { signup_manual_challenge: ManualChallenge } | Record<string, never> =>
  mode ? { signup_manual_challenge: mode } : {}
