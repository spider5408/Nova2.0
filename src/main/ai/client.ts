import Anthropic from '@anthropic-ai/sdk'
import { getApiKey } from '../services/settings'
import { FALLBACK_MODELS } from '@shared/models'
import type { ModelInfo } from '@shared/types'

export type ClientFactory = () => Anthropic

/**
 * Always talk to the official Anthropic endpoint with the user's own key. Environment overrides such as
 * ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN are deliberately ignored so a stray variable can never
 * redirect the key (or conversations) to another server.
 */
const OFFICIAL_BASE_URL = 'https://api.anthropic.com'
function makeClient(apiKey: string, opts: { maxRetries: number; timeout: number }): Anthropic {
  return new Anthropic({ apiKey, authToken: null, baseURL: OFFICIAL_BASE_URL, ...opts })
}

let cached: { key: string; client: Anthropic } | null = null
let override: ClientFactory | null = null

export class MissingApiKeyError extends Error {
  constructor() {
    super('No Anthropic API key configured. Open Settings → AI Engine to add your key.')
  }
}

/** Returns an Anthropic client using the securely stored key (never exposed to the renderer). */
export function getClient(): Anthropic {
  if (override) return override()
  const key = getApiKey()
  if (!key) throw new MissingApiKeyError()
  if (cached?.key !== key) cached = { key, client: makeClient(key, { maxRetries: 4, timeout: 15 * 60 * 1000 }) }
  return cached.client
}

export function resetClient(): void {
  cached = null
}

/** Test hook: inject a fake client. */
export function setClientFactory(f: ClientFactory | null): void {
  override = f
}

/** Validate a key by listing models with it. Does not store the key. */
export async function testApiKey(key: string): Promise<{ ok: boolean; error?: string; models?: ModelInfo[] }> {
  try {
    const c = makeClient(key, { maxRetries: 1, timeout: 20_000 })
    const page = await c.models.list({ limit: 100 })
    const models = page.data.map((m) => ({ id: m.id, displayName: m.display_name }))
    return { ok: true, models }
  } catch (err) {
    return { ok: false, error: describeApiError(err) }
  }
}

export async function listModels(): Promise<ModelInfo[]> {
  try {
    const page = await getClient().models.list({ limit: 100 })
    const models: ModelInfo[] = page.data.map((m) => {
      const ext = m as unknown as { max_input_tokens?: number; max_tokens?: number }
      return { id: m.id, displayName: m.display_name, contextWindow: ext.max_input_tokens, maxOutput: ext.max_tokens }
    })
    return models.length ? models : FALLBACK_MODELS
  } catch {
    return FALLBACK_MODELS
  }
}

/** Human-readable description of SDK errors (most specific first). */
export function describeApiError(err: unknown): string {
  if (err instanceof MissingApiKeyError) return err.message
  if (err instanceof Anthropic.AuthenticationError) return 'Authentication failed — the Anthropic API key is invalid or revoked.'
  if (err instanceof Anthropic.PermissionDeniedError) return 'This API key does not have permission for the requested model or feature.'
  if (err instanceof Anthropic.NotFoundError) return 'Model or resource not found. Check the selected model in Settings.'
  if (err instanceof Anthropic.RateLimitError) return 'Rate limited by the Anthropic API. Nova retried automatically; try again in a moment.'
  if (err instanceof Anthropic.BadRequestError) {
    const msg = err.message || ''
    return `The API rejected the request: ${msg}`
  }
  if (err instanceof Anthropic.InternalServerError) return 'Anthropic API server error (retried). Please try again shortly.'
  if (err instanceof Anthropic.APIUserAbortError) return 'Request cancelled.'
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'The request to the Anthropic API timed out.'
  if (err instanceof Anthropic.APIConnectionError) return 'Could not reach the Anthropic API. Check your internet connection.'
  if (err instanceof Anthropic.APIError) return `Anthropic API error ${err.status ?? ''}: ${err.message}`
  if (err instanceof Error) return err.message
  return String(err)
}
