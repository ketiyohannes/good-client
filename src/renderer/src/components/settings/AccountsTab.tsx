import { ChevronDown, ChevronRight, KeyRound, RefreshCw, Server, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { presetForEmail } from '@shared/presets'
import type { Account, ImapAccountInput, OAuthProviderId, OAuthProviderInfo, ProviderKind, Settings as SettingsValues } from '@shared/types'
import { call } from '../../lib/api'
import { shortTime } from '../../lib/format'
import { errorText, useApp } from '../../lib/state'
import { AccountMark, Button, Card, Checkbox, Field, IconButton, Input, Notice } from '../ui'
import { Section } from './parts'

const PROVIDER_LABELS: Record<ProviderKind, string> = { google: 'Google', microsoft: 'Microsoft', imap: 'IMAP', demo: 'Demo data' }

const EMPTY_ACCOUNT: ImapAccountInput = {
  email: '',
  name: '',
  username: '',
  password: '',
  imapHost: '',
  imapPort: 993,
  imapSecure: true,
  smtpHost: '',
  smtpPort: 465,
  smtpSecure: true
}

/** The manual path for servers without OAuth sign-in: an address, a password, and server settings. */
function ImapForm({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState<ImapAccountInput>(EMPTY_ACCOUNT)
  const [hint, setHint] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<ImapAccountInput>): void => setForm((current) => ({ ...current, ...patch }))

  const applyPreset = (): void => {
    if (!form.email.includes('@')) return
    const preset = presetForEmail(form.email)
    set({ ...preset.settings, username: form.username || form.email })
    setHint(preset.passwordHint)
    if (!preset.known) setAdvanced(true)
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await call('accounts.addImap', form)
      onDone()
    } catch (failure) {
      setError(errorText(failure))
      setAdvanced(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="mt-3">
      <form onSubmit={(event) => void submit(event)}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Email address">
            <Input required type="email" value={form.email} onChange={(event) => set({ email: event.target.value })} onBlur={applyPreset} autoFocus />
          </Field>
          <Field label="Your name">
            <Input value={form.name} onChange={(event) => set({ name: event.target.value })} placeholder="Shown to recipients" />
          </Field>
          <Field label="Password or app password" hint={hint || 'Stored encrypted in the system keychain. Never leaves this computer.'} className="col-span-2">
            <Input required type="password" value={form.password} onChange={(event) => set({ password: event.target.value })} />
          </Field>
        </div>

        <Button variant="ghost" size="sm" icon={advanced ? ChevronDown : ChevronRight} onClick={() => setAdvanced((value) => !value)} className="-ml-1 mt-3">
          Server settings
        </Button>
        {advanced && (
          <div className="mt-2 grid grid-cols-[1fr_84px_auto] items-end gap-x-3 gap-y-3">
            <Field label="Username" className="col-span-3">
              <Input value={form.username} onChange={(event) => set({ username: event.target.value })} spellCheck={false} />
            </Field>
            {(
              [
                ['IMAP server', 'imapHost', 'imapPort', 'imapSecure'],
                ['SMTP server', 'smtpHost', 'smtpPort', 'smtpSecure']
              ] as const
            ).map(([label, host, port, secure]) => (
              <div key={host} className="contents">
                <Field label={label}>
                  <Input required value={form[host]} onChange={(event) => set({ [host]: event.target.value })} spellCheck={false} />
                </Field>
                <Field label="Port">
                  <Input required type="number" value={form[port]} onChange={(event) => set({ [port]: Number(event.target.value) })} />
                </Field>
                <Checkbox checked={form[secure]} onChange={(value) => set({ [secure]: value })} className="h-8">
                  TLS
                </Checkbox>
              </div>
            ))}
          </div>
        )}

        {error && <Notice className="mt-3">{error}</Notice>}
        <div className="mt-4 flex gap-2">
          <Button type="submit" variant="primary" busy={busy}>
            {busy ? 'Checking the servers…' : 'Connect'}
          </Button>
          <Button onClick={onDone}>Cancel</Button>
        </div>
      </form>
    </Card>
  )
}

/** Where the user registers the OAuth apps that sign-in runs through. */
function OAuthClients({ onSaved }: { onSaved: () => void }) {
  const settings = useApp((state) => state.settings)
  const update = useApp((state) => state.updateSettings)
  const [form, setForm] = useState({ googleClientId: settings.googleClientId, googleClientSecret: settings.googleClientSecret, microsoftClientId: settings.microsoftClientId })
  const save = (patch: Partial<SettingsValues>): void => void update(patch).then(onSaved)
  const bind = (key: keyof typeof form) => ({
    value: form[key],
    spellCheck: false,
    className: 'font-mono text-sm',
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setForm((current) => ({ ...current, [key]: event.target.value })),
    onBlur: () => save({ [key]: form[key].trim() })
  })

  return (
    <Card className="mt-3 space-y-3">
      <p className="text-sm text-muted">
        Sign-in uses an OAuth app that you register once with each provider. The app only identifies Good Client; your password is entered on
        the provider's own page and never reaches this app.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Google client ID" hint="Google Cloud Console → Credentials → OAuth client ID → Desktop app.">
          <Input {...bind('googleClientId')} placeholder="…apps.googleusercontent.com" />
        </Field>
        <Field label="Google client secret" hint="Shown next to the client ID. Not confidential for desktop apps.">
          <Input {...bind('googleClientSecret')} type="password" />
        </Field>
        <Field
          label="Microsoft application (client) ID"
          hint="Entra admin center → App registrations → Mobile and desktop application, redirect URI http://localhost, with the delegated permissions IMAP.AccessAsUser.All and SMTP.Send."
          className="col-span-2"
        >
          <Input {...bind('microsoftClientId')} placeholder="00000000-0000-0000-0000-000000000000" />
        </Field>
      </div>
    </Card>
  )
}

function AccountRow({ account, onReconnect }: { account: Account; onReconnect: (provider: OAuthProviderId) => void }) {
  const syncing = useApp((state) => state.syncing[account.id] ?? false)
  const toast = useApp((state) => state.toast)
  const [confirming, setConfirming] = useState(false)
  const oauth = account.provider === 'google' || account.provider === 'microsoft'
  const status = syncing ? 'Syncing…' : `${PROVIDER_LABELS[account.provider]} · ${account.lastSyncAt ? `synced ${shortTime(account.lastSyncAt)}` : 'not synced yet'}`

  return (
    <div className="flex min-h-[52px] items-center gap-3 border-b border-line/60 py-2">
      <AccountMark color={account.color} />
      <div className="min-w-0 flex-1">
        <div className="selectable truncate">{account.email}</div>
        <div className={`selectable mt-0.5 font-mono text-xs ${account.syncError ? 'text-bad' : 'truncate text-faint'}`}>{account.syncError ?? status}</div>
      </div>
      {confirming ? (
        <>
          <span className="text-sm text-muted">Remove this account and its local mail?</span>
          <Button variant="danger" size="sm" onClick={() => void call('accounts.remove', account.id).catch((error: unknown) => toast(errorText(error), 'error'))}>
            Remove
          </Button>
          <Button size="sm" onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </>
      ) : (
        <>
          {oauth && account.syncError && (
            <Button size="sm" icon={KeyRound} onClick={() => onReconnect(account.provider as OAuthProviderId)}>
              Reconnect
            </Button>
          )}
          <IconButton icon={RefreshCw} label="Sync now" spin={syncing} onClick={() => void call('accounts.sync', account.id)} />
          <IconButton icon={Trash2} label="Remove account" tone="danger" onClick={() => setConfirming(true)} />
        </>
      )}
    </div>
  )
}

export function AccountsTab() {
  const accounts = useApp((state) => state.accounts)
  const toast = useApp((state) => state.toast)
  const [providers, setProviders] = useState<OAuthProviderInfo[]>([])
  const [panel, setPanel] = useState<'imap' | 'clients' | null>(null)
  const [waitingFor, setWaitingFor] = useState<OAuthProviderInfo | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadProviders = useCallback(() => void call('accounts.oauthProviders').then(setProviders), [])
  useEffect(loadProviders, [loadProviders])
  // Leaving the page abandons a sign-in that is still waiting on the browser.
  useEffect(() => () => void call('accounts.cancelOAuth'), [])

  const signIn = (providerId: OAuthProviderId): void => {
    const provider = providers.find((entry) => entry.id === providerId)
    if (!provider || waitingFor) return
    setError(null)
    if (!provider.configured) {
      setPanel('clients')
      setError(`Sign-in with ${provider.label} needs an OAuth client ID first. Add it below, then try again.`)
      return
    }
    setPanel(null)
    setWaitingFor(provider)
    call('accounts.addOAuth', providerId)
      .then((account) => toast(`${account.email} is connected.`))
      .catch((failure: unknown) => {
        const text = errorText(failure)
        if (!/cancelled/i.test(text)) setError(text)
      })
      .finally(() => setWaitingFor(null))
  }

  return (
    <div>
      {accounts.map((account) => (
        <AccountRow key={account.id} account={account} onReconnect={signIn} />
      ))}
      {accounts.length === 0 && <p className="border-b border-line/60 py-4 text-faint">No accounts yet. Sign in below to bring your mail in.</p>}

      <Section title="Add an account">
        {waitingFor ? (
          <Card className="flex items-center gap-3">
            <span className="pulse-dot size-2 shrink-0 rounded-full bg-accent" />
            <div className="min-w-0 flex-1">
              <div>Finish signing in to {waitingFor.label} in your browser.</div>
              <div className="mt-0.5 text-sm text-faint">This page updates as soon as you approve access. Nothing is stored until then.</div>
            </div>
            <Button onClick={() => void call('accounts.cancelOAuth')}>Cancel</Button>
          </Card>
        ) : (
          <div className="flex flex-wrap gap-2">
            {providers.map((provider) => (
              <Button key={provider.id} variant="primary" icon={KeyRound} onClick={() => signIn(provider.id)}>
                Sign in with {provider.label}
              </Button>
            ))}
            <Button icon={Server} onClick={() => setPanel(panel === 'imap' ? null : 'imap')} aria-expanded={panel === 'imap'}>
              Other mail server
            </Button>
            <Button onClick={() => void call('accounts.addDemo').catch((failure: unknown) => toast(errorText(failure), 'error'))}>Demo account</Button>
          </div>
        )}
        {error && <Notice className="mt-3">{error}</Notice>}
        {panel === 'imap' && !waitingFor && <ImapForm onDone={() => setPanel(null)} />}
        <p className="mt-4 text-sm text-faint">
          Google and Microsoft accounts sign in through the provider's own page; Good Client receives a revocable token, never your password.
          Other servers connect over IMAP and SMTP with a password or app password.
        </p>
      </Section>

      <Section
        title="OAuth clients"
        actions={
          <Button variant="ghost" size="sm" icon={panel === 'clients' ? ChevronDown : ChevronRight} onClick={() => setPanel(panel === 'clients' ? null : 'clients')} aria-expanded={panel === 'clients'}>
            {providers.filter((provider) => provider.configured).length} of {providers.length} configured
          </Button>
        }
      >
        {panel === 'clients' && <OAuthClients onSaved={loadProviders} />}
      </Section>
    </div>
  )
}
