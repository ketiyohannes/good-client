import { ArrowUp, Sparkles, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ChatTurn } from '@shared/types'
import { runAi, type AiRun } from '../lib/ai'
import { renderMarkdown } from '../lib/markdown'
import { errorText, useApp } from '../lib/state'
import { AiPicker } from './AiPicker'
import { Button, IconButton } from './ui'

const SUGGESTIONS = ['What needs my attention today?', 'What is still waiting for a reply from me?', 'Summarize the unread mail in each view']

/** A conversation with the agent. It can search and read mail, save drafts, and propose rules. */
export function Assistant() {
  const agent = useApp((state) => state.agent)
  const threadKey = useApp((state) => state.selectedKey)
  const toggle = useApp((state) => state.toggleAssistant)
  const setOverlay = useApp((state) => state.setOverlay)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [partial, setPartial] = useState('')
  const [input, setInput] = useState('')
  const [run, setRun] = useState<AiRun | null>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [turns, partial])
  useEffect(() => () => run?.cancel(), [run])

  const ask = (text: string): void => {
    const question = text.trim()
    if (!question || run) return
    const next: ChatTurn[] = [...turns, { role: 'user', text: question }]
    setTurns(next)
    setInput('')
    setPartial('')
    const started = runAi({ kind: 'chat', turns: next, threadKey: threadKey ?? undefined }, setPartial)
    setRun(started)
    started.result
      .then((answer) => setTurns([...next, { role: 'assistant', text: answer || '(no answer)' }]))
      .catch((error: unknown) => {
        const message = errorText(error)
        setTurns([...next, { role: 'assistant', text: /cancel/i.test(message) ? '*Stopped.*' : `Something went wrong: ${message}` }])
      })
      .finally(() => {
        setRun(null)
        setPartial('')
      })
  }

  return (
    <aside className="flex w-[348px] shrink-0 flex-col border-l border-line bg-panel">
      <header className="drag flex h-12 shrink-0 items-center gap-2 border-b border-line pl-4 pr-2.5">
        <Sparkles size={15} className="text-accent-text" />
        <h2 className="flex-1 text-lg font-semibold tracking-tight">Agent</h2>
        <AiPicker compact />
        <IconButton icon={X} label="Close agent panel" onClick={toggle} className="no-drag" />
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {!agent?.active ? (
          <div className="space-y-3">
            <p className="text-muted">{agent?.detail ?? 'Checking for a signed-in agent…'}</p>
            <Button size="sm" variant="primary" onClick={() => setOverlay('settings', 'ai')}>
              Open AI &amp; models
            </Button>
          </div>
        ) : turns.length === 0 ? (
          <div>
            <p className="text-muted">Ask about your mail across every account. The agent can search and read threads, save drafts, and propose rules. It cannot send.</p>
            <div className="mt-4 space-y-1.5">
              {SUGGESTIONS.map((suggestion) => (
                <Button key={suggestion} onClick={() => ask(suggestion)} className="w-full !justify-start">
                  {suggestion}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {turns.map((turn, index) =>
              turn.role === 'user' ? (
                <div key={index} className="selectable ml-8 rounded-lg bg-raised px-3 py-2">
                  {turn.text}
                </div>
              ) : (
                <div key={index} className="prose-mail selectable" dangerouslySetInnerHTML={{ __html: renderMarkdown(turn.text) }} />
              )
            )}
            {run && (partial ? <div className="prose-mail selectable text-muted" dangerouslySetInnerHTML={{ __html: renderMarkdown(partial) }} /> : <p className="pulse-dot font-mono text-xs text-faint">Working…</p>)}
          </div>
        )}
        <div ref={end} />
      </div>

      {agent?.active && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            ask(input)
          }}
          className="m-3 flex items-end gap-2 rounded-lg border border-line bg-bg p-2 focus-within:border-faint"
        >
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                ask(input)
              }
            }}
            rows={2}
            autoFocus
            placeholder={threadKey ? 'Ask about this thread or anything else…' : 'Ask about your mail…'}
            className="selectable min-w-0 flex-1 resize-none px-1 placeholder:text-faint"
          />
          {run ? (
            <IconButton icon={Square} label="Stop" onClick={() => run.cancel()} className="border border-line" />
          ) : (
            <IconButton icon={ArrowUp} label="Send" type="submit" disabled={!input.trim()} className="!bg-accent !text-accent-ink" />
          )}
        </form>
      )}
    </aside>
  )
}
