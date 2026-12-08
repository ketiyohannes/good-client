import { X } from 'lucide-react'
import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react'
import { Assistant } from './components/Assistant'
import { CommandPalette } from './components/CommandPalette'
import { Reader } from './components/Reader'
import { Settings } from './components/settings/Settings'
import { Sidebar } from './components/Sidebar'
import { ThreadList } from './components/ThreadList'
import { isMac } from './lib/api'
import { LATER_OPTIONS } from './lib/format'
import { useApp } from './lib/state'
import { Button, Dialog, IconButton, Kbd } from './components/ui'

const SHORTCUTS: [string, string][] = [
  ['J / K', 'Next / previous thread'],
  ['E', 'Archive'],
  ['H', 'Snooze until tomorrow'],
  ['S', 'Star'],
  ['U', 'Mark unread'],
  ['#', 'Delete'],
  ['R / A / F', 'Reply / reply all / forward'],
  ['C / ⌘N', 'New message'],
  ['/ or ⌘⇧F', 'Global email search'],
  [`${isMac ? '⌘' : 'Ctrl'} K`, 'Command palette'],
  [`${isMac ? '⌘' : 'Ctrl'} J`, 'Agent panel'],
  [`${isMac ? '⌘' : 'Ctrl'} ,`, 'Settings'],
  [`${isMac ? '⌘' : 'Ctrl'} ↵`, 'Send (in the composer)'],
  ['Esc', 'Close']
]

function Shortcuts() {
  const setOverlay = useApp((state) => state.setOverlay)
  return (
    <Dialog label="Keyboard shortcuts" onClose={() => setOverlay(null)} className="w-[400px] p-5">
      <h2 className="mb-3 text-lg font-semibold">Keyboard shortcuts</h2>
      {SHORTCUTS.map(([keys, label]) => (
        <div key={keys} className="flex h-7 items-center border-b border-line/60 last:border-b-0">
          <span className="flex-1 text-muted">{label}</span>
          <Kbd className="text-text">{keys}</Kbd>
        </div>
      ))}
    </Dialog>
  )
}

function Toasts() {
  const toasts = useApp((state) => state.toasts)
  const dismiss = useApp((state) => state.dismissToast)
  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={`rise elevated-sm pointer-events-auto flex max-w-[560px] items-center gap-2 rounded-lg border bg-raised py-1 pl-3.5 pr-1 ${
            toast.tone === 'error' ? 'border-bad/50' : 'border-line'
          }`}
        >
          <span className={`selectable mr-1 ${toast.tone === 'error' ? 'text-bad' : ''}`}>{toast.message}</span>
          {toast.action && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                toast.action!.run()
                dismiss(toast.id)
              }}
            >
              {toast.action.label}
            </Button>
          )}
          <IconButton icon={X} label="Dismiss" onClick={() => dismiss(toast.id)} />
        </div>
      ))}
    </div>
  )
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return Boolean(element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT' || element.isContentEditable))
}

function useShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const app = useApp.getState()
      const command = isMac ? event.metaKey : event.ctrlKey

      if (command && event.key === 'k') return (event.preventDefault(), app.setOverlay(app.overlay === 'palette' ? null : 'palette'))
      if (command && event.key === 'j') return (event.preventDefault(), app.toggleAssistant())
      if (command && event.key === ',') return (event.preventDefault(), app.setOverlay('settings'))
      if (command && event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        if (app.overlay) app.setOverlay(null)
        const input = document.getElementById('search-input') as HTMLInputElement | null
        input?.focus()
        input?.select()
        return
      }
      if (command && event.key.toLowerCase() === 'n') return (event.preventDefault(), void app.compose())
      if (event.key === 'Escape') {
        if (app.overlay) return app.setOverlay(null)
        if (isTyping(event.target)) return (event.target as HTMLElement).blur()
        if (app.composerId) return app.openComposer(null)
        return void app.select(null)
      }
      if (app.overlay || command || event.altKey || isTyping(event.target)) return

      const actions: Record<string, () => void> = {
        j: () => app.move(1),
        k: () => app.move(-1),
        ArrowDown: () => app.move(1),
        ArrowUp: () => app.move(-1),
        e: () => void app.act({ type: 'archive' }),
        s: () => {
          const starred = app.messages.some((message) => message.starred)
          void app.act({ type: starred ? 'unstar' : 'star' })
        },
        u: () => void app.act({ type: 'unread' }),
        h: () => void app.act({ type: 'snooze', until: LATER_OPTIONS[1]!.until() }),
        '#': () => void app.act({ type: 'trash' }),
        r: () => void app.reply('reply'),
        a: () => void app.reply('replyAll'),
        f: () => void app.reply('forward'),
        c: () => void app.compose(),
        '/': () => document.getElementById('search-input')?.focus(),
        '?': () => app.setOverlay('shortcuts')
      }
      const action = actions[event.key]
      if (action) {
        event.preventDefault()
        action()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Handled by fallback UI.
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="grid h-full place-items-center bg-bg px-6 text-text">
        <div className="max-w-[420px] rounded-xl border border-line bg-raised p-6">
          <h2 className="text-lg font-semibold">Something went wrong</h2>
          <p className="selectable mt-2 text-sm text-muted">{this.state.error.message}</p>
          <div className="mt-4 flex gap-2">
            <Button variant="primary" onClick={() => window.location.reload()}>
              Reload Good Client
            </Button>
          </div>
        </div>
      </div>
    )
  }
}

export function App() {
  const ready = useApp((state) => state.ready)
  const overlay = useApp((state) => state.overlay)
  const assistantOpen = useApp((state) => state.assistantOpen)
  const init = useApp((state) => state.init)

  useEffect(() => void init(), [init])
  useShortcuts()

  if (!ready) return <div className="drag h-full bg-bg" />
  return (
    <ErrorBoundary>
      <div className="flex h-full">
        <Sidebar />
        <ThreadList />
        <Reader />
        {assistantOpen && <Assistant />}
        {overlay === 'settings' && <Settings />}
        {overlay === 'palette' && <CommandPalette />}
        {overlay === 'shortcuts' && <Shortcuts />}
        <Toasts />
      </div>
    </ErrorBoundary>
  )
}
