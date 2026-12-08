import { ArrowDownToLine, Check, CheckCheck, MessageSquarePlus, Monitor, Moon, PenLine, Plus, RefreshCw, RotateCw, Settings as SettingsIcon, SlidersHorizontal, Sparkles, Sun } from 'lucide-react'
import { useState } from 'react'
import { SYSTEM_VIEWS, type Settings } from '@shared/types'
import { call, isMac } from '../lib/api'
import { useApp, type ViewRef } from '../lib/state'
import { isFilterView, sortedViews, viewIcon } from '../lib/views'
import { ContextMenu, type ContextMenuEntry, type ContextMenuState } from './ContextMenu'
import { Menu, MenuItem } from './Menu'
import { AccountMark, Button, IconButton, SectionLabel } from './ui'

function NavItem({
  view,
  label,
  indent = false,
  onContextMenu
}: {
  view: ViewRef
  label: string
  indent?: boolean
  onContextMenu: (event: React.MouseEvent, view: ViewRef, label: string, count: number) => void
}) {
  const current = useApp((state) => state.view)
  const accountFilter = useApp((state) => state.accountFilter)
  const effectiveScope = view.accountId ?? (view.id === 'drafts' ? '*' : accountFilter ?? '*')
  const count = useApp((state) => state.counts[`${effectiveScope}:${view.id}`] ?? 0)
  const filters = useApp((state) => state.filters)
  const setView = useApp((state) => state.setView)
  const active = current.id === view.id && current.accountId === view.accountId
  const Icon = viewIcon(view.id, filters)

  return (
    <button
      onClick={() => setView(view)}
      onContextMenu={(event) => onContextMenu(event, view, label, count)}
      aria-current={active ? 'page' : undefined}
      className={`group flex h-7 w-full items-center gap-2.5 rounded-md pr-2 text-left transition-colors ${indent ? 'pl-5' : 'pl-2'} ${
        active ? 'bg-hover text-text' : 'text-muted hover:bg-hover hover:text-text'
      }`}
    >
      <Icon size={14} strokeWidth={1.9} className={`shrink-0 ${active ? 'text-accent-text' : 'text-faint group-hover:text-muted'}`} />
      <span className="flex-1 truncate">{label}</span>
      {count > 0 && <span className={`font-mono text-xs ${active ? 'text-accent-text' : 'text-faint'}`}>{count}</span>}
    </button>
  )
}

function GroupHeader({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex h-7 items-center gap-2 pl-2 pr-0.5 pt-1">
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      {action}
    </div>
  )
}

const THEME_OPTIONS: { value: Settings['theme']; label: string; icon: typeof Monitor }[] = [
  { value: 'system', label: 'Follow device', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon }
]

export function Sidebar() {
  const accounts = useApp((state) => state.accounts)
  const filters = useApp((state) => state.filters)
  const grouping = useApp((state) => state.settings.grouping)
  const theme = useApp((state) => state.settings.theme)
  const systemDark = useApp((state) => state.systemDark)
  const accountFilter = useApp((state) => state.accountFilter)
  const updateSettings = useApp((state) => state.updateSettings)
  const markAllRead = useApp((state) => state.markAllRead)
  const syncing = useApp((state) => Object.values(state.syncing).some(Boolean))
  const agent = useApp((state) => state.agent)
  const update = useApp((state) => state.update)
  const compose = useApp((state) => state.compose)
  const setOverlay = useApp((state) => state.setOverlay)
  const toggleAssistant = useApp((state) => state.toggleAssistant)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)

  const failing = accounts.filter((account) => account.syncError)
  const views = sortedViews(filters)
  const ThemeIcon = theme === 'system' ? Monitor : theme === 'light' ? Sun : Moon
  const themeTooltip =
    theme === 'system' ? `Appearance: Device (${systemDark ? 'Dark' : 'Light'})` : `Appearance: ${theme === 'light' ? 'Light' : 'Dark'}`

  const addFilter = (
    <button
      onClick={() => setOverlay('settings', 'filters')}
      title="Add or edit filters"
      aria-label="Add or edit filters"
      className="grid size-5 shrink-0 place-items-center rounded text-faint transition-colors hover:bg-hover hover:text-text"
    >
      <Plus size={13} />
    </button>
  )

  const openViewMenu = (event: React.MouseEvent, target: ViewRef, label: string, count: number): void => {
    event.preventDefault()
    const scoped: ViewRef = { id: target.id, accountId: target.accountId ?? accountFilter ?? undefined }
    const items: ContextMenuEntry[] = [
      ...(target.id !== 'drafts'
        ? [
            {
              label: `Mark all in ${label} as read`,
              icon: CheckCheck,
              disabled: count === 0 && target.id !== 'starred' && target.id !== 'archive',
              onSelect: () => void markAllRead(scoped)
            } satisfies ContextMenuEntry
          ]
        : []),
      {
        label: target.accountId ? 'Sync this account' : 'Sync all accounts',
        icon: RefreshCw,
        onSelect: () => void call('accounts.sync', target.accountId)
      },
      ...(isFilterView(target.id)
        ? [
            { type: 'separator' } satisfies ContextMenuEntry,
            {
              label: 'Edit filters…',
              icon: SlidersHorizontal,
              onSelect: () => setOverlay('settings', 'filters')
            } satisfies ContextMenuEntry
          ]
        : [])
    ]
    setContextMenu({ x: event.clientX, y: event.clientY, items })
  }

  return (
    <aside className="flex w-[232px] shrink-0 flex-col border-r border-line bg-bg">
      <div className={`drag flex h-12 shrink-0 items-center justify-end px-3 ${isMac ? 'pl-20' : ''}`}>
        <Button variant="primary" size="sm" icon={PenLine} onClick={() => void compose()} title="New message (C)" className="no-drag">
          Compose
        </Button>
      </div>

      <nav className="flex-1 space-y-3 overflow-y-auto px-2 pb-3">
        {grouping === 'type' ? (
          <div>
            <GroupHeader action={addFilter}>
              <SectionLabel>All accounts</SectionLabel>
            </GroupHeader>
            {views.map((view) => (
              <NavItem key={view.id} view={{ id: view.id }} label={view.label} onContextMenu={openViewMenu} />
            ))}
          </div>
        ) : (
          accounts.map((account, index) => (
            <div key={account.id}>
              <GroupHeader action={index === 0 ? addFilter : undefined}>
                <AccountMark color={account.color} title={account.email} size="sm" />
                <span className="truncate font-mono text-xs text-muted">{account.email}</span>
              </GroupHeader>
              {views.map((view) => (
                <NavItem key={view.id} view={{ id: view.id, accountId: account.id }} label={view.label} indent onContextMenu={openViewMenu} />
              ))}
            </div>
          ))
        )}

        <div>
          <GroupHeader>
            <SectionLabel>Mailbox</SectionLabel>
          </GroupHeader>
          {SYSTEM_VIEWS.map((view) => (
            <NavItem key={view.id} view={{ id: view.id }} label={view.label} onContextMenu={openViewMenu} />
          ))}
        </div>
      </nav>

      <div className="shrink-0 border-t border-line p-2">
        {update && (update.phase === 'available' || update.phase === 'downloading' || update.phase === 'downloaded' || update.phase === 'installing') && (
          <button
            onClick={() => {
              if (update.phase === 'available') {
                if (update.canAutoInstall && update.assetName) void call('update.download')
                else if (update.releaseUrl) void call('shell.openExternal', update.releaseUrl)
                else setOverlay('settings', 'general')
              } else if (update.phase === 'downloaded') {
                void call('update.install')
              }
            }}
            disabled={update.phase === 'downloading' || update.phase === 'installing'}
            className={`mb-1.5 flex w-full flex-col gap-1 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors ${
              update.phase === 'downloaded'
                ? 'bg-accent font-semibold text-accent-ink hover:brightness-105'
                : 'border border-line bg-panel text-text hover:bg-hover'
            }`}
          >
            <span className="flex items-center gap-1.5">
              {update.phase === 'downloaded' || update.phase === 'installing' ? (
                <RotateCw size={13} className={update.phase === 'installing' ? 'animate-spin shrink-0' : 'shrink-0'} />
              ) : (
                <ArrowDownToLine size={13} className="shrink-0 text-accent-text" />
              )}
              <span className="truncate">
                {update.phase === 'available' && `Update v${update.latestVersion} available`}
                {update.phase === 'downloading' && `Downloading v${update.latestVersion}${update.progress !== null ? ` · ${update.progress}%` : '…'}`}
                {update.phase === 'downloaded' && `Restart to install v${update.latestVersion}`}
                {update.phase === 'installing' && `Installing v${update.latestVersion}…`}
              </span>
            </span>
            {update.phase === 'downloading' && update.progress !== null && (
              <span className="block h-1 w-full overflow-hidden rounded-full bg-line">
                <span className="block h-full bg-accent transition-all" style={{ width: `${update.progress}%` }} />
              </span>
            )}
          </button>
        )}
        {failing.length > 0 && (
          <button onClick={() => setOverlay('settings', 'accounts')} className="mb-1 w-full rounded-md bg-bad/10 px-2 py-1.5 text-left text-sm text-bad">
            {failing.length === 1 ? `${failing[0]!.email} is not syncing` : `${failing.length} accounts are not syncing`}
          </button>
        )}
        <div className="flex items-center gap-0.5">
          <button
            onClick={toggleAssistant}
            title={agent?.detail ?? 'Checking for a signed-in agent…'}
            className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm text-muted transition-colors hover:bg-hover hover:text-text"
          >
            <Sparkles size={14} strokeWidth={1.9} className={`shrink-0 ${agent?.active ? 'text-accent-text' : 'text-faint'}`} />
            <span className="truncate">
              {agent?.active
                ? `${agent.activeLabel ?? agent.active}${agent.activeModelName ? ` · ${agent.activeModelName}` : ''}`
                : 'AI unavailable'}
            </span>
          </button>
          <Menu title={themeTooltip} align="left" up trigger={<ThemeIcon size={15} strokeWidth={1.9} />}>
            {(close) =>
              THEME_OPTIONS.map((option) => {
                const Icon = option.icon
                return (
                  <MenuItem
                    key={option.value}
                    onClick={() => {
                      close()
                      void updateSettings({ theme: option.value })
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <Icon size={13} className={theme === option.value ? 'text-accent-text' : 'text-muted'} />
                      <span className="flex-1">{option.label}</span>
                      {theme === option.value && <Check size={12} className="text-accent-text" />}
                    </span>
                  </MenuItem>
                )
              })
            }
          </Menu>
          <IconButton icon={RefreshCw} label="Sync all accounts" spin={syncing} onClick={() => void call('accounts.sync')} />
          <IconButton icon={MessageSquarePlus} label="Send feedback" onClick={() => setOverlay('settings', 'feedback')} />
          <IconButton icon={SettingsIcon} label="Settings" onClick={() => setOverlay('settings')} />
        </div>
      </div>

      <ContextMenu state={contextMenu} onClose={() => setContextMenu(null)} />
    </aside>
  )
}
