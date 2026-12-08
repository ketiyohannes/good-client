import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import type { Settings as SettingsValues } from '@shared/types'
import { useApp } from '../../lib/state'
import { Button, Field, Segmented, Select, Textarea, Toggle } from '../ui'
import { Row } from './parts'

export function GeneralTab() {
  const settings = useApp((state) => state.settings)
  const update = useApp((state) => state.updateSettings)
  const setOverlay = useApp((state) => state.setOverlay)
  const agent = useApp((state) => state.agent)
  const [signature, setSignature] = useState(settings.signature)
  const set = (patch: Partial<SettingsValues>): void => void update(patch)

  return (
    <div>
      <Row title="Group the sidebar by" hint="By type shows every account together. By account nests the same views under each address.">
        <Segmented
          value={settings.grouping}
          onChange={(grouping) => set({ grouping })}
          options={[
            { value: 'type', label: 'Item type' },
            { value: 'account', label: 'Account' }
          ]}
        />
      </Row>
      <Row title="Appearance">
        <Segmented
          value={settings.theme}
          onChange={(theme) => set({ theme })}
          options={[
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
            { value: 'system', label: 'System' }
          ]}
        />
      </Row>
      <Row title="Load remote images" hint="Off by default: remote images tell the sender when you opened a message.">
        <Toggle label="Load remote images" checked={settings.loadRemoteImages} onChange={(loadRemoteImages) => set({ loadRemoteImages })} />
      </Row>
      <Row title="Desktop notifications" hint="Only rules with a notify action raise notifications.">
        <Toggle label="Desktop notifications" checked={settings.notifications} onChange={(notifications) => set({ notifications })} />
      </Row>
      <Row title="Undo send" hint="How long a sent message waits before it leaves.">
        <Select value={settings.undoSendSeconds} onChange={(event) => set({ undoSendSeconds: Number(event.target.value) })} aria-label="Undo send delay">
          {[0, 5, 8, 15, 30].map((seconds) => (
            <option key={seconds} value={seconds}>
              {seconds === 0 ? 'Off' : `${seconds} seconds`}
            </option>
          ))}
        </Select>
      </Row>
      <Row title="AI & models" hint={agent?.detail ?? 'Checking…'}>
        <Button icon={Sparkles} onClick={() => setOverlay('settings', 'ai')}>
          Configure
        </Button>
      </Row>
      <Field label="Signature" hint="Added below every message you send. Markdown." className="pt-4">
        <Textarea value={signature} onChange={(event) => setSignature(event.target.value)} onBlur={() => set({ signature })} rows={3} />
      </Field>
    </div>
  )
}
