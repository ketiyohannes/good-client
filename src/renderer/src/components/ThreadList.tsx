import {
  Archive,
  ArchiveRestore,
  CheckCheck,
  Clock,
  Copy,
  FolderInput,
  Mail,
  MailOpen,
  Paperclip,
  Search,
  Star,
  Trash2,
  X
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Draft, EntityState, ThreadSummary } from '@shared/types'
import { call } from '../lib/api'
import { LATER_OPTIONS, STATE_LABEL, STATE_TONE, cleanSubject, shortTime } from '../lib/format'
import { accountById, useApp } from '../lib/state'
import { isFilterView, sortedViews, viewLabel } from '../lib/views'
import { ContextMenu, type ContextMenuEntry, type ContextMenuState } from './ContextMenu'
import { AccountMark, IconButton, Kbd } from './ui'

export function StateBadge({ state }: { state: EntityState }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 font-mono text-2xs uppercase tracking-wide ${STATE_TONE[state]}`}>
      <span className={`size-1.5 rounded-full bg-current ${state === 'running' ? 'pulse-dot' : ''}`} />
      {STATE_LABEL[state]}
    </span>
  )
}

function ThreadRow({
  thread,
  selected,
  showAccounts,
  showViewBadge,
  onContextMenu
}: {
  thread: ThreadSummary
  selected: boolean
  showAccounts: boolean
  showViewBadge: boolean
  onContextMenu: (event: React.MouseEvent, thread: ThreadSummary) => void
}) {
  const select = useApp((state) => state.select)
  const accounts = useApp((state) => state.accounts)
  const filters = useApp((state) => state.filters)
  const ref = useRef<HTMLButtonElement>(null)
  const unread = thread.unreadCount > 0
  const subject = cleanSubject(thread.subject, thread.entityRef !== null)

  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <button
      ref={ref}
      onClick={() => void select(thread.threadKey)}
      onContextMenu={(event) => onContextMenu(event, thread)}
      aria-current={selected ? 'true' : undefined}
      className={`relative block w-full border-b border-line/60 px-4 py-2.5 text-left transition-colors ${selected ? 'bg-hover' : 'hover:bg-hover'}`}
    >
      {unread && <span className="absolute left-1.5 top-[17px] size-1.5 rounded-full bg-accent" />}
      <div className="flex items-baseline gap-2">
        {thread.entityRef ? (
          <span className={`min-w-0 flex-1 truncate font-mono text-xs ${unread ? 'text-text' : 'text-muted'}`}>{thread.entityRef}</span>
        ) : (
          <span className={`min-w-0 flex-1 truncate ${unread ? 'font-semibold text-text' : 'text-muted'}`}>
            {thread.participants.slice(-3).join(', ')}
            {thread.messageCount > 1 && <span className="ml-1.5 font-mono text-xs font-normal text-faint">{thread.messageCount}</span>}
          </span>
        )}
        {thread.entityState && <StateBadge state={thread.entityState} />}
        <span className="shrink-0 font-mono text-xs text-faint">{shortTime(thread.lastDate)}</span>
      </div>
      <div className={`mt-0.5 truncate ${unread ? 'text-text' : 'text-muted'} ${thread.entityRef && unread ? 'font-semibold' : ''}`}>{subject}</div>
      <div className="mt-0.5 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm text-faint">{thread.snippet || ' '}</span>
        {showViewBadge && (
          <span className="shrink-0 rounded bg-hover px-1.5 py-0.5 font-mono text-2xs text-muted">
            {viewLabel(thread.filterId, filters)}
          </span>
        )}
        {thread.hasAttachments && <Paperclip size={12} className="shrink-0 text-faint" />}
        {thread.starred && <Star size={12} className="shrink-0 fill-warn text-warn" />}
        {showAccounts &&
          thread.accountIds.map((id) => {
            const account = accountById(accounts, id)
            return account ? <AccountMark key={id} color={account.color} title={account.email} /> : null
          })}
      </div>
    </button>
  )
}

function DraftRow({
  draft,
  selected,
  onContextMenu
}: {
  draft: Draft
  selected: boolean
  onContextMenu: (event: React.MouseEvent, draft: Draft) => void
}) {
  const openComposer = useApp((state) => state.openComposer)
  const accounts = useApp((state) => state.accounts)
  const account = accountById(accounts, draft.accountId)
  const status = draft.status === 'scheduled' ? 'Scheduled' : draft.status === 'failed' ? 'Not sent' : draft.status === 'sending' ? 'Sending' : null
  return (
    <button
      onClick={() => openComposer(draft.id)}
      onContextMenu={(event) => onContextMenu(event, draft)}
      aria-current={selected ? 'true' : undefined}
      className={`block w-full border-b border-line/60 px-4 py-2.5 text-left transition-colors ${selected ? 'bg-hover' : 'hover:bg-hover'}`}
    >
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate text-muted">{draft.to || 'No recipient'}</span>
        {status && <span className={`shrink-0 font-mono text-2xs uppercase tracking-wide ${draft.status === 'failed' ? 'text-bad' : 'text-info'}`}>{status}</span>}
        <span className="shrink-0 font-mono text-xs text-faint">{shortTime(draft.updatedAt)}</span>
      </div>
      <div className="mt-0.5 truncate text-text">{draft.subject || '(no subject)'}</div>
      <div className="mt-0.5 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm text-faint">{draft.body.replace(/\s+/g, ' ').trim() || 'Empty draft'}</span>
        {account && accounts.length > 1 && <AccountMark color={account.color} title={account.email} />}
      </div>
    </button>
  )
}

const SEARCH_TOKENS: { token: string; label: string }[] = [
  { token: 'is:unread', label: 'Unread' },
  { token: 'is:starred', label: 'Starred' },
  { token: 'has:attachment', label: 'Attachments' },
  { token: 'in:sent', label: 'Sent' }
]

const EMPTY_TEXT: Record<string, string> = {
  inbox: 'Nothing in the inbox.',
  search: 'Nothing matches that search.',
  drafts: 'No drafts.',
  starred: 'No starred mail.',
  snoozed: 'Nothing is snoozed.',
  sent: 'No sent mail.',
  archive: 'The archive is empty.'
}

export function ThreadList() {
  const view = useApp((state) => state.view)
  const accountFilter = useApp((state) => state.accountFilter)
  const setAccountFilter = useApp((state) => state.setAccountFilter)
  const threads = useApp((state) => state.threads)
  const drafts = useApp((state) => state.drafts)
  const selectedKey = useApp((state) => state.selectedKey)
  const composerId = useApp((state) => state.composerId)
  const search = useApp((state) => state.search)
  const setSearch = useApp((state) => state.setSearch)
  const accounts = useApp((state) => state.accounts)
  const filters = useApp((state) => state.filters)
  const act = useApp((state) => state.act)
  const markAllRead = useApp((state) => state.markAllRead)
  const copyText = useApp((state) => state.copyText)
  const openComposer = useApp((state) => state.openComposer)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)

  const activeAccountId = view.accountId ?? accountFilter ?? undefined
  const title = viewLabel(view.id, filters)
  const scope = activeAccountId ? accountById(accounts, activeAccountId)?.email : null
  const showingDrafts = view.id === 'drafts'
  const visibleDrafts = showingDrafts && activeAccountId ? drafts.filter((d) => d.accountId === activeAccountId) : drafts
  const size = showingDrafts ? visibleDrafts.length : threads.length
  const unread = threads.filter((thread) => thread.unreadCount > 0).length
  const showAccountFilterBar = accounts.length > 1 && !view.accountId

  const toggleSearchToken = (token: string): void => {
    const pattern = new RegExp(`(?:^|\\s)${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'i')
    if (pattern.test(search)) {
      setSearch(search.replace(pattern, ' ').replace(/\s+/g, ' ').trim())
    } else {
      setSearch(search.trim() ? `${search.trim()} ${token}` : token)
    }
  }

  const openThreadMenu = (event: React.MouseEvent, thread: ThreadSummary): void => {
    event.preventDefault()
    const isUnread = thread.unreadCount > 0
    const isArchived = view.id === 'archive'
    const subject = cleanSubject(thread.subject, thread.entityRef !== null)
    const moveTargets = sortedViews(filters)
      .filter((target) => target.id !== thread.filterId)
      .map(
        (target): ContextMenuEntry => ({
          label: target.label,
          onSelect: () => void act({ type: 'move', filterId: target.id, always: false }, thread.threadKey)
        })
      )
    const snoozeTargets = LATER_OPTIONS.map(
      (option): ContextMenuEntry => ({
        label: option.label,
        onSelect: () => void act({ type: 'snooze', until: option.until() }, thread.threadKey)
      })
    )

    const items: ContextMenuEntry[] = [
      {
        label: isUnread ? 'Mark as read' : 'Mark as unread',
        icon: isUnread ? Mail : MailOpen,
        hint: isUnread ? undefined : 'U',
        onSelect: () => void act({ type: isUnread ? 'read' : 'unread' }, thread.threadKey)
      },
      {
        label: thread.starred ? 'Remove star' : 'Star',
        icon: Star,
        hint: 'S',
        onSelect: () => void act({ type: thread.starred ? 'unstar' : 'star' }, thread.threadKey)
      },
      {
        label: isArchived ? 'Move back to inbox' : 'Archive',
        icon: isArchived ? ArchiveRestore : Archive,
        hint: 'E',
        onSelect: () => void act({ type: isArchived ? 'unarchive' : 'archive' }, thread.threadKey)
      },
      {
        label: 'Snooze',
        icon: Clock,
        hint: 'H',
        children: snoozeTargets
      },
      ...(moveTargets.length > 0
        ? [
            {
              label: 'Move to',
              icon: FolderInput,
              children: moveTargets
            } satisfies ContextMenuEntry
          ]
        : []),
      { type: 'separator' },
      {
        label: 'Copy subject',
        icon: Copy,
        onSelect: () => copyText(subject, 'Copied subject')
      },
      {
        label: 'Copy sender',
        icon: Copy,
        onSelect: () => copyText(thread.participants.join(', '), 'Copied sender')
      },
      { type: 'separator' },
      {
        label: `Mark all in ${title} as read`,
        icon: CheckCheck,
        disabled: unread === 0,
        onSelect: () => void markAllRead()
      },
      { type: 'separator' },
      {
        label: 'Delete',
        icon: Trash2,
        hint: '#',
        tone: 'danger',
        onSelect: () => void act({ type: 'trash' }, thread.threadKey)
      }
    ]

    setContextMenu({ x: event.clientX, y: event.clientY, items })
  }

  const openDraftMenu = (event: React.MouseEvent, draft: Draft): void => {
    event.preventDefault()
    const items: ContextMenuEntry[] = [
      {
        label: 'Open draft',
        icon: MailOpen,
        onSelect: () => openComposer(draft.id)
      },
      { type: 'separator' },
      {
        label: 'Copy subject',
        icon: Copy,
        disabled: !draft.subject.trim(),
        onSelect: () => copyText(draft.subject, 'Copied subject')
      },
      {
        label: 'Copy recipients',
        icon: Copy,
        disabled: !draft.to.trim(),
        onSelect: () => copyText(draft.to, 'Copied recipients')
      },
      { type: 'separator' },
      {
        label: 'Discard draft',
        icon: Trash2,
        tone: 'danger',
        onSelect: () => {
          void call('drafts.remove', draft.id).then(() => {
            if (composerId === draft.id) openComposer(null)
          })
        }
      }
    ]
    setContextMenu({ x: event.clientX, y: event.clientY, items })
  }

  return (
    <section className="flex w-[372px] shrink-0 flex-col border-r border-line bg-panel">
      <header className="drag flex h-12 shrink-0 items-center gap-2 pl-4 pr-2.5">
        <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-faint">
          {scope ? `${scope} · ` : ''}
          {showingDrafts || unread === 0 ? size : `${unread} unread`}
        </span>
        {!showingDrafts && unread > 0 && (
          <IconButton icon={CheckCheck} label={`Mark all in ${title} as read`} onClick={() => void markAllRead()} className="no-drag" />
        )}
      </header>

      <div className="space-y-2 border-b border-line px-3 pb-2.5">
        <label className="flex h-8 items-center gap-2 rounded-md border border-line bg-bg px-2.5 focus-within:border-faint">
          <Search size={14} className="shrink-0 text-faint" />
          <input
            id="search-input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSearch('')
                event.currentTarget.blur()
              }
            }}
            placeholder="Search all mail (from:, is:unread…)"
            spellCheck={false}
            className="min-w-0 flex-1 placeholder:text-faint"
          />
          {search ? (
            <button onClick={() => setSearch('')} className="text-faint transition-colors hover:text-text" aria-label="Clear search">
              <X size={14} />
            </button>
          ) : (
            <Kbd>/</Kbd>
          )}
        </label>

        {view.id === 'search' && (
          <div className="flex flex-wrap items-center gap-1">
            {SEARCH_TOKENS.map(({ token, label }) => {
              const active = new RegExp(`(?:^|\\s)${token}(?=\\s|$)`, 'i').test(search)
              return (
                <button
                  key={token}
                  type="button"
                  onClick={() => toggleSearchToken(token)}
                  className={`h-6 rounded-md border px-2 font-mono text-2xs transition-colors ${
                    active
                      ? 'border-accent bg-accent font-semibold text-accent-ink'
                      : 'border-line bg-bg text-muted hover:border-faint hover:text-text'
                  }`}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )}

        {showAccountFilterBar && (
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5" role="tablist" aria-label="Filter by account">
            <button
              type="button"
              role="tab"
              aria-selected={accountFilter === null}
              onClick={() => setAccountFilter(null)}
              className={`h-6 shrink-0 rounded-md px-2 text-xs transition-colors ${
                accountFilter === null ? 'bg-hover font-medium text-text' : 'text-muted hover:bg-hover hover:text-text'
              }`}
            >
              All accounts
            </button>
            {accounts.map((account) => {
              const active = accountFilter === account.id
              const shortLabel = account.email.split('@')[0] || account.email
              return (
                <button
                  key={account.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setAccountFilter(active ? null : account.id)}
                  className={`flex h-6 max-w-[140px] shrink-0 items-center gap-1.5 rounded-md px-2 text-xs transition-colors ${
                    active ? 'bg-hover font-medium text-text' : 'text-muted hover:bg-hover hover:text-text'
                  }`}
                >
                  <AccountMark color={account.color} title={account.email} size="sm" />
                  <span className="truncate font-mono text-2xs">{shortLabel}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {showingDrafts
          ? visibleDrafts.map((draft) => (
              <DraftRow key={draft.id} draft={draft} selected={draft.id === composerId} onContextMenu={openDraftMenu} />
            ))
          : threads.map((thread) => (
              <ThreadRow
                key={thread.threadKey}
                thread={thread}
                selected={thread.threadKey === selectedKey}
                showAccounts={accounts.length > 1 && !activeAccountId}
                showViewBadge={view.id === 'search'}
                onContextMenu={openThreadMenu}
              />
            ))}
        {size === 0 && <p className="px-4 py-10 text-center text-faint">{EMPTY_TEXT[view.id] ?? (isFilterView(view.id) ? `No mail matches “${title}” right now.` : 'Nothing here.')}</p>}
      </div>

      <ContextMenu state={contextMenu} onClose={() => setContextMenu(null)} />
    </section>
  )
}
