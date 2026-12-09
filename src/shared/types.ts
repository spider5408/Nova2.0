// Shared domain types used by the main process, preload and renderer.

export type ThreadStatus =
  | 'idle'
  | 'planning'
  | 'working'
  | 'waiting_approval'
  | 'paused'
  | 'completed'
  | 'failed'

export type ThreadKind = 'chat' | 'thread' | 'swarm' | 'agent' | 'automation'

export type AgentRole =
  | 'nova'
  | 'captain'
  | 'research'
  | 'developer'
  | 'testing'
  | 'documentation'
  | 'planning'
  | 'productivity'
  | 'games'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface UsageTotals {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number
}

export interface Thread {
  id: string
  name: string
  description: string
  kind: ThreadKind
  role: AgentRole
  model: string
  effort: Effort
  projectId: string | null
  folder: string | null
  worktreePath: string | null
  parentId: string | null
  status: ThreadStatus
  statusDetail: string
  archived: boolean
  createdAt: number
  updatedAt: number
  usage: UsageTotals
}

/** A persisted conversation entry. `content` holds raw Anthropic content blocks. */
export interface StoredMessage {
  id: string
  threadId: string
  role: 'user' | 'assistant'
  content: unknown[]
  createdAt: number
}

export interface ToolCallRecord {
  id: string
  threadId: string
  toolUseId: string
  name: string
  input: unknown
  output: string
  status: 'pending' | 'awaiting_approval' | 'running' | 'success' | 'error' | 'denied'
  startedAt: number
  finishedAt: number | null
}

export interface FileChange {
  id: string
  threadId: string
  path: string
  action: 'create' | 'modify' | 'delete' | 'mkdir'
  before: string | null
  after: string | null
  createdAt: number
  reverted: boolean
}

export interface TaskItem {
  id: string
  threadId: string
  title: string
  status: 'pending' | 'in_progress' | 'completed' | 'failed'
  position: number
}

export interface Project {
  id: string
  name: string
  path: string
  description: string
  createdAt: number
  lastOpenedAt: number
}

export interface Note {
  id: string
  title: string
  content: string
  folder: string
  tags: string[]
  pinned: boolean
  favorite: boolean
  createdAt: number
  updatedAt: number
}

export type RecurrenceFreq = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'interval'
export interface Recurrence {
  freq: RecurrenceFreq
  /** for 'interval': minutes between occurrences; for daily/weekly/monthly: every N units */
  every?: number
  until?: number | null
}

export type Priority = 'low' | 'medium' | 'high' | 'urgent'

export interface Reminder {
  id: string
  title: string
  description: string
  dueAt: number | null
  recurrence: Recurrence
  priority: Priority
  completed: boolean
  completedAt: number | null
  notifiedAt: number | null
  category: string
  gameId: string | null
  createdAt: number
}

export type TriggerType = 'manual' | 'interval' | 'daily' | 'weekly' | 'cron' | 'startup' | 'webhook'
export interface AutomationTrigger {
  type: TriggerType
  minutes?: number
  time?: string // HH:MM
  days?: number[] // 0=Sun
  cron?: string
}
export type ConditionType = 'weekdays_only' | 'has_overdue_reminders' | 'path_exists' | 'time_between'
export interface AutomationCondition {
  type: ConditionType
  path?: string
  start?: string
  end?: string
}
export type ActionType =
  | 'agent_prompt'
  | 'notify'
  | 'create_note'
  | 'daily_summary'
  | 'organize_folder'
  | 'run_command'
  | 'project_check'
export interface AutomationAction {
  type: ActionType
  prompt?: string
  title?: string
  body?: string
  folder?: string
  command?: string
  cwd?: string
  projectId?: string
}

export interface Automation {
  id: string
  name: string
  description: string
  enabled: boolean
  trigger: AutomationTrigger
  conditions: AutomationCondition[]
  actions: AutomationAction[]
  lastRunAt: number | null
  nextRunAt: number | null
  createdAt: number
}

export interface AutomationRun {
  id: string
  automationId: string
  status: 'running' | 'success' | 'failed' | 'skipped'
  startedAt: number
  finishedAt: number | null
  log: string
  error: string | null
}

export interface Game {
  id: string
  name: string
  exePath: string | null
  launchUri: string | null
  args: string
  source: 'manual' | 'steam' | 'epic' | 'shortcut'
  category: string
  notes: string
  favorite: boolean
  createdAt: number
  lastPlayedAt: number | null
  totalMinutes: number
}

export interface GameSession {
  id: string
  gameId: string
  startedAt: number
  minutes: number
  notes: string
}

export type MemoryScope = 'global' | 'project'
export type MemoryCategory = 'preference' | 'project' | 'instruction' | 'workflow' | 'summary' | 'fact'
export interface Memory {
  id: string
  scope: MemoryScope
  projectId: string | null
  category: MemoryCategory
  content: string
  source: string
  createdAt: number
  updatedAt: number
}

export interface UsageRecord {
  id: string
  threadId: string | null
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number
  createdAt: number
}

export interface AuditEntry {
  id: string
  ts: number
  actor: string
  action: string
  detail: string
  decision: string
}

export type PermissionCategory =
  | 'read'
  | 'read_outside'
  | 'edit'
  | 'execute'
  | 'delete'
  | 'install'
  | 'network'
  | 'launch'
  | 'screen'
  | 'git_commit'
  | 'standing_config'
export type PermissionPolicy = 'allow' | 'ask' | 'deny'

export interface ApprovalRequest {
  id: string
  threadId: string | null
  actor: string
  category: PermissionCategory
  title: string
  detail: string
  /** Exact command / path / URL the agent wants to use */
  target: string
  dangerous: boolean
  createdAt: number
}
export type ApprovalDecision = 'approve' | 'approve_thread' | 'deny'

export interface Settings {
  onboarded: boolean
  defaultModel: string
  utilityModel: string
  effort: Effort
  maxTokens: number
  temperature: number | null
  refusalFallback: boolean
  compaction: boolean
  showThinking: boolean
  webSearch: boolean
  workspaceRoot: string
  allowedRoots: string[]
  permissions: Record<PermissionCategory, PermissionPolicy>
  maxParallelAgents: number
  agentTimeoutMinutes: number
  accentColor: string
  theme: 'dark' | 'light'
  globalShortcut: string
  autoSummarize: boolean
  dailyOverviewTime: string
  notifications: boolean
}

export interface ApiKeyStatus {
  configured: boolean
  source: 'secure-store' | 'environment' | 'none'
  masked: string
  encryptionAvailable: boolean
}

export interface ModelInfo {
  id: string
  displayName: string
  contextWindow?: number
  maxOutput?: number
}

export type IntegrationId = 'github' | 'google_calendar' | 'discord' | 'slack' | 'browser' | 'mcp'
export interface IntegrationState {
  id: IntegrationId
  name: string
  description: string
  connected: boolean
  enabled: boolean
  status: string
  error: string | null
  config: Record<string, unknown>
  secrets: Record<string, boolean>
}

export interface McpServerConfig {
  id: string
  name: string
  command: string
  args: string[]
  env: Record<string, string>
  enabled: boolean
}
export interface McpServerState extends McpServerConfig {
  connected: boolean
  error: string | null
  tools: { name: string; description: string }[]
}

export interface GitStatusEntry {
  path: string
  index: string
  workTree: string
}
export interface GitStatus {
  isRepo: boolean
  branch: string
  ahead: number
  behind: number
  files: GitStatusEntry[]
  branches: string[]
}

export interface DirEntry {
  name: string
  path: string
  isDir: boolean
  size: number
  modifiedAt: number
}

export interface SwarmAgentView {
  thread: Thread
  assignment: string
  tasks: TaskItem[]
}

export interface ActivitySummary {
  running: Thread[]
  completed: Thread[]
  failed: Thread[]
  recentChats: Thread[]
  fileChanges: (FileChange & { threadName: string })[]
  automationRuns: (AutomationRun & { automationName: string })[]
  audit: AuditEntry[]
  usageByDay: { day: string; inputTokens: number; outputTokens: number; costUsd: number }[]
  usageByModel: { model: string; inputTokens: number; outputTokens: number; costUsd: number }[]
  totals: UsageTotals
}

export interface ActivityFilter {
  from?: number
  to?: number
  projectId?: string
  threadId?: string
  role?: AgentRole
}

// Events pushed from main to renderer
export type UiEvent =
  | { type: 'thread.updated'; thread: Thread }
  | { type: 'thread.deleted'; threadId: string }
  | { type: 'thread.message'; threadId: string; message: StoredMessage }
  | { type: 'thread.delta'; threadId: string; kind: 'text' | 'thinking' | 'tool_input'; text: string }
  | { type: 'thread.streamReset'; threadId: string }
  | { type: 'thread.tool'; threadId: string; call: ToolCallRecord }
  | { type: 'thread.fileChange'; threadId: string; change: FileChange }
  | { type: 'thread.tasks'; threadId: string; tasks: TaskItem[] }
  | { type: 'thread.error'; threadId: string; error: string }
  | { type: 'approval.request'; request: ApprovalRequest }
  | { type: 'approval.resolved'; id: string }
  | { type: 'reminder.due'; reminder: Reminder }
  | { type: 'data.changed'; entity: 'notes' | 'reminders' | 'automations' | 'games' | 'memories' | 'projects' | 'integrations' | 'settings' }
  | { type: 'toast'; level: 'info' | 'success' | 'warning' | 'error'; message: string }
  | { type: 'open.assistant' }
