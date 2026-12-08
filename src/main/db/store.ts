import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import {
  DEFAULT_SETTINGS,
  INBOX_ID,
  type Account,
  type Address,
  type ApiKeyProviderId,
  type AttachmentMeta,
  type Draft,
  type DraftPatch,
  type DraftVersion,
  type EntityKind,
  type EntityState,
  type Filter,
  type FilterIcon,
  type FolderRole,
  type Message,
  type MessageKind,
  type ProviderKind,
  type Rule,
  type RuleInput,
  type Settings,
  type ThreadSummary,
  type ViewCounts,
  type ViewQuery
} from '@shared/types'

export interface NewMessage {
  accountId: string
  folderRole: FolderRole
  uid: number | null
  messageId: string
  threadKey: string
  from: Address
  to: Address[]
  cc: Address[]
  subject: string
  snippet: string
  date: number
  seen: boolean
  starred: boolean
  bodyText: string
  bodyHtml: string | null
  attachments: AttachmentMeta[]
  headers: Record<string, string>
  filterId: string
  kind: MessageKind
  entityKind: EntityKind | null
  entityRef: string | null
  entityUrl: string | null
  entityState: EntityState | null
}

export interface FolderState {
  path: string
  uidValidity: string
  lastUid: number
}

/** Where a stored message lives on its server, for flag changes and moves. */
export interface MessageLocation {
  id: string
  accountId: string
  folderRole: FolderRole
  uid: number | null
  messageId: string
}

export interface StoredAccount extends Account {
  config: Record<string, unknown>
  secret: Uint8Array | null
}

export interface StoredAiCredential {
  provider: ApiKeyProviderId
  secret: Uint8Array
  keyHint: string
  baseUrl: string
  customModel: string
  updatedAt: number
}

/** The stored columns needed to re-evaluate which filter claims a message. */
export interface AssignableMessage {
  id: string
  accountId: string
  from: Address
  to: Address[]
  cc: Address[]
  subject: string
  bodyText: string
  headers: Record<string, string>
  attachments: AttachmentMeta[]
  kind: MessageKind
  entityState: EntityState | null
  filterId: string
}

type Row = Record<string, unknown>

const ACCOUNT_COLORS = ['#d4f551', '#ff8a5c', '#7cc4ff', '#c7a6ff', '#5fe0b7', '#ffd166']

function toAccount(row: Row): StoredAccount {
  return {
    id: row.id as string,
    email: row.email as string,
    name: row.name as string,
    provider: row.provider as ProviderKind,
    color: row.color as string,
    lastSyncAt: (row.last_sync_at as number | null) ?? null,
    syncError: (row.sync_error as string | null) ?? null,
    config: JSON.parse(row.config as string) as Record<string, unknown>,
    secret: (row.secret as Uint8Array | null) ?? null
  }
}

function toMessage(row: Row): Message {
  return {
    id: row.id as string,
    accountId: row.account_id as string,
    threadKey: row.thread_key as string,
    folderRole: row.folder_role as FolderRole,
    from: { name: row.from_name as string, address: row.from_address as string },
    to: JSON.parse(row.to_json as string) as Address[],
    cc: JSON.parse(row.cc_json as string) as Address[],
    subject: row.subject as string,
    snippet: row.snippet as string,
    date: row.date as number,
    seen: row.seen === 1,
    starred: row.starred === 1,
    archived: row.archived === 1,
    bodyText: row.body_text as string,
    bodyHtml: (row.body_html as string | null) ?? null,
    attachments: JSON.parse(row.attachments_json as string) as AttachmentMeta[],
    filterId: row.filter_id as string,
    kind: row.kind as MessageKind,
    entityKind: (row.entity_kind as EntityKind | null) ?? null,
    entityRef: (row.entity_ref as string | null) ?? null,
    entityUrl: (row.entity_url as string | null) ?? null,
    entityState: (row.entity_state as EntityState | null) ?? null
  }
}

function toDraft(row: Row): Draft {
  return {
    id: row.id as string,
    accountId: row.account_id as string,
    threadKey: (row.thread_key as string | null) ?? null,
    inReplyToMessageId: (row.in_reply_to_message_id as string | null) ?? null,
    to: row.to_field as string,
    cc: row.cc_field as string,
    bcc: row.bcc_field as string,
    subject: row.subject as string,
    body: row.body as string,
    status: row.status as Draft['status'],
    sendAt: (row.send_at as number | null) ?? null,
    error: (row.error as string | null) ?? null,
    createdAt: row.created_at as number,
    updatedAt: row.updated_at as number
  }
}

function toFilter(row: Row): Filter {
  return {
    id: row.id as string,
    name: row.name as string,
    icon: row.icon as FilterIcon,
    match: row.match as Filter['match'],
    conditions: JSON.parse(row.conditions as string) as Filter['conditions'],
    enabled: row.enabled === 1,
    position: row.position as number,
    profileId: (row.profile_id as string | null) ?? null
  }
}

/** Rules saved before filters existed used `category` conditions and `set_category` actions. */
function upgradeRuleParts(conditions: unknown[], actions: unknown[]): Pick<Rule, 'conditions' | 'actions'> {
  return {
    conditions: (conditions as Rule['conditions']).map((condition) =>
      (condition.field as string) === 'category' ? { ...condition, field: 'filter' as const } : condition
    ),
    actions: (actions as (Rule['actions'][number] | { type: 'set_category'; category: string })[]).map((action) =>
      action.type === 'set_category' ? { type: 'move' as const, filterId: action.category } : action
    )
  }
}

function toRule(row: Row): Rule {
  return {
    id: row.id as string,
    name: row.name as string,
    enabled: row.enabled === 1,
    match: row.match as Rule['match'],
    ...upgradeRuleParts(JSON.parse(row.conditions as string) as unknown[], JSON.parse(row.actions as string) as unknown[]),
    source: row.source as Rule['source'],
    runCount: row.run_count as number,
    createdAt: row.created_at as number
  }
}

/** Turns free text into an FTS5 query that prefix-matches every term. */
function toFtsQuery(search: string): string {
  const terms = search.match(/[\p{L}\p{N}_@.-]+/gu) ?? []
  return terms.map((term) => `"${term.replaceAll('"', '')}"*`).join(' ')
}

interface ParsedSearch {
  from: string[]
  to: string[]
  subject: string[]
  account: string[]
  inViews: string[]
  hasAttachment: boolean
  isUnread: boolean
  isRead: boolean
  isStarred: boolean
  isArchived: boolean
  freeTerms: string[]
}

/** Parses power-user search operators (`from:`, `to:`, `subject:`, `account:`, `in:`, `has:attachment`, `is:unread|starred|archived`) plus free text. */
function parseSearchQuery(raw: string): ParsedSearch {
  const result: ParsedSearch = {
    from: [],
    to: [],
    subject: [],
    account: [],
    inViews: [],
    hasAttachment: false,
    isUnread: false,
    isRead: false,
    isStarred: false,
    isArchived: false,
    freeTerms: []
  }
  const tokens = raw.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []
  for (const token of tokens) {
    const colon = token.indexOf(':')
    if (colon > 0) {
      const key = token.slice(0, colon).toLowerCase()
      const value = token.slice(colon + 1).replace(/^"(.*)"$/, '$1').trim()
      if (!value) continue
      if (key === 'from') {
        result.from.push(value.toLowerCase())
        continue
      }
      if (key === 'to' || key === 'cc') {
        result.to.push(value.toLowerCase())
        continue
      }
      if (key === 'subject') {
        result.subject.push(value.toLowerCase())
        continue
      }
      if (key === 'account') {
        result.account.push(value.toLowerCase())
        continue
      }
      if (key === 'in' || key === 'view') {
        result.inViews.push(value.toLowerCase())
        continue
      }
      if (key === 'has' && /^attachments?$/i.test(value)) {
        result.hasAttachment = true
        continue
      }
      if (key === 'is') {
        const flag = value.toLowerCase()
        if (flag === 'unread') {
          result.isUnread = true
          continue
        }
        if (flag === 'read') {
          result.isRead = true
          continue
        }
        if (flag === 'starred' || flag === 'star') {
          result.isStarred = true
          continue
        }
        if (flag === 'archived' || flag === 'archive') {
          result.isArchived = true
          continue
        }
      }
    }
    const clean = token.replace(/^"(.*)"$/, '$1').trim()
    if (clean) result.freeTerms.push(clean)
  }
  return result
}

const VISIBLE_IN_INBOX = `m.folder_role = 'inbox' AND m.archived = 0 AND (m.snoozed_until IS NULL OR m.snoozed_until <= ?)`

/** Minimum gap between automatic draft history snapshots. */
const VERSION_INTERVAL_MS = 60_000

/** All persistence. Synchronous, single connection, no business rules. */
export class Store {
  private readonly ftsEnabled: boolean

  constructor(private readonly db: DatabaseSync) {
    this.ftsEnabled = this.one("SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts'") !== undefined
  }

  private all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...params) as Row[]
  }

  private one(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined
  }

  private run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.db.prepare(sql).run(...params).changes)
  }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // ---- Accounts -----------------------------------------------------------

  listAccounts(): StoredAccount[] {
    return this.all('SELECT * FROM accounts ORDER BY created_at').map(toAccount)
  }

  getAccount(accountId: string): StoredAccount | null {
    const row = this.one('SELECT * FROM accounts WHERE id = ?', accountId)
    return row ? toAccount(row) : null
  }

  insertAccount(input: {
    email: string
    name: string
    provider: ProviderKind
    config: Record<string, unknown>
    secret: Uint8Array | null
  }): StoredAccount {
    const id = randomUUID()
    const count = (this.one('SELECT COUNT(*) AS n FROM accounts')?.n as number) ?? 0
    const color = ACCOUNT_COLORS[count % ACCOUNT_COLORS.length]!
    this.run(
      'INSERT INTO accounts (id, email, name, provider, color, config, secret, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      input.email,
      input.name,
      input.provider,
      color,
      JSON.stringify(input.config),
      input.secret,
      Date.now()
    )
    return this.getAccount(id)!
  }

  removeAccount(accountId: string): void {
    this.transaction(() => {
      if (this.ftsEnabled) {
        this.run('DELETE FROM messages_fts WHERE id IN (SELECT id FROM messages WHERE account_id = ?)', accountId)
      }
      this.run('DELETE FROM accounts WHERE id = ?', accountId)
    })
  }

  setAccountSecret(accountId: string, secret: Uint8Array): void {
    this.run('UPDATE accounts SET secret = ?, sync_error = NULL WHERE id = ?', secret, accountId)
  }

  setSyncResult(accountId: string, error: string | null): void {
    if (error === null) {
      this.run('UPDATE accounts SET last_sync_at = ?, sync_error = NULL WHERE id = ?', Date.now(), accountId)
    } else {
      this.run('UPDATE accounts SET sync_error = ? WHERE id = ?', error, accountId)
    }
  }

  getFolderState(accountId: string, role: FolderRole): FolderState | null {
    const row = this.one('SELECT * FROM folder_state WHERE account_id = ? AND folder_role = ?', accountId, role)
    if (!row) return null
    return { path: row.path as string, uidValidity: row.uid_validity as string, lastUid: row.last_uid as number }
  }

  setFolderState(accountId: string, role: FolderRole, state: FolderState): void {
    this.run(
      `INSERT INTO folder_state (account_id, folder_role, path, uid_validity, last_uid) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (account_id, folder_role) DO UPDATE SET path = excluded.path, uid_validity = excluded.uid_validity, last_uid = excluded.last_uid`,
      accountId,
      role,
      state.path,
      state.uidValidity,
      state.lastUid
    )
  }

  /** Drops every cached message of a folder. Used when the server reports a new UID validity. */
  clearFolder(accountId: string, role: FolderRole): void {
    this.transaction(() => {
      if (this.ftsEnabled) {
        this.run(
          'DELETE FROM messages_fts WHERE id IN (SELECT id FROM messages WHERE account_id = ? AND folder_role = ?)',
          accountId,
          role
        )
      }
      this.run('DELETE FROM messages WHERE account_id = ? AND folder_role = ?', accountId, role)
      this.run('DELETE FROM folder_state WHERE account_id = ? AND folder_role = ?', accountId, role)
    })
  }

  // ---- Messages -----------------------------------------------------------

  /** Returns the new row id, or null when the message was already stored. */
  insertMessage(message: NewMessage): string | null {
    const id = randomUUID()
    const inserted = this.run(
      `INSERT OR IGNORE INTO messages (
         id, account_id, folder_role, uid, message_id, thread_key, from_name, from_address, to_json, cc_json,
         subject, snippet, date, seen, starred, body_text, body_html, attachments_json, headers_json,
         filter_id, kind, entity_kind, entity_ref, entity_url, entity_state
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      message.accountId,
      message.folderRole,
      message.uid,
      message.messageId,
      message.threadKey,
      message.from.name,
      message.from.address,
      JSON.stringify(message.to),
      JSON.stringify(message.cc),
      message.subject,
      message.snippet,
      message.date,
      message.seen ? 1 : 0,
      message.starred ? 1 : 0,
      message.bodyText,
      message.bodyHtml,
      JSON.stringify(message.attachments),
      JSON.stringify(message.headers),
      message.filterId,
      message.kind,
      message.entityKind,
      message.entityRef,
      message.entityUrl,
      message.entityState
    )
    if (inserted === 0) {
      // Seen again after a move back into the folder: refresh its server position.
      this.run(
        'UPDATE messages SET uid = ?, archived = 0 WHERE account_id = ? AND folder_role = ? AND message_id = ? AND uid IS NULL',
        message.uid,
        message.accountId,
        message.folderRole,
        message.messageId
      )
      return null
    }
    if (this.ftsEnabled) {
      this.run(
        'INSERT INTO messages_fts (id, subject, sender, body) VALUES (?, ?, ?, ?)',
        id,
        message.subject,
        `${message.from.name} ${message.from.address}`,
        message.bodyText
      )
    }
    return id
  }

  getMessage(messageId: string): Message | null {
    const row = this.one('SELECT * FROM messages WHERE id = ?', messageId)
    return row ? toMessage(row) : null
  }

  getMessageHeaders(messageId: string): Record<string, string> {
    const row = this.one('SELECT headers_json FROM messages WHERE id = ?', messageId)
    return row ? (JSON.parse(row.headers_json as string) as Record<string, string>) : {}
  }

  /**
   * Messages of a thread, oldest first. A notification delivered to several accounts is
   * returned once unless `accountId` limits the thread to one account's copies.
   */
  getThread(threadKey: string, accountId?: string): Message[] {
    if (accountId) {
      return this.all('SELECT * FROM messages WHERE thread_key = ? AND account_id = ? ORDER BY date', threadKey, accountId).map(toMessage)
    }
    // Copies share a Message-ID; MIN(seen) keeps the thread unread while any copy is unread.
    return this.all(
      'SELECT *, MIN(seen) AS seen FROM messages WHERE thread_key = ? GROUP BY folder_role, message_id ORDER BY date',
      threadKey
    ).map(toMessage)
  }

  locate(messageId: string): MessageLocation | null {
    return this.locations('id = ?', messageId)[0] ?? null
  }

  locateThreads(threadKeys: string[]): MessageLocation[] {
    if (threadKeys.length === 0) return []
    const marks = threadKeys.map(() => '?').join(', ')
    return this.locations(`thread_key IN (${marks})`, ...threadKeys)
  }

  private locations(where: string, ...params: SQLInputValue[]): MessageLocation[] {
    return this.all(
      `SELECT id, account_id, folder_role, uid, message_id FROM messages WHERE ${where}`,
      ...params
    ).map((row) => ({
      id: row.id as string,
      accountId: row.account_id as string,
      folderRole: row.folder_role as FolderRole,
      uid: (row.uid as number | null) ?? null,
      messageId: row.message_id as string
    }))
  }

  /** Applies column changes to every message of the given threads. */
  updateThreads(
    threadKeys: string[],
    changes: Partial<{ seen: boolean; starred: boolean; archived: boolean; snoozedUntil: number | null }>
  ): void {
    if (threadKeys.length === 0) return
    const sets: string[] = []
    const params: SQLInputValue[] = []
    if (changes.seen !== undefined) (sets.push('seen = ?'), params.push(changes.seen ? 1 : 0))
    if (changes.starred !== undefined) (sets.push('starred = ?'), params.push(changes.starred ? 1 : 0))
    if (changes.archived !== undefined) (sets.push('archived = ?'), params.push(changes.archived ? 1 : 0))
    if (changes.snoozedUntil !== undefined) (sets.push('snoozed_until = ?'), params.push(changes.snoozedUntil))
    if (sets.length === 0) return
    const marks = threadKeys.map(() => '?').join(', ')
    this.run(`UPDATE messages SET ${sets.join(', ')} WHERE thread_key IN (${marks})`, ...params, ...threadKeys)
  }

  /** Marks archived messages as no longer present in their server folder. */
  clearUids(messageIds: string[]): void {
    for (const id of messageIds) this.run('UPDATE messages SET uid = NULL WHERE id = ?', id)
  }

  deleteThreads(threadKeys: string[]): void {
    if (threadKeys.length === 0) return
    const marks = threadKeys.map(() => '?').join(', ')
    this.transaction(() => {
      if (this.ftsEnabled) {
        this.run(`DELETE FROM messages_fts WHERE id IN (SELECT id FROM messages WHERE thread_key IN (${marks}))`, ...threadKeys)
      }
      this.run(`DELETE FROM messages WHERE thread_key IN (${marks})`, ...threadKeys)
    })
  }

  /** Lowest server UID cached for a folder, or null when nothing is cached. */
  minUid(accountId: string, role: FolderRole): number | null {
    const row = this.one(
      'SELECT MIN(uid) AS uid FROM messages WHERE account_id = ? AND folder_role = ? AND uid IS NOT NULL',
      accountId,
      role
    )
    return (row?.uid as number | null) ?? null
  }

  /**
   * Reconciles cached messages with the server's current flags for one folder.
   * Cached UIDs missing from `serverFlags` were moved or deleted elsewhere and become archived.
   */
  reconcileFolder(
    accountId: string,
    role: FolderRole,
    serverFlags: Map<number, { seen: boolean; starred: boolean }>
  ): boolean {
    const cached = this.all(
      'SELECT id, uid, seen, starred FROM messages WHERE account_id = ? AND folder_role = ? AND uid IS NOT NULL',
      accountId,
      role
    )
    let changed = false
    this.transaction(() => {
      for (const row of cached) {
        const flags = serverFlags.get(row.uid as number)
        if (!flags) {
          this.run('UPDATE messages SET uid = NULL, archived = 1 WHERE id = ?', row.id as string)
          changed = true
        } else if ((row.seen === 1) !== flags.seen || (row.starred === 1) !== flags.starred) {
          this.run('UPDATE messages SET seen = ?, starred = ? WHERE id = ?', flags.seen ? 1 : 0, flags.starred ? 1 : 0, row.id as string)
          changed = true
        }
      }
    })
    return changed
  }

  listThreads(query: ViewQuery, now = Date.now()): ThreadSummary[] {
    const filters: string[] = []
    const params: SQLInputValue[] = []
    let filterId: string | null = null

    switch (query.view) {
      case 'starred':
        filters.push('m.starred = 1')
        break
      case 'snoozed':
        filters.push('m.snoozed_until > ?')
        params.push(now)
        break
      case 'sent':
        filters.push(`m.folder_role = 'sent'`)
        break
      case 'archive':
        filters.push(`m.folder_role = 'inbox' AND m.archived = 1`)
        break
      case 'drafts':
        return []
      case 'search': {
        const parsed = parseSearchQuery(query.search ?? '')
        const hasAny =
          parsed.freeTerms.length > 0 ||
          parsed.from.length > 0 ||
          parsed.to.length > 0 ||
          parsed.subject.length > 0 ||
          parsed.account.length > 0 ||
          parsed.inViews.length > 0 ||
          parsed.hasAttachment ||
          parsed.isUnread ||
          parsed.isRead ||
          parsed.isStarred ||
          parsed.isArchived
        if (!hasAny) return []

        for (const value of parsed.from) {
          const like = `%${value}%`
          filters.push('(LOWER(m.from_name) LIKE ? OR LOWER(m.from_address) LIKE ?)')
          params.push(like, like)
        }
        for (const value of parsed.to) {
          const like = `%${value}%`
          filters.push('(LOWER(m.to_json) LIKE ? OR LOWER(m.cc_json) LIKE ?)')
          params.push(like, like)
        }
        for (const value of parsed.subject) {
          filters.push('LOWER(m.subject) LIKE ?')
          params.push(`%${value}%`)
        }
        for (const value of parsed.account) {
          filters.push('m.account_id IN (SELECT id FROM accounts WHERE LOWER(email) LIKE ? OR LOWER(id) = ?)')
          params.push(`%${value}%`, value)
        }
        for (const viewName of parsed.inViews) {
          if (viewName === 'sent') filters.push(`m.folder_role = 'sent'`)
          else if (viewName === 'archive' || viewName === 'archived') filters.push(`m.folder_role = 'inbox' AND m.archived = 1`)
          else if (viewName === 'starred') filters.push('m.starred = 1')
          else if (viewName === 'snoozed') (filters.push('m.snoozed_until > ?'), params.push(now))
          else {
            const matchedFilter = this.listFilters().find(
              (f) => f.id.toLowerCase() === viewName || f.name.toLowerCase() === viewName
            )
            filters.push('LOWER(m.filter_id) = ?')
            params.push(matchedFilter ? matchedFilter.id.toLowerCase() : viewName)
          }
        }
        if (parsed.hasAttachment) filters.push(`m.attachments_json != '[]'`)
        if (parsed.isUnread) filters.push('m.seen = 0')
        if (parsed.isRead) filters.push('m.seen = 1')
        if (parsed.isStarred) filters.push('m.starred = 1')
        if (parsed.isArchived) filters.push('m.archived = 1')

        if (parsed.freeTerms.length > 0) {
          const freeQuery = parsed.freeTerms.join(' ')
          const fts = this.ftsEnabled ? toFtsQuery(freeQuery) : ''
          const likeClauses: string[] = []
          const likeParams: SQLInputValue[] = []
          for (const term of parsed.freeTerms) {
            const like = `%${term.toLowerCase()}%`
            likeClauses.push(
              '(LOWER(m.subject) LIKE ? OR LOWER(m.from_name) LIKE ? OR LOWER(m.from_address) LIKE ? OR LOWER(m.to_json) LIKE ? OR LOWER(m.cc_json) LIKE ? OR LOWER(m.attachments_json) LIKE ? OR LOWER(COALESCE(m.entity_ref, \'\')) LIKE ? OR LOWER(m.body_text) LIKE ?)'
            )
            likeParams.push(like, like, like, like, like, like, like, like)
          }
          if (fts) {
            filters.push(`(m.id IN (SELECT id FROM messages_fts WHERE messages_fts MATCH ?) OR (${likeClauses.join(' AND ')}))`)
            params.push(fts, ...likeParams)
          } else {
            filters.push(`(${likeClauses.join(' AND ')})`)
            params.push(...likeParams)
          }
        }
        break
      }
      default:
        filterId = query.view
        filters.push(VISIBLE_IN_INBOX)
        params.push(now)
    }
    if (query.accountId) {
      filters.push('m.account_id = ?')
      params.push(query.accountId)
    }

    // MAX(date) must stay the only MIN/MAX aggregate: SQLite then takes the bare columns
    // (subject, snippet, filter) from the newest message of each thread.
    const rows = this.all(
      `SELECT * FROM (
         SELECT m.thread_key AS thread_key, MAX(m.date) AS last_date, m.subject AS subject, m.snippet AS snippet,
                m.filter_id AS filter_id, m.entity_kind AS entity_kind, m.entity_ref AS entity_ref,
                COUNT(DISTINCT m.message_id) AS message_count, SUM(m.seen = 0) AS unread_count, SUM(m.starred) > 0 AS starred,
                SUM(m.attachments_json != '[]') > 0 AS has_attachments,
                json_group_array(DISTINCT m.account_id) AS account_ids,
                json_group_array(DISTINCT CASE WHEN m.from_name != '' THEN m.from_name ELSE m.from_address END) AS participants,
                (SELECT s.entity_state FROM messages s
                  WHERE s.thread_key = m.thread_key AND s.entity_state IS NOT NULL
                  ORDER BY s.date DESC LIMIT 1) AS entity_state
           FROM messages m
          WHERE ${filters.join(' AND ')}
          GROUP BY m.thread_key
       ) ${filterId ? 'WHERE filter_id = ?' : ''}
       ORDER BY last_date DESC LIMIT ?`,
      ...params,
      ...(filterId ? [filterId] : []),
      query.limit ?? 300
    )
    return rows.map((row) => ({
      threadKey: row.thread_key as string,
      subject: row.subject as string,
      snippet: row.snippet as string,
      filterId: row.filter_id as string,
      participants: JSON.parse(row.participants as string) as string[],
      lastDate: row.last_date as number,
      messageCount: row.message_count as number,
      unreadCount: row.unread_count as number,
      starred: row.starred === 1,
      hasAttachments: row.has_attachments === 1,
      accountIds: JSON.parse(row.account_ids as string) as string[],
      entityKind: (row.entity_kind as EntityKind | null) ?? null,
      entityRef: (row.entity_ref as string | null) ?? null,
      entityState: (row.entity_state as EntityState | null) ?? null
    }))
  }

  /** Returns the threadKeys of all unread threads matching a view query (for Mark All Read). */
  listUnreadThreadKeys(query: ViewQuery, now = Date.now()): string[] {
    return this.listThreads({ ...query, limit: 10_000 }, now)
      .filter((thread) => thread.unreadCount > 0)
      .map((thread) => thread.threadKey)
  }

  /** Unread thread counts per filter view, for all accounts (`*`) and for each account. */
  counts(now = Date.now()): ViewCounts {
    const result: ViewCounts = {}
    const views = [INBOX_ID, ...this.listFilters().map((filter) => filter.id)]
    const scopes = ['*', ...this.listAccounts().map((account) => account.id)]
    for (const scope of scopes) {
      const accountFilter = scope === '*' ? '' : 'AND m.account_id = ?'
      const params: SQLInputValue[] = scope === '*' ? [now] : [now, scope]
      const rows = this.all(
        `SELECT filter_id, COUNT(*) AS n FROM (
           SELECT m.thread_key, MAX(m.date), m.filter_id AS filter_id, SUM(m.seen = 0) AS unread
             FROM messages m WHERE ${VISIBLE_IN_INBOX} ${accountFilter} GROUP BY m.thread_key
         ) WHERE unread > 0 GROUP BY filter_id`,
        ...params
      )
      for (const view of views) result[`${scope}:${view}`] = 0
      for (const row of rows) result[`${scope}:${row.filter_id as string}`] = row.n as number
    }
    result['*:drafts'] = (this.one('SELECT COUNT(*) AS n FROM drafts')?.n as number) ?? 0
    return result
  }

  /**
   * Newest machine-sent inbox mail that no specific filter has claimed: still in the inbox, or
   * held by a filter that takes all automated mail. Candidates for agent triage.
   */
  listTriageCandidates(limit: number): Message[] {
    return this.all(
      `SELECT * FROM messages
        WHERE folder_role = 'inbox' AND archived = 0 AND filter_locked = 0
          AND (kind = 'automated' OR (kind != 'person' AND filter_id = ?))
        ORDER BY date DESC LIMIT ?`,
      INBOX_ID,
      limit
    ).map(toMessage)
  }

  /** Files one message under a filter. A locked message keeps its filter when filters are re-evaluated. */
  setMessageFilter(messageId: string, filterId: string, locked: boolean): void {
    this.run('UPDATE messages SET filter_id = ?, filter_locked = ? WHERE id = ?', filterId, locked ? 1 : 0, messageId)
  }

  /** Files whole threads under a filter and locks them, for a manual move. */
  moveThreads(threadKeys: string[], filterId: string): void {
    if (threadKeys.length === 0) return
    const marks = threadKeys.map(() => '?').join(', ')
    this.run(`UPDATE messages SET filter_id = ?, filter_locked = 1 WHERE folder_role = 'inbox' AND thread_key IN (${marks})`, filterId, ...threadKeys)
  }

  /** Releases every message held by a filter so it can be assigned again. */
  unlockFilter(filterId: string): void {
    this.run('UPDATE messages SET filter_locked = 0 WHERE filter_id = ?', filterId)
  }

  /** Inbox messages whose filter is decided by conditions rather than by a manual move. */
  listAssignable(): AssignableMessage[] {
    return this.all(
      `SELECT id, account_id, from_name, from_address, to_json, cc_json, subject, body_text, headers_json,
              attachments_json, kind, entity_state, filter_id
         FROM messages WHERE folder_role = 'inbox' AND filter_locked = 0`
    ).map((row) => ({
      id: row.id as string,
      accountId: row.account_id as string,
      from: { name: row.from_name as string, address: row.from_address as string },
      to: JSON.parse(row.to_json as string) as Address[],
      cc: JSON.parse(row.cc_json as string) as Address[],
      subject: row.subject as string,
      bodyText: row.body_text as string,
      headers: JSON.parse(row.headers_json as string) as Record<string, string>,
      attachments: JSON.parse(row.attachments_json as string) as AttachmentMeta[],
      kind: row.kind as MessageKind,
      entityState: (row.entity_state as EntityState | null) ?? null,
      filterId: row.filter_id as string
    }))
  }

  /** Whether the thread holds an unarchived message in `state` older than `before`. */
  hasOlderState(threadKey: string, state: EntityState, before: number): boolean {
    const row = this.one(
      `SELECT 1 AS hit FROM messages WHERE thread_key = ? AND entity_state = ? AND date < ? AND archived = 0 LIMIT 1`,
      threadKey,
      state,
      before
    )
    return row !== undefined
  }

  listInboxMessages(limit: number): Message[] {
    return this.all(`SELECT * FROM messages WHERE folder_role = 'inbox' ORDER BY date DESC LIMIT ?`, limit).map(toMessage)
  }

  // ---- Drafts -------------------------------------------------------------

  listDrafts(): Draft[] {
    return this.all('SELECT * FROM drafts ORDER BY updated_at DESC').map(toDraft)
  }

  getDraft(draftId: string): Draft | null {
    const row = this.one('SELECT * FROM drafts WHERE id = ?', draftId)
    return row ? toDraft(row) : null
  }

  insertDraft(init: DraftPatch & { accountId: string; threadKey?: string | null; inReplyToMessageId?: string | null }): Draft {
    const id = randomUUID()
    const now = Date.now()
    this.run(
      `INSERT INTO drafts (id, account_id, thread_key, in_reply_to_message_id, to_field, cc_field, bcc_field, subject, body, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      init.accountId,
      init.threadKey ?? null,
      init.inReplyToMessageId ?? null,
      init.to ?? '',
      init.cc ?? '',
      init.bcc ?? '',
      init.subject ?? '',
      init.body ?? '',
      now,
      now
    )
    return this.getDraft(id)!
  }

  /**
   * Saves a draft edit. The replaced content is kept as a history version before every agent
   * edit, and at most once a minute for user edits. A version's source names the edit that replaced it.
   */
  updateDraft(draftId: string, patch: DraftPatch, source: 'user' | 'ai'): Draft | null {
    const current = this.getDraft(draftId)
    if (!current) return null
    const next = { ...current, ...patch }
    const contentChanged = next.body !== current.body || next.subject !== current.subject
    if (contentChanged && current.body.trim() !== '') {
      const last = this.one('SELECT created_at FROM draft_versions WHERE draft_id = ? ORDER BY created_at DESC LIMIT 1', draftId)
      const lastAt = (last?.created_at as number | undefined) ?? 0
      if (source === 'ai' || Date.now() - lastAt > VERSION_INTERVAL_MS) {
        this.run(
          'INSERT INTO draft_versions (id, draft_id, subject, body, source, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          randomUUID(),
          draftId,
          current.subject,
          current.body,
          source,
          Date.now()
        )
      }
    }
    this.run(
      `UPDATE drafts SET account_id = ?, to_field = ?, cc_field = ?, bcc_field = ?, subject = ?, body = ?, updated_at = ? WHERE id = ?`,
      next.accountId,
      next.to,
      next.cc,
      next.bcc,
      next.subject,
      next.body,
      Date.now(),
      draftId
    )
    return this.getDraft(draftId)
  }

  setDraftStatus(draftId: string, status: Draft['status'], sendAt: number | null, error: string | null): Draft | null {
    this.run('UPDATE drafts SET status = ?, send_at = ?, error = ? WHERE id = ?', status, sendAt, error, draftId)
    return this.getDraft(draftId)
  }

  deleteDraft(draftId: string): void {
    this.run('DELETE FROM drafts WHERE id = ?', draftId)
  }

  listDraftVersions(draftId: string): DraftVersion[] {
    return this.all('SELECT * FROM draft_versions WHERE draft_id = ? ORDER BY created_at DESC', draftId).map((row) => ({
      id: row.id as string,
      draftId: row.draft_id as string,
      subject: row.subject as string,
      body: row.body as string,
      source: row.source as DraftVersion['source'],
      createdAt: row.created_at as number
    }))
  }

  listDueDrafts(now: number): Draft[] {
    return this.all(`SELECT * FROM drafts WHERE status = 'scheduled' AND send_at <= ?`, now).map(toDraft)
  }

  // ---- Filters ------------------------------------------------------------

  /** Filters in evaluation order. */
  listFilters(): Filter[] {
    return this.all('SELECT * FROM filters ORDER BY position, created_at').map(toFilter)
  }

  getFilter(filterId: string): Filter | null {
    const row = this.one('SELECT * FROM filters WHERE id = ?', filterId)
    return row ? toFilter(row) : null
  }

  /** Inserts a filter at `position`, or updates the editable fields of an existing one. */
  saveFilter(filter: Omit<Filter, 'position'>, position: number): Filter {
    this.run(
      `INSERT INTO filters (id, name, icon, match, conditions, enabled, position, profile_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, icon = excluded.icon, match = excluded.match,
         conditions = excluded.conditions, enabled = excluded.enabled`,
      filter.id,
      filter.name,
      filter.icon,
      filter.match,
      JSON.stringify(filter.conditions),
      filter.enabled ? 1 : 0,
      position,
      filter.profileId,
      Date.now()
    )
    return this.getFilter(filter.id)!
  }

  saveFilterPosition(filterId: string, position: number): void {
    this.run('UPDATE filters SET position = ? WHERE id = ?', position, filterId)
  }

  deleteFilter(filterId: string): void {
    this.run('DELETE FROM filters WHERE id = ?', filterId)
  }

  /** Renumbers positions so the given ids come first, in order; unlisted filters keep their relative order after them. */
  orderFilters(filterIds: string[]): void {
    const rest = this.listFilters().map((filter) => filter.id).filter((id) => !filterIds.includes(id))
    const ordered = [...filterIds, ...rest]
    ordered.forEach((id, index) => this.saveFilterPosition(id, index))
  }

  getMeta(key: string): string | null {
    return (this.one('SELECT value FROM meta WHERE key = ?', key)?.value as string | undefined) ?? null
  }

  setMeta(key: string, value: string): void {
    this.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value)
  }

  // ---- Rules --------------------------------------------------------------

  listRules(): Rule[] {
    return this.all('SELECT * FROM rules ORDER BY created_at').map(toRule)
  }

  getRule(ruleId: string): Rule | null {
    const row = this.one('SELECT * FROM rules WHERE id = ?', ruleId)
    return row ? toRule(row) : null
  }

  saveRule(input: RuleInput): Rule {
    const id = input.id ?? randomUUID()
    this.run(
      `INSERT INTO rules (id, name, enabled, match, conditions, actions, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, enabled = excluded.enabled, match = excluded.match,
         conditions = excluded.conditions, actions = excluded.actions`,
      id,
      input.name,
      input.enabled ? 1 : 0,
      input.match,
      JSON.stringify(input.conditions),
      JSON.stringify(input.actions),
      input.source,
      Date.now()
    )
    return this.getRule(id)!
  }

  deleteRule(ruleId: string): void {
    this.run('DELETE FROM rules WHERE id = ?', ruleId)
  }

  recordRuleRun(ruleId: string): void {
    this.run('UPDATE rules SET run_count = run_count + 1 WHERE id = ?', ruleId)
  }

  // ---- AI credentials -----------------------------------------------------

  listAiCredentials(): StoredAiCredential[] {
    return this.all('SELECT * FROM ai_credentials ORDER BY provider').map((row) => ({
      provider: row.provider as ApiKeyProviderId,
      secret: row.secret as Uint8Array,
      keyHint: row.key_hint as string,
      baseUrl: row.base_url as string,
      customModel: row.custom_model as string,
      updatedAt: row.updated_at as number
    }))
  }

  getAiCredential(provider: ApiKeyProviderId): StoredAiCredential | null {
    const row = this.one('SELECT * FROM ai_credentials WHERE provider = ?', provider)
    if (!row) return null
    return {
      provider: row.provider as ApiKeyProviderId,
      secret: row.secret as Uint8Array,
      keyHint: row.key_hint as string,
      baseUrl: row.base_url as string,
      customModel: row.custom_model as string,
      updatedAt: row.updated_at as number
    }
  }

  saveAiCredential(input: Omit<StoredAiCredential, 'updatedAt'>): void {
    this.run(
      `INSERT INTO ai_credentials (provider, secret, key_hint, base_url, custom_model, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider) DO UPDATE SET secret = excluded.secret, key_hint = excluded.key_hint,
         base_url = excluded.base_url, custom_model = excluded.custom_model, updated_at = excluded.updated_at`,
      input.provider,
      input.secret,
      input.keyHint,
      input.baseUrl,
      input.customModel,
      Date.now()
    )
  }

  deleteAiCredential(provider: ApiKeyProviderId): void {
    this.run('DELETE FROM ai_credentials WHERE provider = ?', provider)
  }

  // ---- Settings -----------------------------------------------------------

  getSettings(): Settings {
    const stored: Record<string, unknown> = {}
    for (const row of this.all('SELECT key, value FROM settings')) {
      stored[row.key as string] = JSON.parse(row.value as string)
    }
    return { ...DEFAULT_SETTINGS, ...stored }
  }

  setSettings(patch: Partial<Settings>): Settings {
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in DEFAULT_SETTINGS)) continue
      this.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        key,
        JSON.stringify(value)
      )
    }
    return this.getSettings()
  }
}
