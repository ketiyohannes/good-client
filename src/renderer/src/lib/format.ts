import type { EntityState } from '@shared/types'

const DAY = 86_400_000

/** Compact timestamp for list rows: time today, weekday this week, date otherwise. */
export function shortTime(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp)
  const today = new Date(now)
  if (date.toDateString() === today.toDateString()) {
    return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  }
  if (now - timestamp < 6 * DAY) return date.toLocaleDateString('en-US', { weekday: 'short' })
  const sameYear = date.getFullYear() === today.getFullYear()
  return date.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: '2-digit' })
}

export function fullTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Removes the forge decorations that the row already shows as an entity reference. */
export function cleanSubject(subject: string, hasEntity: boolean): string {
  if (!hasEntity) return subject
  return subject
    .replace(/^(Re:\s*)?\[[\w.-]+\/[\w.-]+\]\s*/i, '')
    .replace(/\s*\((PR|Issue|Discussion) #\d+\)\s*$/, '')
    .replace(/^Run (failed|cancell?ed|succeeded|skipped):\s*/i, '')
}

export const STATE_LABEL: Record<EntityState, string> = {
  open: 'Open',
  merged: 'Merged',
  closed: 'Closed',
  approved: 'Approved',
  changes_requested: 'Changes requested',
  failed: 'Failed',
  passed: 'Passed',
  cancelled: 'Cancelled',
  running: 'Running'
}

export const STATE_TONE: Record<EntityState, string> = {
  open: 'text-ok',
  merged: 'text-merged',
  closed: 'text-bad',
  approved: 'text-ok',
  changes_requested: 'text-warn',
  failed: 'text-bad',
  passed: 'text-ok',
  cancelled: 'text-faint',
  running: 'text-info'
}

export interface SnoozeOption {
  label: string
  until: () => number
}

function at(daysAhead: number, hour: number): number {
  const date = new Date()
  date.setDate(date.getDate() + daysAhead)
  date.setHours(hour, 0, 0, 0)
  return date.getTime()
}

export const LATER_OPTIONS: SnoozeOption[] = [
  { label: 'In 3 hours', until: () => Date.now() + 3 * 3_600_000 },
  { label: 'Tomorrow, 08:00', until: () => at(1, 8) },
  { label: 'Monday, 08:00', until: () => at(((8 - new Date().getDay()) % 7) || 7, 8) }
]
