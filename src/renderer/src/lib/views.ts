import {
  Archive,
  Bell,
  Bookmark,
  Briefcase,
  Bug,
  Calendar,
  CircleDot,
  Clock,
  Code,
  FileText,
  GitPullRequest,
  Heart,
  Inbox,
  MessageSquare,
  Newspaper,
  Package,
  Plane,
  Receipt,
  Rocket,
  Search,
  Send,
  ShieldAlert,
  Star,
  Tag,
  Users,
  Workflow,
  Zap,
  type LucideIcon
} from 'lucide-react'
import { INBOX_ID, SYSTEM_VIEWS, type Filter, type FilterIcon, type ViewId } from '@shared/types'

export const FILTER_ICON_COMPONENTS: Record<FilterIcon, LucideIcon> = {
  tag: Tag,
  'pull-request': GitPullRequest,
  workflow: Workflow,
  issue: CircleDot,
  rocket: Rocket,
  shield: ShieldAlert,
  newspaper: Newspaper,
  bell: Bell,
  receipt: Receipt,
  plane: Plane,
  calendar: Calendar,
  users: Users,
  briefcase: Briefcase,
  code: Code,
  bug: Bug,
  package: Package,
  message: MessageSquare,
  bookmark: Bookmark,
  zap: Zap,
  heart: Heart
}

const FIXED_ICONS: Record<string, LucideIcon> = {
  [INBOX_ID]: Inbox,
  starred: Star,
  drafts: FileText,
  snoozed: Clock,
  sent: Send,
  archive: Archive,
  search: Search
}

const FIXED_LABELS: Record<string, string> = {
  [INBOX_ID]: 'Inbox',
  search: 'Search',
  ...Object.fromEntries(SYSTEM_VIEWS.map((view) => [view.id, view.label]))
}

export function isFilterView(id: ViewId): boolean {
  return !(id in FIXED_LABELS)
}

export function viewIcon(id: ViewId, filters: readonly Filter[]): LucideIcon {
  return FIXED_ICONS[id] ?? FILTER_ICON_COMPONENTS[filters.find((filter) => filter.id === id)?.icon ?? 'tag']
}

export function viewLabel(id: ViewId, filters: readonly Filter[]): string {
  return FIXED_LABELS[id] ?? filters.find((filter) => filter.id === id)?.name ?? ''
}

/** The inbox followed by every enabled filter, in sidebar order. */
export function sortedViews(filters: readonly Filter[]): { id: ViewId; label: string }[] {
  return [{ id: INBOX_ID, label: 'Inbox' }, ...filters.filter((filter) => filter.enabled).map((filter) => ({ id: filter.id, label: filter.name }))]
}
