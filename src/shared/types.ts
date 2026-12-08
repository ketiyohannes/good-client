/**
 * Domain types shared by the main process, the preload bridge, and the renderer.
 * Nothing in this file may import Node or DOM APIs.
 */

export type SystemView = 'starred' | 'drafts' | 'snoozed' | 'sent' | 'archive'

/** The view that holds every message no filter claimed. */
export const INBOX_ID = 'inbox'

/** `inbox`, a system view, `search`, or the id of a filter. */
export type ViewId = string

export const SYSTEM_VIEWS: readonly { id: SystemView; label: string }[] = [
  { id: 'starred', label: 'Starred' },
  { id: 'drafts', label: 'Drafts' },
  { id: 'snoozed', label: 'Snoozed' },
  { id: 'sent', label: 'Sent' },
  { id: 'archive', label: 'Archive' }
]

/** What a message is, detected from its headers, sender, and subject. Filters can test it. */
export type MessageKind = 'person' | 'pull_request' | 'ci' | 'issue' | 'deploy' | 'security' | 'newsletter' | 'automated'

export const MESSAGE_KINDS: readonly { id: MessageKind; label: string }[] = [
  { id: 'person', label: 'Written by a person' },
  { id: 'pull_request', label: 'Pull request notification' },
  { id: 'ci', label: 'CI / pipeline result' },
  { id: 'issue', label: 'Issue tracker notification' },
  { id: 'deploy', label: 'Deploy or monitoring alert' },
  { id: 'security', label: 'Security notice' },
  { id: 'newsletter', label: 'Newsletter or mailing list' },
  { id: 'automated', label: 'Other automated mail' }
]

export type ConditionField = 'from' | 'to' | 'subject' | 'body' | 'account' | 'kind' | 'entityState' | 'header' | 'attachment' | 'filter'
export type ConditionOperator = 'contains' | 'not_contains' | 'equals' | 'matches'

export interface Condition {
  field: ConditionField
  op: ConditionOperator
  value: string
}

export const FILTER_ICONS = [
  'tag',
  'pull-request',
  'workflow',
  'issue',
  'rocket',
  'shield',
  'newspaper',
  'bell',
  'receipt',
  'plane',
  'calendar',
  'users',
  'briefcase',
  'code',
  'bug',
  'package',
  'message',
  'bookmark',
  'zap',
  'heart'
] as const
export type FilterIcon = (typeof FILTER_ICONS)[number]

/**
 * A sidebar view defined by conditions. Filters are tested in `position` order and the first
 * enabled match claims the message; mail that no filter claims stays in the inbox.
 */
export interface Filter {
  id: string
  name: string
  icon: FilterIcon
  match: 'all' | 'any'
  conditions: Condition[]
  enabled: boolean
  position: number
  /** The shipped profile this filter was installed from, or null for one the user created. */
  profileId: string | null
}

export type FilterInput = Omit<Filter, 'id' | 'position' | 'profileId'> & { id?: string }

export type EntityKind = 'pr' | 'issue' | 'pipeline'

export type EntityState =
  | 'open'
  | 'merged'
  | 'closed'
  | 'approved'
  | 'changes_requested'
  | 'failed'
  | 'passed'
  | 'cancelled'
  | 'running'

export type OAuthProviderId = 'google' | 'microsoft'
export type ProviderKind = OAuthProviderId | 'imap' | 'demo'

export interface OAuthProviderInfo {
  id: OAuthProviderId
  label: string
  /** Whether an OAuth client ID is available, from settings or the environment. */
  configured: boolean
}

export interface Account {
  id: string
  email: string
  name: string
  provider: ProviderKind
  color: string
  lastSyncAt: number | null
  syncError: string | null
}

export interface ImapAccountInput {
  email: string
  name: string
  username: string
  password: string
  imapHost: string
  imapPort: number
  imapSecure: boolean
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
}

export interface Address {
  name: string
  address: string
}

export interface AttachmentMeta {
  filename: string
  contentType: string
  size: number
}

export interface ThreadSummary {
  threadKey: string
  subject: string
  snippet: string
  filterId: string
  participants: string[]
  lastDate: number
  messageCount: number
  unreadCount: number
  starred: boolean
  hasAttachments: boolean
  accountIds: string[]
  entityKind: EntityKind | null
  entityRef: string | null
  entityState: EntityState | null
}

export type FolderRole = 'inbox' | 'sent'

export interface Message {
  id: string
  accountId: string
  threadKey: string
  folderRole: FolderRole
  from: Address
  to: Address[]
  cc: Address[]
  subject: string
  snippet: string
  date: number
  seen: boolean
  starred: boolean
  archived: boolean
  bodyText: string
  bodyHtml: string | null
  attachments: AttachmentMeta[]
  /** The filter that claimed this message, or `inbox`. */
  filterId: string
  kind: MessageKind
  entityKind: EntityKind | null
  entityRef: string | null
  entityUrl: string | null
  entityState: EntityState | null
}

export interface ViewQuery {
  view: ViewId
  /** Restrict to one account. Omitted means every registered account. */
  accountId?: string
  search?: string
  limit?: number
}

/** Unread thread counts keyed by `${accountId | '*'}:${viewId}`. */
export type ViewCounts = Record<string, number>

export type ThreadAction =
  | { type: 'archive' | 'unarchive' | 'read' | 'unread' | 'star' | 'unstar' | 'trash' | 'unsnooze' }
  | { type: 'snooze'; until: number }
  /** `always` also creates a rule so future mail from the sender lands in the same view. */
  | { type: 'move'; filterId: string; always: boolean }

export type DraftStatus = 'draft' | 'scheduled' | 'sending' | 'failed'

export interface Draft {
  id: string
  accountId: string
  threadKey: string | null
  inReplyToMessageId: string | null
  to: string
  cc: string
  bcc: string
  subject: string
  /** Markdown source. Rendered to HTML when the draft is sent. */
  body: string
  status: DraftStatus
  sendAt: number | null
  error: string | null
  createdAt: number
  updatedAt: number
}

export type DraftPatch = Partial<Pick<Draft, 'accountId' | 'to' | 'cc' | 'bcc' | 'subject' | 'body'>>

export interface DraftVersion {
  id: string
  draftId: string
  subject: string
  body: string
  source: 'user' | 'ai'
  createdAt: number
}

export type ReplyMode = 'reply' | 'replyAll' | 'forward'

export type RuleAction =
  /** Files the message under a filter (or `inbox`), overriding the filter conditions. */
  | { type: 'move'; filterId: string }
  | { type: 'archive' }
  | { type: 'mark_read' }
  | { type: 'star' }
  | { type: 'snooze'; hours: number }
  | { type: 'notify' }
  /** Runs the agent with this instruction and stores the result as a draft. Never sends. */
  | { type: 'ai_draft'; instruction: string }

export interface Rule {
  id: string
  name: string
  enabled: boolean
  match: 'all' | 'any'
  conditions: Condition[]
  actions: RuleAction[]
  source: 'user' | 'ai' | 'correction'
  runCount: number
  createdAt: number
}

export type RuleInput = Omit<Rule, 'id' | 'runCount' | 'createdAt'> & { id?: string }

export interface Settings {
  grouping: 'type' | 'account'
  theme: 'dark' | 'light' | 'system'
  loadRemoteImages: boolean
  autoArchiveMergedPrs: boolean
  autoArchiveSupersededCi: boolean
  notifications: boolean
  undoSendSeconds: number
  signature: string
  /** OAuth client registrations used to sign in to mail providers. */
  googleClientId: string
  googleClientSecret: string
  microsoftClientId: string
  /** Preferred AI backend, or `auto` to pick the first available subscription. */
  aiBackend: AgentBackendId | 'auto'
  /** Per-provider selected model ID, keyed by backend id. */
  aiModels: Record<string, string>
}

export const DEFAULT_SETTINGS: Settings = {
  grouping: 'type',
  theme: 'system',
  loadRemoteImages: false,
  autoArchiveMergedPrs: false,
  autoArchiveSupersededCi: false,
  notifications: true,
  undoSendSeconds: 8,
  signature: '',
  googleClientId: '',
  googleClientSecret: '',
  microsoftClientId: '',
  aiBackend: 'auto',
  aiModels: {}
}

export type SubscriptionBackendId = 'antigravity' | 'claude' | 'codex' | 'cursor' | 'opencode'
export type ApiKeyProviderId = 'api_anthropic' | 'api_openai' | 'api_gemini' | 'api_openai_compat'
export type AgentBackendId = SubscriptionBackendId | ApiKeyProviderId

export interface AiModelInfo {
  id: string
  name: string
  description?: string
  group?: string
  isDefault?: boolean
}

export interface AiProviderStatus {
  id: AgentBackendId
  kind: 'subscription' | 'api_key'
  label: string
  available: boolean
  detail: string
  models: AiModelInfo[]
  defaultModel: string | null
  baseUrl?: string
  keyHint?: string
  customModel?: string
}

export interface AiApiKeyInput {
  provider: ApiKeyProviderId
  /** Omit or pass empty string to keep the stored key while updating baseUrl/customModel. */
  apiKey?: string
  baseUrl?: string
  customModel?: string
}

export interface AgentStatus {
  /** The backend in use, or null when no subscription or API key is ready. */
  active: AgentBackendId | null
  /** Active model id, or null when using the backend's default. */
  activeModel: string | null
  /** Human-readable name of the active model. */
  activeModelName: string | null
  /** Human-readable label of the active provider. */
  activeLabel: string | null
  detail: string
  providers: AiProviderStatus[]
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  text: string
}

export type AiTask =
  | { kind: 'draft_reply'; threadKey: string; instruction: string }
  | { kind: 'compose'; instruction: string }
  | { kind: 'rewrite'; text: string; instruction: string }
  | { kind: 'summarize'; threadKey: string }
  | { kind: 'compile_rule'; description: string }
  | { kind: 'chat'; turns: ChatTurn[]; threadKey?: string }
  | { kind: 'triage' }
  | { kind: 'compile_filter'; description: string }

export interface AiRunRequest {
  requestId: string
  task: AiTask
}

export interface SyncStatus {
  accountId: string
  syncing: boolean
  error: string | null
}

export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'up_to_date' | 'error'

export interface UpdateStatus {
  phase: UpdatePhase
  currentVersion: string
  latestVersion: string | null
  releaseNotes: string | null
  releaseUrl: string | null
  assetName: string | null
  /** 0..100 while downloading, null otherwise. */
  progress: number | null
  /** True when in-app automatic replacement and relaunch is supported for this install. */
  canAutoInstall: boolean
  error: string | null
  checkedAt: number | null
}

export type FeedbackCategory = 'bug' | 'feature' | 'general'

export interface FeedbackAttachment {
  filename: string
  contentType: string
  /** Base64-encoded image bytes (without any data: URI prefix). */
  dataBase64: string
  size: number
}

export interface FeedbackInput {
  category: FeedbackCategory
  title: string
  message: string
  accountId?: string
  includeDiagnostics: boolean
  attachments: FeedbackAttachment[]
}

export interface FeedbackResult {
  delivered: 'email' | 'github'
  recipient: string
  url?: string
}

/** Events pushed from the main process to the renderer. */
export interface AppEvents {
  'mail:changed': undefined
  'drafts:changed': undefined
  'accounts:changed': undefined
  'rules:changed': undefined
  'filters:changed': undefined
  'ai:changed': AgentStatus
  'theme:system': { dark: boolean }
  'update:status': UpdateStatus
  'sync:status': SyncStatus
  'ai:delta': { requestId: string; delta: string }
  'ui:openSettings': 'general' | 'accounts' | 'filters' | 'automation' | 'ai' | 'feedback'
  'toast': { message: string; tone: 'info' | 'error' }
}

/** Request/response surface exposed to the renderer. Keys double as IPC channel names. */
export interface ApiMap {
  'accounts.list': () => Account[]
  'accounts.oauthProviders': () => OAuthProviderInfo[]
  /** Opens the provider's sign-in page in the browser and resolves once the account is connected. */
  'accounts.addOAuth': (provider: OAuthProviderId) => Account
  'accounts.cancelOAuth': () => void
  'accounts.addImap': (input: ImapAccountInput) => Account
  'accounts.addDemo': () => Account
  'accounts.remove': (accountId: string) => void
  'accounts.sync': (accountId?: string) => void

  'threads.list': (query: ViewQuery) => ThreadSummary[]
  'threads.get': (threadKey: string, accountId?: string) => Message[]
  'threads.counts': () => ViewCounts
  'threads.act': (threadKeys: string[], action: ThreadAction) => void
  'threads.markAllRead': (query: ViewQuery) => number
  'attachments.save': (messageId: string, index: number) => string | null

  'drafts.list': () => Draft[]
  'drafts.get': (draftId: string) => Draft | null
  'drafts.create': (init: DraftPatch & { accountId?: string }) => Draft
  'drafts.replyTo': (messageId: string, mode: ReplyMode) => Draft
  'drafts.update': (draftId: string, patch: DraftPatch, source?: 'user' | 'ai') => Draft
  'drafts.remove': (draftId: string) => void
  'drafts.versions': (draftId: string) => DraftVersion[]
  /** Schedules the send. A null `at` uses the undo-send delay from settings. */
  'drafts.send': (draftId: string, at: number | null) => Draft
  'drafts.cancelSend': (draftId: string) => Draft

  'filters.list': () => Filter[]
  'filters.save': (filter: FilterInput) => Filter
  'filters.remove': (filterId: string) => void
  /** Sets the evaluation and sidebar order to the given filter ids. */
  'filters.reorder': (filterIds: string[]) => void
  'filters.installProfile': (profileId: string) => void
  'filters.removeProfile': (profileId: string) => void

  'rules.list': () => Rule[]
  'rules.save': (rule: RuleInput) => Rule
  'rules.remove': (ruleId: string) => void
  'rules.runNow': (ruleId: string) => number

  'settings.get': () => Settings
  'settings.set': (patch: Partial<Settings>) => Settings

  'ai.status': (refresh?: boolean) => AgentStatus
  'ai.select': (backend: AgentBackendId | 'auto', model?: string | null) => AgentStatus
  'ai.saveApiKey': (input: AiApiKeyInput) => AgentStatus
  'ai.removeApiKey': (provider: ApiKeyProviderId) => AgentStatus
  'ai.run': (request: AiRunRequest) => string
  'ai.cancel': (requestId: string) => void

  'shell.openExternal': (url: string) => void

  'update.status': () => UpdateStatus
  'update.check': () => UpdateStatus
  'update.download': () => UpdateStatus
  'update.install': () => void

  'feedback.send': (input: FeedbackInput) => FeedbackResult
}

export type ApiChannel = keyof ApiMap
