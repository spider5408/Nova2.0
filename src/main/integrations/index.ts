import http from 'http'
import crypto from 'crypto'
import { eq } from 'drizzle-orm'
import { getDb, schema } from '../db'
import { bus } from '../events'
import { platform } from '../platform'
import { getSecret, hasSecret, setSecret } from '../services/settings'
import type { IntegrationId, IntegrationState } from '@shared/types'
import { errorMessage, now } from '../util'

const META: Record<IntegrationId, { name: string; description: string; secrets: string[] }> = {
  github: { name: 'GitHub', description: 'Repositories, issues and pull requests via the GitHub REST API (personal access token).', secrets: ['github_token'] },
  google_calendar: { name: 'Google Calendar', description: 'Read and create calendar events via the Google Calendar API (OAuth, your own Google Cloud client).', secrets: ['gcal_client_secret', 'gcal_tokens'] },
  discord: { name: 'Discord', description: 'Post messages to a Discord channel through an official channel webhook.', secrets: ['discord_webhook'] },
  slack: { name: 'Slack', description: 'Post messages to a Slack channel through an official incoming webhook.', secrets: ['slack_webhook'] },
  browser: { name: 'Browser automation', description: 'Let agents drive Microsoft Edge (Playwright) to read and interact with web pages.', secrets: [] },
  mcp: { name: 'MCP servers', description: 'Connect Model Context Protocol servers (stdio) and expose their tools to Nova.', secrets: [] }
}

function row(id: IntegrationId): typeof schema.integrations.$inferSelect {
  const r = getDb().select().from(schema.integrations).where(eq(schema.integrations.id, id)).get()
  if (r) return r
  const fresh = { id, enabled: false, config: {}, status: 'disconnected', error: null, updatedAt: now() }
  getDb().insert(schema.integrations).values(fresh).run()
  return fresh
}

export function setIntegration(id: IntegrationId, patch: Partial<{ enabled: boolean; config: Record<string, unknown>; status: string; error: string | null }>): void {
  row(id)
  getDb().update(schema.integrations).set({ ...patch, updatedAt: now() }).where(eq(schema.integrations.id, id)).run()
  bus.ui({ type: 'data.changed', entity: 'integrations' })
}

export function integrationConfig<T = Record<string, unknown>>(id: IntegrationId): T {
  return row(id).config as T
}

export function isConnected(id: IntegrationId): boolean {
  const r = row(id)
  return r.enabled && r.status === 'connected'
}

export function listIntegrations(): IntegrationState[] {
  return (Object.keys(META) as IntegrationId[]).map((id) => {
    const r = row(id)
    const meta = META[id]
    return {
      id,
      name: meta.name,
      description: meta.description,
      enabled: r.enabled,
      connected: r.enabled && r.status === 'connected',
      status: r.status,
      error: r.error,
      config: r.config,
      secrets: Object.fromEntries(meta.secrets.map((s) => [s, hasSecret(s as never)]))
    }
  })
}

// ---------------------------------------------------------------------------- GitHub
export async function github<T = unknown>(pathname: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = getSecret('github_token')
  if (!token) throw new Error('GitHub is not connected. Add a personal access token on the Integrations page.')
  const res = await fetch(`https://api.github.com${pathname}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Nova-Desktop',
      ...(init.body ? { 'Content-Type': 'application/json' } : {})
    },
    body: init.body ? JSON.stringify(init.body) : undefined
  })
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return (await res.json()) as T
}

export async function connectGitHub(token: string): Promise<IntegrationState> {
  setSecret('github_token', token)
  try {
    const user = await github<{ login: string; name: string }>('/user')
    setIntegration('github', { enabled: true, status: 'connected', error: null, config: { login: user.login, name: user.name } })
  } catch (e) {
    setSecret('github_token', null)
    setIntegration('github', { enabled: false, status: 'error', error: errorMessage(e) })
    throw e
  }
  return listIntegrations().find((i) => i.id === 'github')!
}

// ---------------------------------------------------------------------------- Webhooks (Discord/Slack)
const WEBHOOK_RE: Record<'discord' | 'slack', RegExp> = {
  discord: /^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/,
  slack: /^https:\/\/hooks\.slack\.com\/services\/[\w/]+$/
}

export function connectWebhook(id: 'discord' | 'slack', url: string, label: string): void {
  if (!WEBHOOK_RE[id].test(url.trim())) throw new Error(`That does not look like a ${id === 'discord' ? 'Discord' : 'Slack'} webhook URL`)
  setSecret(id === 'discord' ? 'discord_webhook' : 'slack_webhook', url.trim())
  setIntegration(id, { enabled: true, status: 'connected', error: null, config: { label } })
}

export async function postWebhook(id: 'discord' | 'slack', text: string): Promise<void> {
  const url = getSecret(id === 'discord' ? 'discord_webhook' : 'slack_webhook')
  if (!url) throw new Error(`${id} is not connected`)
  const body = id === 'discord' ? { content: text.slice(0, 2000), username: 'Nova' } : { text }
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) {
    const msg = `${id} webhook returned ${res.status}`
    setIntegration(id, { error: msg })
    throw new Error(msg)
  }
}

// ---------------------------------------------------------------------------- Google Calendar (OAuth 2.0 loopback + PKCE)
interface GTokens {
  access_token: string
  refresh_token?: string
  expires_at: number
}

export async function connectGoogleCalendar(clientId: string, clientSecret: string): Promise<void> {
  const verifier = crypto.randomBytes(48).toString('base64url')
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
  const state = crypto.randomBytes(16).toString('hex')
  const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (u.pathname !== '/callback') {
        res.writeHead(404).end()
        return
      }
      const err = u.searchParams.get('error')
      const c = u.searchParams.get('code')
      const ok = !err && c && u.searchParams.get('state') === state
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<html><body style="font-family:sans-serif;background:#0b0b10;color:#eee;padding:40px"><h2>${ok ? 'Nova is connected to Google Calendar.' : 'Connection failed.'}</h2><p>You can close this tab.</p></body></html>`)
      server.close()
      clearTimeout(timeout)
      if (ok) resolve({ code: c!, redirectUri })
      else reject(new Error(err ?? 'State mismatch'))
    })
    let redirectUri = ''
    const timeout = setTimeout(() => {
      server.close()
      reject(new Error('Timed out waiting for Google sign-in'))
    }, 5 * 60_000)
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port
      redirectUri = `http://127.0.0.1:${port}/callback`
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth')
      auth.searchParams.set('client_id', clientId)
      auth.searchParams.set('redirect_uri', redirectUri)
      auth.searchParams.set('response_type', 'code')
      auth.searchParams.set('scope', 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly')
      auth.searchParams.set('access_type', 'offline')
      auth.searchParams.set('prompt', 'consent')
      auth.searchParams.set('code_challenge', challenge)
      auth.searchParams.set('code_challenge_method', 'S256')
      auth.searchParams.set('state', state)
      void platform.openExternal(auth.toString())
    })
  })
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier })
  })
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status} ${(await res.text()).slice(0, 200)}`)
  const tok = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number }
  setSecret('gcal_client_secret', clientSecret)
  setSecret('gcal_tokens', JSON.stringify({ access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: Date.now() + tok.expires_in * 1000 }))
  setIntegration('google_calendar', { enabled: true, status: 'connected', error: null, config: { clientId } })
}

async function googleToken(): Promise<string> {
  const raw = getSecret('gcal_tokens')
  if (!raw) throw new Error('Google Calendar is not connected')
  const t = JSON.parse(raw) as GTokens
  if (t.expires_at - 60_000 > Date.now()) return t.access_token
  if (!t.refresh_token) throw new Error('Google session expired; reconnect Google Calendar')
  const { clientId } = integrationConfig<{ clientId: string }>('google_calendar')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: getSecret('gcal_client_secret') ?? '', refresh_token: t.refresh_token, grant_type: 'refresh_token' })
  })
  if (!res.ok) {
    setIntegration('google_calendar', { status: 'error', error: `Token refresh failed (${res.status})` })
    throw new Error('Google token refresh failed; reconnect Google Calendar')
  }
  const n = (await res.json()) as { access_token: string; expires_in: number }
  setSecret('gcal_tokens', JSON.stringify({ ...t, access_token: n.access_token, expires_at: Date.now() + n.expires_in * 1000 }))
  return n.access_token
}

export async function gcal<T = unknown>(pathname: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await googleToken()
  const res = await fetch(`https://www.googleapis.com/calendar/v3${pathname}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined
  })
  if (!res.ok) throw new Error(`Google Calendar API ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return (await res.json()) as T
}

export function disconnect(id: IntegrationId): void {
  for (const s of META[id].secrets) setSecret(s as never, null)
  setIntegration(id, { enabled: false, status: 'disconnected', error: null, config: id === 'mcp' ? integrationConfig('mcp') : {} })
}

export { META as INTEGRATION_META }
