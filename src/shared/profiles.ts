import type { Condition, FilterIcon } from './types'

export interface ProfileFilter {
  /** Stable id, so reinstalling a profile never duplicates a filter. */
  id: string
  name: string
  icon: FilterIcon
  match: 'all' | 'any'
  conditions: Condition[]
}

/** A shipped set of filters that can be installed and removed as a unit. */
export interface FilterProfile {
  id: string
  name: string
  description: string
  filters: ProfileFilter[]
}

const kind = (value: string): Condition[] => [{ field: 'kind', op: 'equals', value }]

export const FILTER_PROFILES: readonly FilterProfile[] = [
  {
    id: 'developer',
    name: 'Developer',
    description: 'Code review, pipelines, issue trackers, deploys, and security notices from GitHub, GitLab, and common tools.',
    filters: [
      { id: 'pull_requests', name: 'Pull Requests', icon: 'pull-request', match: 'all', conditions: kind('pull_request') },
      { id: 'ci', name: 'CI / Pipelines', icon: 'workflow', match: 'all', conditions: kind('ci') },
      { id: 'issues', name: 'Issues', icon: 'issue', match: 'all', conditions: kind('issue') },
      { id: 'deploys', name: 'Deploys & Alerts', icon: 'rocket', match: 'all', conditions: kind('deploy') },
      { id: 'security', name: 'Security', icon: 'shield', match: 'all', conditions: kind('security') }
    ]
  },
  {
    id: 'bulk',
    name: 'Bulk & automated',
    description: 'Keeps newsletters, mailing lists, and no-reply senders out of the inbox.',
    filters: [
      { id: 'newsletters', name: 'Newsletters', icon: 'newspaper', match: 'all', conditions: kind('newsletter') },
      { id: 'other', name: 'Notifications', icon: 'bell', match: 'all', conditions: kind('automated') }
    ]
  },
  {
    id: 'everyday',
    name: 'Everyday',
    description: 'Receipts and invoices, travel bookings, calendar invitations, and social network mail.',
    filters: [
      {
        id: 'receipts',
        name: 'Receipts',
        icon: 'receipt',
        match: 'any',
        conditions: [
          { field: 'subject', op: 'matches', value: '\\b(receipt|invoice|payment (received|confirmation)|order (confirmation|confirmed|#?\\d+)|your order|billing statement|refund)\\b' },
          { field: 'attachment', op: 'matches', value: '(invoice|receipt)[^\\n]*\\.pdf' }
        ]
      },
      {
        id: 'travel',
        name: 'Travel',
        icon: 'plane',
        match: 'any',
        conditions: [
          { field: 'subject', op: 'matches', value: '\\b(itinerary|boarding pass|e-?ticket|flight (confirmation|booking)|booking confirm(ation|ed)|reservation confirm(ation|ed)|check-?in is open)\\b' }
        ]
      },
      {
        id: 'calendar',
        name: 'Calendar',
        icon: 'calendar',
        match: 'any',
        conditions: [
          { field: 'attachment', op: 'matches', value: '\\.ics\\b' },
          { field: 'subject', op: 'matches', value: '^(updated invitation|invitation|accepted|declined|tentatively accepted|canceled event)\\b' }
        ]
      },
      {
        id: 'social',
        name: 'Social',
        icon: 'users',
        match: 'any',
        conditions: [{ field: 'from', op: 'matches', value: '@([\\w-]+\\.)*(linkedin|facebookmail|twitter|x|instagram|reddit|redditmail|discord|mastodon|bsky)\\.(com|social|app)\\b' }]
      }
    ]
  }
]

/** Profiles installed the first time the app starts. */
export const DEFAULT_PROFILE_IDS: readonly string[] = ['bulk', 'developer']

export function profileById(profileId: string): FilterProfile | undefined {
  return FILTER_PROFILES.find((profile) => profile.id === profileId)
}
