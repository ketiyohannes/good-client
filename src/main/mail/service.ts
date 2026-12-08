import { randomUUID } from 'node:crypto'
import { marked } from 'marked'
import type {
  Account,
  AppEvents,
  Draft,
  DraftPatch,
  FeedbackCategory,
  FeedbackInput,
  FeedbackResult,
  ImapAccountInput,
  Message,
  OAuthProviderId,
  OAuthProviderInfo,
  ReplyMode,
  ThreadAction,
  ViewQuery
} from '@shared/types'
import { INBOX_ID } from '@shared/types'
import { authorize, OAUTH_PROVIDERS, TokenSource, type OAuthClient, type OAuthProviderSpec, type OAuthTokens } from '../auth/oauth'
import type { AutomationEngine } from '../automation/engine'
import type { MessageLocation, Store, StoredAccount } from '../db/store'
import type { FilterService } from '../filters/service'
import { DemoProvider } from './demo-provider'
import { ImapProvider, type ImapConfig, type ImapCredentials } from './imap-provider'
import { makeSnippet, toNewMessage } from './ingest'
import type { IncomingMessage, MailProvider, OutgoingAttachment, SyncContext } from './provider'

export const FEEDBACK_RECIPIENT = 'ketiyohannes@gmail.com'
const FEEDBACK_REPO_ISSUES = 'https://github.com/ketiyohannes/good-client/issues/new'
const MAX_FEEDBACK_IMAGES = 5
const MAX_FEEDBACK_IMAGE_BYTES = 10 * 1024 * 1024
const CATEGORY_LABEL: Record<FeedbackCategory, string> = {
  bug: 'Bug',
  feature: 'Feature',
  general: 'Feedback'
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export interface Secrets {
  encrypt(plain: string): Uint8Array
  decrypt(cipher: Uint8Array): string
}

export interface MailServiceHost {
  emit<K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void
  notify(title: string, body: string): void
  /** Asks the user where to save a file. Resolves to the chosen path, or null when cancelled. */
  saveFile(filename: string, content: Buffer): Promise<string | null>
  /** Opens a URL in the user's default browser. */
  openBrowser(url: string): void | Promise<void>
}

const OAUTH_CLIENT_ENV: Record<OAuthProviderId, { id: string; secret: string }> = {
  google: { id: 'GOOD_CLIENT_GOOGLE_CLIENT_ID', secret: 'GOOD_CLIENT_GOOGLE_CLIENT_SECRET' },
  microsoft: { id: 'GOOD_CLIENT_MICROSOFT_CLIENT_ID', secret: 'GOOD_CLIENT_MICROSOFT_CLIENT_SECRET' }
}

function isOAuthProvider(provider: string): provider is OAuthProviderId {
  return provider in OAUTH_PROVIDERS
}

const POLL_INTERVAL_MS = 120_000
const SCHEDULER_INTERVAL_MS = 1_000
const ACTIVITY_DEBOUNCE_MS = 1_500

function toPublicAccount(account: StoredAccount): Account {
  const { config: _config, secret: _secret, ...rest } = account
  return rest
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function withPrefix(subject: string, prefix: 'Re' | 'Fwd'): string {
  return new RegExp(`^${prefix}:`, 'i').test(subject) ? subject : `${prefix}: ${subject}`
}

function quote(message: Message): string {
  const when = new Date(message.date).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
  const who = message.from.name || message.from.address
  const quoted = message.bodyText.trimEnd().split('\n').map((line) => `> ${line}`).join('\n')
  return `On ${when}, ${who} wrote:\n\n${quoted}`
}

/** Owns accounts, providers, sync, thread actions, and sending. */
export class MailService {
  private readonly providers = new Map<string, MailProvider>()
  private readonly syncing = new Map<string, Promise<void>>()
  private readonly activityTimers = new Map<string, NodeJS.Timeout>()
  private timers: NodeJS.Timeout[] = []
  private automation: AutomationEngine | null = null
  private signIn: AbortController | null = null

  constructor(
    private readonly store: Store,
    private readonly filters: FilterService,
    private readonly secrets: Secrets,
    private readonly host: MailServiceHost,
    /** Overridable so tests can point the sign-in flow at a local authorization server. */
    private readonly oauthSpecs: Record<OAuthProviderId, OAuthProviderSpec> = OAUTH_PROVIDERS
  ) {}

  setAutomation(engine: AutomationEngine): void {
    this.automation = engine
  }

  start(): void {
    void this.syncAll()
    this.timers.push(setInterval(() => void this.syncAll(), POLL_INTERVAL_MS))
    this.timers.push(setInterval(() => void this.sendDueDrafts(), SCHEDULER_INTERVAL_MS))
  }

  async stop(): Promise<void> {
    for (const timer of this.timers) clearInterval(timer)
    this.timers = []
    await Promise.all([...this.providers.values()].map((provider) => provider.close()))
    this.providers.clear()
  }

  // ---- Accounts -----------------------------------------------------------

  listAccounts(): Account[] {
    return this.store.listAccounts().map(toPublicAccount)
  }

  /** The app registration for a provider: the one saved in settings, else the one in the environment. */
  private oauthClient(provider: OAuthProviderId): OAuthClient | null {
    const settings = this.store.getSettings()
    const env = OAUTH_CLIENT_ENV[provider]
    const saved = provider === 'google' ? { id: settings.googleClientId, secret: settings.googleClientSecret } : { id: settings.microsoftClientId, secret: '' }
    const clientId = saved.id.trim() || process.env[env.id]?.trim() || ''
    if (!clientId) return null
    const clientSecret = (saved.id.trim() ? saved.secret.trim() : process.env[env.secret]?.trim()) || undefined
    return { clientId, clientSecret }
  }

  oauthProviders(): OAuthProviderInfo[] {
    return Object.values(this.oauthSpecs).map((spec) => ({ id: spec.id, label: spec.label, configured: this.oauthClient(spec.id) !== null }))
  }

  cancelOAuth(): void {
    this.signIn?.abort()
  }

  /**
   * Signs in through the provider's own page in the browser and connects the account.
   * Signing in to an address that is already registered renews its access instead.
   */
  async addOAuth(providerId: OAuthProviderId): Promise<Account> {
    const spec = this.oauthSpecs[providerId]
    const client = this.oauthClient(providerId)
    if (!client) throw new Error(`Sign-in with ${spec.label} needs an OAuth client ID. Add one under "OAuth clients" below.`)

    this.signIn?.abort()
    const controller = new AbortController()
    this.signIn = controller
    let result: Awaited<ReturnType<typeof authorize>>
    try {
      result = await authorize(spec, client, { openBrowser: this.host.openBrowser, signal: controller.signal })
    } finally {
      if (this.signIn === controller) this.signIn = null
    }
    const { tokens, identity } = result
    const secret = this.secrets.encrypt(tokens.refreshToken!)

    const existing = this.store.listAccounts().find((account) => account.email === identity.email)
    if (existing) {
      if (existing.provider !== providerId) throw new Error(`${identity.email} is already registered with a different sign-in method. Remove it first.`)
      await this.providers.get(existing.id)?.close()
      this.providers.delete(existing.id)
      this.store.setAccountSecret(existing.id, secret)
      this.host.emit('accounts:changed', undefined)
      void this.syncAccount(existing.id)
      return toPublicAccount(this.store.getAccount(existing.id)!)
    }

    const account = this.store.insertAccount({
      email: identity.email,
      name: identity.name || identity.email,
      provider: providerId,
      config: {},
      secret
    })
    // The access token from the sign-in is reused for the first connection.
    this.providers.set(account.id, this.oauthProvider(account, tokens))
    this.host.emit('accounts:changed', undefined)
    void this.syncAccount(account.id)
    return toPublicAccount(account)
  }

  private oauthProvider(account: StoredAccount, initial: OAuthTokens | null = null): MailProvider {
    const providerId = account.provider as OAuthProviderId
    const spec = this.oauthSpecs[providerId]
    if (!account.secret) throw new Error(`No stored sign-in for ${account.email}. Reconnect the account.`)
    const tokens = new TokenSource(
      spec,
      () => this.oauthClient(providerId),
      this.secrets.decrypt(account.secret),
      (refreshToken) => this.store.setAccountSecret(account.id, this.secrets.encrypt(refreshToken)),
      initial
    )
    const config: ImapConfig = {
      email: account.email,
      username: account.email,
      imapHost: spec.imap.host,
      imapPort: spec.imap.port,
      imapSecure: spec.imap.secure,
      smtpHost: spec.smtp.host,
      smtpPort: spec.smtp.port,
      smtpSecure: spec.smtp.secure
    }
    const credentials: ImapCredentials = { type: 'oauth', accessToken: () => tokens.get(), invalidate: () => tokens.invalidate() }
    return new ImapProvider(config, credentials)
  }

  async addImap(input: ImapAccountInput): Promise<Account> {
    const email = input.email.trim().toLowerCase()
    if (this.store.listAccounts().some((account) => account.email === email)) {
      throw new Error(`${email} is already registered.`)
    }
    const config: ImapConfig = {
      email,
      username: input.username.trim() || email,
      imapHost: input.imapHost.trim(),
      imapPort: input.imapPort,
      imapSecure: input.imapSecure,
      smtpHost: input.smtpHost.trim(),
      smtpPort: input.smtpPort,
      smtpSecure: input.smtpSecure
    }
    const provider = new ImapProvider(config, { type: 'password', password: input.password })
    try {
      await provider.verify()
    } catch (error) {
      await provider.close()
      throw error
    }
    const account = this.store.insertAccount({
      email,
      name: input.name.trim() || email,
      provider: 'imap',
      config: { ...config },
      secret: this.secrets.encrypt(input.password)
    })
    this.providers.set(account.id, provider)
    this.host.emit('accounts:changed', undefined)
    void this.syncAccount(account.id)
    return toPublicAccount(account)
  }

  addDemo(): Account {
    const existing = this.store.listAccounts().filter((account) => account.provider === 'demo').length
    const email = existing === 0 ? 'you@acme.example' : `you+${existing + 1}@acme.example`
    const account = this.store.insertAccount({ email, name: 'Demo account', provider: 'demo', config: {}, secret: null })
    this.host.emit('accounts:changed', undefined)
    void this.syncAccount(account.id)
    return toPublicAccount(account)
  }

  async removeAccount(accountId: string): Promise<void> {
    await this.providers.get(accountId)?.close()
    this.providers.delete(accountId)
    this.store.removeAccount(accountId)
    this.host.emit('accounts:changed', undefined)
    this.host.emit('mail:changed', undefined)
    this.host.emit('drafts:changed', undefined)
  }

  private providerFor(accountId: string): MailProvider {
    const existing = this.providers.get(accountId)
    if (existing) return existing
    const account = this.store.getAccount(accountId)
    if (!account) throw new Error('This account no longer exists.')
    let provider: MailProvider
    if (account.provider === 'demo') {
      provider = new DemoProvider(account.email)
    } else if (isOAuthProvider(account.provider)) {
      provider = this.oauthProvider(account)
    } else {
      if (!account.secret) throw new Error(`No stored password for ${account.email}.`)
      provider = new ImapProvider(account.config as unknown as ImapConfig, { type: 'password', password: this.secrets.decrypt(account.secret) })
    }
    this.providers.set(accountId, provider)
    return provider
  }

  // ---- Sync ---------------------------------------------------------------

  async syncAll(): Promise<void> {
    await Promise.all(this.store.listAccounts().map((account) => this.syncAccount(account.id)))
  }

  /** Syncs one account. Concurrent calls for the same account share one run. */
  syncAccount(accountId: string): Promise<void> {
    const running = this.syncing.get(accountId)
    if (running) return running
    const run = this.runSync(accountId).finally(() => this.syncing.delete(accountId))
    this.syncing.set(accountId, run)
    return run
  }

  private async runSync(accountId: string): Promise<void> {
    this.host.emit('sync:status', { accountId, syncing: true, error: null })
    let failure: string | null = null
    try {
      const provider = this.providerFor(accountId)
      provider.watch(() => this.onServerActivity(accountId))
      await provider.sync(this.syncContext(accountId))
    } catch (error) {
      failure = errorMessage(error)
    }
    if (this.store.getAccount(accountId)) this.store.setSyncResult(accountId, failure)
    this.host.emit('sync:status', { accountId, syncing: false, error: failure })
    this.host.emit('accounts:changed', undefined)
  }

  private onServerActivity(accountId: string): void {
    clearTimeout(this.activityTimers.get(accountId))
    this.activityTimers.set(
      accountId,
      setTimeout(() => void this.syncAccount(accountId), ACTIVITY_DEBOUNCE_MS)
    )
  }

  private syncContext(accountId: string): SyncContext {
    return {
      getState: (role) => this.store.getFolderState(accountId, role),
      setState: (role, state) => this.store.setFolderState(accountId, role, state),
      resetFolder: (role) => this.store.clearFolder(accountId, role),
      minCachedUid: (role) => this.store.minUid(accountId, role),
      ingest: (messages) => this.ingest(accountId, messages),
      reconcile: (role, serverFlags) => {
        if (this.store.reconcileFolder(accountId, role, serverFlags)) this.host.emit('mail:changed', undefined)
      }
    }
  }

  private ingest(accountId: string, messages: IncomingMessage[]): void {
    const inserted: string[] = []
    const accountEmail = this.store.getAccount(accountId)?.email ?? ''
    const assign = (source: Parameters<FilterService['assign']>[0]): string => this.filters.assign(source, accountEmail)
    this.store.transaction(() => {
      for (const incoming of messages) {
        const id = this.store.insertMessage(toNewMessage(accountId, incoming, assign))
        if (id && incoming.folderRole === 'inbox') inserted.push(id)
      }
    })
    for (const id of inserted) this.automation?.onMessage(id)
    if (messages.length > 0) this.host.emit('mail:changed', undefined)
  }

  // ---- Thread actions -----------------------------------------------------

  async act(threadKeys: string[], action: ThreadAction): Promise<void> {
    const locations = this.store.locateThreads(threadKeys)
    switch (action.type) {
      case 'read':
      case 'unread': {
        const seen = action.type === 'read'
        this.store.updateThreads(threadKeys, { seen })
        this.remote(locations, (provider, items) => provider.setFlags(items, { seen }))
        break
      }
      case 'star':
      case 'unstar': {
        const starred = action.type === 'star'
        this.store.updateThreads(threadKeys, { starred })
        this.remote(locations, (provider, items) => provider.setFlags(items, { starred }))
        break
      }
      case 'archive': {
        this.store.updateThreads(threadKeys, { archived: true, snoozedUntil: null })
        const inbox = locations.filter((location) => location.folderRole === 'inbox' && location.uid !== null)
        this.remote(inbox, async (provider, items) => {
          await provider.archive(items)
          this.store.clearUids(items.map((item) => item.id))
        })
        break
      }
      case 'unarchive':
        // Local only: the server copy stays in its archive folder.
        this.store.updateThreads(threadKeys, { archived: false })
        break
      case 'trash':
        this.store.deleteThreads(threadKeys)
        this.remote(locations, (provider, items) => provider.trash(items))
        break
      case 'snooze':
        this.store.updateThreads(threadKeys, { snoozedUntil: action.until })
        break
      case 'unsnooze':
        this.store.updateThreads(threadKeys, { snoozedUntil: null })
        break
      case 'move':
        if (!this.filters.exists(action.filterId)) throw new Error('That filter no longer exists.')
        this.store.moveThreads(threadKeys, action.filterId)
        if (action.always) this.rememberMove(threadKeys, action.filterId)
        break
    }
    this.host.emit('mail:changed', undefined)
  }

  /** Marks every unread thread in a view (and optional account) as read locally and on the server. */
  async markAllRead(query: ViewQuery): Promise<number> {
    const keys = this.store.listUnreadThreadKeys(query)
    if (keys.length === 0) return 0
    await this.act(keys, { type: 'read' })
    return keys.length
  }

  /** Runs a server-side change per account in the background and reports failures. */
  private remote(
    locations: MessageLocation[],
    work: (provider: MailProvider, items: MessageLocation[]) => Promise<void>
  ): void {
    const byAccount = Map.groupBy(locations, (location) => location.accountId)
    for (const [accountId, items] of byAccount) {
      void (async () => {
        try {
          await work(this.providerFor(accountId), items)
        } catch (error) {
          this.host.emit('toast', { message: `Could not update the mail server: ${errorMessage(error)}`, tone: 'error' })
        }
      })()
    }
  }

  /** Turns a manual correction into a rule so later mail from the same sender is filed the same way. */
  private rememberMove(threadKeys: string[], filterId: string): void {
    const existing = this.store.listRules()
    for (const threadKey of threadKeys) {
      const latest = this.store.getThread(threadKey).findLast((message) => message.folderRole === 'inbox')
      if (!latest) continue
      const sender = latest.from.address.toLowerCase()
      const duplicate = existing.find(
        (rule) => rule.source === 'correction' && rule.conditions[0]?.value === sender
      )
      this.store.saveRule({
        id: duplicate?.id,
        name: `Mail from ${sender}`,
        enabled: true,
        match: 'all',
        conditions: [{ field: 'from', op: 'contains', value: sender }],
        actions: [{ type: 'move', filterId }],
        source: 'correction'
      })
    }
    this.host.emit('rules:changed', undefined)
  }

  async saveAttachment(messageId: string, index: number): Promise<string | null> {
    const location = this.store.locate(messageId)
    if (!location) return null
    const attachment = await this.providerFor(location.accountId).fetchAttachment(location, index)
    if (!attachment) throw new Error('The attachment is no longer available on the mail server.')
    return this.host.saveFile(attachment.filename, attachment.content)
  }

  // ---- Drafts and sending -------------------------------------------------

  createDraft(init: DraftPatch & { accountId?: string; threadKey?: string | null; inReplyToMessageId?: string | null }): Draft {
    const accountId = init.accountId ?? this.store.listAccounts()[0]?.id
    if (!accountId) throw new Error('Add an account before writing mail.')
    const draft = this.store.insertDraft({ ...init, accountId })
    this.host.emit('drafts:changed', undefined)
    return draft
  }

  /** Creates (or returns the existing) draft answering a message. */
  replyTo(messageId: string, mode: ReplyMode): Draft {
    const message = this.store.getMessage(messageId)
    if (!message) throw new Error('That message no longer exists.')
    const account = this.store.getAccount(message.accountId)
    if (!account) throw new Error('The account for this message was removed.')

    if (mode !== 'forward') {
      const existing = this.store.listDrafts().find((draft) => draft.inReplyToMessageId === messageId && draft.status === 'draft')
      if (existing) return existing
    }

    const own = account.email.toLowerCase()
    const notOwn = (address: string): boolean => address.toLowerCase() !== own
    const replyTo = /<([^>]+)>/.exec(this.store.getMessageHeaders(messageId)['reply-to'] ?? '')?.[1]
    const sender = message.folderRole === 'sent' ? message.to.map((entry) => entry.address) : [replyTo ?? message.from.address]

    if (mode === 'forward') {
      return this.createDraft({
        accountId: account.id,
        subject: withPrefix(message.subject, 'Fwd'),
        body: `\n\n---------- Forwarded message ----------\nFrom: ${message.from.name} <${message.from.address}>\nSubject: ${message.subject}\n\n${message.bodyText}`
      })
    }
    const others = mode === 'replyAll' ? message.to.map((entry) => entry.address).filter(notOwn) : []
    const cc = mode === 'replyAll' ? message.cc.map((entry) => entry.address).filter(notOwn) : []
    return this.createDraft({
      accountId: account.id,
      threadKey: message.threadKey,
      inReplyToMessageId: messageId,
      to: [...new Set([...sender, ...others])].join(', '),
      cc: cc.join(', '),
      subject: withPrefix(message.subject, 'Re')
    })
  }

  updateDraft(draftId: string, patch: DraftPatch, source: 'user' | 'ai' = 'user'): Draft {
    const draft = this.store.updateDraft(draftId, patch, source)
    if (!draft) throw new Error('That draft no longer exists.')
    this.host.emit('drafts:changed', undefined)
    return draft
  }

  removeDraft(draftId: string): void {
    this.store.deleteDraft(draftId)
    this.host.emit('drafts:changed', undefined)
  }

  /** Queues a draft. With no explicit time the undo-send delay applies. */
  scheduleSend(draftId: string, at: number | null): Draft {
    const draft = this.store.getDraft(draftId)
    if (!draft) throw new Error('That draft no longer exists.')
    if (!/\S+@\S+/.test(draft.to)) throw new Error('Add at least one recipient.')
    const sendAt = at ?? Date.now() + this.store.getSettings().undoSendSeconds * 1000
    const updated = this.store.setDraftStatus(draftId, 'scheduled', sendAt, null)!
    this.host.emit('drafts:changed', undefined)
    return updated
  }

  cancelSend(draftId: string): Draft {
    const draft = this.store.getDraft(draftId)
    if (!draft) throw new Error('That message was already sent.')
    if (draft.status === 'sending') throw new Error('That message is already being sent.')
    const updated = this.store.setDraftStatus(draftId, 'draft', null, null)!
    this.host.emit('drafts:changed', undefined)
    return updated
  }

  private async sendDueDrafts(): Promise<void> {
    for (const draft of this.store.listDueDrafts(Date.now())) {
      this.store.setDraftStatus(draft.id, 'sending', draft.sendAt, null)
      try {
        await this.deliver(draft)
        this.store.deleteDraft(draft.id)
        this.host.emit('mail:changed', undefined)
      } catch (error) {
        const message = errorMessage(error)
        this.store.setDraftStatus(draft.id, 'failed', null, message)
        this.host.emit('toast', { message: `"${draft.subject || 'Untitled'}" was not sent: ${message}`, tone: 'error' })
      }
      this.host.emit('drafts:changed', undefined)
    }
  }

  private async deliver(draft: Draft): Promise<void> {
    const account = this.store.getAccount(draft.accountId)
    if (!account) throw new Error('The sending account was removed.')
    const original = draft.inReplyToMessageId ? this.store.getMessage(draft.inReplyToMessageId) : null
    const originalId = original ? (this.store.getMessageHeaders(original.id)['message-id'] ?? null) : null
    const root = draft.threadKey?.startsWith('t:') ? draft.threadKey.slice(2) : null

    const signature = this.store.getSettings().signature.trim()
    const parts = [draft.body.trimEnd(), signature ? `--  \n${signature}` : '', original ? quote(original) : '']
    const markdown = parts.filter(Boolean).join('\n\n')
    const messageId = `<${randomUUID()}@${account.email.split('@')[1] ?? 'localhost'}>`

    await this.providerFor(account.id).send({
      messageId,
      from: { name: account.name === account.email ? '' : account.name, address: account.email },
      to: draft.to,
      cc: draft.cc,
      bcc: draft.bcc,
      subject: draft.subject,
      text: markdown,
      html: await marked.parse(markdown, { breaks: true }),
      inReplyTo: originalId,
      references: [...new Set([root, originalId].filter((value): value is string => Boolean(value)))]
    })

    // Stored locally at once so the reply shows in its thread before the next sync.
    const toAddresses = (field: string): { name: string; address: string }[] =>
      field.split(',').map((value) => value.trim()).filter(Boolean).map((address) => ({ name: '', address }))
    this.store.insertMessage({
      accountId: account.id,
      folderRole: 'sent',
      uid: null,
      messageId,
      threadKey: draft.threadKey ?? `t:${messageId}`,
      from: { name: account.name, address: account.email },
      to: toAddresses(draft.to),
      cc: toAddresses(draft.cc),
      subject: draft.subject || '(no subject)',
      snippet: makeSnippet(draft.body),
      date: Date.now(),
      seen: true,
      starred: false,
      bodyText: draft.body,
      bodyHtml: null,
      attachments: [],
      headers: { 'message-id': messageId },
      filterId: INBOX_ID,
      kind: 'person',
      entityKind: null,
      entityRef: null,
      entityUrl: null,
      entityState: null
    })
  }

  /**
   * Sends user feedback (text + optional image attachments) directly to the maintainer's inbox
   * using a connected real mail account, or opens a pre-filled GitHub issue if none is connected.
   */
  async sendFeedback(input: FeedbackInput, appVersion: string): Promise<FeedbackResult> {
    const message = input.message.trim()
    const title = input.title.trim()
    if (!message) throw new Error('Write a short description before sending feedback.')
    if (input.attachments.length > MAX_FEEDBACK_IMAGES) {
      throw new Error(`Attach at most ${MAX_FEEDBACK_IMAGES} images.`)
    }

    const decoded: OutgoingAttachment[] = input.attachments.map((item, index) => {
      if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(item.contentType)) {
        throw new Error(`Unsupported attachment "${item.filename}". Only PNG, JPEG, WebP, and GIF images are allowed.`)
      }
      const content = Buffer.from(item.dataBase64, 'base64')
      if (content.length === 0 || content.length > MAX_FEEDBACK_IMAGE_BYTES) {
        throw new Error(`Image "${item.filename}" exceeds the 10 MB limit.`)
      }
      const safeName = item.filename.replace(/[^\w.-]+/g, '_') || `screenshot-${index + 1}.png`
      return {
        filename: safeName,
        content,
        contentType: item.contentType,
        cid: `feedback-img-${index + 1}@good-client`
      }
    })

    const tag = CATEGORY_LABEL[input.category] ?? 'Feedback'
    const subject = `[Good Client ${tag}] ${title || message.split('\n')[0]!.slice(0, 60)}`
    const diagnostics = input.includeDiagnostics
      ? `Good Client v${appVersion} · ${process.platform} ${process.arch} · Node ${process.versions.node}`
      : null

    const realAccounts = this.store.listAccounts().filter((account) => account.provider !== 'demo')
    const chosen = (input.accountId ? realAccounts.find((account) => account.id === input.accountId) : null) ?? realAccounts[0] ?? null

    if (!chosen) {
      const bodyParts = [
        message,
        diagnostics ? `\n\n---\n${diagnostics}` : '',
        decoded.length > 0 ? `\n\n*(Attach ${decoded.length} screenshot${decoded.length === 1 ? '' : 's'} manually or connect an email account in Good Client to send images directly.)*` : ''
      ]
      const params = new URLSearchParams({
        title: title || `[${tag}] Feedback`,
        body: bodyParts.join('')
      })
      const url = `${FEEDBACK_REPO_ISSUES}?${params.toString()}`
      await this.host.openBrowser(url)
      return { delivered: 'github', recipient: 'ketiyohannes/good-client', url }
    }

    const textParts = [
      `Category: ${tag}`,
      title ? `Title: ${title}` : '',
      '',
      message,
      diagnostics ? `\n---\n${diagnostics}` : '',
      decoded.length > 0 ? `\nAttachments: ${decoded.map((a) => a.filename).join(', ')}` : ''
    ].filter((part, idx) => idx === 2 || part !== '')
    const text = textParts.join('\n')

    const renderedBody = await marked.parse(message, { breaks: true })
    const inlineImagesHtml =
      decoded.length > 0
        ? `<hr style="margin:18px 0;border:none;border-top:1px solid #ddd" /><p style="font-size:12px;color:#666"><strong>Attached screenshots (${decoded.length}):</strong></p>${decoded
            .map(
              (img) =>
                `<div style="margin:10px 0"><div style="font-size:12px;color:#666;margin-bottom:4px">${escapeHtml(img.filename)}</div><img src="cid:${img.cid}" alt="${escapeHtml(img.filename)}" style="max-width:100%;border-radius:6px;border:1px solid #ddd" /></div>`
            )
            .join('')}`
        : ''
    const diagHtml = diagnostics
      ? `<hr style="margin:18px 0;border:none;border-top:1px solid #ddd" /><p style="font-size:12px;color:#666;font-family:monospace">${escapeHtml(diagnostics)}</p>`
      : ''
    const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.55"><p style="font-size:12px;color:#666;text-transform:uppercase;letter-spacing:0.08em">Good Client · ${escapeHtml(tag)}</p>${title ? `<h2 style="margin:4px 0 12px">${escapeHtml(title)}</h2>` : ''}${renderedBody}${inlineImagesHtml}${diagHtml}</div>`

    const messageId = `<${randomUUID()}@${chosen.email.split('@')[1] ?? 'localhost'}>`
    await this.providerFor(chosen.id).send({
      messageId,
      from: { name: chosen.name === chosen.email ? '' : chosen.name, address: chosen.email },
      to: FEEDBACK_RECIPIENT,
      cc: '',
      bcc: '',
      subject,
      text,
      html,
      inReplyTo: null,
      references: [],
      attachments: decoded
    })

    return { delivered: 'email', recipient: FEEDBACK_RECIPIENT }
  }
}
