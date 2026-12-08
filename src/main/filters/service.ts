import { randomUUID } from 'node:crypto'
import { assignFilter } from '@shared/conditions'
import { DEFAULT_PROFILE_IDS, profileById } from '@shared/profiles'
import { INBOX_ID, type Filter, type FilterInput } from '@shared/types'
import type { Store } from '../db/store'
import { messageFacts, type FactSource } from './facts'

const SEEDED_KEY = 'filters.seeded'

/**
 * Owns the user's filters: the shipped profiles, edits, ordering, and which filter claims
 * each message. Any change re-evaluates stored mail, so the sidebar always reflects the
 * current definitions.
 */
export class FilterService {
  private cache: Filter[] | null = null

  constructor(
    private readonly store: Store,
    private readonly onChanged: () => void
  ) {}

  /** Installs the default profiles the first time the app runs. */
  seed(): void {
    if (this.store.getMeta(SEEDED_KEY)) return
    this.store.transaction(() => {
      for (const profileId of DEFAULT_PROFILE_IDS) this.addProfileFilters(profileId)
      this.store.setMeta(SEEDED_KEY, '1')
    })
    this.cache = null
    this.reassignAll()
  }

  list(): Filter[] {
    this.cache ??= this.store.listFilters()
    return this.cache
  }

  exists(filterId: string): boolean {
    return filterId === INBOX_ID || this.list().some((filter) => filter.id === filterId)
  }

  /** The filter that claims a message with these attributes. */
  assign(source: FactSource, accountEmail: string): string {
    return assignFilter(this.list(), messageFacts(source, accountEmail))
  }

  save(input: FilterInput): Filter {
    const name = input.name.trim()
    if (!name) throw new Error('Give the filter a name.')
    if (input.conditions.length === 0 || input.conditions.some((condition) => !condition.value.trim())) {
      throw new Error('Every condition needs a value.')
    }
    const existing = input.id ? this.store.getFilter(input.id) : null
    if (input.id && !existing) throw new Error('That filter no longer exists.')
    const filter = this.store.transaction(() => {
      // A new filter goes first: it is usually more specific than the ones already installed.
      if (!existing) this.shiftDown(1)
      return this.store.saveFilter(
        { ...input, name, id: existing?.id ?? `f_${randomUUID()}`, profileId: existing?.profileId ?? null },
        existing?.position ?? 0
      )
    })
    this.changed()
    return filter
  }

  remove(filterId: string): void {
    this.store.transaction(() => this.drop(filterId))
    this.changed()
  }

  reorder(filterIds: string[]): void {
    this.store.transaction(() => this.store.orderFilters(filterIds))
    this.changed()
  }

  installProfile(profileId: string): void {
    this.store.transaction(() => this.addProfileFilters(profileId))
    this.changed()
  }

  removeProfile(profileId: string): void {
    this.store.transaction(() => {
      for (const filter of this.store.listFilters()) {
        if (filter.profileId === profileId) this.drop(filter.id)
      }
    })
    this.changed()
  }

  /** Re-evaluates every stored message that was not moved by hand. Returns how many changed view. */
  reassignAll(): number {
    const filters = this.list()
    const emails = new Map(this.store.listAccounts().map((account) => [account.id, account.email]))
    let moved = 0
    this.store.transaction(() => {
      for (const message of this.store.listAssignable()) {
        const filterId = assignFilter(filters, messageFacts(message, emails.get(message.accountId) ?? ''))
        if (filterId === message.filterId) continue
        this.store.setMessageFilter(message.id, filterId, false)
        moved += 1
      }
    })
    return moved
  }

  private addProfileFilters(profileId: string): void {
    const profile = profileById(profileId)
    if (!profile) throw new Error('That profile does not exist.')
    const missing = profile.filters.filter((filter) => !this.store.getFilter(filter.id))
    this.shiftDown(missing.length)
    missing.forEach((filter, index) => this.store.saveFilter({ ...filter, enabled: true, profileId }, index))
  }

  /** Makes room for `count` filters at the top of the order. */
  private shiftDown(count: number): void {
    if (count === 0) return
    const ids = this.store.listFilters().map((filter) => filter.id)
    this.store.orderFilters(ids)
    for (const filter of this.store.listFilters()) {
      this.store.saveFilterPosition(filter.id, filter.position + count)
    }
  }

  private drop(filterId: string): void {
    // Mail moved into the filter by hand has no view left, so it is assigned again.
    this.store.unlockFilter(filterId)
    this.store.deleteFilter(filterId)
  }

  private changed(): void {
    this.cache = null
    this.reassignAll()
    this.onChanged()
  }
}
