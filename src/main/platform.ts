/**
 * Platform services that require Electron. The Electron implementation is installed by
 * src/main/index.ts; tests install a fake. Keeping this indirection lets every core module
 * run under plain Node (vitest) without loading Electron.
 */
export interface Platform {
  userDataDir: string
  encryptionAvailable(): boolean
  encrypt(plain: string): string
  decrypt(cipher: string): string
  notify(title: string, body: string): void
  openPath(target: string): Promise<string>
  openExternal(url: string): Promise<void>
  captureScreen(): Promise<{ pngBase64: string; width: number; height: number } | null>
}

const notReady = (): never => {
  throw new Error('Platform not initialised')
}

export const platform: Platform = {
  userDataDir: '',
  encryptionAvailable: () => false,
  encrypt: notReady,
  decrypt: notReady,
  notify: () => {},
  openPath: notReady,
  openExternal: notReady,
  captureScreen: async () => null
}

export function installPlatform(p: Platform): void {
  Object.assign(platform, p)
}
