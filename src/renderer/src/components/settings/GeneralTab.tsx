import { ArrowDownToLine, ExternalLink, RefreshCw, RotateCw, Sparkles } from 'lucide-react'
import { useState } from 'react'
import type { Settings as SettingsValues } from '@shared/types'
import { call } from '../../lib/api'
import { useApp } from '../../lib/state'
import { Button, Field, Segmented, Select, Textarea, Toggle } from '../ui'
import { Row } from './parts'

export function GeneralTab() {
  const settings = useApp((state) => state.settings)
  const update = useApp((state) => state.updateSettings)
  const setOverlay = useApp((state) => state.setOverlay)
  const agent = useApp((state) => state.agent)
  const updateState = useApp((state) => state.update)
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
      <Row
        title={`Software updates${updateState ? ` (v${updateState.currentVersion})` : ''}`}
        hint={
          !updateState
            ? 'Checking version…'
            : updateState.phase === 'checking'
              ? 'Checking GitHub Releases…'
              : updateState.phase === 'available'
                ? `Good Client v${updateState.latestVersion} is ready to download.`
                : updateState.phase === 'downloading'
                  ? `Downloading v${updateState.latestVersion}${updateState.progress !== null ? ` (${updateState.progress}%)` : '…'}`
                  : updateState.phase === 'downloaded'
                    ? `v${updateState.latestVersion} downloaded and ready to install.`
                    : updateState.phase === 'installing'
                      ? `Installing v${updateState.latestVersion} and restarting…`
                      : updateState.phase === 'up_to_date'
                        ? `You are on the latest version (v${updateState.currentVersion}).`
                        : updateState.phase === 'error'
                          ? `Update check failed: ${updateState.error}`
                          : 'Checks GitHub Releases automatically for new versions.'
        }
      >
        <div className="flex items-center gap-2">
          {updateState?.phase === 'available' && updateState.canAutoInstall && updateState.assetName && (
            <Button variant="primary" icon={ArrowDownToLine} onClick={() => void call('update.download')}>
              Download v{updateState.latestVersion}
            </Button>
          )}
          {updateState?.phase === 'available' && (!updateState.canAutoInstall || !updateState.assetName) && updateState.releaseUrl && (
            <Button variant="primary" icon={ExternalLink} onClick={() => void call('shell.openExternal', updateState.releaseUrl!)}>
              Download v{updateState.latestVersion}
            </Button>
          )}
          {updateState?.phase === 'downloaded' && (
            <Button variant="primary" icon={RotateCw} onClick={() => void call('update.install')}>
              Restart to install
            </Button>
          )}
          <Button
            icon={RefreshCw}
            busy={updateState?.phase === 'checking' || updateState?.phase === 'downloading' || updateState?.phase === 'installing'}
            onClick={() => void call('update.check')}
          >
            Check now
          </Button>
        </div>
      </Row>
      <Field label="Signature" hint="Added below every message you send. Markdown." className="pt-4">
        <Textarea value={signature} onChange={(event) => setSignature(event.target.value)} onBlur={() => set({ signature })} rows={3} />
      </Field>
    </div>
  )
}
