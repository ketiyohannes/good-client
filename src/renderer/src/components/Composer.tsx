import { ChevronDown, Clock, Eye, History, PenLine, Send, Sparkles, Square, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Draft, DraftPatch, DraftVersion } from '@shared/types'
import { runAi, type AiRun } from '../lib/ai'
import { call, isMac } from '../lib/api'
import { LATER_OPTIONS, shortTime } from '../lib/format'
import { renderMarkdown } from '../lib/markdown'
import { errorText, useApp } from '../lib/state'
import { AiPicker } from './AiPicker'
import { Menu, MenuItem } from './Menu'
import { Button, IconButton, SectionLabel } from './ui'

const AUTOSAVE_MS = 500
const REWRITE_PRESETS = ['Shorter', 'Friendlier', 'More formal', 'Fix grammar']

function Field({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  return (
    <label className="flex h-9 items-center gap-3 border-b border-line/60 px-4">
      <SectionLabel className="w-14 shrink-0">{label}</SectionLabel>
      <input value={value} onChange={(event) => onChange(event.target.value)} autoFocus={autoFocus} spellCheck={false} className="selectable min-w-0 flex-1" />
    </label>
  )
}

export function Composer({ draftId, variant }: { draftId: string; variant: 'inline' | 'page' }) {
  const accounts = useApp((state) => state.accounts)
  const agent = useApp((state) => state.agent)
  const openComposer = useApp((state) => state.openComposer)
  const setOverlay = useApp((state) => state.setOverlay)
  const send = useApp((state) => state.send)
  const toast = useApp((state) => state.toast)

  const [draft, setDraft] = useState<Draft | null>(null)
  const [showCopies, setShowCopies] = useState(false)
  const [preview, setPreview] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [instruction, setInstruction] = useState('')
  const [aiRun, setAiRun] = useState<AiRun | null>(null)
  const [versions, setVersions] = useState<DraftVersion[]>([])

  const pending = useRef<DraftPatch>({})
  const timer = useRef<number | undefined>(undefined)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const flush = useCallback(async (): Promise<void> => {
    window.clearTimeout(timer.current)
    const patch = pending.current
    if (Object.keys(patch).length === 0) return
    pending.current = {}
    try {
      await call('drafts.update', draftId, patch)
      setSavedAt(Date.now())
    } catch {
      // The draft was removed elsewhere (sent or discarded); nothing left to save.
    }
  }, [draftId])

  useEffect(() => {
    let active = true
    void call('drafts.get', draftId).then((loaded) => {
      if (!active || !loaded) return
      setDraft(loaded)
      setShowCopies(Boolean(loaded.cc || loaded.bcc))
      setSavedAt(null)
      if (loaded.to) bodyRef.current?.focus()
      // An inline reply opens below the thread; bring all of it into view once it has rendered.
      if (variant === 'inline') requestAnimationFrame(() => rootRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }))
    })
    return () => {
      active = false
      void flush()
    }
  }, [draftId, flush, variant])

  const change = (patch: DraftPatch): void => {
    setDraft((current) => (current ? { ...current, ...patch } : current))
    pending.current = { ...pending.current, ...patch }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS)
  }

  if (!draft) return null
  const locked = draft.status === 'scheduled' || draft.status === 'sending'
  const hasBody = draft.body.trim() !== ''

  const submit = async (at: number | null): Promise<void> => {
    await flush()
    await send(draft.id, at)
  }

  const discard = async (): Promise<void> => {
    pending.current = {}
    await call('drafts.remove', draft.id)
    openComposer(null)
  }

  const askAgent = (request: string): void => {
    if (aiRun) return
    const text = request.trim()
    if (hasBody && !text) return toast('Say how the draft should change.', 'info')
    if (!hasBody && !draft.threadKey && !text) return toast('Say what the message should be about.', 'info')
    const before = draft.body
    const task = hasBody
      ? ({ kind: 'rewrite', text: draft.body, instruction: text } as const)
      : draft.threadKey
        ? ({ kind: 'draft_reply', threadKey: draft.threadKey, instruction: text } as const)
        : ({ kind: 'compose', instruction: text } as const)

    const run = runAi(task, (partial) => setDraft((current) => (current ? { ...current, body: partial } : current)))
    setAiRun(run)
    setPreview(false)
    run.result
      .then(async (answer) => {
        // Saving through the agent source keeps the text it replaced in the draft history.
        await flush()
        const saved = await call('drafts.update', draft.id, { body: answer }, 'ai')
        setDraft(saved)
        setSavedAt(Date.now())
        setInstruction('')
      })
      .catch((error: unknown) => {
        setDraft((current) => (current ? { ...current, body: before } : current))
        const message = errorText(error)
        if (!/cancel/i.test(message)) toast(message, 'error')
      })
      .finally(() => setAiRun(null))
  }

  const restore = (version: DraftVersion): void => change({ body: version.body, subject: version.subject })

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void submit(null)
    } else if (event.key === 'Escape') {
      event.stopPropagation()
      void flush().then(() => openComposer(null))
    }
  }

  return (
    <div
      ref={rootRef}
      onKeyDown={onKeyDown}
      className={`flex min-h-0 flex-col bg-raised ${variant === 'page' ? 'flex-1' : 'rise elevated-sm rounded-lg border border-line'}`}
    >
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line/60 pl-3 pr-2">
        <div className="flex">
          <Button variant="primary" size="sm" icon={Send} onClick={() => void submit(null)} disabled={locked || aiRun !== null} className="rounded-r-none">
            Send
            <kbd className="text-2xs font-normal opacity-75">{isMac ? '⌘↵' : 'Ctrl ↵'}</kbd>
          </Button>
          <Menu
            title="Send later"
            align="left"
            trigger={<ChevronDown size={14} />}
            triggerClassName="grid h-7 w-6 place-items-center rounded-r-md border-l border-accent-ink/20 bg-accent text-accent-ink transition-colors hover:brightness-105"
          >
            {(close) =>
              LATER_OPTIONS.map((option) => (
                <MenuItem
                  key={option.label}
                  onClick={() => {
                    close()
                    void submit(option.until())
                  }}
                >
                  <Clock size={13} className="mr-2 inline text-faint" />
                  {option.label}
                </MenuItem>
              ))
            }
          </Menu>
        </div>
        <PenLine size={13} className="ml-1 shrink-0 text-faint" />
        <SectionLabel className="shrink-0 !text-muted">{draft.inReplyToMessageId ? 'Reply' : 'New message'}</SectionLabel>
        <span className="min-w-0 flex-1 truncate text-sm">
          {draft.status === 'failed' && <span className="text-bad">Not sent: {draft.error}</span>}
          {draft.status === 'scheduled' && draft.sendAt && <span className="text-info">Scheduled for {shortTime(draft.sendAt)}</span>}
        </span>
        <span className="font-mono text-2xs text-faint">{savedAt ? `Saved ${shortTime(savedAt)}` : ''}</span>
        <Button variant="ghost" size="sm" icon={Eye} onClick={() => setPreview((value) => !value)} title="Preview rendered Markdown" className={preview ? '!text-accent-text' : ''}>
          Preview
        </Button>
        <div onMouseDown={() => void call('drafts.versions', draft.id).then(setVersions)}>
          <Menu title="Draft history" trigger={<History size={15} strokeWidth={1.9} />}>
            {(close) =>
              versions.length === 0 ? (
                <p className="px-2 py-1.5 text-sm text-faint">No earlier versions yet.</p>
              ) : (
                versions.slice(0, 8).map((version) => (
                  <MenuItem
                    key={version.id}
                    hint={shortTime(version.createdAt)}
                    onClick={() => {
                      close()
                      restore(version)
                    }}
                  >
                    {version.source === 'ai' ? 'Before agent edit' : 'Autosave'} · {version.body.trim().slice(0, 28) || 'empty'}
                  </MenuItem>
                ))
              )
            }
          </Menu>
        </div>
        <IconButton icon={Trash2} label="Discard draft" tone="danger" onClick={() => void discard()} />
        <IconButton icon={X} label="Close and keep draft (Esc)" onClick={() => void flush().then(() => openComposer(null))} />
      </div>

      {accounts.length > 1 && (
        <label className="relative flex h-9 items-center gap-3 border-b border-line/60 px-4">
          <SectionLabel className="w-14 shrink-0">From</SectionLabel>
          <select value={draft.accountId} onChange={(event) => change({ accountId: event.target.value })} className="min-w-0 flex-1 appearance-none">
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.email}
              </option>
            ))}
          </select>
          <ChevronDown size={13} className="pointer-events-none absolute right-4 text-faint" />
        </label>
      )}
      <div className="relative">
        <Field label="To" value={draft.to} onChange={(to) => change({ to })} autoFocus={!draft.to} />
        {!showCopies && (
          <Button variant="ghost" size="sm" onClick={() => setShowCopies(true)} className="absolute right-1.5 top-1">
            Cc / Bcc
          </Button>
        )}
      </div>
      {showCopies && (
        <>
          <Field label="Cc" value={draft.cc} onChange={(cc) => change({ cc })} />
          <Field label="Bcc" value={draft.bcc} onChange={(bcc) => change({ bcc })} />
        </>
      )}
      <Field label="Subject" value={draft.subject} onChange={(subject) => change({ subject })} />

      {preview ? (
        <div
          className={`prose-mail selectable overflow-y-auto px-4 py-3 text-md ${variant === 'page' ? 'flex-1' : 'max-h-[320px] min-h-[150px]'}`}
          dangerouslySetInnerHTML={{ __html: renderMarkdown(draft.body || '*Nothing to preview.*') }}
        />
      ) : (
        <textarea
          ref={bodyRef}
          value={draft.body}
          onChange={(event) => change({ body: event.target.value })}
          readOnly={aiRun !== null}
          placeholder="Write in Markdown. The original message is quoted below your reply when you send."
          className={`selectable resize-none px-4 py-3 text-md placeholder:text-faint ${
            variant === 'page' ? 'flex-1' : 'h-[190px]'
          } ${aiRun ? 'text-muted' : ''}`}
        />
      )}

      <div className="flex h-11 shrink-0 items-center gap-1.5 border-t border-line/60 pl-4 pr-2">
        <Sparkles size={14} className={`mr-1 shrink-0 ${aiRun ? 'pulse-dot text-accent-text' : agent?.active ? 'text-accent-text' : 'text-faint'}`} />
        {agent?.active ? (
          <>
            <input
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
                  event.preventDefault()
                  askAgent(instruction)
                }
              }}
              disabled={aiRun !== null}
              placeholder={hasBody ? 'Tell the agent how to change this draft…' : draft.threadKey ? 'Tell the agent what to reply, or press Enter for a suggestion…' : 'Tell the agent what to write…'}
              className="selectable min-w-0 flex-1 placeholder:text-faint"
            />
            {aiRun ? (
              <Button size="sm" icon={Square} onClick={() => aiRun.cancel()}>
                Stop
              </Button>
            ) : (
              <>
                {hasBody &&
                  REWRITE_PRESETS.map((preset) => (
                    <Button key={preset} size="sm" onClick={() => askAgent(preset)}>
                      {preset}
                    </Button>
                  ))}
                <AiPicker compact up />
              </>
            )}
          </>
        ) : (
          <>
            <span className="flex-1 truncate text-sm text-faint">{agent?.detail ?? 'Checking for a signed-in agent…'}</span>
            <Button size="sm" variant="ghost" onClick={() => setOverlay('settings', 'ai')}>
              Configure AI
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
