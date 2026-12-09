import fs from 'fs'
import os from 'os'
import path from 'path'
import { installPlatform } from '../src/main/platform'
import { openDatabase, closeDatabase } from '../src/main/db'
import { resetSettingsCache, updateSettings } from '../src/main/services/settings'
import { setClientFactory } from '../src/main/ai/client'
import { _resetPermissionsForTests } from '../src/main/services/permissions'
import '../src/main/tools/fs-tools'
import '../src/main/tools/shell-tools'
import '../src/main/tools/git-tools'
import '../src/main/tools/productivity-tools'
import '../src/main/agents/swarm'

export const notified: { title: string; body: string }[] = []

export async function setup(opts: { dbFile?: string | null } = {}): Promise<{ dir: string; workspace: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-test-'))
  const workspace = path.join(dir, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  installPlatform({
    userDataDir: dir,
    encryptionAvailable: () => true,
    encrypt: (s) => Buffer.from(s).toString('base64'),
    decrypt: (s) => Buffer.from(s, 'base64').toString(),
    notify: (title, body) => notified.push({ title, body }),
    openPath: async () => '',
    openExternal: async () => {},
    captureScreen: async () => null
  })
  closeDatabase()
  resetSettingsCache()
  _resetPermissionsForTests()
  await openDatabase(opts.dbFile === undefined ? null : opts.dbFile)
  updateSettings({ workspaceRoot: workspace, autoSummarize: false, refusalFallback: true, compaction: false })
  return { dir, workspace }
}

export function teardown(): void {
  setClientFactory(null)
  closeDatabase()
}

// ---------------------------------------------------------------------------
// Scripted fake Anthropic client
// ---------------------------------------------------------------------------

export interface FakeResponse {
  content: Record<string, unknown>[]
  stop_reason?: string
}

let idCounter = 0
export const tu = (name: string, input: unknown): Record<string, unknown> => ({ type: 'tool_use', id: `toolu_${++idCounter}`, name, input })
export const text = (t: string): Record<string, unknown> => ({ type: 'text', text: t })

export type Responder = (params: Record<string, any>) => FakeResponse | Promise<FakeResponse> | Error

export const calls: Record<string, any>[] = []

function makeStream(params: Record<string, any>, responder: Responder, signal?: AbortSignal) {
  calls.push(params)
  const result = Promise.resolve().then(() => responder(params))
  const finalP = result.then((r) => {
    if (r instanceof Error) throw r
    if (signal?.aborted) throw new Error('aborted')
    return {
      id: `msg_${++idCounter}`,
      type: 'message',
      role: 'assistant',
      model: params.model,
      content: r.content,
      stop_reason: r.stop_reason ?? (r.content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'),
      usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 10, cache_creation_input_tokens: 0 }
    }
  })
  finalP.catch(() => {})
  return {
    async *[Symbol.asyncIterator]() {
      const msg = await finalP
      for (const b of msg.content) {
        if (b.type === 'text') yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: b.text } }
      }
    },
    finalMessage: () => finalP
  }
}

export function fakeClient(responder: Responder): any {
  return {
    beta: { messages: { stream: (params: any, opts?: { signal?: AbortSignal }) => makeStream(params, responder, opts?.signal) } },
    messages: { stream: (params: any) => makeStream(params, responder) },
    models: { list: async () => ({ data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }] }) }
  }
}

export function useFake(responder: Responder): void {
  calls.length = 0
  setClientFactory(() => fakeClient(responder))
}

/** Script of responses consumed in order (per conversation length when keyed). */
export function scripted(responses: FakeResponse[]): Responder {
  let i = 0
  return () => responses[Math.min(i++, responses.length - 1)]
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export async function waitFor(cond: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out')
    await sleep(10)
  }
}
