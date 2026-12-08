import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, safeStorage, shell, type MenuItemConstructorOptions } from 'electron'
import type { ApiMap, AppEvents, Settings } from '@shared/types'
import { AgentService } from './ai/agent-service'
import { MailToolsServer } from './ai/mail-tools'
import { AutomationEngine } from './automation/engine'
import { openDatabase } from './db/database'
import { Store } from './db/store'
import { FilterService } from './filters/service'
import { MailService } from './mail/service'
import { UpdaterService } from './updater'

// Lets a second profile (or a test run) keep its data apart from the default one.
if (process.env.GOOD_CLIENT_DATA_DIR) app.setPath('userData', process.env.GOOD_CLIENT_DATA_DIR)

const EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:'])

function openExternal(url: string): void {
  try {
    if (EXTERNAL_PROTOCOLS.has(new URL(url).protocol)) void shell.openExternal(url)
  } catch {
    // Not a URL; ignore.
  }
}

function emit<K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send('app:event', event, payload)
}

function resolvedBackground(theme: Settings['theme']): string {
  const isLight = theme === 'light' || (theme === 'system' && !nativeTheme.shouldUseDarkColors)
  return isLight ? '#f7f6f2' : '#121110'
}

function applyNativeTheme(theme: Settings['theme']): void {
  nativeTheme.themeSource = theme
  const bg = resolvedBackground(theme)
  for (const window of BrowserWindow.getAllWindows()) {
    window.setBackgroundColor(bg)
  }
  emit('theme:system', { dark: nativeTheme.shouldUseDarkColors })
}

function buildAppMenu(onSyncAll: () => void, onCheckUpdates: () => void, onSendFeedback: () => void): void {
  const isMac = process.platform === 'darwin'
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { label: 'Check for Updates…', click: () => onCheckUpdates() },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'Sync All Accounts', accelerator: 'CmdOrCtrl+Shift+R', click: () => onSyncAll() },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        ...(process.env.ELECTRON_RENDERER_URL ? [{ role: 'toggleDevTools' as const }] : []),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [{ type: 'separator' as const }, { role: 'front' as const }] : [{ role: 'close' as const }])
      ]
    },
    {
      role: 'help',
      submenu: [
        { label: 'Send Feedback…', click: () => onSendFeedback() },
        { label: 'GitHub Releases', click: () => openExternal('https://github.com/ketiyohannes/good-client/releases') }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function resolveAppIcon(): string | undefined {
  const candidates = [
    join(import.meta.dirname, '../../build/icon.png'),
    join(app.getAppPath(), 'build/icon.png')
  ]
  return candidates.find((candidate) => existsSync(candidate))
}

function createWindow(theme: Settings['theme']): BrowserWindow {
  const iconPath = resolveAppIcon()
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 600,
    show: false,
    icon: iconPath,
    backgroundColor: resolvedBackground(theme),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true
    }
  })
  window.once('ready-to-show', () => window.show())
  // Links in mail open in the system browser; the app window never navigates.
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== window.webContents.getURL()) {
      event.preventDefault()
      openExternal(url)
    }
  })

  const devServer = process.env.ELECTRON_RENDERER_URL
  if (devServer) void window.loadURL(devServer)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  return window
}

function registerApi(handlers: { [K in keyof ApiMap]: (...args: Parameters<ApiMap[K]>) => ReturnType<ApiMap[K]> | Promise<ReturnType<ApiMap[K]>> }): void {
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(`api:${channel}`, (_event, ...args: unknown[]) => (handler as (...values: unknown[]) => unknown)(...args))
  }
}

async function main(): Promise<void> {
  await app.whenReady()

  const store = new Store(openDatabase(join(app.getPath('userData'), 'mail.db')))

  const filters = new FilterService(store, () => {
    emit('filters:changed', undefined)
    emit('mail:changed', undefined)
  })
  filters.seed()

  const secrets = {
    encrypt: (plain: string) => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('The system keychain is unavailable, so secrets cannot be stored safely.')
      return safeStorage.encryptString(plain)
    },
    decrypt: (cipher: Uint8Array) => safeStorage.decryptString(Buffer.from(cipher))
  }

  const mail = new MailService(
    store,
    filters,
    secrets,
    {
      emit,
      notify: (title, body) => {
        if (store.getSettings().notifications && Notification.isSupported()) new Notification({ title, body }).show()
      },
      saveFile: async (filename, content) => {
        const result = await dialog.showSaveDialog({ defaultPath: join(app.getPath('downloads'), filename) })
        if (result.canceled || !result.filePath) return null
        await writeFile(result.filePath, content)
        return result.filePath
      },
      openBrowser: (url) => shell.openExternal(url)
    }
  )

  const tools = new MailToolsServer(store, mail, filters, () => emit('rules:changed', undefined))
  const agent = new AgentService(store, mail, filters, tools, secrets, {
    onMailChanged: () => emit('mail:changed', undefined),
    onRulesChanged: () => emit('rules:changed', undefined),
    onAiChanged: (status) => emit('ai:changed', status)
  })
  const updater = new UpdaterService({
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    onStatus: (status) => emit('update:status', status),
    openExternal,
    quitApp: () => app.quit()
  })

  const automation = new AutomationEngine(store, {
    archive: (threadKey) => void mail.act([threadKey], { type: 'archive' }),
    markRead: (threadKey) => void mail.act([threadKey], { type: 'read' }),
    star: (threadKey) => void mail.act([threadKey], { type: 'star' }),
    snooze: (threadKey, until) => void mail.act([threadKey], { type: 'snooze', until }),
    move: (messageId, filterId) => {
      if (filters.exists(filterId)) store.setMessageFilter(messageId, filterId, true)
    },
    notify: (message) => {
      if (store.getSettings().notifications && Notification.isSupported()) {
        new Notification({ title: message.from.name || message.from.address, body: message.subject }).show()
      }
    },
    aiDraft: (message, instruction) => {
      agent.draftForRule(message, instruction).catch((error: unknown) => {
        emit('toast', { message: `Automatic draft failed: ${error instanceof Error ? error.message : String(error)}`, tone: 'error' })
      })
    }
  })
  mail.setAutomation(automation)

  registerApi({
    'accounts.list': () => mail.listAccounts(),
    'accounts.oauthProviders': () => mail.oauthProviders(),
    'accounts.addOAuth': (provider) => mail.addOAuth(provider),
    'accounts.cancelOAuth': () => mail.cancelOAuth(),
    'accounts.addImap': (input) => mail.addImap(input),
    'accounts.addDemo': () => mail.addDemo(),
    'accounts.remove': (accountId) => mail.removeAccount(accountId),
    'accounts.sync': async (accountId) => {
      await (accountId ? mail.syncAccount(accountId) : mail.syncAll())
    },

    'threads.list': (query) => store.listThreads(query),
    'threads.get': (threadKey, accountId) => store.getThread(threadKey, accountId),
    'threads.counts': () => store.counts(),
    'threads.act': (threadKeys, action) => mail.act(threadKeys, action),
    'threads.markAllRead': (query) => mail.markAllRead(query),
    'attachments.save': (messageId, index) => mail.saveAttachment(messageId, index),

    'drafts.list': () => store.listDrafts(),
    'drafts.get': (draftId) => store.getDraft(draftId),
    'drafts.create': (init) => mail.createDraft(init),
    'drafts.replyTo': (messageId, mode) => mail.replyTo(messageId, mode),
    'drafts.update': (draftId, patch, source) => mail.updateDraft(draftId, patch, source),
    'drafts.remove': (draftId) => mail.removeDraft(draftId),
    'drafts.versions': (draftId) => store.listDraftVersions(draftId),
    'drafts.send': (draftId, at) => mail.scheduleSend(draftId, at),
    'drafts.cancelSend': (draftId) => mail.cancelSend(draftId),

    'filters.list': () => filters.list(),
    'filters.save': (filter) => filters.save(filter),
    'filters.remove': (filterId) => filters.remove(filterId),
    'filters.reorder': (filterIds) => filters.reorder(filterIds),
    'filters.installProfile': (profileId) => filters.installProfile(profileId),
    'filters.removeProfile': (profileId) => filters.removeProfile(profileId),

    'rules.list': () => store.listRules(),
    'rules.save': (rule) => {
      const saved = store.saveRule(rule)
      emit('rules:changed', undefined)
      return saved
    },
    'rules.remove': (ruleId) => {
      store.deleteRule(ruleId)
      emit('rules:changed', undefined)
    },
    'rules.runNow': (ruleId) => {
      const matched = automation.runRule(ruleId)
      emit('mail:changed', undefined)
      emit('rules:changed', undefined)
      return matched
    },

    'settings.get': () => store.getSettings(),
    'settings.set': (patch) => {
      const updated = store.setSettings(patch)
      if (patch.theme !== undefined) applyNativeTheme(updated.theme)
      return updated
    },

    'ai.status': (refresh) => agent.status(refresh),
    'ai.select': (backend, model) => agent.select(backend, model),
    'ai.saveApiKey': (input) => agent.saveApiKey(input),
    'ai.removeApiKey': (provider) => agent.removeApiKey(provider),
    'ai.run': (request) => agent.run(request, (delta) => emit('ai:delta', { requestId: request.requestId, delta })),
    'ai.cancel': (requestId) => agent.cancel(requestId),

    'shell.openExternal': (url) => openExternal(url),

    'update.status': () => updater.status(),
    'update.check': () => updater.check(),
    'update.download': () => updater.download(),
    'update.install': () => updater.install(),

    'feedback.send': (input) => mail.sendFeedback(input, app.getVersion())
  })

  const initialTheme = store.getSettings().theme
  applyNativeTheme(initialTheme)
  const iconPath = resolveAppIcon()
  if (iconPath && process.platform === 'darwin' && app.dock) {
    app.dock.setIcon(nativeImage.createFromPath(iconPath))
  }
  nativeTheme.on('updated', () => {
    const current = store.getSettings().theme
    if (current === 'system') applyNativeTheme('system')
  })
  buildAppMenu(
    () => void mail.syncAll(),
    () => {
      void updater.check().then((status) => {
        if (status.phase === 'up_to_date') {
          emit('toast', { message: `Good Client v${status.currentVersion} is up to date.`, tone: 'info' })
        } else if (status.phase === 'available') {
          emit('toast', { message: `Update v${status.latestVersion} is available.`, tone: 'info' })
        } else if (status.phase === 'error' && status.error) {
          emit('toast', { message: `Update check failed: ${status.error}`, tone: 'error' })
        }
      })
    },
    () => emit('ui:openSettings', 'feedback')
  )

  const window = createWindow(initialTheme)
  mail.start()
  updater.start()

  // Development aid: optionally run a script in the window, write a screenshot, then exit.
  const capturePath = process.env.GOOD_CLIENT_CAPTURE
  if (capturePath) {
    const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
    window.webContents.once('did-finish-load', () => {
      void (async () => {
        await pause(1500)
        if (process.env.GOOD_CLIENT_CAPTURE_SCRIPT) {
          const outcome: unknown = await window.webContents.executeJavaScript(process.env.GOOD_CLIENT_CAPTURE_SCRIPT, true).catch(String)
          if (outcome !== undefined) console.log('capture script:', outcome)
        }
        await pause(Number(process.env.GOOD_CLIENT_CAPTURE_DELAY ?? 1500))
        await writeFile(capturePath, (await window.webContents.capturePage()).toPNG())
        app.quit()
      })()
    })
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(store.getSettings().theme)
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('before-quit', () => {
    updater.stop()
    tools.stop()
    void mail.stop()
  })
}

void main()
