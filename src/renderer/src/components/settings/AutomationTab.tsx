import { Play, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { INBOX_ID, type Filter, type Rule, type RuleAction, type RuleInput } from '@shared/types'
import { runAi } from '../../lib/ai'
import { call, onEvent } from '../../lib/api'
import { errorText, useApp } from '../../lib/state'
import { sortedViews, viewLabel } from '../../lib/views'
import { Button, Card, Field, IconButton, Input, Notice, Select, Toggle } from '../ui'
import { ConditionRows, MatchLine, RULE_FIELDS, Row, Section, describeConditions } from './parts'

const ACTION_LABELS: Record<RuleAction['type'], string> = {
  move: 'Move to',
  archive: 'Archive',
  mark_read: 'Mark as read',
  star: 'Star',
  snooze: 'Snooze',
  notify: 'Notify me',
  ai_draft: 'Prepare a reply draft with the agent'
}

function defaultAction(type: RuleAction['type']): RuleAction {
  if (type === 'move') return { type, filterId: INBOX_ID }
  if (type === 'snooze') return { type, hours: 4 }
  if (type === 'ai_draft') return { type, instruction: '' }
  return { type }
}

function describeRule(rule: Rule, filters: readonly Filter[]): string {
  const actions = rule.actions.map((action) => (action.type === 'move' ? `move to ${viewLabel(action.filterId, filters) || 'a removed filter'}` : ACTION_LABELS[action.type].toLowerCase()))
  return `If ${describeConditions(rule, filters)} → ${actions.join(', ')}`
}

const NEW_RULE: RuleInput = {
  name: '',
  enabled: true,
  match: 'all',
  conditions: [{ field: 'from', op: 'contains', value: '' }],
  actions: [{ type: 'archive' }],
  source: 'user'
}

function RuleEditor({ initial, onClose }: { initial: RuleInput; onClose: () => void }) {
  const filters = useApp((state) => state.filters)
  const [rule, setRule] = useState<RuleInput>(initial)
  const [error, setError] = useState<string | null>(null)
  const setAction = (index: number, action: RuleAction): void => setRule((current) => ({ ...current, actions: current.actions.map((existing, i) => (i === index ? action : existing)) }))

  const save = async (): Promise<void> => {
    if (!rule.name.trim()) return setError('Give the rule a name.')
    if (rule.conditions.some((condition) => !condition.value.trim())) return setError('Every condition needs a value.')
    if (rule.actions.length === 0) return setError('Add at least one action.')
    if (rule.actions.some((action) => action.type === 'ai_draft' && !action.instruction.trim())) return setError('Tell the agent what the draft should say.')
    try {
      await call('rules.save', rule)
      onClose()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  return (
    <Card className="mb-3">
      <Field label="Name">
        <Input value={rule.name} onChange={(event) => setRule({ ...rule, name: event.target.value })} autoFocus />
      </Field>
      <MatchLine match={rule.match} onChange={(match) => setRule({ ...rule, match })} subject="a new message" />
      <ConditionRows conditions={rule.conditions} fields={RULE_FIELDS} filters={filters} onChange={(conditions) => setRule({ ...rule, conditions })} />

      <div className="mb-2 mt-4 text-sm text-muted">Then</div>
      <div className="space-y-1.5">
        {rule.actions.map((action, index) => (
          <div key={index} className="flex gap-1.5">
            <Select value={action.type} onChange={(event) => setAction(index, defaultAction(event.target.value as RuleAction['type']))} className="w-[150px]" aria-label="Action">
              {Object.entries(ACTION_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            {action.type === 'move' && (
              <Select value={action.filterId} onChange={(event) => setAction(index, { type: 'move', filterId: event.target.value })} className="w-[150px]" aria-label="View">
                {sortedViews(filters).map((view) => (
                  <option key={view.id} value={view.id}>
                    {view.label}
                  </option>
                ))}
              </Select>
            )}
            {action.type === 'snooze' && (
              <label className="flex items-center gap-2 text-sm text-muted">
                <Input type="number" min={1} value={action.hours} onChange={(event) => setAction(index, { type: 'snooze', hours: Number(event.target.value) || 1 })} className="!w-16" />
                hours
              </label>
            )}
            {action.type === 'ai_draft' && (
              <Input
                value={action.instruction}
                onChange={(event) => setAction(index, { type: 'ai_draft', instruction: event.target.value })}
                placeholder="What the draft should say. It is saved for your review, never sent."
              />
            )}
            <div className="flex-1" />
            <IconButton icon={X} label="Remove action" tone="danger" onClick={() => setRule({ ...rule, actions: rule.actions.filter((_, i) => i !== index) })} className="!size-8" />
          </div>
        ))}
        <Button variant="ghost" size="sm" icon={Plus} onClick={() => setRule({ ...rule, actions: [...rule.actions, { type: 'mark_read' }] })} className="-ml-1">
          Action
        </Button>
      </div>

      {error && <Notice className="mt-3">{error}</Notice>}
      <div className="mt-4 flex gap-2">
        <Button variant="primary" onClick={() => void save()}>
          Save rule
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </Card>
  )
}

export function AutomationTab() {
  const settings = useApp((state) => state.settings)
  const filters = useApp((state) => state.filters)
  const update = useApp((state) => state.updateSettings)
  const agentActive = useApp((state) => Boolean(state.agent?.active))
  const toast = useApp((state) => state.toast)
  const [rules, setRules] = useState<Rule[]>([])
  const [editing, setEditing] = useState<{ key: string; value: RuleInput } | null>(null)
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState<'compile' | 'triage' | null>(null)
  const fail = (error: unknown): void => toast(errorText(error), 'error')

  useEffect(() => {
    const load = (): void => void call('rules.list').then(setRules)
    load()
    return onEvent('rules:changed', load)
  }, [])

  const compile = (): void => {
    if (!description.trim() || busy) return
    setBusy('compile')
    runAi({ kind: 'compile_rule', description })
      .result.then((json) => {
        setEditing({ key: `new-${Date.now()}`, value: JSON.parse(json) as RuleInput })
        setDescription('')
      })
      .catch(fail)
      .finally(() => setBusy(null))
  }

  const triage = (): void => {
    setBusy('triage')
    runAi({ kind: 'triage' })
      .result.then((summary) => toast(summary))
      .catch(fail)
      .finally(() => setBusy(null))
  }

  return (
    <div>
      <Row title="Archive pull requests when they merge or close" hint="The thread is archived as soon as the merge or close notification arrives.">
        <Toggle label="Archive merged pull requests" checked={settings.autoArchiveMergedPrs} onChange={(autoArchiveMergedPrs) => void update({ autoArchiveMergedPrs })} />
      </Row>
      <Row title="Archive pipeline failures once a later run passes" hint="Applies per workflow and branch.">
        <Toggle label="Archive superseded pipeline failures" checked={settings.autoArchiveSupersededCi} onChange={(autoArchiveSupersededCi) => void update({ autoArchiveSupersededCi })} />
      </Row>

      <Section
        title="Rules"
        actions={
          <>
            {agentActive && (
              <Button size="sm" icon={Sparkles} busy={busy === 'triage'} disabled={busy !== null} onClick={triage} title="Ask the agent to file automated mail that no filter has sorted">
                Triage automated mail
              </Button>
            )}
            <Button size="sm" icon={Plus} onClick={() => setEditing({ key: 'new', value: NEW_RULE })}>
              New rule
            </Button>
          </>
        }
      >
        {agentActive && !editing && (
          <div className="mb-3 flex gap-2">
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && compile()}
              placeholder="Describe a rule, e.g. “star anything from my manager that mentions a deadline”"
            />
            <Button variant="primary" icon={Sparkles} busy={busy === 'compile'} disabled={busy !== null || !description.trim()} onClick={compile}>
              Draft rule
            </Button>
          </div>
        )}
        {editing && !rules.some((rule) => rule.id === editing.key) && <RuleEditor key={editing.key} initial={editing.value} onClose={() => setEditing(null)} />}
        {rules.map((rule) =>
          editing?.key === rule.id ? (
            <RuleEditor key={rule.id} initial={editing.value} onClose={() => setEditing(null)} />
          ) : (
            <div key={rule.id} className="flex min-h-[52px] items-center gap-3 border-b border-line/60 py-2">
              <Toggle label={`Enable ${rule.name}`} checked={rule.enabled} onChange={(enabled) => void call('rules.save', { ...rule, enabled }).catch(fail)} />
              <button onClick={() => setEditing({ key: rule.id, value: rule })} title="Edit rule" className={`min-w-0 flex-1 text-left ${rule.enabled ? '' : 'opacity-60'}`}>
                <div className="flex items-baseline gap-2">
                  <span className="truncate">{rule.name}</span>
                  {rule.source !== 'user' && <span className="shrink-0 font-mono text-2xs uppercase tracking-wide text-faint">{rule.source === 'ai' ? 'Agent' : 'From a correction'}</span>}
                  {rule.runCount > 0 && <span className="shrink-0 font-mono text-xs text-faint">applied {rule.runCount}×</span>}
                </div>
                <div className="mt-0.5 truncate text-sm text-faint">{describeRule(rule, filters)}</div>
              </button>
              <IconButton
                icon={Play}
                label="Run on existing mail"
                onClick={() => void call('rules.runNow', rule.id).then((matched) => toast(`"${rule.name}" matched ${matched} ${matched === 1 ? 'message' : 'messages'}.`), fail)}
              />
              <IconButton icon={Trash2} label="Delete rule" tone="danger" onClick={() => void call('rules.remove', rule.id).catch(fail)} />
            </div>
          )
        )}
        {rules.length === 0 && !editing && <p className="py-6 text-center text-faint">No rules yet. Rules run on every new message, after filters have sorted it.</p>}
      </Section>
    </div>
  )
}
