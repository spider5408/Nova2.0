import { contextBridge, ipcRenderer } from 'electron'

// Minimal, restricted bridge: one invoke channel (whitelisted in main) and one event channel.
const api = {
  invoke: (method: string, ...args: unknown[]): Promise<{ ok: boolean; value?: unknown; error?: string }> => ipcRenderer.invoke('nova:invoke', method, args),
  onEvent: (cb: (event: unknown) => void): (() => void) => {
    const listener = (_: unknown, event: unknown): void => cb(event)
    ipcRenderer.on('nova:event', listener)
    return () => ipcRenderer.removeListener('nova:event', listener)
  }
}

contextBridge.exposeInMainWorld('nova', api)
