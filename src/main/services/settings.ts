import fs from 'fs'
import os from 'os'
import path from 'path'

import { getDb, schema } from '../db'
import { platform } from '../platform'
import { defaultSettings, DEFAULT_PERMISSIONS } from '@shared/models'
import type { ApiKeyStatus, Settings } from '@shared/types'
import { bus } from '../events'

let cache: Settings | null = null

export function getSettings(): Settings {
  if (cache) return cache
  const rows = getDb().select().from(schema.settings).all()
  const base = defaultSettings(path.join(os.homedir(), 'NovaWorkspace'))
  const merged = { ...base } as Record<string, unknown>
  for (const r of rows) merged[r.key] = r.value
  const s = merged as unknown as Settings
  s.permissions = { ...DEFAULT_PERMISSIONS, ...(s.permissions ?? {}) }
  cache = s
  return s
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const db = getDb()
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    db.insert(schema.settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value } })
      .run()
  }
  cache = null
  const s = getSettings()
  if (s.workspaceRoot) fs.mkdirSync(s.workspaceRoot, { recursive: true })
  bus.ui({ type: 'data.changed', entity: 'settings' })
  return s
}

export function resetSettingsCache(): void {
  cache = null
}

// ---------------------------------------------------------------------------
// Secrets: encrypted with the OS credential store (DPAPI on Windows) via Electron
// safeStorage. Secrets never leave the main process and are never logged.
// ---------------------------------------------------------------------------

type SecretKey =
  | 'anthropic_api_key'
  | 'github_token'
  | 'discord_webhook'
  | 'slack_webhook'
  | 'gcal_client_secret'
  | 'gcal_tokens'

function secretsFile(): string {
  return path.join(platform.userDataDir, 'secrets.json')
}

function readSecretFile(): Record<string, string> {
  try {
    return JSON.parse(fs.readFileSync(secretsFile(), 'utf8'))
  } catch {
    return {}
  }
}

export function setSecret(key: SecretKey, value: string | null): void {
  const all = readSecretFile()
  if (value === null || value === '') delete all[key]
  else {
    if (!platform.encryptionAvailable()) {
      throw new Error('Secure OS credential storage is unavailable; set the value through an environment variable instead.')
    }
    all[key] = platform.encrypt(value)
  }
  fs.mkdirSync(path.dirname(secretsFile()), { recursive: true })
  fs.writeFileSync(secretsFile(), JSON.stringify(all), { mode: 0o600 })
}

export function getSecret(key: SecretKey): string | null {
  const all = readSecretFile()
  const v = all[key]
  if (!v) return null
  try {
    return platform.decrypt(v)
  } catch {
    return null
  }
}

export function hasSecret(key: SecretKey): boolean {
  return Boolean(readSecretFile()[key])
}

export function getApiKey(): string | null {
  return getSecret('anthropic_api_key') ?? process.env.ANTHROPIC_API_KEY ?? null
}

export function apiKeyStatus(): ApiKeyStatus {
  const stored = getSecret('anthropic_api_key')
  const env = process.env.ANTHROPIC_API_KEY
  const key = stored ?? env ?? ''
  return {
    configured: Boolean(key),
    source: stored ? 'secure-store' : env ? 'environment' : 'none',
    masked: key ? `${key.slice(0, 7)}…${key.slice(-4)}` : '',
    encryptionAvailable: platform.encryptionAvailable()
  }
}
