import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { extractAcpModels } from '../src/main/ai/acp-client'
import { AgentService } from '../src/main/ai/agent-service'
import { ApiKeyBackend, maskApiKey } from '../src/main/ai/api-key-backend'
import type { AgentBackend, AgentBackendDetection, AgentRunOptions } from '../src/main/ai/backend'
import { parseCursorModelList } from '../src/main/ai/cursor-backend'
import { createMailTools, MailToolsServer } from '../src/main/ai/mail-tools'
import { parseOpenCodeAuthProviders } from '../src/main/ai/opencode-backend'
import { openDatabase } from '../src/main/db/database'
import { Store } from '../src/main/db/store'
import { FilterService } from '../src/main/filters/service'
import { MailService, type Secrets } from '../src/main/mail/service'

const testSecrets: Secrets = {
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (cipher) => Buffer.from(cipher).toString('utf8').replace(/^enc:/, '')
}

function makeHarness(backends?: AgentBackend[]) {
  const store = new Store(openDatabase(':memory:'))
  const filters = new FilterService(store, () => undefined)
  filters.seed()
  const mail = new MailService(store, filters, testSecrets, {
    emit: () => undefined,
    notify: () => undefined,
    saveFile: async () => null,
    openBrowser: () => undefined
  })
  const tools = new MailToolsServer(store, mail, filters, () => undefined)
  const agent = new AgentService(
    store,
    mail,
    filters,
    tools,
    testSecrets,
    { onMailChanged: () => undefined, onRulesChanged: () => undefined },
    backends
  )
  return { store, filters, mail, tools, agent }
}

function fakeBackend(
  id: AgentBackend['id'],
  kind: AgentBackend['kind'],
  label: string,
  detection: AgentBackendDetection,
  onRun?: (options: AgentRunOptions) => Promise<string>
): AgentBackend {
  return {
    id,
    kind,
    label,
    detect: async () => detection,
    run: onRun ?? (async (opts) => `ran:${id}:${opts.model ?? 'default'}`)
  }
}

describe('AI parsers & helpers', () => {
  it('extracts models from ACP configOptions and legacy models object', () => {
    const fromConfig = extractAcpModels({
      configOptions: [
        {
          id: 'model',
          category: 'model',
          currentValue: 'openai/gpt-5.5',
          options: [
            { value: 'openai/gpt-5.5', name: 'OpenAI GPT-5.5' },
            { value: 'openrouter/claude-sonnet', name: 'Claude Sonnet' }
          ]
        }
      ]
    })
    expect(fromConfig.hasConfigModel).toBe(true)
    expect(fromConfig.defaultModel).toBe('openai/gpt-5.5')
    expect(fromConfig.models).toEqual([
      { id: 'openai/gpt-5.5', name: 'OpenAI GPT-5.5', description: undefined, group: 'openai', isDefault: true },
      { id: 'openrouter/claude-sonnet', name: 'Claude Sonnet', description: undefined, group: 'openrouter', isDefault: false }
    ])

    const fromLegacy = extractAcpModels({
      models: {
        currentModelId: 'gemini-4-neon-high',
        availableModels: [
          { modelId: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
          { modelId: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)' }
        ]
      }
    })
    expect(fromLegacy.hasConfigModel).toBe(false)
    expect(fromLegacy.defaultModel).toBe('gemini-4-neon-high')
    expect(fromLegacy.models).toHaveLength(2)
  })

  it('parses Cursor model list output and OpenCode auth list output', () => {
    const cursorModels = parseCursorModelList(`
Available models:
  claude-4-sonnet - Claude 4 Sonnet (default)
  gpt-5 - GPT-5
  auto - Auto
`)
    expect(cursorModels).toEqual([
      { id: 'claude-4-sonnet', name: 'Claude 4 Sonnet', isDefault: true },
      { id: 'gpt-5', name: 'GPT-5', isDefault: false },
      { id: 'auto', name: 'Auto', isDefault: false }
    ])

    const openCodeAuth = parseOpenCodeAuthProviders(`
OpenAI      OAuth                       stored
OpenRouter  API key                     stored
`)
    expect([...openCodeAuth]).toEqual(['openai', 'openrouter'])
    expect(maskApiKey('sk-ant-1234567890abcd')).toBe('sk-ant…abcd')
  })
})

describe('AgentService provider and model selection', () => {
  it('auto-selects subscriptions before API keys and remembers per-provider models', async () => {
    const seen: { id: string; model?: string | null }[] = []
    const backends: AgentBackend[] = [
      fakeBackend(
        'antigravity',
        'subscription',
        'Antigravity',
        {
          available: true,
          detail: 'Antigravity subscription',
          defaultModel: 'gemini-4-neon',
          models: [
            { id: 'gemini-4-neon', name: 'Gemini 4 Neon', isDefault: true },
            { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }
          ]
        },
        async (opts) => {
          seen.push({ id: 'antigravity', model: opts.model })
          return 'hello from antigravity'
        }
      ),
      fakeBackend(
        'claude',
        'subscription',
        'Claude Code',
        {
          available: true,
          detail: 'Claude subscription',
          defaultModel: 'opus',
          models: [
            { id: 'opus', name: 'Opus 5.5', isDefault: true },
            { id: 'sonnet', name: 'Sonnet 5.5' }
          ]
        },
        async (opts) => {
          seen.push({ id: 'claude', model: opts.model })
          return 'hello from claude'
        }
      ),
      fakeBackend('api_openai', 'api_key', 'OpenAI API', {
        available: true,
        detail: 'OpenAI API (sk-123…9999)',
        defaultModel: 'gpt-4.1',
        models: [{ id: 'gpt-4.1', name: 'GPT-4.1', isDefault: true }]
      })
    ]

    const { agent } = makeHarness(backends)
    const initial = await agent.status()
    expect(initial.active).toBe('antigravity')
    expect(initial.activeModel).toBe('gemini-4-neon')

    const switched = await agent.select('claude', 'sonnet')
    expect(switched.active).toBe('claude')
    expect(switched.activeModel).toBe('sonnet')
    expect(switched.activeModelName).toBe('Sonnet 5.5')

    const answer = await agent.run({ requestId: 'r1', task: { kind: 'compose', instruction: 'Say hi' } }, () => undefined)
    expect(answer).toBe('hello from claude')
    expect(seen).toEqual([{ id: 'claude', model: 'sonnet' }])

    // Switching to Antigravity and back to Claude remembers Claude's chosen model.
    await agent.select('antigravity', 'claude-opus-5-5')
    const back = await agent.select('claude')
    expect(back.activeModel).toBe('sonnet')
  })

  it('encrypts API keys in SQLite and runs direct tool calls against a local OpenAI-compatible server', async () => {
    const servers: Server[] = []
    afterEach(() => {
      for (const s of servers) s.close()
    })

    let requestCount = 0
    const server = createServer((req, res) => {
      if (req.url === '/models' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'test/model-1', name: 'Test Model 1' }] }))
        return
      }
      if (req.url === '/chat/completions' && req.method === 'POST') {
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          requestCount += 1
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model: string; messages: unknown[] }
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          if (requestCount === 1) {
            // Ask the client to invoke search_mail
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        { index: 0, id: 'call_1', function: { name: 'search_mail', arguments: '{"query":"idempotency"}' } }
                      ]
                    }
                  }
                ]
              })}\n\n`
            )
            res.write('data: [DONE]\n\n')
            res.end()
          } else {
            const toolMsg = body.messages.find((m) => (m as { role?: string }).role === 'tool') as { content?: string } | undefined
            const foundPr = toolMsg?.content?.includes('412') ? 'Found PR #412' : 'Missing PR'
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `${foundPr} via ${body.model}` } }] })}\n\n`)
            res.write('data: [DONE]\n\n')
            res.end()
          }
        })
        return
      }
      res.writeHead(404).end()
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    const { store, filters, mail } = makeHarness()
    const account = mail.addDemo()
    await mail.syncAccount(account.id)

    const apiBackend = new ApiKeyBackend('api_openai_compat', store, testSecrets)
    const { agent } = (() => {
      const tools = new MailToolsServer(store, mail, filters, () => undefined)
      return {
        agent: new AgentService(
          store,
          mail,
          filters,
          tools,
          testSecrets,
          { onMailChanged: () => undefined, onRulesChanged: () => undefined },
          [apiBackend]
        )
      }
    })()

    const status = await agent.saveApiKey({
      provider: 'api_openai_compat',
      apiKey: 'sk-test-secret-9999',
      baseUrl
    })
    expect(status.active).toBe('api_openai_compat')
    expect(status.activeModel).toBe('test/model-1')
    expect(store.getAiCredential('api_openai_compat')?.keyHint).toBe('sk-tes…9999')

    let streamed = ''
    const result = await agent.run(
      { requestId: 'api-1', task: { kind: 'chat', turns: [{ role: 'user', text: 'Find the idempotency PR' }] } },
      (delta) => (streamed += delta)
    )
    expect(result).toBe('Found PR #412 via test/model-1')
    expect(streamed).toBe('Found PR #412 via test/model-1')

    // Removing the key clears the stored credential and deactivates the provider.
    const afterRemove = await agent.removeApiKey('api_openai_compat')
    expect(afterRemove.active).toBeNull()
    expect(store.getAiCredential('api_openai_compat')).toBeNull()
    server.close()
  })

  it('direct mail tools can create reply drafts and propose disabled rules', async () => {
    const { store, filters, mail } = makeHarness()
    const account = mail.addDemo()
    await mail.syncAccount(account.id)
    const tools = createMailTools(store, mail, filters, () => undefined)

    const search = tools.find((t) => t.name === 'search_mail')!
    const found = await search.execute({ query: 'idempotency' })
    expect(found).toContain('github:acme/api:pull:412')

    const createDraft = tools.find((t) => t.name === 'create_draft')!
    const draftMsg = await createDraft.execute({ replyToThreadKey: 'github:acme/api:pull:412', body: 'Fixing today.' })
    expect(draftMsg).toContain('Draft saved')
    expect(store.listDrafts()[0]?.body).toBe('Fixing today.')
  })
})
