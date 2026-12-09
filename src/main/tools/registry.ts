import { z } from 'zod'
import type { AgentRole, Thread } from '@shared/types'

export type ToolGroup =
  | 'files'
  | 'shell'
  | 'system'
  | 'git'
  | 'notes'
  | 'reminders'
  | 'memory'
  | 'games'
  | 'automations'
  | 'progress'
  | 'browser'
  | 'integrations'
  | 'mcp'
  | 'orchestration'
  | 'report'

export interface ToolContext {
  thread: Thread
  /** Unique id of this agent run (lock owner) */
  runId: string
  actor: string
  /** Working directory: worktree, thread folder, project folder or workspace root */
  cwd: string
  signal: AbortSignal
}

export type ToolOutput =
  | string
  | { content: ({ type: 'text'; text: string } | { type: 'image'; mediaType: 'image/png'; data: string })[] }

export interface NovaTool<I = any> {
  name: string
  description: string
  group: ToolGroup
  schema: z.ZodType<I>
  /** Wrap output as untrusted external content (files, web pages, command output). */
  untrusted?: boolean
  /** Raw JSON schema (used by MCP tools); overrides the schema derived from zod. */
  inputSchemaJson?: Record<string, unknown>
  run(input: I, ctx: ToolContext): Promise<ToolOutput>
}

export interface ToolDefinitionJson {
  name: string
  description: string
  input_schema: Record<string, unknown>
}

class ToolRegistry {
  private tools = new Map<string, NovaTool>()

  register<I>(tool: NovaTool<I>): void {
    this.tools.set(tool.name, tool as NovaTool)
  }
  unregister(name: string): void {
    this.tools.delete(name)
  }
  unregisterWhere(pred: (t: NovaTool) => boolean): void {
    for (const [k, t] of this.tools) if (pred(t)) this.tools.delete(k)
  }
  get(name: string): NovaTool | undefined {
    return this.tools.get(name)
  }
  all(): NovaTool[] {
    return [...this.tools.values()]
  }
  byGroups(groups: ToolGroup[]): NovaTool[] {
    return this.all()
      .filter((t) => groups.includes(t.group))
      .sort((a, b) => a.name.localeCompare(b.name)) // deterministic order keeps the prompt cache warm
  }
}

export const registry = new ToolRegistry()

export function toJsonSchema(tool: NovaTool): ToolDefinitionJson {
  if (tool.inputSchemaJson) return { name: tool.name, description: tool.description, input_schema: { type: 'object', ...tool.inputSchemaJson } }
  const schema = z.toJSONSchema(tool.schema, { target: 'draft-7' }) as Record<string, unknown>
  delete schema.$schema
  if (!schema.type) schema.type = 'object'
  return { name: tool.name, description: tool.description, input_schema: schema }
}

/** Which tool groups each agent role can use. */
export const ROLE_TOOLS: Record<AgentRole, ToolGroup[]> = {
  nova: ['files', 'shell', 'system', 'git', 'notes', 'reminders', 'memory', 'games', 'automations', 'progress', 'browser', 'integrations', 'mcp'],
  captain: ['orchestration', 'progress', 'memory', 'files'],
  research: ['files', 'notes', 'memory', 'browser', 'progress', 'report'],
  developer: ['files', 'shell', 'git', 'memory', 'progress', 'report'],
  testing: ['files', 'shell', 'git', 'progress', 'report'],
  documentation: ['files', 'git', 'notes', 'progress', 'report'],
  planning: ['files', 'notes', 'reminders', 'memory', 'progress', 'report'],
  productivity: ['notes', 'reminders', 'memory', 'automations', 'games', 'progress', 'report'],
  games: ['games', 'notes', 'reminders', 'system', 'memory', 'progress']
}
