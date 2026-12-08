import { ChevronRight, type LucideIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export type ContextMenuEntry =
  | { type: 'separator' }
  | {
      type?: 'item'
      label: string
      icon?: LucideIcon
      hint?: string
      tone?: 'default' | 'danger'
      disabled?: boolean
      onSelect?: () => void
      children?: ContextMenuEntry[]
    }

export interface ContextMenuState {
  x: number
  y: number
  items: ContextMenuEntry[]
}

/** Right-click context menu rendered in a portal, auto-clamped to viewport bounds. */
export function ContextMenu({ state, onClose }: { state: ContextMenuState | null; onClose: () => void }) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const [openSub, setOpenSub] = useState<number | null>(null)

  useEffect(() => {
    setOpenSub(null)
  }, [state])

  useLayoutEffect(() => {
    if (!state || !menuRef.current) return
    const rect = menuRef.current.getBoundingClientRect()
    const pad = 8
    const left = Math.max(pad, Math.min(state.x, window.innerWidth - rect.width - pad))
    const top = Math.max(pad, Math.min(state.y, window.innerHeight - rect.height - pad))
    setPos({ left, top })
  }, [state])

  useEffect(() => {
    if (!state) return
    const onDown = (event: MouseEvent): void => {
      if (!menuRef.current?.contains(event.target as Node)) onClose()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    const onScroll = (): void => onClose()
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [state, onClose])

  if (!state) return null

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(event) => event.preventDefault()}
      className="rise elevated-sm fixed z-50 min-w-[210px] rounded-lg border border-line bg-raised p-1 text-base text-text"
    >
      {state.items.map((entry, index) => {
        if (entry.type === 'separator') {
          return <div key={`sep-${index}`} role="separator" className="my-1 h-px bg-line/70" />
        }
        const Icon = entry.icon
        const hasChildren = Boolean(entry.children && entry.children.length > 0)
        return (
          <div
            key={`${entry.label}-${index}`}
            className="relative"
            onMouseEnter={() => setOpenSub(hasChildren ? index : null)}
          >
            <button
              type="button"
              role="menuitem"
              disabled={entry.disabled}
              onClick={() => {
                if (hasChildren) {
                  setOpenSub(openSub === index ? null : index)
                  return
                }
                onClose()
                entry.onSelect?.()
              }}
              className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left transition-colors disabled:pointer-events-none disabled:opacity-40 ${
                entry.tone === 'danger' ? 'text-bad hover:bg-bad/10' : 'text-text hover:bg-hover'
              }`}
            >
              {Icon && <Icon size={13} strokeWidth={1.9} className={entry.tone === 'danger' ? 'shrink-0 text-bad' : 'shrink-0 text-muted'} />}
              <span className="flex-1 truncate">{entry.label}</span>
              {entry.hint && <span className="font-mono text-2xs text-faint">{entry.hint}</span>}
              {hasChildren && <ChevronRight size={12} className="shrink-0 text-faint" />}
            </button>
            {hasChildren && openSub === index && (
              <div
                role="menu"
                className="rise elevated-sm absolute left-full top-0 ml-1 max-h-[300px] min-w-[180px] overflow-y-auto rounded-lg border border-line bg-raised p-1"
              >
                {entry.children!.map((child, childIndex) => {
                  if (child.type === 'separator') {
                    return <div key={`sub-sep-${childIndex}`} role="separator" className="my-1 h-px bg-line/70" />
                  }
                  const ChildIcon = child.icon
                  return (
                    <button
                      key={`${child.label}-${childIndex}`}
                      type="button"
                      role="menuitem"
                      disabled={child.disabled}
                      onClick={() => {
                        onClose()
                        child.onSelect?.()
                      }}
                      className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left transition-colors disabled:pointer-events-none disabled:opacity-40 ${
                        child.tone === 'danger' ? 'text-bad hover:bg-bad/10' : 'text-text hover:bg-hover'
                      }`}
                    >
                      {ChildIcon && <ChildIcon size={13} strokeWidth={1.9} className="shrink-0 text-muted" />}
                      <span className="flex-1 truncate">{child.label}</span>
                      {child.hint && <span className="font-mono text-2xs text-faint">{child.hint}</span>}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>,
    document.body
  )
}
