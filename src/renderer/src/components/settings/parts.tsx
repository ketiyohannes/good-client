import { Plus, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { MESSAGE_KINDS, type Condition, type ConditionField, type ConditionOperator, type Filter } from '@shared/types'
import { STATE_LABEL } from '../../lib/format'
import { sortedViews } from '../../lib/views'
import { Button, IconButton, Input, SectionLabel, Select } from '../ui'

/** One setting: a title and hint on the left, its control on the right. */
export function Row({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-6 border-b border-line/60 py-3 last:border-b-0">
      <div className="min-w-0 flex-1">
        <div>{title}</div>
        {hint && <div className="mt-0.5 text-sm text-faint">{hint}</div>}
      </div>
      {children}
    </div>
  )
}

/** A titled block within a settings page, with optional controls on the right of the title. */
export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6 first:mt-2">
      <div className="mb-1 flex h-8 items-center gap-2">
        <SectionLabel className="flex-1">{title}</SectionLabel>
        {actions}
      </div>
      {children}
    </section>
  )
}

export const FIELD_LABELS: Record<ConditionField, string> = {
  from: 'From',
  to: 'To / Cc',
  subject: 'Subject',
  body: 'Body',
  account: 'Account',
  kind: 'Detected type',
  entityState: 'PR / pipeline state',
  header: 'Header',
  attachment: 'Attachment name',
  filter: 'Filed under'
}

export const OP_LABELS: Record<ConditionOperator, string> = {
  contains: 'contains',
  not_contains: 'does not contain',
  equals: 'is',
  matches: 'matches regex'
}

/** The fields a filter may test. A filter cannot test which filter claimed the message. */
export const FILTER_FIELDS: ConditionField[] = ['from', 'to', 'subject', 'body', 'account', 'kind', 'entityState', 'header', 'attachment']
export const RULE_FIELDS: ConditionField[] = [...FILTER_FIELDS, 'filter']

/** Fields whose value is picked from a fixed list instead of typed. */
function choicesFor(field: ConditionField, filters: readonly Filter[]): { value: string; label: string }[] | null {
  if (field === 'kind') return MESSAGE_KINDS.map((kind) => ({ value: kind.id, label: kind.label }))
  if (field === 'entityState') return Object.entries(STATE_LABEL).map(([value, label]) => ({ value, label }))
  if (field === 'filter') return sortedViews(filters).map((view) => ({ value: view.id, label: view.label }))
  return null
}

export function describeConditions(set: { match: 'all' | 'any'; conditions: Condition[] }, filters: readonly Filter[]): string {
  return set.conditions
    .map((condition) => {
      const value = choicesFor(condition.field, filters)?.find((choice) => choice.value === condition.value)?.label ?? condition.value
      return `${FIELD_LABELS[condition.field].toLowerCase()} ${OP_LABELS[condition.op]} “${value}”`
    })
    .join(set.match === 'all' ? ' and ' : ' or ')
}

interface ConditionRowsProps {
  conditions: Condition[]
  fields: ConditionField[]
  filters: readonly Filter[]
  onChange: (conditions: Condition[]) => void
}

/** The editable condition list shared by the filter editor and the rule editor. */
export function ConditionRows({ conditions, fields, filters, onChange }: ConditionRowsProps) {
  const update = (index: number, patch: Partial<Condition>): void => onChange(conditions.map((condition, i) => (i === index ? { ...condition, ...patch } : condition)))

  const setField = (index: number, field: ConditionField): void => {
    const choices = choicesFor(field, filters)
    // A picked value from one list means nothing in another, so it is reset with the field.
    update(index, choices ? { field, op: 'equals', value: choices[0]?.value ?? '' } : { field, value: choicesFor(conditions[index]!.field, filters) ? '' : conditions[index]!.value })
  }

  return (
    <div className="space-y-1.5">
      {conditions.map((condition, index) => {
        const choices = choicesFor(condition.field, filters)
        return (
          <div key={index} className="flex gap-1.5">
            <Select value={condition.field} onChange={(event) => setField(index, event.target.value as ConditionField)} className="w-[150px]" aria-label="Field">
              {fields.map((field) => (
                <option key={field} value={field}>
                  {FIELD_LABELS[field]}
                </option>
              ))}
            </Select>
            <Select value={condition.op} onChange={(event) => update(index, { op: event.target.value as ConditionOperator })} className="w-[150px]" aria-label="Comparison">
              {(choices ? (['equals', 'not_contains'] as const) : (Object.keys(OP_LABELS) as ConditionOperator[])).map((op) => (
                <option key={op} value={op}>
                  {choices && op === 'not_contains' ? 'is not' : OP_LABELS[op]}
                </option>
              ))}
            </Select>
            {choices ? (
              <Select value={condition.value} onChange={(event) => update(index, { value: event.target.value })} className="min-w-0 flex-1" aria-label="Value">
                {choices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                value={condition.value}
                onChange={(event) => update(index, { value: event.target.value })}
                spellCheck={false}
                aria-label="Value"
                placeholder={condition.field === 'header' ? 'list-id: <team.example.org>' : condition.op === 'matches' ? 'Regular expression' : ''}
                className={condition.op === 'matches' || condition.field === 'header' ? 'font-mono text-sm' : ''}
              />
            )}
            <IconButton icon={X} label="Remove condition" tone="danger" disabled={conditions.length === 1} onClick={() => onChange(conditions.filter((_, i) => i !== index))} className="!size-8" />
          </div>
        )
      })}
      <Button variant="ghost" size="sm" icon={Plus} onClick={() => onChange([...conditions, { field: 'subject', op: 'contains', value: '' }])} className="-ml-1">
        Condition
      </Button>
    </div>
  )
}

/** The "When all / any of these hold" line above a condition list. */
export function MatchLine({ match, onChange, subject }: { match: 'all' | 'any'; onChange: (match: 'all' | 'any') => void; subject: string }) {
  return (
    <div className="mb-2 mt-4 flex items-center gap-2 text-sm text-muted">
      When
      <Select value={match} onChange={(event) => onChange(event.target.value as 'all' | 'any')} aria-label="Match">
        <option value="all">all</option>
        <option value="any">any</option>
      </Select>
      of these hold for {subject}
    </div>
  )
}
