import { Check, ChevronDown, Loader2, type LucideIcon } from 'lucide-react'
import { useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'

/**
 * The shared control set. Every button, field, switch, and dialog in the app is built from
 * these, so sizes, radii, colors, and hover behavior stay the same everywhere.
 *
 * Controls come in two heights: `sm` (28px) for toolbars and dense rows, `md` (32px) for forms.
 */

type Size = 'sm' | 'md'
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

const BUTTON_BASE = 'inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md transition-colors disabled:pointer-events-none disabled:opacity-50'
const BUTTON_SIZE: Record<Size, string> = { sm: 'h-7 gap-1.5 px-2.5 text-sm', md: 'h-8 gap-2 px-3' }
const BUTTON_VARIANT: Record<Variant, string> = {
  primary: 'bg-accent font-semibold text-accent-ink hover:brightness-105 active:brightness-95',
  secondary: 'border border-line text-muted hover:border-faint hover:text-text',
  ghost: 'text-muted hover:bg-hover hover:text-text',
  danger: 'bg-bad font-semibold text-bg hover:brightness-105'
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  icon?: LucideIcon
  /** Replaces the icon with a spinner and disables the button. */
  busy?: boolean
}

export function Button({ variant = 'secondary', size = 'md', icon: Icon, busy = false, className = '', children, disabled, type = 'button', ...rest }: ButtonProps) {
  const iconSize = size === 'sm' ? 13 : 14
  return (
    <button type={type} disabled={disabled || busy} className={`${BUTTON_BASE} ${BUTTON_SIZE[size]} ${BUTTON_VARIANT[variant]} ${className}`} {...rest}>
      {busy ? <Loader2 size={iconSize} className="animate-spin" /> : Icon && <Icon size={iconSize} strokeWidth={variant === 'primary' ? 2.2 : 1.9} />}
      {children}
    </button>
  )
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  icon: LucideIcon
  /** Shown as the tooltip and read by screen readers. */
  label: string
  tone?: 'default' | 'danger'
  /** Highlights the button, for toggles that are on. */
  active?: boolean
  spin?: boolean
}

export const ICON_BUTTON_CLASS = 'grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text disabled:pointer-events-none disabled:opacity-30'

export function IconButton({ icon: Icon, label, tone = 'default', active = false, spin = false, className = '', type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      title={label}
      aria-label={label}
      className={`${ICON_BUTTON_CLASS} ${tone === 'danger' ? 'hover:text-bad' : ''} ${active ? 'text-accent-text' : ''} ${className}`}
      {...rest}
    >
      <Icon size={15} strokeWidth={1.9} className={spin ? 'animate-spin' : ''} />
    </button>
  )
}

const FIELD_CLASS = 'selectable w-full rounded-md border border-line bg-bg px-2.5 placeholder:text-faint focus:border-faint disabled:opacity-50'

export function Input({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${FIELD_CLASS} h-8 ${className}`} {...rest} />
}

export function Textarea({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${FIELD_CLASS} resize-none py-2 ${className}`} {...rest} />
}

export function Select({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative inline-flex shrink-0 ${className}`}>
      <select className="h-8 w-full appearance-none rounded-md border border-line bg-bg pl-2.5 pr-7 focus:border-faint" {...rest}>
        {children}
      </select>
      <ChevronDown size={13} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-faint" />
    </span>
  )
}

/** A labelled form control with an optional hint below it. */
export function Field({ label, hint, className = '', children }: { label: string; hint?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-faint">{hint}</span>}
    </label>
  )
}

export function Checkbox({ checked, onChange, children, className = '' }: { checked: boolean; onChange: (value: boolean) => void; children: ReactNode; className?: string }) {
  return (
    <label className={`flex items-center gap-2 text-sm text-muted ${className}`}>
      <span className={`grid size-3.5 shrink-0 place-items-center rounded-[4px] border ${checked ? 'border-accent bg-accent text-accent-ink' : 'border-faint'}`}>
        {checked && <Check size={10} strokeWidth={3.2} />}
      </span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="sr-only" />
      {children}
    </label>
  )
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors ${checked ? 'bg-accent' : 'bg-line'}`}
    >
      <span className={`absolute top-0.5 size-3.5 rounded-full transition-all ${checked ? 'left-4 bg-accent-ink' : 'left-0.5 bg-muted'}`} />
    </button>
  )
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" className="flex h-8 shrink-0 items-center gap-0.5 rounded-md border border-line p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={`h-full rounded-[5px] px-2.5 text-sm transition-colors ${value === option.value ? 'bg-accent font-semibold text-accent-ink' : 'text-muted hover:text-text'}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** The small uppercase heading above a group of rows. */
export function SectionLabel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`font-mono text-2xs uppercase tracking-[0.14em] text-faint ${className}`}>{children}</div>
}

export function Kbd({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <kbd className={`text-2xs text-faint ${className}`}>{children}</kbd>
}

/** An inline message about the state of a form or panel. */
export function Notice({ tone = 'error', children, className = '' }: { tone?: 'error' | 'info'; children: ReactNode; className?: string }) {
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} className={`selectable rounded-md px-3 py-2 text-sm ${tone === 'error' ? 'bg-bad/10 text-bad' : 'bg-hover text-muted'} ${className}`}>
      {children}
    </p>
  )
}

/** The colored square that identifies an account, with an instant hover tooltip showing the email. */
export function AccountMark({ color, title, size = 'md' }: { color: string; title?: string; size?: 'sm' | 'md' }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [tip, setTip] = useState<{ left: number; top: number } | null>(null)

  const show = (): void => {
    if (!title || !ref.current) return
    const rect = ref.current.getBoundingClientRect()
    setTip({ left: rect.left + rect.width / 2, top: rect.top })
  }

  return (
    <>
      <span
        ref={ref}
        onMouseEnter={show}
        onMouseLeave={() => setTip(null)}
        aria-label={title}
        className={`inline-block shrink-0 rounded-[2px] ring-1 ring-black/15 transition-transform ${
          size === 'sm' ? 'size-2' : 'size-2.5'
        } ${title ? 'cursor-default hover:scale-125' : ''}`}
        style={{ background: color }}
      />
      {tip &&
        title &&
        createPortal(
          <span
            role="tooltip"
            style={{ left: Math.max(12, Math.min(tip.left, window.innerWidth - 12)), top: Math.max(36, tip.top - 8) }}
            className="elevated-sm pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-line bg-raised px-2 py-1 font-mono text-xs text-text"
          >
            <span className="mr-1.5 inline-block size-2 rounded-[2px] align-middle" style={{ background: color }} />
            {title}
          </span>,
          document.body
        )}
    </>
  )
}

/** A raised card used for inline editors inside a list or settings page. */
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rise rounded-lg border border-line bg-panel p-4 ${className}`}>{children}</div>
}

interface DialogProps {
  label: string
  onClose: () => void
  /** `top` suits dialogs whose height changes while typing. */
  position?: 'center' | 'top'
  className?: string
  children: ReactNode
}

export function Dialog({ label, onClose, position = 'center', className = '', children }: DialogProps) {
  return (
    <div
      className={`fixed inset-0 z-40 flex justify-center bg-backdrop p-8 ${position === 'center' ? 'items-center' : 'items-start pt-[14vh]'}`}
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div role="dialog" aria-label={label} aria-modal="true" className={`rise elevated overflow-hidden rounded-xl border border-line bg-raised ${className}`}>
        {children}
      </div>
    </div>
  )
}
