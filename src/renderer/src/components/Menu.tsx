import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ICON_BUTTON_CLASS } from './ui'

interface MenuProps {
  /** Rendered inside the trigger button. */
  trigger: ReactNode
  title: string
  align?: 'left' | 'right'
  /** Opens upward, for triggers near the bottom of the window. */
  up?: boolean
  /** Defaults to the standard icon-button look. */
  triggerClassName?: string
  children: (close: () => void) => ReactNode
}

/** A small popover that closes on outside click or Escape. */
export function Menu({ trigger, title, align = 'right', up = false, triggerClassName = ICON_BUTTON_CLASS, children }: MenuProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent): void => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
<button type="button" title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)} className={triggerClassName}>
        {trigger}
      </button>
      {open && (
        <div
          role="menu"
          className={`rise elevated-sm absolute z-30 min-w-[190px] rounded-lg border border-line bg-raised p-1 ${
            align === 'right' ? 'right-0' : 'left-0'
          } ${up ? 'bottom-full mb-1' : 'top-full mt-1'}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

export function MenuItem({ onClick, children, hint }: { onClick: () => void; children: ReactNode; hint?: string }) {
  return (
    <button role="menuitem" onClick={onClick} className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left transition-colors hover:bg-hover">
      <span className="flex-1 truncate">{children}</span>
      {hint && <span className="font-mono text-2xs text-faint">{hint}</span>}
    </button>
  )
}
