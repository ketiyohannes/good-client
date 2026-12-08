import { Archive, ArchiveRestore, Clock, Copy, ExternalLink, FolderInput, Forward, MailOpen, Paperclip, Reply, ReplyAll, Sparkles, Star, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Message } from '@shared/types'
import { runAi } from '../lib/ai'
import { call } from '../lib/api'
import { LATER_OPTIONS, cleanSubject, fileSize, fullTime, shortTime } from '../lib/format'
import { renderMarkdown } from '../lib/markdown'
import { accountById, errorText, useApp } from '../lib/state'
import { sortedViews } from '../lib/views'
import { Composer } from './Composer'
import { ContextMenu, type ContextMenuEntry, type ContextMenuState } from './ContextMenu'
import { Menu, MenuItem } from './Menu'
import { MessageBody } from './MessageBody'
import { StateBadge } from './ThreadList'
import { AccountMark, Button, Checkbox, IconButton, Kbd, Notice, SectionLabel } from './ui'

function MessageCard({
  message,
  expandedByDefault,
  onContextMenu
}: {
  message: Message
  expandedByDefault: boolean
  onContextMenu: (event: React.MouseEvent, message: Message) => void
}) {
  const accounts = useApp((state) => state.accounts)
  const reply = useApp((state) => state.reply)
  const toast = useApp((state) => state.toast)
  const [expanded, setExpanded] = useState(expandedByDefault)
  const account = accountById(accounts, message.accountId)
  const sent = message.folderRole === 'sent'

  const save = (index: number): void => {
    call('attachments.save', message.id, index)
      .then((path) => path && toast(`Saved to ${path}`))
      .catch((error: unknown) => toast(errorText(error), 'error'))
  }

  return (
    <article className="border-b border-line/60 last:border-b-0" onContextMenu={(event) => onContextMenu(event, message)}>
      <header onClick={() => setExpanded((value) => !value)} className="flex cursor-pointer items-center gap-2.5 px-6 py-3 transition-colors hover:bg-hover">
        {account && accounts.length > 1 && <AccountMark color={account.color} title={account.email} size="sm" />}
        <span className={`shrink-0 font-semibold ${sent ? 'text-accent-text' : ''}`}>{sent ? 'You' : message.from.name || message.from.address}</span>
        {expanded ? (
          <span className="selectable min-w-0 flex-1 truncate font-mono text-xs text-faint">
            {sent ? `to ${message.to.map((entry) => entry.address).join(', ')}` : message.from.address}
            {account && accounts.length > 1 && !sent && ` → ${account.email}`}
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-muted">{message.snippet}</span>
        )}
        <span className="shrink-0 font-mono text-xs text-faint" title={fullTime(message.date)}>
          {shortTime(message.date)}
        </span>
      </header>
      {expanded && (
        <div className="px-6 pb-5">
          <MessageBody message={message} />
          {message.attachments.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {message.attachments.map((attachment, index) => (
                <Button key={`${attachment.filename}-${index}`} size="sm" icon={Paperclip} onClick={() => save(index)} title="Save attachment">
                  <span className="max-w-[220px] truncate text-text">{attachment.filename}</span>
                  <span className="font-mono text-2xs text-faint">{fileSize(attachment.size)}</span>
                </Button>
              ))}
            </div>
          )}
          {!sent && (
            <div className="-ml-2.5 mt-3 flex gap-1">
              <Button variant="ghost" size="sm" icon={Reply} onClick={() => void reply('reply', message.id)}>
                Reply
              </Button>
              <Button variant="ghost" size="sm" icon={Forward} onClick={() => void reply('forward', message.id)}>
                Forward
              </Button>
            </div>
          )}
        </div>
      )}
    </article>
  )
}

function Summary({ threadKey, onClose }: { threadKey: string; onClose: () => void }) {
  const [text, setText] = useState('')
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    const run = runAi({ kind: 'summarize', threadKey }, setText)
    run.result.then(setText).catch((error: unknown) => setFailed(errorText(error)))
    return () => run.cancel()
  }, [threadKey])

  return (
    <div className="rise mx-6 mt-4 rounded-lg border border-accent-text/25 bg-accent-text/[0.06] py-2 pl-4 pr-2">
      <div className="flex items-center gap-2 text-accent-text">
        <Sparkles size={13} className={text || failed ? '' : 'pulse-dot'} />
        <SectionLabel className="flex-1 !text-accent-text">Summary</SectionLabel>
        <IconButton icon={X} label="Close summary" onClick={onClose} />
      </div>
      <div className="pb-1.5 pr-2">
        {failed ? <Notice>{failed}</Notice> : text ? <div className="prose-mail selectable" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} /> : <p className="text-faint">Reading the thread…</p>}
      </div>
    </div>
  )
}

function Welcome() {
  const hasAccounts = useApp((state) => state.accounts.length > 0)
  const setOverlay = useApp((state) => state.setOverlay)
  const toast = useApp((state) => state.toast)
  if (hasAccounts) {
    return (
      <div className="grid flex-1 place-items-center">
        <div className="text-center font-mono text-xs leading-6 text-faint">
          <div>
            <Kbd className="text-muted">J</Kbd> / <Kbd className="text-muted">K</Kbd> move · <Kbd className="text-muted">E</Kbd> archive · <Kbd className="text-muted">R</Kbd> reply
          </div>
          <div>
            <Kbd className="text-muted">⌘K</Kbd> commands · <Kbd className="text-muted">?</Kbd> all shortcuts
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className="grid flex-1 place-items-center px-10">
      <div className="max-w-[440px]">
        <div className="mb-5 flex items-center gap-2.5">
          <img src="./icon.png" alt="Good Client" className="size-8 shrink-0" />
          <SectionLabel className="!text-accent-text">Good Client</SectionLabel>
        </div>
        <h2 className="text-2xl font-semibold tracking-tight">One inbox for every account, sorted by filters you control.</h2>
        <p className="mt-4 text-md text-muted">
          Sign in to as many accounts as you like; they all land in the same place. Filters give pull requests, pipelines, receipts, or
          anything else you define its own view, and everything else stays in the inbox.
        </p>
        <div className="mt-7 flex gap-2">
          <Button variant="primary" onClick={() => setOverlay('settings', 'accounts')}>
            Add an account
          </Button>
          <Button onClick={() => void call('accounts.addDemo').catch((error: unknown) => toast(errorText(error), 'error'))}>Explore with demo mail</Button>
        </div>
      </div>
    </div>
  )
}

export function Reader() {
  const selectedKey = useApp((state) => state.selectedKey)
  const messages = useApp((state) => state.messages)
  const thread = useApp((state) => state.threads.find((item) => item.threadKey === state.selectedKey))
  const composerId = useApp((state) => state.composerId)
  const view = useApp((state) => state.view.id)
  const agentActive = useApp((state) => Boolean(state.agent?.active))
  const act = useApp((state) => state.act)
  const reply = useApp((state) => state.reply)
  const copyText = useApp((state) => state.copyText)
  const filters = useApp((state) => state.filters)
  const [summaryFor, setSummaryFor] = useState<string | null>(null)
  const [always, setAlways] = useState(false)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)

  const openMessageMenu = (event: React.MouseEvent, message: Message): void => {
    // If the user has text selected inside the message, let them copy the selection directly.
    const selectedText = window.getSelection()?.toString().trim() ?? ''
    event.preventDefault()
    const items: ContextMenuEntry[] = [
      ...(selectedText
        ? [
            {
              label: 'Copy selection',
              icon: Copy,
              onSelect: () => copyText(selectedText, 'Copied selection')
            } satisfies ContextMenuEntry,
            { type: 'separator' } satisfies ContextMenuEntry
          ]
        : []),
      {
        label: 'Reply',
        icon: Reply,
        hint: 'R',
        onSelect: () => void reply('reply', message.id)
      },
      {
        label: 'Reply all',
        icon: ReplyAll,
        hint: 'A',
        onSelect: () => void reply('replyAll', message.id)
      },
      {
        label: 'Forward',
        icon: Forward,
        hint: 'F',
        onSelect: () => void reply('forward', message.id)
      },
      { type: 'separator' },
      {
        label: `Copy ${message.from.address}`,
        icon: Copy,
        onSelect: () => copyText(message.from.address, 'Copied email address')
      },
      {
        label: 'Copy subject',
        icon: Copy,
        onSelect: () => copyText(message.subject, 'Copied subject')
      },
      {
        label: 'Copy message text',
        icon: Copy,
        disabled: !message.bodyText.trim(),
        onSelect: () => copyText(message.bodyText, 'Copied message text')
      },
      ...(message.entityUrl
        ? [
            {
              label: 'Copy link',
              icon: ExternalLink,
              onSelect: () => copyText(message.entityUrl!, 'Copied link')
            } satisfies ContextMenuEntry
          ]
        : []),
      { type: 'separator' },
      {
        label: 'Mark thread unread',
        icon: MailOpen,
        hint: 'U',
        onSelect: () => void act({ type: 'unread' })
      },
      {
        label: view === 'archive' ? 'Move back to inbox' : 'Archive thread',
        icon: view === 'archive' ? ArchiveRestore : Archive,
        hint: 'E',
        onSelect: () => void act({ type: view === 'archive' ? 'unarchive' : 'archive' })
      },
      {
        label: 'Delete thread',
        icon: Trash2,
        hint: '#',
        tone: 'danger',
        onSelect: () => void act({ type: 'trash' })
      }
    ]
    setContextMenu({ x: event.clientX, y: event.clientY, items })
  }

  if (!selectedKey) {
    return (
      <main className="flex min-w-0 flex-1 flex-col bg-bg">
        <div className="drag h-12 shrink-0 border-b border-line" />
        {composerId ? <Composer key={composerId} draftId={composerId} variant="page" /> : <Welcome />}
      </main>
    )
  }

  const latest = messages.at(-1)
  const entity = messages.find((message) => message.entityRef)
  const starred = messages.some((message) => message.starred)
  const archived = view === 'archive'
  const snoozed = view === 'snoozed'

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-bg">
      <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-line px-4">
        {archived ? (
          <IconButton icon={ArchiveRestore} label="Move back to inbox" onClick={() => void act({ type: 'unarchive' })} />
        ) : (
          <IconButton icon={Archive} label="Archive (E)" onClick={() => void act({ type: 'archive' })} />
        )}
        {snoozed ? (
          <IconButton icon={Clock} label="Stop snoozing" active onClick={() => void act({ type: 'unsnooze' })} />
        ) : (
          <Menu title="Snooze (H)" align="left" trigger={<Clock size={15} strokeWidth={1.9} />}>
            {(close) =>
              LATER_OPTIONS.map((option) => (
                <MenuItem
                  key={option.label}
                  onClick={() => {
                    close()
                    void act({ type: 'snooze', until: option.until() })
                  }}
                >
                  {option.label}
                </MenuItem>
              ))
            }
          </Menu>
        )}
        <Menu title="Move to another view" align="left" trigger={<FolderInput size={15} strokeWidth={1.9} />}>
          {(close) => (
            <>
              {sortedViews(filters)
                .filter((target) => target.id !== latest?.filterId)
                .map((target) => (
                  <MenuItem
                    key={target.id}
                    onClick={() => {
                      close()
                      void act({ type: 'move', filterId: target.id, always })
                    }}
                  >
                    {target.label}
                  </MenuItem>
                ))}
              <div className="mt-1 border-t border-line px-2 pb-1 pt-2">
                <Checkbox checked={always} onChange={setAlways}>
                  Always for this sender
                </Checkbox>
              </div>
            </>
          )}
        </Menu>
        <IconButton icon={Star} label="Star (S)" active={starred} onClick={() => void act({ type: starred ? 'unstar' : 'star' })} />
        <IconButton icon={MailOpen} label="Mark unread (U)" onClick={() => void act({ type: 'unread' })} />
        <IconButton icon={Trash2} label="Delete (#)" tone="danger" onClick={() => void act({ type: 'trash' })} />
        <div className="drag flex-1 self-stretch" />
        {agentActive && (
          <Button variant="ghost" size="sm" icon={Sparkles} onClick={() => setSummaryFor(selectedKey)}>
            Summarize
          </Button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="px-6 pb-3 pt-5">
          <h2 className="selectable text-xl font-semibold tracking-tight">
            {cleanSubject(latest?.subject ?? thread?.subject ?? '', Boolean(entity))}
          </h2>
          {entity && (
            <div className="mt-1.5 flex items-center gap-3">
              <span className="selectable font-mono text-xs text-muted">{entity.entityRef}</span>
              {thread?.entityState && <StateBadge state={thread.entityState} />}
              {entity.entityUrl && (
                <a href={entity.entityUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 font-mono text-xs text-accent-text hover:underline">
                  View on web <ExternalLink size={11} />
                </a>
              )}
            </div>
          )}
        </div>

        {summaryFor === selectedKey && <Summary threadKey={selectedKey} onClose={() => setSummaryFor(null)} />}

        <div className="mt-2 border-t border-line/60">
          {messages.map((message, index) => (
            <MessageCard
              key={message.id}
              message={message}
              expandedByDefault={index === messages.length - 1 || !message.seen}
              onContextMenu={openMessageMenu}
            />
          ))}
        </div>

        <div className="px-6 pb-8 pt-4">
          {composerId ? (
            <Composer key={composerId} draftId={composerId} variant="inline" />
          ) : (
            <div className="flex gap-2">
              {(
                [
                  ['reply', 'Reply', Reply, 'R'],
                  ['replyAll', 'Reply all', ReplyAll, 'A'],
                  ['forward', 'Forward', Forward, 'F']
                ] as const
              ).map(([mode, label, Icon, key]) => (
                <Button key={mode} icon={Icon} onClick={() => void reply(mode)}>
                  {label}
                  <Kbd>{key}</Kbd>
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>
      <ContextMenu state={contextMenu} onClose={() => setContextMenu(null)} />
    </main>
  )
}
