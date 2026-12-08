import type { AiModelInfo, ApiKeyProviderId } from '@shared/types'
import type { Store } from '../db/store'
import type { Secrets } from '../mail/service'
import type { AgentBackend, AgentBackendDetection, AgentRunOptions, MailToolDefinition } from './backend'

const MAX_TOOL_TURNS = 12
const MODEL_FETCH_TIMEOUT_MS = 10_000

export interface ApiKeyProviderSpec {
  id: ApiKeyProviderId
  label: string
  protocol: 'anthropic' | 'openai' | 'gemini'
  defaultBaseUrl: string
  fallbackModels: AiModelInfo[]
}

export const API_KEY_SPECS: Record<ApiKeyProviderId, ApiKeyProviderSpec> = {
  api_anthropic: {
    id: 'api_anthropic',
    label: 'Anthropic API',
    protocol: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    fallbackModels: [
      { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', isDefault: true },
      { id: 'claude-opus-4-6', name: 'Claude Opus 4.6' },
      { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5' }
    ]
  },
  api_openai: {
    id: 'api_openai',
    label: 'OpenAI API',
    protocol: 'openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    fallbackModels: [
      { id: 'gpt-4.1', name: 'GPT-4.1', isDefault: true },
      { id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini' },
      { id: 'o4-mini', name: 'o4-mini' }
    ]
  },
  api_gemini: {
    id: 'api_gemini',
    label: 'Google Gemini API',
    protocol: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    fallbackModels: [
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', isDefault: true },
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' }
    ]
  },
  api_openai_compat: {
    id: 'api_openai_compat',
    label: 'OpenRouter / Custom API',
    protocol: 'openai',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    fallbackModels: [
      { id: 'anthropic/claude-sonnet-4', name: 'Anthropic Claude Sonnet 4', isDefault: true },
      { id: 'openai/gpt-4.1', name: 'OpenAI GPT-4.1' },
      { id: 'google/gemini-2.5-pro', name: 'Google Gemini 2.5 Pro' }
    ]
  }
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim()
  if (trimmed.length <= 8) return '••••••••'
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`
}

/** Reads Server-Sent Events (`data: ...`) from a Fetch response stream. */
async function* readSseData(response: Response): AsyncGenerator<string> {
  const reader = response.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let idx = buffer.indexOf('\n')
      while (idx !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '')
        buffer = buffer.slice(idx + 1)
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim()
          if (data && data !== '[DONE]') yield data
        }
        idx = buffer.indexOf('\n')
      }
    }
    const rest = buffer.trim()
    if (rest.startsWith('data:')) {
      const data = rest.slice(5).trim()
      if (data && data !== '[DONE]') yield data
    }
  } finally {
    reader.releaseLock()
  }
}

async function readErrorText(response: Response, label: string): Promise<string> {
  const raw = await response.text().catch(() => '')
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string }
    const message =
      (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ?? parsed.message ?? raw
    if (message) return `${label} (${response.status}): ${message}`
  } catch {
    if (raw) return `${label} (${response.status}): ${raw.slice(0, 240)}`
  }
  return `${label} returned HTTP ${response.status}.`
}

function normalizeBaseUrl(raw: string, fallback: string): string {
  const url = (raw.trim() || fallback).replace(/\/+$/, '')
  return url
}

async function fetchLiveModels(spec: ApiKeyProviderSpec, apiKey: string, baseUrl: string, customModel: string): Promise<AiModelInfo[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MODEL_FETCH_TIMEOUT_MS)
  try {
    let models: AiModelInfo[] = []
    if (spec.protocol === 'anthropic') {
      const response = await fetch(`${baseUrl}/v1/models`, {
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        signal: controller.signal
      })
      if (response.ok) {
        const payload = (await response.json()) as { data?: { id: string; display_name?: string }[] }
        models = (payload.data ?? []).map((entry, idx) => ({
          id: entry.id,
          name: entry.display_name || entry.id,
          isDefault: idx === 0
        }))
      }
    } else if (spec.protocol === 'gemini') {
      const response = await fetch(`${baseUrl}/models?key=${encodeURIComponent(apiKey)}`, {
        signal: controller.signal
      })
      if (response.ok) {
        const payload = (await response.json()) as {
          models?: { name: string; displayName?: string; description?: string; supportedGenerationMethods?: string[] }[]
        }
        models = (payload.models ?? [])
          .filter((entry) => entry.supportedGenerationMethods?.includes('generateContent') && /gemini/i.test(entry.name))
          .map((entry, idx) => {
            const id = entry.name.replace(/^models\//, '')
            return { id, name: entry.displayName || id, description: entry.description, isDefault: idx === 0 }
          })
      }
    } else {
      const response = await fetch(`${baseUrl}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal
      })
      if (response.ok) {
        const payload = (await response.json()) as { data?: { id: string; name?: string }[] }
        const all = payload.data ?? []
        const filtered =
          spec.id === 'api_openai'
            ? all.filter((entry) => /^(gpt-|o\d|chatgpt-)/i.test(entry.id) && !/(audio|realtime|transcribe|tts|image|search|embedding|moderation)/i.test(entry.id))
            : all.slice(0, 200)
        models = filtered.map((entry, idx) => {
          const slash = entry.id.indexOf('/')
          return {
            id: entry.id,
            name: entry.name || entry.id,
            group: slash > 0 ? entry.id.slice(0, slash) : undefined,
            isDefault: idx === 0
          }
        })
      }
    }
    if (models.length === 0) models = [...spec.fallbackModels]
    if (customModel.trim() && !models.some((m) => m.id === customModel.trim())) {
      models = [{ id: customModel.trim(), name: `${customModel.trim()} (custom)`, isDefault: true }, ...models.map((m) => ({ ...m, isDefault: false }))]
    }
    return models
  } catch {
    const fallback = [...spec.fallbackModels]
    if (customModel.trim() && !fallback.some((m) => m.id === customModel.trim())) {
      return [{ id: customModel.trim(), name: `${customModel.trim()} (custom)`, isDefault: true }, ...fallback.map((m) => ({ ...m, isDefault: false }))]
    }
    return fallback
  } finally {
    clearTimeout(timer)
  }
}

async function runAnthropic(
  baseUrl: string,
  apiKey: string,
  model: string,
  options: AgentRunOptions,
  tools: MailToolDefinition[]
): Promise<string> {
  const toolMap = new Map(tools.map((tool) => [tool.name, tool]))
  const apiTools = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters
  }))
  const messages: { role: 'user' | 'assistant'; content: unknown }[] = [{ role: 'user', content: options.prompt }]
  let lastAnswer = ''

  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    const body: Record<string, unknown> = {
      model,
      max_tokens: 4096,
      system: options.system,
      messages,
      stream: true
    }
    if (apiTools.length > 0) body.tools = apiTools

    const response = await fetch(`${baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(body),
      signal: options.signal
    })
    if (!response.ok) throw new Error(await readErrorText(response, 'Anthropic API'))

    let turnText = ''
    const blocks = new Map<number, { type: string; id?: string; name?: string; text: string; inputJson: string }>()
    if (turn > 0 && lastAnswer) options.onDelta?.('\n\n')

    for await (const raw of readSseData(response)) {
      let event: Record<string, unknown>
      try {
        event = JSON.parse(raw) as Record<string, unknown>
      } catch {
        continue
      }
      if (event.type === 'content_block_start') {
        const index = event.index as number
        const block = event.content_block as { type: string; id?: string; name?: string }
        blocks.set(index, { type: block.type, id: block.id, name: block.name, text: '', inputJson: '' })
      } else if (event.type === 'content_block_delta') {
        const index = event.index as number
        const delta = event.delta as { type: string; text?: string; partial_json?: string }
        const block = blocks.get(index)
        if (!block) continue
        if (delta.type === 'text_delta' && delta.text) {
          block.text += delta.text
          turnText += delta.text
          options.onDelta?.(delta.text)
        } else if (delta.type === 'input_json_delta' && delta.partial_json) {
          block.inputJson += delta.partial_json
        }
      } else if (event.type === 'error') {
        const err = event.error as { message?: string } | undefined
        throw new Error(err?.message ?? 'Anthropic streaming error.')
      }
    }

    lastAnswer = turnText.trim()
    const toolUses = [...blocks.values()].filter((block) => block.type === 'tool_use' && block.id && block.name)
    if (toolUses.length === 0) return lastAnswer

    const assistantContent: unknown[] = []
    if (turnText) assistantContent.push({ type: 'text', text: turnText })
    for (const use of toolUses) {
      let input: Record<string, unknown> = {}
      try {
        input = use.inputJson ? (JSON.parse(use.inputJson) as Record<string, unknown>) : {}
      } catch {
        input = {}
      }
      assistantContent.push({ type: 'tool_use', id: use.id, name: use.name, input })
    }
    messages.push({ role: 'assistant', content: assistantContent })

    const results: unknown[] = []
    for (const use of toolUses) {
      const tool = toolMap.get(use.name!)
      let input: Record<string, unknown> = {}
      try {
        input = use.inputJson ? (JSON.parse(use.inputJson) as Record<string, unknown>) : {}
      } catch {
        input = {}
      }
      const output = tool ? await tool.execute(input) : `Unknown tool: ${use.name}`
      results.push({ type: 'tool_result', tool_use_id: use.id, content: output })
    }
    messages.push({ role: 'user', content: results })
  }
  return lastAnswer
}

async function runOpenAiCompatible(
  baseUrl: string,
  apiKey: string,
  model: string,
  label: string,
  options: AgentRunOptions,
  tools: MailToolDefinition[]
): Promise<string> {
  const toolMap = new Map(tools.map((tool) => [tool.name, tool]))
  const apiTools = tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters }
  }))
  const messages: Record<string, unknown>[] = [
    { role: 'system', content: options.system },
    { role: 'user', content: options.prompt }
  ]
  let lastAnswer = ''

  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    const body: Record<string, unknown> = {
      model,
      messages,
      stream: true
    }
    if (apiTools.length > 0) body.tools = apiTools

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://good-client.local',
        'X-Title': 'Good Client'
      },
      body: JSON.stringify(body),
      signal: options.signal
    })
    if (!response.ok) throw new Error(await readErrorText(response, label))

    let turnText = ''
    const toolCalls = new Map<number, { id: string; name: string; arguments: string }>()
    if (turn > 0 && lastAnswer) options.onDelta?.('\n\n')

    for await (const raw of readSseData(response)) {
      let chunk: Record<string, unknown>
      try {
        chunk = JSON.parse(raw) as Record<string, unknown>
      } catch {
        continue
      }
      const choice = (chunk.choices as Record<string, unknown>[] | undefined)?.[0]
      const delta = choice?.delta as {
        content?: string | null
        tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[]
      } | undefined
      if (!delta) continue
      if (typeof delta.content === 'string' && delta.content) {
        turnText += delta.content
        options.onDelta?.(delta.content)
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const entry = toolCalls.get(tc.index) ?? { id: tc.id ?? `call_${tc.index}`, name: '', arguments: '' }
          if (tc.id) entry.id = tc.id
          if (tc.function?.name) entry.name += tc.function.name
          if (tc.function?.arguments) entry.arguments += tc.function.arguments
          toolCalls.set(tc.index, entry)
        }
      }
    }

    lastAnswer = turnText.trim()
    const calls = [...toolCalls.values()].filter((call) => call.name)
    if (calls.length === 0) return lastAnswer

    messages.push({
      role: 'assistant',
      content: turnText || null,
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.arguments }
      }))
    })

    for (const call of calls) {
      const tool = toolMap.get(call.name)
      let args: Record<string, unknown> = {}
      try {
        args = call.arguments ? (JSON.parse(call.arguments) as Record<string, unknown>) : {}
      } catch {
        args = {}
      }
      const output = tool ? await tool.execute(args) : `Unknown tool: ${call.name}`
      messages.push({ role: 'tool', tool_call_id: call.id, content: output })
    }
  }
  return lastAnswer
}

async function runGemini(
  baseUrl: string,
  apiKey: string,
  model: string,
  options: AgentRunOptions,
  tools: MailToolDefinition[]
): Promise<string> {
  const toolMap = new Map(tools.map((tool) => [tool.name, tool]))
  const functionDeclarations = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters
  }))
  const contents: { role: 'user' | 'model'; parts: unknown[] }[] = [
    { role: 'user', parts: [{ text: options.prompt }] }
  ]
  let lastAnswer = ''

  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: options.system }] },
      contents
    }
    if (functionDeclarations.length > 0) body.tools = [{ functionDeclarations }]

    const url = `${baseUrl}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: options.signal
    })
    if (!response.ok) throw new Error(await readErrorText(response, 'Google Gemini API'))

    let turnText = ''
    const functionCalls: { name: string; args: Record<string, unknown> }[] = []
    if (turn > 0 && lastAnswer) options.onDelta?.('\n\n')

    for await (const raw of readSseData(response)) {
      let chunk: Record<string, unknown>
      try {
        chunk = JSON.parse(raw) as Record<string, unknown>
      } catch {
        continue
      }
      const candidates = chunk.candidates as { content?: { parts?: { text?: string; functionCall?: { name: string; args?: Record<string, unknown> } }[] } }[] | undefined
      const parts = candidates?.[0]?.content?.parts ?? []
      for (const part of parts) {
        if (typeof part.text === 'string' && part.text) {
          turnText += part.text
          options.onDelta?.(part.text)
        }
        if (part.functionCall?.name) {
          functionCalls.push({ name: part.functionCall.name, args: part.functionCall.args ?? {} })
        }
      }
    }

    lastAnswer = turnText.trim()
    if (functionCalls.length === 0) return lastAnswer

    const modelParts: unknown[] = []
    if (turnText) modelParts.push({ text: turnText })
    for (const call of functionCalls) modelParts.push({ functionCall: { name: call.name, args: call.args } })
    contents.push({ role: 'model', parts: modelParts })

    const responseParts: unknown[] = []
    for (const call of functionCalls) {
      const tool = toolMap.get(call.name)
      const output = tool ? await tool.execute(call.args) : `Unknown tool: ${call.name}`
      responseParts.push({ functionResponse: { name: call.name, response: { result: output } } })
    }
    contents.push({ role: 'user', parts: responseParts })
  }
  return lastAnswer
}

/** An alternative direct-API backend authenticated with a user-supplied, keychain-encrypted API key. */
export class ApiKeyBackend implements AgentBackend {
  readonly kind = 'api_key' as const
  readonly id: ApiKeyProviderId
  readonly label: string
  private readonly spec: ApiKeyProviderSpec

  constructor(
    providerId: ApiKeyProviderId,
    private readonly store: Store,
    private readonly secrets: Secrets
  ) {
    this.spec = API_KEY_SPECS[providerId]
    this.id = this.spec.id
    this.label = this.spec.label
  }

  async detect(): Promise<AgentBackendDetection> {
    const credential = this.store.getAiCredential(this.id)
    if (!credential) {
      return {
        available: false,
        detail: `Add an ${this.label} key to use it as an alternative to local subscriptions.`,
        models: [...this.spec.fallbackModels],
        defaultModel: this.spec.fallbackModels[0]?.id ?? null,
        baseUrl: this.spec.defaultBaseUrl
      }
    }

    let apiKey: string
    try {
      apiKey = this.secrets.decrypt(credential.secret)
    } catch {
      return {
        available: false,
        detail: `Could not decrypt the stored ${this.label} key. Save it again.`,
        models: [...this.spec.fallbackModels],
        defaultModel: this.spec.fallbackModels[0]?.id ?? null,
        baseUrl: normalizeBaseUrl(credential.baseUrl, this.spec.defaultBaseUrl),
        keyHint: credential.keyHint,
        customModel: credential.customModel
      }
    }

    const baseUrl = normalizeBaseUrl(credential.baseUrl, this.spec.defaultBaseUrl)
    const models = await fetchLiveModels(this.spec, apiKey, baseUrl, credential.customModel)
    const defaultModel =
      (credential.customModel.trim() || null) ??
      models.find((entry) => entry.isDefault)?.id ??
      models[0]?.id ??
      null

    return {
      available: true,
      detail: `${this.label} (${credential.keyHint})`,
      models,
      defaultModel,
      baseUrl,
      keyHint: credential.keyHint,
      customModel: credential.customModel
    }
  }

  async run(options: AgentRunOptions): Promise<string> {
    const credential = this.store.getAiCredential(this.id)
    if (!credential) throw new Error(`No API key saved for ${this.label}. Add one under Settings → AI.`)
    const apiKey = this.secrets.decrypt(credential.secret)
    const baseUrl = normalizeBaseUrl(credential.baseUrl, this.spec.defaultBaseUrl)
    const model = options.model?.trim() || credential.customModel.trim() || this.spec.fallbackModels[0]!.id
    const tools = options.mailTools ?? []

    if (this.spec.protocol === 'anthropic') {
      return runAnthropic(baseUrl, apiKey, model, options, tools)
    }
    if (this.spec.protocol === 'gemini') {
      return runGemini(baseUrl, apiKey, model, options, tools)
    }
    return runOpenAiCompatible(baseUrl, apiKey, model, this.label, options, tools)
  }
}
