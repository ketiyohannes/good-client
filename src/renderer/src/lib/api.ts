import type { ApiChannel, ApiMap, AppEvents } from '@shared/types'

/** Calls the main process. Rejects with the plain error message from the handler. */
export async function call<K extends ApiChannel>(channel: K, ...args: Parameters<ApiMap[K]>): Promise<ReturnType<ApiMap[K]>> {
  try {
    return (await window.bridge.invoke(channel, ...args)) as ReturnType<ApiMap[K]>
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error)
    // Electron prefixes handler errors with "Error invoking remote method '<channel>': Error: ".
    throw new Error(raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  }
}

export function onEvent<K extends keyof AppEvents>(name: K, listener: (payload: AppEvents[K]) => void): () => void {
  return window.bridge.on((event, payload) => {
    if (event === name) listener(payload as AppEvents[K])
  })
}

export const isMac = window.bridge.platform === 'darwin'
