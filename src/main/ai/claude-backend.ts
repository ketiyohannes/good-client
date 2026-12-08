import { tmpdir } from 'node:os'
import type { AiModelInfo } from '@shared/types'
import { findExecutable, runCommand, subscriptionEnv, type AgentBackend, type AgentBackendDetection, type AgentRunOptions } from './backend'
import { MAIL_SERVER_NAME, MAIL_TOOL_NAMES } from './mail-tools'

/** Tool turns allowed per request, so a confused run cannot loop indefinitely. */
const MAX_TURNS = 16

const FALLBACK_CLAUDE_MODELS: AiModelInfo[] = [
  { id: 'default', name: 'Default (recommended)', isDefault: true },
  { id: 'opus', name: 'Claude Opus' },
  { id: 'sonnet', name: 'Claude Sonnet' },
  { id: 'haiku', name: 'Claude Haiku' }
]

/** Claude through the Claude Agent SDK, authenticated by the local Claude Code subscription login. */
export class ClaudeBackend implements AgentBackend {
  readonly id = 'claude' as const
  readonly kind = 'subscription' as const
  readonly label = 'Claude Code'
  private executable: string | null = null

  async detect(): Promise<AgentBackendDetection> {
    this.executable = findExecutable('claude')
    if (!this.executable) {
      return {
        available: false,
        detail: 'Claude Code CLI not found. Install Claude Code and sign in with your subscription.',
        models: [],
        defaultModel: null
      }
    }
    try {
      const status = JSON.parse(await runCommand(this.executable, ['auth', 'status'])) as {
        loggedIn?: boolean
        authMethod?: string
        subscriptionType?: string
      }
      // An API-key login is not a subscription; API keys live under the separate API Keys section.
      if (!status.loggedIn || status.authMethod !== 'claude.ai') {
        return {
          available: false,
          detail: 'Claude Code is not signed in with a claude.ai subscription. Run "claude login".',
          models: [],
          defaultModel: null
        }
      }
      const models = await this.fetchModels()
      const defaultModel = models.find((entry) => entry.isDefault)?.id ?? models[0]?.id ?? 'default'
      return {
        available: true,
        detail: `Claude subscription${status.subscriptionType ? ` (${status.subscriptionType})` : ''}`,
        models,
        defaultModel
      }
    } catch {
      return {
        available: false,
        detail: 'Could not read Claude Code sign-in status. Run "claude auth status" to check.',
        models: [],
        defaultModel: null
      }
    }
  }

  private async fetchModels(): Promise<AiModelInfo[]> {
    try {
      const { query } = await import('@anthropic-ai/claude-agent-sdk')
      const emptyStream = (async function* () {
        // Yields nothing so the session initializes and reports supportedModels() without spending tokens.
      })()
      const q = query({
        prompt: emptyStream,
        options: {
          tools: [],
          settingSources: [],
          persistSession: false,
          maxTurns: 1,
          cwd: tmpdir(),
          env: { ...subscriptionEnv(), CLAUDE_AGENT_SDK_CLIENT_APP: 'good-client/0.1.0' },
          pathToClaudeCodeExecutable: this.executable ?? undefined
        }
      })
      try {
        const listed = await Promise.race([
          q.supportedModels(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 12_000))
        ])
        if (listed.length === 0) return FALLBACK_CLAUDE_MODELS
        return listed.map((item, index) => ({
          id: item.value,
          name: item.displayName || item.value,
          description: item.description,
          isDefault: item.value === 'default' || index === 0
        }))
      } finally {
        q.close()
      }
    } catch {
      return FALLBACK_CLAUDE_MODELS
    }
  }

  async run(options: AgentRunOptions): Promise<string> {
    this.executable ??= findExecutable('claude')
    const { query } = await import('@anthropic-ai/claude-agent-sdk')
    const abortController = new AbortController()
    const abort = (): void => abortController.abort()
    options.signal.addEventListener('abort', abort, { once: true })

    try {
      const stream = query({
        prompt: options.prompt,
        options: {
          systemPrompt: options.system,
          model: options.model && options.model !== 'default' ? options.model : undefined,
          // No built-in tools: the agent cannot touch files, the shell, or the network.
          tools: [],
          mcpServers: options.mailToolsUrl ? { [MAIL_SERVER_NAME]: { type: 'http', url: options.mailToolsUrl } } : {},
          allowedTools: options.mailToolsUrl ? MAIL_TOOL_NAMES.map((name) => `mcp__${MAIL_SERVER_NAME}__${name}`) : [],
          strictMcpConfig: true,
          settingSources: [],
          persistSession: false,
          includePartialMessages: true,
          maxTurns: MAX_TURNS,
          cwd: tmpdir(),
          env: { ...subscriptionEnv(), CLAUDE_AGENT_SDK_CLIENT_APP: 'good-client/0.1.0' },
          pathToClaudeCodeExecutable: this.executable ?? undefined,
          abortController
        }
      })

      let answer = ''
      for await (const message of stream) {
        if (message.type === 'stream_event') {
          const event = message.event
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            options.onDelta?.(event.delta.text)
          } else if (event.type === 'message_start' && message.parent_tool_use_id === null) {
            // A new turn begins after tool use; separate its text from the previous turn's.
            options.onDelta?.('\n\n')
          }
        } else if (message.type === 'result') {
          if (message.subtype !== 'success') throw new Error(`Claude stopped early (${message.subtype}).`)
          if (message.is_error) throw new Error(message.result || 'Claude returned an error.')
          answer = message.result
        }
      }
      return answer.trim()
    } finally {
      options.signal.removeEventListener('abort', abort)
    }
  }
}
