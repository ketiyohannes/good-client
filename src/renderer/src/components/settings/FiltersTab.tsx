import { ArrowDown, ArrowUp, Check, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { FILTER_PROFILES, type FilterProfile } from '@shared/profiles'
import { FILTER_ICONS, type Filter, type FilterInput } from '@shared/types'
import { runAi } from '../../lib/ai'
import { call } from '../../lib/api'
import { errorText, useApp } from '../../lib/state'
import { FILTER_ICON_COMPONENTS } from '../../lib/views'
import { Button, Card, Field, IconButton, Input, Notice, Toggle } from '../ui'
import { ConditionRows, FILTER_FIELDS, MatchLine, Section, describeConditions } from './parts'

const NEW_FILTER: FilterInput = { name: '', icon: 'tag', match: 'all', enabled: true, conditions: [{ field: 'from', op: 'contains', value: '' }] }

function FilterEditor({ initial, onClose }: { initial: FilterInput; onClose: () => void }) {
  const filters = useApp((state) => state.filters)
  const [filter, setFilter] = useState<FilterInput>(initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async (): Promise<void> => {
    if (!filter.name.trim()) return setError('Give the filter a name.')
    if (filter.conditions.some((condition) => !condition.value.trim())) return setError('Every condition needs a value.')
    setBusy(true)
    try {
      await call('filters.save', filter)
      onClose()
    } catch (failure) {
      setError(errorText(failure))
      setBusy(false)
    }
  }

  return (
    <Card className="mb-3">
      <Field label="Name">
        <Input value={filter.name} onChange={(event) => setFilter({ ...filter, name: event.target.value })} placeholder="Shown in the sidebar" autoFocus />
      </Field>
      <div className="mt-3">
        <span className="mb-1 block text-sm text-muted">Icon</span>
        <div className="flex flex-wrap gap-0.5">
          {FILTER_ICONS.map((icon) => (
            <IconButton key={icon} icon={FILTER_ICON_COMPONENTS[icon]} label={icon} active={filter.icon === icon} aria-pressed={filter.icon === icon} onClick={() => setFilter({ ...filter, icon })} className={filter.icon === icon ? 'bg-hover' : ''} />
          ))}
        </div>
      </div>
      <MatchLine match={filter.match} onChange={(match) => setFilter({ ...filter, match })} subject="a message" />
      <ConditionRows conditions={filter.conditions} fields={FILTER_FIELDS} filters={filters} onChange={(conditions) => setFilter({ ...filter, conditions })} />
      {error && <Notice className="mt-3">{error}</Notice>}
      <div className="mt-4 flex gap-2">
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          Save filter
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </Card>
  )
}

function FilterRow({ filter, index, total, onEdit }: { filter: Filter; index: number; total: number; onEdit: () => void }) {
  const filters = useApp((state) => state.filters)
  const unread = useApp((state) => state.counts[`*:${filter.id}`] ?? 0)
  const toast = useApp((state) => state.toast)
  const fail = (error: unknown): void => toast(errorText(error), 'error')
  const Icon = FILTER_ICON_COMPONENTS[filter.icon]
  const profile = FILTER_PROFILES.find((entry) => entry.id === filter.profileId)

  const move = (delta: number): void => {
    const ids = filters.map((entry) => entry.id)
    const [id] = ids.splice(index, 1)
    ids.splice(index + delta, 0, id!)
    void call('filters.reorder', ids).catch(fail)
  }

  return (
    <div className="flex min-h-[52px] items-center gap-3 border-b border-line/60 py-2">
      <Toggle label={`Show ${filter.name}`} checked={filter.enabled} onChange={(enabled) => void call('filters.save', { ...filter, enabled }).catch(fail)} />
      <Icon size={15} strokeWidth={1.9} className={`shrink-0 ${filter.enabled ? 'text-accent-text' : 'text-faint'}`} />
      <button onClick={onEdit} title="Edit filter" className={`min-w-0 flex-1 text-left ${filter.enabled ? '' : 'opacity-60'}`}>
        <div className="flex items-baseline gap-2">
          <span className="truncate">{filter.name}</span>
          {profile && <span className="shrink-0 font-mono text-2xs uppercase tracking-wide text-faint">{profile.name}</span>}
          {unread > 0 && <span className="shrink-0 font-mono text-xs text-accent-text">{unread} unread</span>}
        </div>
        <div className="mt-0.5 truncate text-sm text-faint">{describeConditions(filter, filters)}</div>
      </button>
      <IconButton icon={ArrowUp} label="Check earlier" disabled={index === 0} onClick={() => move(-1)} />
      <IconButton icon={ArrowDown} label="Check later" disabled={index === total - 1} onClick={() => move(1)} />
      <IconButton icon={Trash2} label="Delete filter" tone="danger" onClick={() => void call('filters.remove', filter.id).catch(fail)} />
    </div>
  )
}

function ProfileCard({ profile }: { profile: FilterProfile }) {
  const filters = useApp((state) => state.filters)
  const toast = useApp((state) => state.toast)
  const fail = (error: unknown): void => toast(errorText(error), 'error')
  const installed = profile.filters.filter((entry) => filters.some((filter) => filter.id === entry.id)).length
  const complete = installed === profile.filters.length

  return (
    <div className="flex items-center gap-4 border-b border-line/60 py-3 last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span>{profile.name}</span>
          {installed > 0 && (
            <span className="flex items-center gap-1 font-mono text-2xs uppercase tracking-wide text-ok">
              <Check size={11} strokeWidth={2.6} /> {complete ? 'Installed' : `${installed} of ${profile.filters.length}`}
            </span>
          )}
        </div>
        <div className="mt-0.5 text-sm text-faint">{profile.description}</div>
        <div className="mt-1 truncate font-mono text-xs text-muted">{profile.filters.map((filter) => filter.name).join(' · ')}</div>
      </div>
      {!complete && (
        <Button size="sm" icon={Plus} onClick={() => void call('filters.installProfile', profile.id).catch(fail)}>
          {installed > 0 ? 'Add missing' : 'Install'}
        </Button>
      )}
      {installed > 0 && (
        <Button size="sm" onClick={() => void call('filters.removeProfile', profile.id).catch(fail)}>
          Remove
        </Button>
      )}
    </div>
  )
}

export function FiltersTab() {
  const filters = useApp((state) => state.filters)
  const agentActive = useApp((state) => Boolean(state.agent?.active))
  const toast = useApp((state) => state.toast)
  /** The filter being edited: an existing id, `new`, or nothing. */
  const [editing, setEditing] = useState<{ key: string; value: FilterInput } | null>(null)
  const [description, setDescription] = useState('')
  const [compiling, setCompiling] = useState(false)

  const compile = (): void => {
    if (!description.trim() || compiling) return
    setCompiling(true)
    runAi({ kind: 'compile_filter', description })
      .result.then((json) => {
        setEditing({ key: `new-${Date.now()}`, value: JSON.parse(json) as FilterInput })
        setDescription('')
      })
      .catch((error: unknown) => toast(errorText(error), 'error'))
      .finally(() => setCompiling(false))
  }

  return (
    <div>
      <p className="py-3 text-sm text-muted">
        A filter is a sidebar view with conditions. Each message goes to the first filter that matches, checked from top to bottom; mail that no
        filter claims stays in the Inbox. Changes apply to mail you already have.
      </p>

      <Section
        title="Your filters"
        actions={
          <Button size="sm" icon={Plus} onClick={() => setEditing({ key: 'new', value: NEW_FILTER })}>
            New filter
          </Button>
        }
      >
        {agentActive && !editing && (
          <div className="mb-3 flex gap-2">
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && compile()}
              placeholder="Describe a filter, e.g. “invoices and receipts from our vendors”"
            />
            <Button variant="primary" icon={Sparkles} busy={compiling} disabled={!description.trim()} onClick={compile}>
              Draft filter
            </Button>
          </div>
        )}
        {editing && !filters.some((filter) => filter.id === editing.key) && <FilterEditor key={editing.key} initial={editing.value} onClose={() => setEditing(null)} />}
        {filters.map((filter, index) =>
          editing?.key === filter.id ? (
            <FilterEditor key={filter.id} initial={editing.value} onClose={() => setEditing(null)} />
          ) : (
            <FilterRow key={filter.id} filter={filter} index={index} total={filters.length} onEdit={() => setEditing({ key: filter.id, value: filter })} />
          )
        )}
        {filters.length === 0 && !editing && <p className="py-6 text-center text-faint">No filters. All mail is shown in the Inbox.</p>}
      </Section>

      <Section title="Profiles">
        {FILTER_PROFILES.map((profile) => (
          <ProfileCard key={profile.id} profile={profile} />
        ))}
      </Section>
    </div>
  )
}
