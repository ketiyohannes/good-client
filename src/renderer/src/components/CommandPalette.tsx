import { CornerDownLeft } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { SYSTEM_VIEWS } from '@shared/types'
import { call } from '../lib/api'
import { useApp } from '../lib/state'
import { sortedViews } from '../lib/views'
import { Dialog, Kbd } from './ui'

interface Command {
  label: string
  group: string
  hint?: string
  run: () => void
}

export function CommandPalette() {
  const setOverlay = useApp((state) => state.setOverlay)
  const hasThread = useApp((state) => state.selectedKey !== null)
  const grouping = useApp((state) => state.settings.grouping)
  const theme = useApp((state) => state.settings.theme)
  const accounts = useApp((state) => state.accounts)
  const accountFilter = useApp((state) => state.accountFilter)
  const update = useApp((state) => state.update)
  const filters = useApp((state) => state.filters)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)

  const commands = useMemo<Command[]>(() => {
    const app = useApp.getState()
    const views = sortedViews(filters)
    const thread: Command[] = hasThread
      ? [
          { label: 'Reply', group: 'Thread', hint: 'R', run: () => void app.reply('reply') },
          { label: 'Reply all', group: 'Thread', hint: 'A', run: () => void app.reply('replyAll') },
          { label: 'Forward', group: 'Thread', hint: 'F', run: () => void app.reply('forward') },
          { label: 'Archive', group: 'Thread', hint: 'E', run: () => void app.act({ type: 'archive' }) },
          { label: 'Star', group: 'Thread', hint: 'S', run: () => void app.act({ type: 'star' }) },
          { label: 'Mark unread', group: 'Thread', hint: 'U', run: () => void app.act({ type: 'unread' }) },
          { label: 'Delete', group: 'Thread', hint: '#', run: () => void app.act({ type: 'trash' }) },
          ...views.map((view) => ({
            label: `Move to ${view.label}`,
            group: 'Thread',
            run: () => void app.act({ type: 'move', filterId: view.id, always: false })
          }))
        ]
      : []
    return [
      { label: 'New message', group: 'Mail', hint: 'C', run: () => void app.compose() },
      ...thread,
      ...views.map((view) => ({ label: `Go to ${view.label}`, group: 'Go to', run: () => app.setView({ id: view.id }) })),
      ...SYSTEM_VIEWS.map((view) => ({ label: `Go to ${view.label}`, group: 'Go to', run: () => app.setView({ id: view.id }) })),
      { label: 'Ask the agent', group: 'App', hint: '⌘J', run: () => app.toggleAssistant() },
      { label: 'Global email search', group: 'Mail', hint: '⌘⇧F', run: () => document.getElementById('search-input')?.focus() },
      { label: 'Mark all in current view as read', group: 'Mail', run: () => void app.markAllRead() },
      ...(accounts.length > 1
        ? [
            ...(accountFilter
              ? [{ label: 'Filter account: All accounts', group: 'Filter', run: () => app.setAccountFilter(null) }]
              : []),
            ...accounts.map((account) => ({
              label: `Filter account: ${account.email}`,
              group: 'Filter',
              run: () => app.setAccountFilter(account.id)
            }))
          ]
        : []),
      { label: 'Sync all accounts', group: 'App', run: () => void call('accounts.sync') },
      {
        label: grouping === 'type' ? 'Group sidebar by account' : 'Group sidebar by item type',
        group: 'App',
        run: () => void app.updateSettings({ grouping: grouping === 'type' ? 'account' : 'type' })
      },
      {
        label: theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode',
        group: 'App',
        run: () => void app.updateSettings({ theme: theme === 'light' ? 'dark' : 'light' })
      },
      ...(theme !== 'system'
        ? [{ label: 'Use system appearance', group: 'App', run: () => void app.updateSettings({ theme: 'system' }) }]
        : []),
      { label: 'Add account', group: 'App', run: () => app.setOverlay('settings', 'accounts') },
      { label: 'Filters and profiles', group: 'App', run: () => app.setOverlay('settings', 'filters') },
      { label: 'Automation rules', group: 'App', run: () => app.setOverlay('settings', 'automation') },
      { label: 'AI providers & models', group: 'App', run: () => app.setOverlay('settings', 'ai') },
      { label: 'Send feedback', group: 'App', run: () => app.setOverlay('settings', 'feedback') },
      ...(update?.phase === 'downloaded'
        ? [{ label: `Restart to install update v${update.latestVersion}`, group: 'App', run: () => void call('update.install') }]
        : [{ label: 'Check for updates', group: 'App', run: () => void call('update.check').then((s) => app.toast(s.phase === 'available' ? `Update v${s.latestVersion} is available.` : s.phase === 'up_to_date' ? `Good Client v${s.currentVersion} is up to date.` : s.error ?? 'Checked for updates.')) }]),
      { label: 'Settings', group: 'App', hint: '⌘,', run: () => app.setOverlay('settings', 'general') },
      { label: 'Keyboard shortcuts', group: 'App', hint: '?', run: () => app.setOverlay('shortcuts') }
    ]
  }, [hasThread, grouping, theme, accounts, accountFilter, update, filters])

  const results = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const matches = commands.filter((command) => terms.every((term) => command.label.toLowerCase().includes(term)))
    if (query.trim()) {
      matches.push({ label: `Search all mail for “${query.trim()}”`, group: 'Search', run: () => useApp.getState().setSearch(query.trim()) })
    }
    return matches
  }, [commands, query])

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const execute = (command: Command | undefined): void => {
    if (!command) return
    // Close first: a command may open another overlay.
    setOverlay(null)
    command.run()
  }

  return (
    <Dialog label="Command palette" onClose={() => setOverlay(null)} position="top" className="flex max-h-[60vh] w-[560px] flex-col">
      <input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') (event.preventDefault(), setIndex((value) => Math.min(results.length - 1, value + 1)))
          else if (event.key === 'ArrowUp') (event.preventDefault(), setIndex((value) => Math.max(0, value - 1)))
          else if (event.key === 'Enter') execute(results[index])
        }}
        placeholder="Type a command, or search mail…"
        className="h-12 shrink-0 border-b border-line px-4 text-lg placeholder:text-faint"
      />
      <div ref={list} className="overflow-y-auto p-1.5">
        {results.map((command, position) => (
          <button
            key={`${command.group}-${command.label}`}
            data-active={position === index}
            onMouseEnter={() => setIndex(position)}
            onClick={() => execute(command)}
            className={`flex h-8 w-full items-center gap-3 rounded-md px-2.5 text-left ${position === index ? 'bg-hover' : ''}`}
          >
            <span className="w-14 shrink-0 font-mono text-2xs uppercase tracking-[0.14em] text-faint">{command.group}</span>
            <span className="flex-1 truncate">{command.label}</span>
            {position === index ? <CornerDownLeft size={13} className="text-faint" /> : command.hint && <Kbd>{command.hint}</Kbd>}
          </button>
        ))}
      </div>
    </Dialog>
  )
}
