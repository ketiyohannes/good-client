import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import type { AiModelInfo } from '@shared/types'
import { MAIL_SERVER_NAME, MAIL_TOOL_NAMES } from './mail-tools'

interface JsonRpcMessage {
  jsonrpc?: string
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
  error?: { code?: number; message?: string; data?: unknown }
}

interface AcpConfigOptionValue {
  value: string
  name?: string
  description?: string
}

interface AcpConfigOption {
  id: string
  name?: string
  category?: string
  type?: string
  currentValue?: string
  options?: AcpConfigOptionValue[]
}

interface AcpSessionModels {
  availableModels?: { modelId: string; name?: string; description?: string }[]
  currentModelId?: string
}

export interface AcpSessionInfo {
  sessionId: string
  models: AiModelInfo[]
  defaultModel: string | null
  hasConfigModel: boolean
  agentName: string | null
  agentVersion: string | null
  supportsSystemPromptAppend: boolean
}

export interface AcpSpawnOptions {
  executable: string
  args: string[]
  env: Record<string, string | undefined>
  cwd?: string
  /** Optional prefix used in error messages (e.g. "Antigravity", "OpenCode", "Cursor"). */
  label: string
}

export interface AcpPromptOptions {
  system: string
  prompt: string
  model?: string | null
  mailToolsUrl: string | null
  onDelta?: (text: string) => void
  signal: AbortSignal
  /** Timeout for handshake (initialize + session/new). Defaults to 20s. */
  handshakeTimeoutMs?: number
}

const SAFE_TOOL_SET = new Set<string>(MAIL_TOOL_NAMES)

/**
 * Checks whether an ACP tool permission request refers exclusively to one of our safe,
 * read/draft-only mail MCP tools (none of which can send mail or touch the local filesystem).
 */
function isSafeMailToolPermission(params: Record<string, unknown>): boolean {
  const toolCall = params.toolCall as Record<string, unknown> | undefined
  const candidates = [
    toolCall?.title,
    toolCall?.name,
    toolCall?.toolName,
    (toolCall?.rawInput as Record<string, unknown> | undefined)?.tool,
    params.title,
    params.toolName
  ]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.toLowerCase())

  for (const text of candidates) {
    for (const toolName of SAFE_TOOL_SET) {
      if (
        text === toolName ||
        text === `${MAIL_SERVER_NAME}__${toolName}` ||
        text === `mcp__${MAIL_SERVER_NAME}__${toolName}` ||
        text === `${MAIL_SERVER_NAME}/${toolName}` ||
        text === `${MAIL_SERVER_NAME}:${toolName}` ||
        text.includes(toolName)
      ) {
        return true
      }
    }
  }
  return false
}

function choosePermissionOutcome(params: Record<string, unknown>, allow: boolean): Record<string, unknown> {
  const options = Array.isArray(params.options)
    ? (params.options as { optionId?: string; id?: string; kind?: string }[])
    : []
  const pick = (kinds: string[]): string | null => {
    for (const kind of kinds) {
      const match = options.find((opt) => opt.kind === kind)
      if (match) return match.optionId ?? match.id ?? null
    }
    return null
  }
  if (allow) {
    const optionId = pick(['allow_once', 'allow_always', 'allow'])
    if (optionId) return { outcome: { outcome: 'selected', optionId } }
  } else {
    const optionId = pick(['reject_once', 'reject_always', 'reject', 'deny'])
    if (optionId) return { outcome: { outcome: 'selected', optionId } }
  }
  return { outcome: { outcome: 'cancelled' } }
}

/** Extracts models from ACP `session/new` (`configOptions` and/or `models.availableModels`). */
export function extractAcpModels(result: Record<string, unknown>): {
  models: AiModelInfo[]
  defaultModel: string | null
  hasConfigModel: boolean
} {
  const configOptions = Array.isArray(result.configOptions) ? (result.configOptions as AcpConfigOption[]) : []
  const modelOption = configOptions.find((opt) => opt.id === 'model' || opt.category === 'model')
  if (modelOption && Array.isArray(modelOption.options) && modelOption.options.length > 0) {
    const defaultModel = modelOption.currentValue ?? modelOption.options[0]?.value ?? null
    const models: AiModelInfo[] = modelOption.options.map((opt) => {
      const slash = opt.value.indexOf('/')
      const group = slash > 0 ? opt.value.slice(0, slash) : undefined
      return {
        id: opt.value,
        name: opt.name || opt.value,
        description: opt.description,
        group,
        isDefault: opt.value === defaultModel
      }
    })
    return { models, defaultModel, hasConfigModel: true }
  }

  const modelsObj = result.models as AcpSessionModels | undefined
  if (modelsObj && Array.isArray(modelsObj.availableModels) && modelsObj.availableModels.length > 0) {
    const defaultModel = modelsObj.currentModelId ?? modelsObj.availableModels[0]?.modelId ?? null
    const models: AiModelInfo[] = modelsObj.availableModels.map((entry) => ({
      id: entry.modelId,
      name: entry.name || entry.modelId,
      description: entry.description,
      isDefault: entry.modelId === defaultModel
    }))
    return { models, defaultModel, hasConfigModel: false }
  }

  return { models: [], defaultModel: null, hasConfigModel: false }
}

/**
 * A JSON-RPC 2.0 client for Agent Client Protocol (ACP) stdio servers.
 * Used by Antigravity (`antigravity acp`), OpenCode (`opencode acp`), and Cursor (`agent acp`).
 */
export class AcpClient {
  private nextId = 1
  private readonly pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>()
  private readonly stderrChunks: string[] = []
  private closed = false
  private readonly child: ChildProcessWithoutNullStreams
  onNotification: (method: string, params: Record<string, unknown>) => void = () => undefined

  constructor(private readonly opts: AcpSpawnOptions) {
    this.child = spawn(opts.executable, opts.args, {
      env: opts.env,
      cwd: opts.cwd ?? tmpdir()
    })
    createInterface({ input: this.child.stdout }).on('line', (line) => this.receive(line))
    this.child.stderr.on('data', (chunk: Buffer) => {
      if (this.stderrChunks.length < 40) this.stderrChunks.push(chunk.toString('utf8'))
    })
    this.child.on('error', (error) => this.fail(error))
    this.child.on('exit', (code) => {
      if (this.closed) return
      const stderr = this.stderrChunks.join('').trim()
      const suffix = stderr ? `: ${stderr.slice(0, 240)}` : ''
      this.fail(new Error(`${this.opts.label} exited unexpectedly (code ${code ?? 'unknown'})${suffix}`))
    })
  }

  private fail(error: Error): void {
    for (const waiter of this.pending.values()) waiter.reject(error)
    this.pending.clear()
  }

  private receive(line: string): void {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) return
    let message: JsonRpcMessage
    try {
      message = JSON.parse(trimmed) as JsonRpcMessage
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
      if (!waiter) return
      if (message.error) waiter.reject(new Error(message.error.message ?? `${this.opts.label} request failed.`))
      else waiter.resolve(message.result ?? {})
    }
  }

  private answerServerRequest(message: JsonRpcMessage): void {
    if (message.method === 'session/request_permission') {
      const allow = isSafeMailToolPermission(message.params ?? {})
      this.write({ jsonrpc: '2.0', id: message.id, result: choosePermissionOutcome(message.params ?? {}, allow) })
      return
    }
    // Decline any host-side filesystem or terminal requests from the agent.
    this.write({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: 'Method not supported by Good Client.' }
    })
  }

  private write(message: JsonRpcMessage): void {
    if (this.closed || !this.child.stdin.writable) return
    this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  request(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined
      if (timeoutMs) {
        timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new Error(`${this.opts.label} timed out waiting for ${method}.`))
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
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: Record<string, unknown>): void {
    this.write({ jsonrpc: '2.0', method, params })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.child.removeAllListeners('exit')
    this.child.kill()
  }

  /** Performs `initialize` + `session/new` and returns session metadata and model list. */
  async startSession(mailToolsUrl: string | null, timeoutMs = 20_000, systemPromptAppend?: string): Promise<AcpSessionInfo> {
    const init = await this.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'good-client', title: 'Good Client', version: '0.1.0' }
      },
      timeoutMs
    )
    const agentInfo = init.agentInfo as { name?: string; version?: string } | undefined
    const capabilities = init.agentCapabilities as Record<string, unknown> | undefined
    const meta = capabilities?._meta as Record<string, unknown> | undefined
    const antigravityMeta = meta?.antigravity as { systemPrompt?: { append?: boolean } } | undefined
    const supportsSystemPromptAppend = Boolean(antigravityMeta?.systemPrompt?.append)

    const mcpServers = mailToolsUrl
      ? [{ type: 'http', name: MAIL_SERVER_NAME, url: mailToolsUrl, headers: [] }]
      : []

    const sessionParams: Record<string, unknown> = {
      cwd: tmpdir(),
      mcpServers
    }
    if (systemPromptAppend && supportsSystemPromptAppend) {
      sessionParams._meta = { antigravity: { systemPrompt: { append: systemPromptAppend } } }
    }

    const session = await this.request('session/new', sessionParams, timeoutMs)
    const sessionId = session.sessionId as string
    const { models, defaultModel, hasConfigModel } = extractAcpModels(session)

    return {
      sessionId,
      models,
      defaultModel,
      hasConfigModel,
      agentName: agentInfo?.name ?? null,
      agentVersion: agentInfo?.version ?? null,
      supportsSystemPromptAppend
    }
  }

  /** Runs a full single-turn ACP prompt with streaming text deltas and abort support. */
  static async runPrompt(spawnOptions: AcpSpawnOptions, options: AcpPromptOptions): Promise<string> {
    const client = new AcpClient(spawnOptions)
    let sessionId: string | null = null
    const abort = (): void => {
      if (sessionId) client.notify('session/cancel', { sessionId })
      client.close()
    }
    options.signal.addEventListener('abort', abort, { once: true })

    try {
      const session = await client.startSession(options.mailToolsUrl, options.handshakeTimeoutMs ?? 25_000, options.system)
      sessionId = session.sessionId

      if (options.model) {
        if (session.hasConfigModel) {
          await client.request(
            'session/set_config_option',
            { sessionId, configId: 'model', value: options.model },
            15_000
          )
        } else {
          await client.request('session/set_model', { sessionId, modelId: options.model }, 15_000)
        }
      }

      let answer = ''
      let sawToolCallSinceText = false
      client.onNotification = (method, params) => {
        if (method !== 'session/update') return
        const update = params.update as Record<string, unknown> | undefined
        if (!update) return
        const kind = (update.sessionUpdate ?? update.type) as string | undefined
        if (kind === 'tool_call' || kind === 'tool_call_update') {
          if (answer) sawToolCallSinceText = true
          return
        }
        if (kind === 'agent_message_chunk') {
          const content = update.content as { type?: string; text?: string } | undefined
          if (content?.type === 'text' && typeof content.text === 'string' && content.text.length > 0) {
            if (sawToolCallSinceText && answer) {
              answer += '\n\n'
              options.onDelta?.('\n\n')
              sawToolCallSinceText = false
            }
            answer += content.text
            options.onDelta?.(content.text)
          }
        }
      }

      if (options.signal.aborted) throw new Error('Cancelled.')

      const promptText = session.supportsSystemPromptAppend
        ? options.prompt
        : `<instructions>\n${options.system}\n</instructions>\n\n${options.prompt}`

      await client.request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text: promptText }]
      })

      if (options.signal.aborted) throw new Error('Cancelled.')
      return answer.trim()
    } catch (error) {
      if (options.signal.aborted) throw new Error('Cancelled.')
      throw error
    } finally {
      options.signal.removeEventListener('abort', abort)
      client.close()
    }
  }
}
