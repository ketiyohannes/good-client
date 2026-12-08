import { beforeEach, describe, expect, it } from 'vitest'
import { matchesConditions, type MessageFacts } from '../src/shared/conditions'
import { AutomationEngine, type AutomationEffects } from '../src/main/automation/engine'
import { openDatabase } from '../src/main/db/database'
import { Store } from '../src/main/db/store'
import { FilterService } from '../src/main/filters/service'
import { DemoProvider } from '../src/main/mail/demo-provider'
import { toNewMessage } from '../src/main/mail/ingest'
import { MailService } from '../src/main/mail/service'
import type { IncomingMessage } from '../src/main/mail/provider'

let store: Store
let filters: FilterService
let accountId: string

function incoming(overrides: Partial<IncomingMessage>): IncomingMessage {
  return {
    folderRole: 'inbox', uid: 1, messageId: '<m1@example.com>', inReplyTo: null, references: [],
    from: { name: 'Ada', address: 'ada@example.com' }, to: [{ name: '', address: 'me@example.com' }], cc: [],
    subject: 'Hello', date: Date.now(), seen: false, starred: false, bodyText: 'Body text about quarterly numbers',
    bodyHtml: null, attachments: [], headers: {}, ...overrides
  }
}

const assign = (source: Parameters<FilterService['assign']>[0]): string => filters.assign(source, 'me@example.com')

function add(overrides: Partial<IncomingMessage>, account = accountId): string {
  const id = store.insertMessage(toNewMessage(account, incoming(overrides), assign))
  if (!id) throw new Error('duplicate')
  return id
}

beforeEach(() => {
  store = new Store(openDatabase(':memory:'))
  filters = new FilterService(store, () => undefined)
  filters.seed()
  accountId = store.insertAccount({ email: 'me@example.com', name: 'Me', provider: 'demo', config: {}, secret: null }).id
})

describe('threads', () => {
  it('groups a reply with its root and reports unread counts', () => {
    add({ messageId: '<root@x>', uid: 1, seen: true, date: 1000 })
    add({ messageId: '<reply@x>', uid: 2, references: ['<root@x>'], subject: 'Re: Hello', date: 2000 })
    const threads = store.listThreads({ view: 'inbox' })
    expect(threads).toHaveLength(1)
    expect(threads[0]).toMatchObject({ messageCount: 2, unreadCount: 1, subject: 'Re: Hello' })
    expect(store.counts()['*:inbox']).toBe(1)
  })

  it('ignores a message that is already stored', () => {
    add({})
    expect(store.insertMessage(toNewMessage(accountId, incoming({}), assign))).toBeNull()
  })

  it('merges notifications about one pull request across accounts into one thread', () => {
    const second = store.insertAccount({ email: 'work@example.com', name: 'Work', provider: 'demo', config: {}, secret: null }).id
    const pr = { from: { name: 'GitHub', address: 'notifications@github.com' }, subject: '[acme/api] Fix (PR #7)' }
    add({ ...pr, messageId: '<acme/api/pull/7@github.com>', headers: { 'message-id': '<acme/api/pull/7@github.com>' }, date: 1000 })
    add({ ...pr, messageId: '<acme/api/pull/7/c2@github.com>', headers: { 'message-id': '<acme/api/pull/7/c2@github.com>' }, bodyText: 'Merged #7 into main.', date: 2000 }, second)
    const threads = store.listThreads({ view: 'pull_requests' })
    expect(threads).toHaveLength(1)
    expect(threads[0]).toMatchObject({ entityRef: 'acme/api#7', entityState: 'merged', messageCount: 2 })
    expect(threads[0]!.accountIds.sort()).toEqual([accountId, second].sort())
    expect(store.listThreads({ view: 'pull_requests', accountId: second })[0]!.messageCount).toBe(1)
    expect(store.listThreads({ view: 'inbox' })).toHaveLength(0)
  })

  it('shows a notification delivered to two accounts once, and per account when scoped', () => {
    const second = store.insertAccount({ email: 'work@example.com', name: 'Work', provider: 'demo', config: {}, secret: null }).id
    const pr = { from: { name: 'GitHub', address: 'notifications@github.com' }, subject: '[acme/api] Fix (PR #7)', messageId: '<acme/api/pull/7@github.com>', headers: { 'message-id': '<acme/api/pull/7@github.com>' } }
    add(pr)
    add(pr, second)
    expect(store.listThreads({ view: 'pull_requests' })[0]!.messageCount).toBe(1)
    expect(store.getThread('github:acme/api:pull:7')).toHaveLength(1)
    expect(store.getThread('github:acme/api:pull:7', second).map((message) => message.accountId)).toEqual([second])
  })

  it('hides archived and snoozed threads from filter views', () => {
    add({ messageId: '<a@x>', uid: 1 })
    add({ messageId: '<b@x>', uid: 2 })
    store.updateThreads(['t:<a@x>'], { archived: true })
    store.updateThreads(['t:<b@x>'], { snoozedUntil: Date.now() + 60_000 })
    expect(store.listThreads({ view: 'inbox' })).toHaveLength(0)
    expect(store.listThreads({ view: 'archive' })).toHaveLength(1)
    expect(store.listThreads({ view: 'snoozed' })).toHaveLength(1)
    expect(store.listThreads({ view: 'inbox' }, Date.now() + 120_000)).toHaveLength(1)
  })

  it('finds mail by full-text search with prefix matching', () => {
    add({})
    expect(store.listThreads({ view: 'search', search: 'quart' })).toHaveLength(1)
    expect(store.listThreads({ view: 'search', search: 'ada@example' })).toHaveLength(1)
    expect(store.listThreads({ view: 'search', search: 'nothing-here' })).toHaveLength(0)
  })

  it('archives cached mail that disappeared from the server and updates changed flags', () => {
    add({ messageId: '<a@x>', uid: 1 })
    add({ messageId: '<b@x>', uid: 2 })
    store.reconcileFolder(accountId, 'inbox', new Map([[2, { seen: true, starred: true }]]))
    expect(store.listThreads({ view: 'archive' }).map((thread) => thread.threadKey)).toEqual(['t:<a@x>'])
    expect(store.listThreads({ view: 'inbox' })[0]).toMatchObject({ unreadCount: 0, starred: true })
  })
})

describe('demo provider', () => {
  it('fills every default filter through the normal ingestion path', async () => {
    await new DemoProvider('me@example.com').sync({
      getState: (role) => store.getFolderState(accountId, role),
      setState: (role, state) => store.setFolderState(accountId, role, state),
      resetFolder: () => undefined,
      minCachedUid: () => null,
      reconcile: () => undefined,
      ingest: (messages) => messages.forEach((message) => store.insertMessage(toNewMessage(accountId, message, assign)))
    })
    for (const view of ['inbox', 'pull_requests', 'ci', 'issues', 'deploys', 'security', 'newsletters', 'other'] as const) {
      expect(store.listThreads({ view }).length, view).toBeGreaterThan(0)
    }
    const pr = store.listThreads({ view: 'pull_requests' }).find((thread) => thread.entityRef === 'acme/api#412')
    expect(pr).toMatchObject({ messageCount: 2, entityState: 'changes_requested' })
  })
})

describe('drafts', () => {
  it('keeps the replaced text as a version before an agent edit', () => {
    const draft = store.insertDraft({ accountId, body: 'my words' })
    store.updateDraft(draft.id, { body: 'agent words' }, 'ai')
    expect(store.getDraft(draft.id)!.body).toBe('agent words')
    expect(store.listDraftVersions(draft.id).map((version) => version.body)).toEqual(['my words'])
  })
})

describe('automation', () => {
  it('matches rules case-insensitively and never matches an empty rule', () => {
    const facts: MessageFacts = { from: 'Ada ada@example.com', to: '', subject: 'Invoice 42', body: '', filter: 'inbox', account: 'me@example.com', entityState: '', kind: 'person', header: '', attachment: '' }
    expect(matchesConditions({ match: 'all', conditions: [{ field: 'subject', op: 'contains', value: 'invoice' }] }, facts)).toBe(true)
    expect(matchesConditions({ match: 'all', conditions: [{ field: 'subject', op: 'matches', value: '^invoice \\d+$' }] }, facts)).toBe(true)
    expect(matchesConditions({ match: 'any', conditions: [{ field: 'from', op: 'equals', value: 'x' }, { field: 'filter', op: 'equals', value: 'inbox' }] }, facts)).toBe(true)
    expect(matchesConditions({ match: 'all', conditions: [] }, facts)).toBe(false)
    expect(matchesConditions({ match: 'all', conditions: [{ field: 'subject', op: 'matches', value: '(' }] }, facts)).toBe(false)
  })

  function engine(): { engine: AutomationEngine; archived: string[]; drafted: string[] } {
    const archived: string[] = []
    const drafted: string[] = []
    const effects: AutomationEffects = {
      archive: (threadKey) => archived.push(threadKey),
      markRead: () => undefined, star: () => undefined, snooze: () => undefined, notify: () => undefined,
      move: (messageId, filterId) => store.setMessageFilter(messageId, filterId, true),
      aiDraft: (message) => drafted.push(message.id)
    }
    return { engine: new AutomationEngine(store, effects), archived, drafted }
  }

  it('applies a user rule to new mail and skips agent drafts for old mail', () => {
    store.saveRule({
      name: 'Invoices', enabled: true, match: 'all', source: 'user',
      conditions: [{ field: 'subject', op: 'contains', value: 'invoice' }],
      actions: [{ type: 'move', filterId: 'other' }, { type: 'ai_draft', instruction: 'Acknowledge' }]
    })
    const { engine: automation, drafted } = engine()
    const fresh = add({ messageId: '<i1@x>', uid: 1, subject: 'Invoice 1' })
    const old = add({ messageId: '<i2@x>', uid: 2, subject: 'Invoice 2', date: Date.now() - 86_400_000 })
    automation.onMessage(fresh)
    automation.onMessage(old)
    expect(store.getMessage(fresh)!.filterId).toBe('other')
    expect(store.getMessage(old)!.filterId).toBe('other')
    expect(drafted).toEqual([fresh])
    expect(store.listRules()[0]!.runCount).toBe(2)
  })

  it('archives a pipeline thread once a passing run supersedes a failure, when enabled', () => {
    const ci = { from: { name: 'GitHub', address: 'notifications@github.com' }, headers: { 'x-github-reason': 'ci_activity' } }
    const { engine: automation, archived } = engine()
    add({ ...ci, messageId: '<f@x>', uid: 1, subject: '[a/b] Run failed: CI - main (aaa)', date: 1000 })
    const passed = add({ ...ci, messageId: '<p@x>', uid: 2, subject: '[a/b] Run succeeded: CI - main (bbb)', date: 2000 })
    automation.onMessage(passed)
    expect(archived).toEqual([])
    store.setSettings({ autoArchiveSupersededCi: true })
    automation.onMessage(passed)
    expect(archived).toEqual(['github:a/b:ci:ci:main'])
  })
})

describe('filters', () => {
  const stripe = { from: { name: 'Stripe', address: 'receipts@stripe.com' }, subject: 'Your receipt from Acme #1234' }

  it('seeds the default profiles once and keeps them in a stable order', () => {
    expect(filters.list().map((filter) => filter.id)).toEqual(['pull_requests', 'ci', 'issues', 'deploys', 'security', 'newsletters', 'other'])
    filters.seed()
    expect(filters.list()).toHaveLength(7)
  })

  it('files stored and new mail under a filter the user creates, ahead of older filters', () => {
    const first = add({ ...stripe, messageId: '<s1@x>', uid: 1, headers: { 'list-unsubscribe': '<https://x.example/u>' } })
    expect(store.getMessage(first)!.filterId).toBe('newsletters')

    const filter = filters.save({ name: ' Billing ', icon: 'receipt', match: 'all', enabled: true, conditions: [{ field: 'from', op: 'contains', value: '@stripe.com' }] })
    expect(filter).toMatchObject({ name: 'Billing', position: 0, profileId: null })
    expect(store.getMessage(first)!.filterId).toBe(filter.id)
    expect(store.getMessage(add({ ...stripe, messageId: '<s2@x>', uid: 2 }))!.filterId).toBe(filter.id)
    expect(store.counts()[`*:${filter.id}`]).toBe(2)

    filters.save({ ...filter, enabled: false })
    expect(store.getMessage(first)!.filterId).toBe('newsletters')

    filters.remove(filter.id)
    expect(store.listThreads({ view: filter.id })).toHaveLength(0)
    expect(store.listThreads({ view: 'inbox' }).map((thread) => thread.subject)).toEqual([stripe.subject])
  })

  it('rejects a filter without a name or with an empty condition', () => {
    expect(() => filters.save({ name: '', icon: 'tag', match: 'all', enabled: true, conditions: [{ field: 'from', op: 'contains', value: 'x' }] })).toThrow()
    expect(() => filters.save({ name: 'X', icon: 'tag', match: 'all', enabled: true, conditions: [{ field: 'from', op: 'contains', value: ' ' }] })).toThrow()
  })

  it('installs and removes a shipped profile as a unit', () => {
    const id = add({ ...stripe, messageId: '<s1@x>', uid: 1 })
    expect(store.getMessage(id)!.filterId).toBe('inbox')
    filters.installProfile('everyday')
    filters.installProfile('everyday')
    expect(filters.list().slice(0, 4).map((filter) => filter.id)).toEqual(['receipts', 'travel', 'calendar', 'social'])
    expect(store.getMessage(id)!.filterId).toBe('receipts')
    filters.removeProfile('everyday')
    expect(filters.list()).toHaveLength(7)
    expect(store.getMessage(id)!.filterId).toBe('inbox')
  })

  it('evaluates filters in the order the user sets', () => {
    const id = add({ from: { name: 'GitHub', address: 'notifications@github.com' }, subject: '[acme/api] Fix (PR #7)', messageId: '<acme/api/pull/7@github.com>', headers: { 'message-id': '<acme/api/pull/7@github.com>' } })
    const github = filters.save({ name: 'GitHub', icon: 'code', match: 'all', enabled: true, conditions: [{ field: 'from', op: 'contains', value: 'github.com' }] })
    expect(store.getMessage(id)!.filterId).toBe(github.id)
    filters.reorder(['pull_requests', github.id])
    expect(filters.list().slice(0, 2).map((filter) => filter.id)).toEqual(['pull_requests', github.id])
    expect(store.getMessage(id)!.filterId).toBe('pull_requests')
  })

  it('keeps a manual move when filters are re-evaluated, and releases it when the filter is removed', () => {
    const id = add({ messageId: '<a@x>', uid: 1 })
    store.moveThreads(['t:<a@x>'], 'security')
    filters.reassignAll()
    expect(store.getMessage(id)!.filterId).toBe('security')
    filters.removeProfile('developer')
    expect(store.getMessage(id)!.filterId).toBe('inbox')
  })

  it('tests headers and attachment names', () => {
    filters.save({ name: 'Lists', icon: 'message', match: 'all', enabled: true, conditions: [{ field: 'header', op: 'contains', value: 'list-id: <dev.lists.example.org>' }] })
    const listed = add({ messageId: '<l@x>', uid: 1, headers: { 'list-id': '<dev.lists.example.org>' } })
    expect(filters.list().find((filter) => filter.id === store.getMessage(listed)!.filterId)?.name).toBe('Lists')
    filters.installProfile('everyday')
    const invite = add({ messageId: '<c@x>', uid: 2, attachments: [{ filename: 'invite.ics', contentType: 'text/calendar', size: 10 }] })
    expect(filters.list().find((filter) => filter.id === store.getMessage(invite)!.filterId)?.id).toBe('calendar')
  })
})

describe('global search, mark all read, and defaults', () => {
  it('supports search operators, recipient matching, attachments, and account scoping', () => {
    const work = store.insertAccount({ email: 'dev@work.example', name: 'Work', provider: 'demo', config: {}, secret: null })
    add({
      messageId: '<m1@x>',
      uid: 1,
      from: { name: 'Alice', address: 'alice@vendor.example' },
      to: [{ name: 'Billing', address: 'billing@acme.example' }],
      subject: 'March invoice',
      bodyText: 'See attached PDF.',
      seen: false,
      starred: true,
      attachments: [{ filename: 'invoice-2026.pdf', contentType: 'application/pdf', size: 2048 }]
    })
    add(
      {
        messageId: '<m2@x>',
        uid: 2,
        from: { name: 'Bob', address: 'bob@work.example' },
        subject: 'Standup notes',
        bodyText: 'Quick sync.',
        seen: true
      },
      work.id
    )

    expect(store.listThreads({ view: 'search', search: 'from:alice is:unread has:attachment' }).map((t) => t.subject)).toEqual(['March invoice'])
    expect(store.listThreads({ view: 'search', search: 'to:billing@acme.example' }).map((t) => t.subject)).toEqual(['March invoice'])
    expect(store.listThreads({ view: 'search', search: 'invoice-2026.pdf' }).map((t) => t.subject)).toEqual(['March invoice'])
    expect(store.listThreads({ view: 'search', search: 'is:starred' }).map((t) => t.subject)).toEqual(['March invoice'])
    expect(store.listThreads({ view: 'search', search: 'account:work.example' }).map((t) => t.subject)).toEqual(['Standup notes'])
    expect(store.listThreads({ view: 'search', search: 'notes', accountId: work.id }).map((t) => t.subject)).toEqual(['Standup notes'])
    expect(store.listThreads({ view: 'search', search: 'notes', accountId }).map((t) => t.subject)).toEqual([])
  })

  it('marks all unread threads in a view (and optional account) as read', async () => {
    const mail = new MailService(
      store,
      filters,
      { encrypt: () => new Uint8Array(), decrypt: () => '' },
      { emit: () => undefined, notify: () => undefined, saveFile: async () => null, openBrowser: () => undefined }
    )
    const second = store.insertAccount({ email: 'second@example.com', name: 'Second', provider: 'demo', config: {}, secret: null })
    add({ messageId: '<u1@x>', uid: 1, seen: false })
    add({ messageId: '<u2@x>', uid: 2, seen: false })
    add({ messageId: '<u3@x>', uid: 3, seen: false }, second.id)

    const marked = await mail.markAllRead({ view: 'inbox', accountId })
    expect(marked).toBe(2)
    expect(store.counts()[`${accountId}:inbox`]).toBe(0)
    expect(store.counts()[`${second.id}:inbox`]).toBe(1)

    const rest = await mail.markAllRead({ view: 'inbox' })
    expect(rest).toBe(1)
    expect(store.counts()['*:inbox']).toBe(0)
  })

  it('defaults theme to system so it follows device appearance', () => {
    expect(store.getSettings().theme).toBe('system')
  })
})
