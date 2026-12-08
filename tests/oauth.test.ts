import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { authorize, OAUTH_PROVIDERS, TokenSource, type OAuthProviderSpec } from '../src/main/auth/oauth'
import { openDatabase } from '../src/main/db/database'
import { Store } from '../src/main/db/store'
import { FilterService } from '../src/main/filters/service'
import { MailService } from '../src/main/mail/service'

/** A minimal authorization server: issues codes, checks PKCE, and rotates refresh tokens. */
const challenges = new Map<string, string>()
const tokenRequests: URLSearchParams[] = []
let refreshCount = 0
let revoked = false
let server: Server
let spec: OAuthProviderSpec

const idToken = (claims: object): string => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`

beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://127.0.0.1')
    if (url.pathname === '/authorize') {
      const code = `code-${challenges.size + 1}`
      challenges.set(code, url.searchParams.get('code_challenge')!)
      const redirect = new URL(url.searchParams.get('redirect_uri')!)
      redirect.searchParams.set('code', code)
      redirect.searchParams.set('state', url.searchParams.get('state')!)
      response.writeHead(302, { location: redirect.toString() }).end()
      return
    }
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => {
      const params = new URLSearchParams(body)
      tokenRequests.push(params)
      const reply = (status: number, payload: object): void => void response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(payload))
      if (params.get('grant_type') === 'authorization_code') {
        const expected = challenges.get(params.get('code') ?? '')
        const actual = createHash('sha256').update(params.get('code_verifier') ?? '').digest('base64url')
        if (expected !== actual) return reply(400, { error: 'invalid_grant', error_description: 'PKCE verification failed' })
        return reply(200, { access_token: 'access-0', refresh_token: 'refresh-0', expires_in: 3600, id_token: idToken({ email: 'Dev@Example.com', name: 'Dev' }) })
      }
      if (revoked) return reply(400, { error: 'invalid_grant' })
      refreshCount += 1
      return reply(200, { access_token: `access-${refreshCount}`, refresh_token: `refresh-${refreshCount}`, expires_in: 3600 })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  spec = { ...OAUTH_PROVIDERS.google, authorizeUrl: `${base}/authorize`, tokenUrl: `${base}/token` }
})

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

/** Stands in for the browser: follows the sign-in redirect back to the app's loopback listener. */
const browser = (url: string): void => void fetch(url)

describe('oauth', () => {
  it('completes the authorization-code flow with PKCE over a loopback redirect', async () => {
    let opened = ''
    const result = await authorize(spec, { clientId: 'client-1', clientSecret: 'shh' }, { openBrowser: (url) => ((opened = url), browser(url)) })
    expect(result.identity).toEqual({ email: 'dev@example.com', name: 'Dev' })
    expect(result.tokens).toMatchObject({ accessToken: 'access-0', refreshToken: 'refresh-0' })

    const request = new URL(opened).searchParams
    expect(request.get('client_id')).toBe('client-1')
    expect(request.get('code_challenge_method')).toBe('S256')
    expect(request.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(request.get('scope')).toContain('https://mail.google.com/')
    expect(tokenRequests.at(-1)!.get('client_secret')).toBe('shh')
  })

  it('reports a denied sign-in, a cancelled one, and one that times out', async () => {
    const deny = (url: string): void => {
      const request = new URL(url).searchParams
      void fetch(`${request.get('redirect_uri')}/?error=access_denied&state=${request.get('state')}`)
    }
    await expect(authorize(spec, { clientId: 'c' }, { openBrowser: deny })).rejects.toThrow('cancelled')

    const controller = new AbortController()
    const pending = authorize(spec, { clientId: 'c' }, { openBrowser: () => controller.abort(), signal: controller.signal })
    await expect(pending).rejects.toThrow('cancelled')

    await expect(authorize(spec, { clientId: 'c' }, { openBrowser: () => undefined, timeoutMs: 20 })).rejects.toThrow('timed out')
  })

  it('ignores a redirect that carries the wrong state', async () => {
    const forge = (url: string): void => {
      const request = new URL(url).searchParams
      void fetch(`${request.get('redirect_uri')}/?code=stolen&state=wrong`).then((response) => expect(response.status).toBe(404))
    }
    await expect(authorize(spec, { clientId: 'c' }, { openBrowser: forge, timeoutMs: 150 })).rejects.toThrow('timed out')
  })

  it('refreshes an expired token once for concurrent callers and reports the rotated refresh token', async () => {
    const rotated: string[] = []
    const before = refreshCount
    const source = new TokenSource(spec, () => ({ clientId: 'c' }), 'refresh-0', (token) => rotated.push(token), { accessToken: 'stale', refreshToken: null, expiresAt: Date.now() + 1000 })
    const [first, second] = await Promise.all([source.get(), source.get()])
    expect(first).toBe(second)
    expect(refreshCount).toBe(before + 1)
    expect(rotated).toEqual([`refresh-${refreshCount}`])
    expect(await source.get()).toBe(first)
    expect(refreshCount).toBe(before + 1)

    revoked = true
    source.invalidate()
    await expect(source.get()).rejects.toThrow('Reconnect')
    revoked = false
  })

  it('needs a client ID, stores the refresh token encrypted, and renews an account that signs in again', async () => {
    const store = new Store(openDatabase(':memory:'))
    const filters = new FilterService(store, () => undefined)
    const encrypted: string[] = []
    const mail = new MailService(
      store,
      filters,
      { encrypt: (plain) => (encrypted.push(plain), Buffer.from(`enc:${plain}`)), decrypt: (cipher) => Buffer.from(cipher).toString().slice(4) },
      { emit: () => undefined, notify: () => undefined, saveFile: async () => null, openBrowser: browser },
      { ...OAUTH_PROVIDERS, google: spec }
    )
    // Sync would try to reach the real mail servers; this test covers sign-in only.
    mail.syncAccount = async () => undefined

    expect(mail.oauthProviders().map((provider) => provider.configured)).toEqual([false, false])
    await expect(mail.addOAuth('google')).rejects.toThrow('client ID')

    store.setSettings({ googleClientId: 'client-1', googleClientSecret: 'shh' })
    expect(mail.oauthProviders()[0]).toMatchObject({ id: 'google', configured: true })
    const account = await mail.addOAuth('google')
    expect(account).toMatchObject({ email: 'dev@example.com', name: 'Dev', provider: 'google' })
    expect(account).not.toHaveProperty('secret')
    expect(encrypted).toEqual(['refresh-0'])
    expect(Buffer.from(store.getAccount(account.id)!.secret!).toString()).toBe('enc:refresh-0')

    const again = await mail.addOAuth('google')
    expect(again.id).toBe(account.id)
    expect(store.listAccounts()).toHaveLength(1)
    await mail.stop()
  })
})
