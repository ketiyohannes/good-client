import { X } from 'lucide-react'
import { useApp, type SettingsTab } from '../../lib/state'
import { Dialog, IconButton, SectionLabel } from '../ui'
import { AccountsTab } from './AccountsTab'
import { AiTab } from './AiTab'
import { AutomationTab } from './AutomationTab'
import { FeedbackTab } from './FeedbackTab'
import { FiltersTab } from './FiltersTab'
import { GeneralTab } from './GeneralTab'

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'filters', label: 'Filters' },
  { id: 'automation', label: 'Automation' },
  { id: 'ai', label: 'AI & models' },
  { id: 'feedback', label: 'Feedback' }
]

export function Settings() {
  const tab = useApp((state) => state.settingsTab)
  const setOverlay = useApp((state) => state.setOverlay)

  return (
    <Dialog label="Settings" onClose={() => setOverlay(null)} className="flex h-[min(700px,100%)] w-[min(860px,100%)]">
      <nav className="w-[168px] shrink-0 border-r border-line bg-panel p-2">
        <SectionLabel className="flex h-10 items-center px-2">Settings</SectionLabel>
        {TABS.map((item) => (
          <button
            key={item.id}
            onClick={() => setOverlay('settings', item.id)}
            aria-current={tab === item.id ? 'page' : undefined}
            className={`mb-0.5 block h-7 w-full rounded-md px-2 text-left transition-colors ${tab === item.id ? 'bg-hover text-text' : 'text-muted hover:bg-hover hover:text-text'}`}
          >
            {item.label}
          </button>
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center border-b border-line pl-6 pr-2.5">
          <h2 className="flex-1 text-lg font-semibold tracking-tight">{TABS.find((item) => item.id === tab)?.label}</h2>
          <IconButton icon={X} label="Close settings" onClick={() => setOverlay(null)} />
        </header>
        <div className="flex-1 overflow-y-auto px-6 pb-6 pt-2">
          {tab === 'general' && <GeneralTab />}
          {tab === 'accounts' && <AccountsTab />}
          {tab === 'filters' && <FiltersTab />}
          {tab === 'automation' && <AutomationTab />}
          {tab === 'ai' && <AiTab />}
          {tab === 'feedback' && <FeedbackTab />}
        </div>
      </div>
    </Dialog>
  )
}
