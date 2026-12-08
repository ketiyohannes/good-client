import type { AiTask } from '@shared/types'
import { call, onEvent } from './api'

export interface AiRun {
  /** Resolves with the final answer. Rejects when the run fails or is cancelled. */
  result: Promise<string>
  cancel(): void
}

/** Starts an agent task. `onText` receives the answer so far each time more of it arrives. */
export function runAi(task: AiTask, onText?: (text: string) => void): AiRun {
  const requestId = crypto.randomUUID()
  let text = ''
  const unsubscribe = onEvent('ai:delta', (event) => {
    if (event.requestId !== requestId) return
    text += event.delta
    onText?.(text.trimStart())
  })
  const result = call('ai.run', { requestId, task }).finally(unsubscribe)
  return { result, cancel: () => void call('ai.cancel', requestId) }
}
