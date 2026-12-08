import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

/** The only surface the renderer can reach. Channel names are validated by the main process. */
const bridge = {
  invoke: (channel: string, ...args: unknown[]): Promise<unknown> => ipcRenderer.invoke(`api:${channel}`, ...args),
  on: (listener: (event: string, payload: unknown) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, name: string, payload: unknown): void => listener(name, payload)
    ipcRenderer.on('app:event', handler)
    return () => ipcRenderer.removeListener('app:event', handler)
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld('bridge', bridge)

export type Bridge = typeof bridge
