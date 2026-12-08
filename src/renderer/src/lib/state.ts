import { create } from 'zustand'
import {
  DEFAULT_SETTINGS,
  INBOX_ID,
  type Account,
  type AgentBackendId,
  type AgentStatus,
  type Draft,
  type Filter,
  type Message,
  type ReplyMode,
  type Settings,
  type ThreadAction,
  type ThreadSummary,
  type UpdateStatus,
  type ViewCounts,
  type ViewId
} from '@shared/types'
import { call, onEvent } from './api'
import { isFilterView } from './views'

/** Electron prefixes errors thrown in the main process with the IPC channel. */
export function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export interface ViewRef {
  id: ViewId
  /** Set when the sidebar is grouped by account. */
  accountId?: string
}

export interface Toast {
  id: number
  message: string
  tone: 'info' | 'error'
  action?: { label: string; run: () => void }
}

export type Overlay = null | 'palette' | 'settings' | 'shortcuts'
export type SettingsTab = 'general' | 'accounts' | 'filters' | 'automation' | 'ai' | 'feedback'

interface AppState {
  ready: boolean
  accounts: Account[]
  /** Every filter in evaluation order, including disabled ones. */
  filters: Filter[]
  settings: Settings
  counts: ViewCounts
  agent: AgentStatus | null
  update: UpdateStatus | null
  syncing: Record<string, boolean>

  view: ViewRef
  /** Optional account filter active across unified views & global search. */
  accountFilter: string | null
  search: string
  /** Reactive mirror of OS dark mode when `settings.theme === 'system'`. */
  systemDark: boolean
  threads: ThreadSummary[]
  selectedKey: string | null
  messages: Message[]

  drafts: Draft[]
  /** The draft open in the composer, if any. */
  composerId: string | null

  overlay: Overlay
  settingsTab: SettingsTab
  assistantOpen: boolean
  toasts: Toast[]

  init(): Promise<void>
  setView(view: ViewRef): void
  setAccountFilter(accountId: string | null): void
  setSearch(search: string): void
  select(threadKey: string | null): Promise<void>
  move(delta: number): void
  act(action: ThreadAction, threadKey?: string): Promise<void>
  markAllRead(view?: ViewRef): Promise<void>
  copyText(text: string, label?: string): void
  compose(): Promise<void>
  reply(mode: ReplyMode, messageId?: string): Promise<void>
  openComposer(draftId: string | null): void
  send(draftId: string, at: number | null): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>
  selectAi(backend: AgentBackendId | 'auto', model?: string | null): Promise<void>
  setOverlay(overlay: Overlay, tab?: SettingsTab): void
  toggleAssistant(): void
  toast(message: string, tone?: Toast['tone'], action?: Toast['action'], durationMs?: number): void
  dismissToast(id: number): void
}

let toastId = 0
let initialized = false
const TOAST_MS = 5_000

function resolveDark(theme: Settings['theme'], systemDark: boolean): boolean {
  return theme === 'dark' || (theme === 'system' && systemDark)
}

function applyTheme(theme: Settings['theme'], systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches): void {
  document.documentElement.dataset.theme = resolveDark(theme, systemDark) ? 'dark' : 'light'
}

export const useApp = create<AppState>((set, get) => {
  const fail = (error: unknown): void => get().toast(errorText(error), 'error')

  function effectiveAccountId(view: ViewRef): string | undefined {
    return view.accountId ?? get().accountFilter ?? undefined
  }

  async function refreshThreads(): Promise<void> {
    const { view, search, accountFilter } = get()
    const accountId = view.accountId ?? accountFilter ?? undefined
    const threads = await call('threads.list', { view: view.id, accountId, search })
    // A slower, older request must not overwrite the list of the view the user moved to.
    if (get().view !== view || get().search !== search || get().accountFilter !== accountFilter) return
    set({ threads })
    const { selectedKey } = get()
    if (selectedKey) {
      const messages = await call('threads.get', selectedKey, accountId)
      if (get().selectedKey === selectedKey) set({ messages })
    }
  }

  const refreshCounts = async (): Promise<void> => set({ counts: await call('threads.counts') })
  const refreshDrafts = async (): Promise<void> => set({ drafts: await call('drafts.list') })
  const refreshAccounts = async (): Promise<void> => set({ accounts: await call('accounts.list') })

  async function refreshFilters(): Promise<void> {
    const filters = await call('filters.list')
    set({ filters })
    // The open view may belong to a filter that was just removed or switched off.
    const { view } = get()
    if (isFilterView(view.id) && !filters.some((filter) => filter.id === view.id && filter.enabled)) {
      get().setView({ id: INBOX_ID, accountId: view.accountId })
    }
  }

  return {
    ready: false,
    accounts: [],
    filters: [],
    settings: DEFAULT_SETTINGS,
    counts: {},
    agent: null,
    update: null,
    syncing: {},
    view: { id: INBOX_ID },
    accountFilter: null,
    search: '',
    systemDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
    threads: [],
    selectedKey: null,
    messages: [],
    drafts: [],
    composerId: null,
    overlay: null,
    settingsTab: 'general',
    assistantOpen: false,
    toasts: [],

    async init() {
      // React StrictMode runs effects twice in development; subscribe to events only once.
      if (initialized) return
      initialized = true
      const [accounts, settings, filters] = await Promise.all([call('accounts.list'), call('settings.get'), call('filters.list')])
      const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
      applyTheme(settings.theme, systemDark)
      set({ accounts, settings, filters, systemDark })
      await Promise.all([refreshThreads(), refreshCounts(), refreshDrafts()])
      set({ ready: true })
      void call('ai.status').then((agent) => set({ agent }))
      void call('update.status').then((update) => set({ update }))

      onEvent('mail:changed', () => void Promise.all([refreshThreads(), refreshCounts()]))
      onEvent('drafts:changed', () => void Promise.all([refreshDrafts(), refreshCounts()]))
      onEvent('filters:changed', () => void Promise.all([refreshFilters(), refreshCounts()]))
      onEvent('accounts:changed', () => {
        void Promise.all([refreshAccounts(), refreshCounts()]).then(() => {
          const filter = get().accountFilter
          if (filter && !get().accounts.some((a) => a.id === filter)) {
            set({ accountFilter: null })
            void refreshThreads()
          }
        })
      })
      onEvent('ai:changed', (agent) => set({ agent }))
      onEvent('update:status', (update) => set({ update }))
      onEvent('theme:system', ({ dark }) => {
        set({ systemDark: dark })
        if (get().settings.theme === 'system') applyTheme('system', dark)
      })
      onEvent('sync:status', (status) => set((state) => ({ syncing: { ...state.syncing, [status.accountId]: status.syncing } })))
      onEvent('ui:openSettings', (tab) => set({ overlay: 'settings', settingsTab: tab }))
      onEvent('toast', (toast) => get().toast(toast.message, toast.tone))
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
        set({ systemDark: event.matches })
        if (get().settings.theme === 'system') applyTheme('system', event.matches)
      })
    },

    setView(view) {
      set({ view, search: '', threads: [], selectedKey: null, messages: [], composerId: null })
      void refreshThreads().catch(fail)
    },

    setAccountFilter(accountId) {
      set({ accountFilter: accountId, selectedKey: null, messages: [], composerId: null })
      void refreshThreads().catch(fail)
    },

    setSearch(search) {
      const trimmed = search.trim()
      const current = get().view
      // Searching always covers all mail; clearing the box returns to the inbox.
      const view: ViewRef = trimmed ? (current.id === 'search' ? current : { id: 'search' }) : current.id === 'search' ? { id: INBOX_ID } : current
      set({ search, view, selectedKey: null, messages: [] })
      void refreshThreads().catch(fail)
    },

    async select(threadKey) {
      if (threadKey === null) {
        set({ selectedKey: null, messages: [] })
        return
      }
      set({ selectedKey: threadKey, composerId: null })
      try {
        const messages = await call('threads.get', threadKey, effectiveAccountId(get().view))
        if (get().selectedKey !== threadKey) return
        set({ messages })
        const pendingReply = get().drafts.find((draft) => draft.threadKey === threadKey && draft.status === 'draft')
        if (pendingReply) set({ composerId: pendingReply.id })
        if (messages.some((message) => !message.seen)) await call('threads.act', [threadKey], { type: 'read' })
      } catch (error) {
        fail(error)
      }
    },

    move(delta) {
      const { threads, selectedKey } = get()
      if (threads.length === 0) return
      const index = threads.findIndex((thread) => thread.threadKey === selectedKey)
      const next = threads[Math.min(threads.length - 1, Math.max(0, index + delta))]
      if (next && next.threadKey !== selectedKey) void get().select(next.threadKey)
    },

    async act(action, threadKey) {
      const key = threadKey ?? get().selectedKey
      if (!key) return
      const removes = ['archive', 'trash', 'snooze', 'move', 'unarchive', 'unsnooze'].includes(action.type)
      if (removes && key === get().selectedKey) {
        const { threads } = get()
        const index = threads.findIndex((thread) => thread.threadKey === key)
        const neighbor = threads[index + 1] ?? threads[index - 1] ?? null
        set({ selectedKey: neighbor?.threadKey ?? null, messages: [], composerId: null })
        if (neighbor) void get().select(neighbor.threadKey)
      }
      try {
        await call('threads.act', [key], action)
      } catch (error) {
        fail(error)
      }
    },

    async markAllRead(targetView) {
      const activeView = targetView ?? get().view
      const accountId = activeView.accountId ?? (targetView ? undefined : get().accountFilter ?? undefined)
      try {
        const count = await call('threads.markAllRead', {
          view: activeView.id,
          accountId,
          search: activeView.id === 'search' ? get().search : undefined
        })
        get().toast(count === 0 ? 'Everything is already read.' : `Marked ${count} ${count === 1 ? 'thread' : 'threads'} as read.`)
      } catch (error) {
        fail(error)
      }
    },

    copyText(text, label = 'Copied') {
      void navigator.clipboard
        .writeText(text)
        .then(() => get().toast(`${label}.`))
        .catch(() => get().toast('Could not copy to clipboard.', 'error'))
    },

    async compose() {
      try {
        const draft = await call('drafts.create', { accountId: effectiveAccountId(get().view) })
        await refreshDrafts()
        set({ composerId: draft.id, selectedKey: null, messages: [] })
      } catch (error) {
        fail(error)
      }
    },

    async reply(mode, messageId) {
      const { messages } = get()
      const target = messageId ?? messages.findLast((message) => message.folderRole === 'inbox')?.id ?? messages.at(-1)?.id
      if (!target) return
      try {
        const draft = await call('drafts.replyTo', target, mode)
        await refreshDrafts()
        set({ composerId: draft.id })
      } catch (error) {
        fail(error)
      }
    },

    openComposer(draftId) {
      set(draftId ? { composerId: draftId, selectedKey: null, messages: [] } : { composerId: null })
    },

    async send(draftId, at) {
      try {
        const draft = await call('drafts.send', draftId, at)
        set({ composerId: null })
        const label = at ? `Scheduled for ${new Date(at).toLocaleString('en-US', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}` : 'Sending…'
        get().toast(label, 'info', {
          label: 'Undo',
          run: () => {
            void call('drafts.cancelSend', draft.id)
              .then(() => set({ composerId: draft.id }))
              .catch(fail)
          }
          // The undo offer disappears when the message actually leaves.
        }, at ? TOAST_MS : get().settings.undoSendSeconds * 1000)
      } catch (error) {
        fail(error)
      }
    },

    async updateSettings(patch) {
      if (patch.theme !== undefined) {
        applyTheme(patch.theme, get().systemDark)
        set((state) => ({ settings: { ...state.settings, theme: patch.theme! } }))
      }
      const settings = await call('settings.set', patch)
      applyTheme(settings.theme, get().systemDark)
      const groupingChanged = settings.grouping !== get().settings.grouping
      set({ settings })
      // Account-scoped views do not exist when grouping by type.
      if (groupingChanged) {
        set({ accountFilter: null })
        get().setView({ id: INBOX_ID })
      }
    },

    async selectAi(backend, model) {
      try {
        const agent = await call('ai.select', backend, model)
        const settings = await call('settings.get')
        set({ agent, settings })
      } catch (error) {
        fail(error)
      }
    },

    setOverlay(overlay, tab) {
      set(tab ? { overlay, settingsTab: tab } : { overlay })
    },

    toggleAssistant() {
      set((state) => ({ assistantOpen: !state.assistantOpen }))
    },

    toast(message, tone = 'info', action, durationMs = TOAST_MS) {
      const id = ++toastId
      set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message, tone, action }] }))
      setTimeout(() => get().dismissToast(id), durationMs)
    },

    dismissToast(id) {
      set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }))
    }
  }
})

export function accountById(accounts: Account[], accountId: string): Account | undefined {
  return accounts.find((account) => account.id === accountId)
}
