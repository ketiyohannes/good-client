import type { AiModelInfo } from '@shared/types'
import { AcpClient } from './acp-client'
import { findExecutable, runCommand, subscriptionEnv, type AgentBackend, type AgentBackendDetection, type AgentRunOptions } from './backend'

/** Parses `opencode auth list` output into lowercased provider slugs (e.g. `openai`, `openrouter`, `anthropic`). */
export function parseOpenCodeAuthProviders(output: string): Set<string> {
  const providers = new Set<string>()
  for (const rawLine of output.split('\n')) {
    const line = rawLine.trim()
    if (!line || /credential|provider|stored/i.test(line) === false) continue
    // Lines look like: "OpenAI      OAuth                       stored"
    const firstCol = line.split(/\s{2,}/)[0]?.trim()
    if (!firstCol) continue
    const slug = firstCol.toLowerCase().replace(/[^a-z0-9]+/g, '')
    if (slug) providers.add(slug)
  }
  return providers
}

/**
 * Prioritizes models belonging to authenticated OpenCode providers (and local Ollama models)
 * so the default model works immediately without hitting an unauthenticated provider.
 */
function prioritizeOpenCodeModels(models: AiModelInfo[], authProviders: Set<string>, currentDefault: string | null): {
  models: AiModelInfo[]
  defaultModel: string | null
} {
  if (models.length === 0) return { models: [], defaultModel: null }
  const groupSlug = (model: AiModelInfo): string => (model.group ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')
  const isAuthenticatedProvider = (model: AiModelInfo): boolean => {
    const group = groupSlug(model)
    return Boolean(group) && authProviders.has(group)
  }
  const isLocalOllama = (model: AiModelInfo): boolean => groupSlug(model) === 'ollama'

  const authenticated = models
    .filter(isAuthenticatedProvider)
    .sort((a, b) => {
      // Within the same provider group, prefer newer/higher-numbered models (e.g. gpt-6.1-terra over older gpt-5.5).
      if (a.group === b.group) return b.id.localeCompare(a.id, undefined, { numeric: true })
      return 0
    })
  const local = models.filter((model) => !isAuthenticatedProvider(model) && isLocalOllama(model))
  const rest = models.filter((model) => !isAuthenticatedProvider(model) && !isLocalOllama(model))
  const ordered = authenticated.length > 0 || local.length > 0 ? [...authenticated, ...local, ...rest] : models

  const chosenDefault =
    (currentDefault && authenticated.some((model) => model.id === currentDefault) ? currentDefault : null) ??
    authenticated[0]?.id ??
    (currentDefault && local.some((model) => model.id === currentDefault) ? currentDefault : null) ??
    local[0]?.id ??
    currentDefault ??
    ordered[0]?.id ??
    null

  return {
    models: ordered.map((model) => ({ ...model, isDefault: model.id === chosenDefault })),
    defaultModel: chosenDefault
  }
}

/** OpenCode through `opencode acp`, reusing whatever providers/subscriptions are authenticated in OpenCode. */
export class OpenCodeBackend implements AgentBackend {
  readonly id = 'opencode' as const
  readonly kind = 'subscription' as const
  readonly label = 'OpenCode'
  private executable: string | null = null

  async detect(): Promise<AgentBackendDetection> {
    this.executable = findExecutable('opencode')
    if (!this.executable) {
      return {
        available: false,
        detail: 'OpenCode CLI not found. Install OpenCode and run "opencode auth login".',
        models: [],
        defaultModel: null
      }
    }

    let authProviders = new Set<string>()
    try {
      const authOut = await runCommand(this.executable, ['auth', 'list'], 10_000, subscriptionEnv())
      authProviders = parseOpenCodeAuthProviders(authOut)
    } catch {
      // Ignore; we still probe ACP below.
    }

    const client = new AcpClient({
      executable: this.executable,
      args: ['acp'],
      env: subscriptionEnv(),
      label: this.label
    })
    try {
      const session = await client.startSession(null, 20_000)
      const { models, defaultModel } = prioritizeOpenCodeModels(session.models, authProviders, session.defaultModel)
      if (models.length === 0) {
        return {
          available: false,
          detail: 'OpenCode has no models available. Run "opencode auth login" to connect a provider.',
          models: [],
          defaultModel: null
        }
      }
      const authList = [...authProviders]
      const suffix = authList.length > 0 ? ` (${authList.join(', ')})` : ''
      return {
        available: true,
        detail: `OpenCode${session.agentVersion ? ` v${session.agentVersion}` : ''}${suffix}`,
        models,
        defaultModel
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        available: false,
        detail: `OpenCode ACP could not start (${message}).`,
        models: [],
        defaultModel: null
      }
    } finally {
      client.close()
    }
  }

  async run(options: AgentRunOptions): Promise<string> {
    this.executable ??= findExecutable('opencode')
    if (!this.executable) throw new Error('OpenCode is not installed.')
    return AcpClient.runPrompt(
      {
        executable: this.executable,
        args: ['acp'],
        env: subscriptionEnv(),
        label: this.label
      },
      {
        system: options.system,
        prompt: options.prompt,
        model: options.model,
        mailToolsUrl: options.mailToolsUrl,
        onDelta: options.onDelta,
        signal: options.signal
      }
    )
  }
}
