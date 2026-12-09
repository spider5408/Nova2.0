import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { z } from 'zod'
import { registry } from '../tools/registry'
import { requirePermission } from '../services/permissions'
import { integrationConfig, setIntegration } from './index'
import type { McpServerConfig, McpServerState } from '@shared/types'
import { errorMessage, truncate, uid } from '../util'

interface Conn {
  client: Client
  transport: StdioClientTransport
  tools: { name: string; description: string }[]
}

const conns = new Map<string, Conn>()
const errors = new Map<string, string>()

function servers(): McpServerConfig[] {
  return (integrationConfig<{ servers?: McpServerConfig[] }>('mcp').servers ?? []) as McpServerConfig[]
}

function saveServers(list: McpServerConfig[]): void {
  setIntegration('mcp', { config: { servers: list }, enabled: list.some((s) => s.enabled), status: conns.size ? 'connected' : list.length ? 'configured' : 'disconnected' })
}

const safeName = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30)

export async function connectServer(cfg: McpServerConfig): Promise<void> {
  await disconnectServer(cfg.id)
  try {
    const transport = new StdioClientTransport({ command: cfg.command, args: cfg.args, env: { ...(process.env as Record<string, string>), ...cfg.env, ANTHROPIC_API_KEY: '' }, stderr: 'ignore' })
    const client = new Client({ name: 'nova-desktop', version: '2.0.0' })
    await client.connect(transport)
    const listed = await client.listTools()
    const tools = listed.tools.map((t) => ({ name: t.name, description: t.description ?? '' }))
    conns.set(cfg.id, { client, transport, tools })
    errors.delete(cfg.id)
    for (const t of listed.tools) {
      const fullName = `mcp__${safeName(cfg.name)}__${safeName(t.name)}`.slice(0, 64)
      registry.register({
        name: fullName,
        group: 'mcp',
        untrusted: true,
        description: `[MCP: ${cfg.name}] ${t.description ?? t.name}`.slice(0, 1000),
        schema: z.record(z.string(), z.unknown()),
        inputSchemaJson: (t.inputSchema ?? { type: 'object' }) as Record<string, unknown>,
        async run(input, ctx) {
          await requirePermission({
            threadId: ctx.thread.id,
            actor: ctx.actor,
            category: 'network',
            title: `Use MCP tool ${t.name}`,
            detail: `Server: ${cfg.name}\nArguments:\n${JSON.stringify(input, null, 2).slice(0, 1500)}`,
            target: `${cfg.name} → ${t.name}`,
            signal: ctx.signal
          })
          const res = await client.callTool({ name: t.name, arguments: input as Record<string, unknown> })
          const parts = ((res.content as { type: string; text?: string }[]) ?? []).map((c) => (c.type === 'text' ? c.text ?? '' : `[${c.type} content]`))
          const out = truncate(parts.join('\n'), 50_000)
          if (res.isError) throw new Error(out || 'MCP tool returned an error')
          return out || '(no output)'
        }
      })
    }
  } catch (e) {
    errors.set(cfg.id, errorMessage(e))
    throw e
  } finally {
    saveServers(servers())
  }
}

export async function disconnectServer(id: string): Promise<void> {
  const c = conns.get(id)
  const cfg = servers().find((s) => s.id === id)
  if (cfg) registry.unregisterWhere((t) => t.name.startsWith(`mcp__${safeName(cfg.name)}__`))
  if (c) {
    await c.client.close().catch(() => {})
    conns.delete(id)
  }
}

export function listServers(): McpServerState[] {
  return servers().map((s) => ({ ...s, connected: conns.has(s.id), error: errors.get(s.id) ?? null, tools: conns.get(s.id)?.tools ?? [] }))
}

export async function upsertServer(input: Omit<McpServerConfig, 'id'> & { id?: string }): Promise<McpServerState[]> {
  const list = servers()
  const cfg: McpServerConfig = { id: input.id ?? uid(), name: input.name, command: input.command, args: input.args, env: input.env, enabled: input.enabled }
  const idx = list.findIndex((s) => s.id === cfg.id)
  if (idx >= 0) list[idx] = cfg
  else list.push(cfg)
  saveServers(list)
  if (cfg.enabled) await connectServer(cfg).catch(() => {})
  else await disconnectServer(cfg.id)
  return listServers()
}

export async function removeServer(id: string): Promise<McpServerState[]> {
  await disconnectServer(id)
  saveServers(servers().filter((s) => s.id !== id))
  return listServers()
}

export async function connectEnabledServers(): Promise<void> {
  for (const s of servers()) if (s.enabled) await connectServer(s).catch(() => {})
}

export async function disconnectAll(): Promise<void> {
  for (const id of [...conns.keys()]) await disconnectServer(id)
}
