import { INBOX_ID, type Condition, type ConditionField, type Filter } from './types'

/** The message attributes a filter or rule condition can test. */
export type MessageFacts = Record<ConditionField, string>

function testCondition(condition: Condition, facts: MessageFacts): boolean {
  const actual = (facts[condition.field] ?? '').toLowerCase()
  const expected = condition.value.toLowerCase()
  switch (condition.op) {
    case 'contains':
      return actual.includes(expected)
    case 'not_contains':
      return !actual.includes(expected)
    case 'equals':
      return actual === expected
    case 'matches':
      try {
        return new RegExp(condition.value, 'i').test(facts[condition.field] ?? '')
      } catch {
        // An invalid pattern never matches rather than failing ingestion.
        return false
      }
  }
}

/** A condition set with no conditions never matches, so an empty filter or rule cannot claim every message. */
export function matchesConditions(set: { match: 'all' | 'any'; conditions: Condition[] }, facts: MessageFacts): boolean {
  if (set.conditions.length === 0) return false
  return set.match === 'all'
    ? set.conditions.every((condition) => testCondition(condition, facts))
    : set.conditions.some((condition) => testCondition(condition, facts))
}

/** The id of the first enabled filter, in position order, that matches; `inbox` when none does. */
export function assignFilter(filters: readonly Filter[], facts: MessageFacts): string {
  for (const filter of filters) {
    if (filter.enabled && matchesConditions(filter, facts)) return filter.id
  }
  return INBOX_ID
}
