import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { OAuthProviderId } from '@shared/types'

interface ServerEndpoint {
  host: string
  port: number
  secure: boolean
}

/** Everything provider-specific about signing in and reaching the mail servers. */
export interface OAuthProviderSpec {
  id: OAuthProviderId
  label: string
  authorizeUrl: string
  tokenUrl: string
  scopes: string[]
  /** Extra query parameters for the authorization request. */
  authorizeParams: Record<string, string>
  /** Host name used in the loopback redirect URI. Each provider registers a different form. */
  redirectHost: '127.0.0.1' | 'localhost'
  imap: ServerEndpoint
  smtp: ServerEndpoint
}

export const OAUTH_PROVIDERS: Record<OAuthProviderId, OAuthProviderSpec> = {
  google: {
    id: 'google',
    label: 'Google',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: ['https://mail.google.com/', 'openid', 'email', 'profile'],
    // Without these Google returns a refresh token only on the very first consent.
    authorizeParams: { access_type: 'offline', prompt: 'consent' },
    redirectHost: '127.0.0.1',
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true }
  },
  microsoft: {
    id: 'microsoft',
    label: 'Microsoft',
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopes: [
      'https://outlook.office.com/IMAP.AccessAsUser.All',
      'https://outlook.office.com/SMTP.Send',
      'offline_access',
      'openid',
      'email',
      'profile'
    ],
    authorizeParams: { prompt: 'select_account' },
    redirectHost: 'localhost',
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    smtp: { host: 'smtp.office365.com', port: 587, secure: false }
  }
}

/** The app registration used with a provider. Desktop clients are public: the secret is not confidential. */
export interface OAuthClient {
  clientId: string
  clientSecret?: string
}

export interface OAuthTokens {
  accessToken: string
  /** Absent when the provider keeps the previous refresh token valid. */
  refreshToken: string | null
  expiresAt: number
}

export interface OAuthIdentity {
  email: string
  name: string
}

export interface AuthorizeOptions {
  /** Opens the sign-in page in the user's browser. */
  openBrowser: (url: string) => void | Promise<void>
  signal?: AbortSignal
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 5 * 60_000
/** A token is refreshed this long before it expires, so it cannot lapse mid-request. */
const EXPIRY_MARGIN_MS = 60_000

const base64url = (bytes: Buffer): string => bytes.toString('base64url')

const DONE_PAGE = (title: string, detail: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:15px system-ui;background:#121110;color:#ece8df;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h1 style="font-size:20px;margin:0 0 8px">${title}</h1><p style="color:#9b958a;margin:0">${detail}</p></div>`

interface TokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  id_token?: string
  error?: string
  error_description?: string
}

async function requestTokens(spec: OAuthProviderSpec, client: OAuthClient, params: Record<string, string>): Promise<TokenResponse> {
  const body = new URLSearchParams({ client_id: client.clientId, ...params })
  if (client.clientSecret) body.set('client_secret', client.clientSecret)
  let response: Response
  try {
    response = await fetch(spec.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })
  } catch {
    throw new Error(`Could not reach ${spec.label} to sign in. Check the network connection.`)
  }
  const payload = (await response.json().catch(() => ({}))) as TokenResponse
  if (!response.ok || payload.error || !payload.access_token) {
    throw new OAuthError(payload.error ?? `http_${response.status}`, payload.error_description ?? `${spec.label} rejected the sign-in.`)
  }
  return payload
}

export class OAuthError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
  }

  /** True when the stored grant is gone and the user has to sign in again. */
  get needsSignIn(): boolean {
    return this.code === 'invalid_grant' || this.code === 'interaction_required'
  }
}

function toTokens(payload: TokenResponse): OAuthTokens {
  return {
    accessToken: payload.access_token!,
    refreshToken: payload.refresh_token ?? null,
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000
  }
}

/**
 * Reads the account identity from an ID token. The signature is not checked: the token came
 * straight from the provider's token endpoint over TLS, which OpenID Connect accepts as proof.
 */
function identityFrom(idToken: string | undefined): OAuthIdentity | null {
  const payload = idToken?.split('.')[1]
  if (!payload) return null
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { email?: string; preferred_username?: string; name?: string }
    const email = claims.email ?? claims.preferred_username
    return email?.includes('@') ? { email: email.toLowerCase(), name: claims.name ?? '' } : null
  } catch {
    return null
  }
}

function listen(server: Server, host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
}

/**
 * Runs the OAuth 2.0 authorization-code flow for a desktop app: PKCE, a one-time loopback
 * redirect listener, and the system browser. Resolves with the tokens and the signed-in address.
 */
export async function authorize(
  spec: OAuthProviderSpec,
  client: OAuthClient,
  options: AuthorizeOptions
): Promise<{ tokens: OAuthTokens; identity: OAuthIdentity }> {
  const verifier = base64url(randomBytes(48))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  const state = base64url(randomBytes(24))

  const servers: Server[] = []
  let settle: (result: { code: string } | { error: Error }) => void = () => undefined
  const outcome = new Promise<{ code: string } | { error: Error }>((resolve) => (settle = resolve))

  const handler: Parameters<typeof createServer>[1] = (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    // Browsers also ask for a favicon; only the redirect carries the state.
    if (url.searchParams.get('state') !== state) {
      response.writeHead(404).end()
      return
    }
    const code = url.searchParams.get('code')
    const failure = url.searchParams.get('error')
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (code) {
      response.end(DONE_PAGE('Signed in', 'You can close this tab and return to Good Client.'))
      settle({ code })
    } else {
      response.end(DONE_PAGE('Sign-in was not completed', 'Return to Good Client to try again.'))
      const denied = failure === 'access_denied'
      settle({ error: new Error(denied ? 'Sign-in was cancelled.' : (url.searchParams.get('error_description') ?? `Sign-in failed (${failure ?? 'no code'}).`)) })
    }
  }

  const primary = createServer(handler)
  servers.push(primary)
  await listen(primary, '127.0.0.1', 0)
  const port = (primary.address() as AddressInfo).port
  if (spec.redirectHost === 'localhost') {
    // `localhost` may resolve to IPv6 in the browser, so the same port also listens there.
    const second = createServer(handler)
    await listen(second, '::1', port).then(
      () => servers.push(second),
      () => undefined
    )
  }
  const redirectUri = `http://${spec.redirectHost}:${port}`

  const timer = setTimeout(() => settle({ error: new Error('Sign-in timed out. Try again.') }), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const onAbort = (): void => settle({ error: new Error('Sign-in was cancelled.') })
  options.signal?.addEventListener('abort', onAbort, { once: true })

  try {
    const url = new URL(spec.authorizeUrl)
    url.search = new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: spec.scopes.join(' '),
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...spec.authorizeParams
    }).toString()
    if (options.signal?.aborted) onAbort()
    else await options.openBrowser(url.toString())

    const result = await outcome
    if ('error' in result) throw result.error

    const payload = await requestTokens(spec, client, {
      grant_type: 'authorization_code',
      code: result.code,
      redirect_uri: redirectUri,
      code_verifier: verifier
    })
    const identity = identityFrom(payload.id_token)
    if (!identity) throw new Error(`${spec.label} did not say which address signed in.`)
    if (!payload.refresh_token) throw new Error(`${spec.label} did not grant ongoing access. Remove the app from your account's connected apps and sign in again.`)
    return { tokens: toTokens(payload), identity }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
    for (const server of servers) {
      server.close()
      server.closeAllConnections()
    }
  }
}

export async function refreshTokens(spec: OAuthProviderSpec, client: OAuthClient, refreshToken: string): Promise<OAuthTokens> {
  return toTokens(await requestTokens(spec, client, { grant_type: 'refresh_token', refresh_token: refreshToken }))
}

/**
 * Hands out a valid access token for one account, refreshing it when it is about to expire.
 * Concurrent callers share one refresh. A rotated refresh token is reported through `onRotate`.
 */
export class TokenSource {
  private current: OAuthTokens | null
  private refreshing: Promise<string> | null = null

  constructor(
    private readonly spec: OAuthProviderSpec,
    private readonly client: () => OAuthClient | null,
    private refreshToken: string,
    private readonly onRotate: (refreshToken: string) => void,
    initial: OAuthTokens | null = null
  ) {
    this.current = initial
  }

  get(): Promise<string> {
    if (this.current && this.current.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return Promise.resolve(this.current.accessToken)
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  /** Forgets the cached token, for when a server rejects it before its stated expiry. */
  invalidate(): void {
    this.current = null
  }

  private async refresh(): Promise<string> {
    const client = this.client()
    if (!client) throw new Error(`No ${this.spec.label} OAuth client is configured. Add one under Settings → Accounts.`)
    let tokens: OAuthTokens
    try {
      tokens = await refreshTokens(this.spec, client, this.refreshToken)
    } catch (error) {
      if (error instanceof OAuthError && error.needsSignIn) throw new Error(`Access to this ${this.spec.label} account was revoked or expired. Reconnect it under Settings → Accounts.`)
      throw error
    }
    if (tokens.refreshToken && tokens.refreshToken !== this.refreshToken) {
      this.refreshToken = tokens.refreshToken
      this.onRotate(tokens.refreshToken)
    }
    this.current = tokens
    return tokens.accessToken
  }
}
