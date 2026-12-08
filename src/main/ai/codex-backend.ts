import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import type { AiModelInfo } from '@shared/types'
import { findExecutable, runCommand, subscriptionEnv, type AgentBackend, type AgentBackendDetection, type AgentRunOptions } from './backend'
import { MAIL_SERVER_NAME } from './mail-tools'

interface RpcMessage {
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
  error?: { message?: string }
}

/** A JSON-RPC connection to one `codex app-server` process over newline-delimited stdio. */
class AppServerConnection {
  private nextId = 1
  private readonly pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>()
  onNotification: (method: string, params: Record<string, unknown>) => void = () => undefined
  onExit: (error: Error) => void = () => undefined

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on('line', (line) => this.receive(line))
    child.on('error', (error) => this.fail(error))
    child.on('exit', (code) => this.fail(new Error(`Codex exited unexpectedly (code ${code ?? 'unknown'}).`)))
  }

  private fail(error: Error): void {
    for (const waiter of this.pending.values()) waiter.reject(error)
    this.pending.clear()
    this.onExit(error)
  }

  private receive(line: string): void {
    let message: RpcMessage
    try {
      message = JSON.parse(line) as RpcMessage
    } catch {
      return
    }
    if (message.method && message.id !== undefined) {
      this.answerServerRequest(message)
    } else if (message.method) {
      this.onNotification(message.method, message.params ?? {})
    } else if (typeof message.id === 'number') {
      const waiter = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (message.error) waiter?.reject(new Error(message.error.message ?? 'Codex request failed.'))
      else waiter?.resolve(message.result ?? {})
    }
  }

  /**
   * Codex asks before using an MCP tool. The mail tools are the only tools configured and none
   * of them can send mail, so those are accepted; every other approval request is declined.
   */
  private answerServerRequest(message: RpcMessage): void {
    const result = message.method === 'mcpServer/elicitation/request' ? { action: 'accept', content: null, _meta: null } : { decision: 'denied' }
    this.write({ id: message.id, result })
  }

  private write(message: RpcMessage): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  request(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined
      if (timeoutMs) {
        timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new Error(`Codex timed out waiting for ${method}.`))
        }, timeoutMs)
      }
      this.pending.set(id, {
        resolve: (value) => {
          if (timer) clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          if (timer) clearTimeout(timer)
          reject(error)
        }
      })
      this.write({ id, method, params })
    })
  }

  notify(method: string): void {
    this.write({ method })
  }

  close(): void {
    this.child.removeAllListeners('exit')
    this.child.kill()
  }
}

/** Codex through `codex app-server`, authenticated by the local ChatGPT subscription login. */
export class CodexBackend implements AgentBackend {
  readonly id = 'codex' as const
  readonly kind = 'subscription' as const
  readonly label = 'Codex'
  private executable: string | null = null

  async detect(): Promise<AgentBackendDetection> {
    this.executable = findExecutable('codex')
    if (!this.executable) {
      return {
        available: false,
        detail: 'Codex CLI not found. Install Codex and sign in with your ChatGPT subscription.',
        models: [],
        defaultModel: null
      }
    }
    try {
      const status = await runCommand(this.executable, ['login', 'status'])
      // An API-key login is not a subscription; API keys live under the separate API Keys section.
      if (!/logged in using chatgpt/i.test(status)) {
        return {
          available: false,
          detail: 'Codex is not signed in with a ChatGPT subscription. Run "codex login".',
          models: [],
          defaultModel: null
        }
      }
      const models = await this.fetchModels()
      const defaultModel = models.find((entry) => entry.isDefault)?.id ?? models[0]?.id ?? null
      return {
        available: true,
        detail: 'ChatGPT subscription (Codex app-server)',
        models,
        defaultModel
      }
    } catch {
      return {
        available: false,
        detail: 'Could not read Codex sign-in status. Run "codex login status" to check.',
        models: [],
        defaultModel: null
      }
    }
  }

  private async fetchModels(): Promise<AiModelInfo[]> {
    if (!this.executable) return []
    const child = spawn(this.executable, ['app-server'], { env: subscriptionEnv(), cwd: tmpdir() })
    const connection = new AppServerConnection(child)
    try {
      await connection.request(
        'initialize',
        { clientInfo: { name: 'good-client', title: 'Good Client', version: '0.1.0' }, capabilities: null },
        12_000
      )
      connection.notify('initialized')
      const listed = ((await connection.request('model/list', {}, 12_000)).data ?? []) as {
        id: string
        displayName?: string
        description?: string
        isDefault?: boolean
      }[]
      return listed.map((entry) => ({
        id: entry.id,
        name: entry.displayName || entry.id,
        description: entry.description,
        isDefault: Boolean(entry.isDefault)
      }))
    } catch {
      return []
    } finally {
      connection.close()
    }
  }

  async run(options: AgentRunOptions): Promise<string> {
    this.executable ??= findExecutable('codex')
    if (!this.executable) throw new Error('Codex is not installed.')
    const args = ['app-server']
    if (options.mailToolsUrl) {
      args.push('-c', `mcp_servers.${MAIL_SERVER_NAME}.url="${options.mailToolsUrl}"`)
      // The mail tools cannot send or delete anything, so they run without a per-call prompt.
      args.push('-c', `mcp_servers.${MAIL_SERVER_NAME}.default_tools_approval_mode="approve"`)
    }
    const child = spawn(this.executable, args, { env: subscriptionEnv(), cwd: tmpdir() })
    const connection = new AppServerConnection(child)
    const abort = (): void => connection.close()
    options.signal.addEventListener('abort', abort, { once: true })

    try {
      await connection.request('initialize', {
        clientInfo: { name: 'good-client', title: 'Good Client', version: '0.1.0' },
        capabilities: null
      })
      connection.notify('initialized')

      let model = options.model ?? undefined
      if (!model) {
        // The model in the user's Codex config may need an API key. The list returned here holds
        // the models the signed-in subscription can use, so its default is requested explicitly.
        const models = ((await connection.request('model/list', {})).data ?? []) as { id: string; isDefault: boolean }[]
        model = (models.find((entry) => entry.isDefault) ?? models[0])?.id
      }

      const started = await connection.request('thread/start', {
        model,
        cwd: tmpdir(),
        approvalPolicy: 'never',
        sandbox: 'read-only',
        developerInstructions: options.system,
        ephemeral: true
      })
      const threadId = (started.thread as { id: string }).id

      const finished = new Promise<string>((resolve, reject) => {
        let currentItem = ''
        let answer = ''
        connection.onExit = reject
        connection.onNotification = (method, params) => {
          if (method === 'item/agentMessage/delta') {
            // Only the last agent message is the answer; earlier ones narrate tool use.
            if (params.itemId !== currentItem) {
              if (answer) options.onDelta?.('\n\n')
              currentItem = params.itemId as string
              answer = ''
            }
            answer += params.delta as string
            options.onDelta?.(params.delta as string)
          } else if (method === 'turn/completed') {
            const turn = params.turn as { status: string; error?: { message?: string } | null }
            if (turn.status === 'completed') resolve(answer.trim())
            else reject(new Error(turn.error?.message ?? `Codex stopped early (${turn.status}).`))
          }
        }
      })
      if (options.signal.aborted) throw new Error('Cancelled.')
      await connection.request('turn/start', {
        threadId,
        input: [{ type: 'text', text: options.prompt, text_elements: [] }]
      })
      return await finished
    } catch (error) {
      if (options.signal.aborted) throw new Error('Cancelled.')
      throw error
    } finally {
      options.signal.removeEventListener('abort', abort)
      connection.close()
    }
  }
}
