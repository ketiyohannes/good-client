import { Check, ChevronDown, ChevronRight, KeyRound, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentBackendId, AiModelInfo, AiProviderStatus, ApiKeyProviderId } from '@shared/types'
import { call } from '../../lib/api'
import { errorText, useApp } from '../../lib/state'
import { Button, Card, Field, IconButton, Input, Notice, Select } from '../ui'
import { Row, Section } from './parts'

function ModelOptions({ models }: { models: AiModelInfo[] }) {
  const hasGroups = models.some((m) => m.group)
  if (!hasGroups) {
    return (
      <>
        {models.map((model) => (
          <option key={model.id} value={model.id}>
            {model.name}
          </option>
        ))}
      </>
    )
  }

  const groups = new Map<string, AiModelInfo[]>()
  for (const model of models) {
    const key = model.group || 'Other'
    const list = groups.get(key)
    if (list) list.push(model)
    else groups.set(key, [model])
  }

  return (
    <>
      {[...groups.entries()].map(([group, entries]) => (
        <optgroup key={group} label={group}>
          {entries.map((model) => (
            <option key={model.id} value={model.id}>
              {model.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  )
}

function SubscriptionRow({
  provider,
  isActive,
  selectedModel,
  onSelect
}: {
  provider: AiProviderStatus
  isActive: boolean
  selectedModel: string
  onSelect: (backend: AgentBackendId, model?: string | null) => void
}) {
  return (
    <div className="flex min-h-[56px] items-center gap-3 border-b border-line/60 py-2.5 last:border-b-0">
      <span
        className={`size-2 shrink-0 rounded-full ${provider.available ? (isActive ? 'bg-accent' : 'bg-ok') : 'bg-faint/40'}`}
        title={provider.available ? 'Signed in' : 'Unavailable'}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={provider.available ? 'font-medium text-text' : 'text-muted'}>{provider.label}</span>
          {isActive && (
            <span className="inline-flex items-center gap-1 font-mono text-2xs uppercase tracking-wide text-accent-text">
              <Check size={11} strokeWidth={2.6} /> Active
            </span>
          )}
          {provider.available && provider.models.length > 0 && (
            <span className="font-mono text-2xs text-faint">{provider.models.length} models</span>
          )}
        </div>
        <div className="mt-0.5 text-sm text-faint">{provider.detail}</div>
      </div>

      {provider.available && (
        <div className="flex shrink-0 items-center gap-2">
          {provider.models.length > 0 && (
            <Select
              aria-label={`${provider.label} model`}
              value={selectedModel}
              onChange={(event) => onSelect(provider.id, event.target.value)}
              className="w-[196px]"
            >
              <ModelOptions models={provider.models} />
            </Select>
          )}
          <Button
            size="sm"
            variant={isActive ? 'secondary' : 'primary'}
            disabled={isActive}
            onClick={() => onSelect(provider.id)}
          >
            {isActive ? 'In use' : 'Use'}
          </Button>
        </div>
      )}
    </div>
  )
}

function ApiKeyRow({
  provider,
  isActive,
  selectedModel,
  onSelect
}: {
  provider: AiProviderStatus
  isActive: boolean
  selectedModel: string
  onSelect: (backend: AgentBackendId, model?: string | null) => void
}) {
  const toast = useApp((state) => state.toast)
  const [expanded, setExpanded] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl ?? '')
  const [customModel, setCustomModel] = useState(provider.customModel ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const providerId = provider.id as ApiKeyProviderId
  const showBaseUrl = providerId === 'api_openai_compat'

  const save = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!apiKey.trim() && !provider.available) {
      setError('Enter an API key.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const updated = await call('ai.saveApiKey', {
        provider: providerId,
        apiKey: apiKey.trim() || undefined,
        baseUrl: showBaseUrl ? baseUrl.trim() : undefined,
        customModel: customModel.trim()
      })
      useApp.setState({ agent: updated })
      setApiKey('')
      setExpanded(false)
      toast(`${provider.label} saved.`)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const updated = await call('ai.removeApiKey', providerId)
      const settings = await call('settings.get')
      useApp.setState({ agent: updated, settings })
      setApiKey('')
      setCustomModel('')
      setExpanded(false)
      toast(`${provider.label} key removed.`)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-b border-line/60 py-2.5 last:border-b-0">
      <div className="flex min-h-[44px] items-center gap-3">
        <span
          className={`size-2 shrink-0 rounded-full ${provider.available ? (isActive ? 'bg-accent' : 'bg-ok') : 'bg-faint/40'}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={provider.available ? 'font-medium text-text' : 'text-muted'}>{provider.label}</span>
            {isActive && (
              <span className="inline-flex items-center gap-1 font-mono text-2xs uppercase tracking-wide text-accent-text">
                <Check size={11} strokeWidth={2.6} /> Active
              </span>
            )}
            {provider.keyHint && <span className="font-mono text-2xs text-faint">{provider.keyHint}</span>}
          </div>
          <div className="mt-0.5 text-sm text-faint">
            {provider.available
              ? `${provider.models.length} models${showBaseUrl && provider.baseUrl ? ` · ${provider.baseUrl}` : ''}`
              : 'Not configured'}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {provider.available && provider.models.length > 0 && (
            <Select
              aria-label={`${provider.label} model`}
              value={selectedModel}
              onChange={(event) => onSelect(provider.id, event.target.value)}
              className="w-[184px]"
            >
              <ModelOptions models={provider.models} />
            </Select>
          )}
          {provider.available && (
            <Button size="sm" variant={isActive ? 'secondary' : 'primary'} disabled={isActive} onClick={() => onSelect(provider.id)}>
              {isActive ? 'In use' : 'Use'}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            icon={expanded ? ChevronDown : ChevronRight}
            onClick={() => {
              setExpanded((value) => !value)
              setError(null)
            }}
          >
            {provider.available ? 'Edit' : 'Add key'}
          </Button>
          {provider.available && (
            <IconButton icon={Trash2} label={`Remove ${provider.label} key`} tone="danger" onClick={() => void remove()} />
          )}
        </div>
      </div>

      {expanded && (
        <Card className="mt-2.5">
          <form onSubmit={(event) => void save(event)} className="space-y-3">
            <Field
              label="API key"
              hint={
                provider.available
                  ? `Stored encrypted in the OS keychain (${provider.keyHint}). Leave blank to keep the existing key.`
                  : 'Stored encrypted in the OS keychain. Never shared with subscription CLIs.'
              }
            >
              <Input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={provider.available ? 'Leave blank to keep stored key' : 'Paste your API key'}
                spellCheck={false}
                className="font-mono text-sm"
                autoFocus
              />
            </Field>

            {showBaseUrl && (
              <Field label="Base URL" hint="Any OpenAI-compatible endpoint (OpenRouter, Together, Fireworks, local vLLM/LM Studio, etc.).">
                <Input
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder="https://openrouter.ai/api/v1"
                  spellCheck={false}
                  className="font-mono text-sm"
                />
              </Field>
            )}

            <Field
              label="Custom model ID (optional)"
              hint="Pin a specific model ID if it does not appear in the provider's model list."
            >
              <Input
                value={customModel}
                onChange={(event) => setCustomModel(event.target.value)}
                placeholder={provider.models[0]?.id ?? 'model-id'}
                spellCheck={false}
                className="font-mono text-sm"
              />
            </Field>

            {error && <Notice>{error}</Notice>}
            <div className="flex gap-2">
              <Button type="submit" variant="primary" size="sm" icon={KeyRound} busy={busy}>
                {busy ? 'Checking models…' : 'Save key'}
              </Button>
              <Button size="sm" onClick={() => setExpanded(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  )
}

export function AiTab() {
  const agent = useApp((state) => state.agent)
  const settings = useApp((state) => state.settings)
  const selectAi = useApp((state) => state.selectAi)
  const [refreshing, setRefreshing] = useState(false)

  const providers = agent?.providers ?? []
  const subscriptions = useMemo(() => providers.filter((p) => p.kind === 'subscription'), [providers])
  const apiKeys = useMemo(() => providers.filter((p) => p.kind === 'api_key'), [providers])
  const available = useMemo(() => providers.filter((p) => p.available), [providers])
  const activeProvider = useMemo(() => providers.find((p) => p.id === agent?.active) ?? null, [providers, agent?.active])

  const refresh = (): void => {
    setRefreshing(true)
    void call('ai.status', true)
      .then((status) => useApp.setState({ agent: status }))
      .finally(() => setRefreshing(false))
  }

  const modelFor = (provider: AiProviderStatus): string => {
    const saved = settings.aiModels[provider.id]
    if (saved && provider.models.some((m) => m.id === saved)) return saved
    return provider.defaultModel ?? provider.models[0]?.id ?? ''
  }

  return (
    <div>
      <Row
        title="Active AI"
        hint={agent?.detail ?? 'Checking installed subscriptions and keys…'}
      >
        <div className="flex items-center gap-2">
          {available.length > 0 && (
            <Select
              aria-label="Active AI provider"
              value={settings.aiBackend === 'auto' ? 'auto' : (agent?.active ?? 'auto')}
              onChange={(event) => void selectAi(event.target.value as AgentBackendId | 'auto')}
              className="w-[180px]"
            >
              <option value="auto">Auto ({agent?.activeLabel ?? 'subscription'})</option>
              {available.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label}
                </option>
              ))}
            </Select>
          )}
          <Button icon={RefreshCw} busy={refreshing} onClick={refresh}>
            Refresh
          </Button>
        </div>
      </Row>

      {activeProvider && activeProvider.models.length > 0 && (
        <Row
          title={`Model (${activeProvider.label})`}
          hint="Used for drafting replies, summarizing threads, assistant chat, and rule/filter generation."
        >
          <Select
            aria-label="Active model"
            value={agent?.activeModel ?? modelFor(activeProvider)}
            onChange={(event) => void selectAi(activeProvider.id, event.target.value)}
            className="w-[240px]"
          >
            <ModelOptions models={activeProvider.models} />
          </Select>
        </Row>
      )}

      <Section
        title="Existing subscriptions"
        actions={
          <span className="flex items-center gap-1 font-mono text-2xs text-faint">
            <Sparkles size={11} className="text-accent-text" />
            {subscriptions.filter((p) => p.available).length} of {subscriptions.length} connected
          </span>
        }
      >
        <p className="mb-2 text-sm text-muted">
          Uses the AI coding tools you are already signed in to locally — no API keys required. Mail tools run locally and can never send mail.
        </p>
        {subscriptions.map((provider) => (
          <SubscriptionRow
            key={provider.id}
            provider={provider}
            isActive={agent?.active === provider.id}
            selectedModel={modelFor(provider)}
            onSelect={(backend, model) => void selectAi(backend, model)}
          />
        ))}
      </Section>

      <Section
        title="API keys (alternative)"
        actions={
          <span className="font-mono text-2xs text-faint">
            {apiKeys.filter((p) => p.available).length} configured
          </span>
        }
      >
        <p className="mb-2 text-sm text-muted">
          Prefer paying per token or using a custom endpoint? Configure an API key here instead of a subscription. Keys are stored separately and
          encrypted in your OS keychain.
        </p>
        {apiKeys.map((provider) => (
          <ApiKeyRow
            key={provider.id}
            provider={provider}
            isActive={agent?.active === provider.id}
            selectedModel={modelFor(provider)}
            onSelect={(backend, model) => void selectAi(backend, model)}
          />
        ))}
      </Section>
    </div>
  )
}
