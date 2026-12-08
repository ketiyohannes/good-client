import { Check, ChevronDown, KeyRound, Settings2, Sparkles } from 'lucide-react'
import { useApp } from '../lib/state'
import { Menu, MenuItem } from './Menu'
import { SectionLabel } from './ui'

/** Compact provider & model switcher shown in the Assistant header and Composer AI bar. */
export function AiPicker({ compact = false, up = false }: { compact?: boolean; up?: boolean }) {
  const agent = useApp((state) => state.agent)
  const selectAi = useApp((state) => state.selectAi)
  const setOverlay = useApp((state) => state.setOverlay)

  if (!agent) return null

  const available = agent.providers.filter((provider) => provider.available)
  const activeProvider = agent.providers.find((provider) => provider.id === agent.active) ?? null
  const subscriptions = available.filter((provider) => provider.kind === 'subscription')
  const apiKeys = available.filter((provider) => provider.kind === 'api_key')

  const label = activeProvider
    ? compact
      ? agent.activeModelName || activeProvider.label
      : `${activeProvider.label}${agent.activeModelName ? ` · ${agent.activeModelName}` : ''}`
    : 'Configure AI'

  const trigger = (
    <span className="flex max-w-[200px] items-center gap-1 font-mono text-xs text-muted hover:text-text">
      <span className="truncate">{label}</span>
      <ChevronDown size={12} className="shrink-0 text-faint" />
    </span>
  )

  return (
    <Menu
      title="Switch AI provider or model"
      up={up}
      trigger={trigger}
      triggerClassName="no-drag flex h-7 items-center rounded-md px-2 text-muted transition-colors hover:bg-hover hover:text-text"
    >
      {(close) => (
        <div className="max-h-[380px] min-w-[240px] max-w-[300px] overflow-y-auto">
          {subscriptions.length > 0 && (
            <div className="pb-1">
              <SectionLabel className="px-2 pb-1 pt-1.5">Subscriptions</SectionLabel>
              {subscriptions.map((provider) => (
                <MenuItem
                  key={provider.id}
                  onClick={() => {
                    close()
                    void selectAi(provider.id)
                  }}
                >
                  <span className="flex items-center gap-2">
                    <Sparkles size={12} className={provider.id === agent.active ? 'text-accent-text' : 'text-faint'} />
                    <span className="flex-1 truncate">{provider.label}</span>
                    {provider.id === agent.active && <Check size={12} className="shrink-0 text-accent-text" />}
                  </span>
                </MenuItem>
              ))}
            </div>
          )}

          {apiKeys.length > 0 && (
            <div className="border-t border-line/60 py-1">
              <SectionLabel className="px-2 pb-1 pt-1.5">API keys</SectionLabel>
              {apiKeys.map((provider) => (
                <MenuItem
                  key={provider.id}
                  onClick={() => {
                    close()
                    void selectAi(provider.id)
                  }}
                >
                  <span className="flex items-center gap-2">
                    <KeyRound size={12} className={provider.id === agent.active ? 'text-accent-text' : 'text-faint'} />
                    <span className="flex-1 truncate">{provider.label}</span>
                    {provider.id === agent.active && <Check size={12} className="shrink-0 text-accent-text" />}
                  </span>
                </MenuItem>
              ))}
            </div>
          )}

          {activeProvider && activeProvider.models.length > 1 && (
            <div className="border-t border-line/60 py-1">
              <SectionLabel className="px-2 pb-1 pt-1.5">Model ({activeProvider.label})</SectionLabel>
              {activeProvider.models.slice(0, 40).map((model) => (
                <MenuItem
                  key={model.id}
                  onClick={() => {
                    close()
                    void selectAi(activeProvider.id, model.id)
                  }}
                >
                  <span className="flex items-center gap-2">
                    <span className="flex-1 truncate">{model.name}</span>
                    {model.id === agent.activeModel && <Check size={12} className="shrink-0 text-accent-text" />}
                  </span>
                </MenuItem>
              ))}
              {activeProvider.models.length > 40 && (
                <p className="px-2 py-1 text-2xs text-faint">All {activeProvider.models.length} models are in Settings → AI.</p>
              )}
            </div>
          )}

          <div className="border-t border-line/60 pt-1">
            <MenuItem
              onClick={() => {
                close()
                setOverlay('settings', 'ai')
              }}
            >
              <span className="flex items-center gap-2 text-muted">
                <Settings2 size={12} />
                <span>Manage AI providers &amp; API keys…</span>
              </span>
            </MenuItem>
          </div>
        </div>
      )}
    </Menu>
  )
}
