declare global {
  interface Window {
    bridge: {
      invoke(channel: string, ...args: unknown[]): Promise<unknown>
      on(listener: (event: string, payload: unknown) => void): () => void
      platform: string
    }
  }
}

export {}
