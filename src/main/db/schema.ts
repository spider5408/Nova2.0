import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

const json = <T>(name: string) => text(name, { mode: 'json' }).$type<T>()
const bool = (name: string) => integer(name, { mode: 'boolean' })

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: json<unknown>('value').notNull()
})

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  path: text('path').notNull(),
  description: text('description').notNull().default(''),
  createdAt: integer('created_at').notNull(),
  lastOpenedAt: integer('last_opened_at').notNull()
})

export const threads = sqliteTable('threads', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  kind: text('kind').notNull(),
  role: text('role').notNull(),
  model: text('model').notNull(),
  effort: text('effort').notNull(),
  projectId: text('project_id'),
  folder: text('folder'),
  worktreePath: text('worktree_path'),
  parentId: text('parent_id'),
  status: text('status').notNull(),
  statusDetail: text('status_detail').notNull().default(''),
  archived: bool('archived').notNull().default(false),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull()
})

export const messages = sqliteTable('messages', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull(),
  role: text('role').notNull(),
  content: json<unknown[]>('content').notNull(),
  createdAt: integer('created_at').notNull()
})

export const toolCalls = sqliteTable('tool_calls', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull(),
  toolUseId: text('tool_use_id').notNull(),
  name: text('name').notNull(),
  input: json<unknown>('input'),
  output: text('output').notNull().default(''),
  status: text('status').notNull(),
  startedAt: integer('started_at').notNull(),
  finishedAt: integer('finished_at')
})

export const fileChanges = sqliteTable('file_changes', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull(),
  path: text('path').notNull(),
  action: text('action').notNull(),
  before: text('before'),
  after: text('after'),
  createdAt: integer('created_at').notNull(),
  reverted: bool('reverted').notNull().default(false)
})

export const tasks = sqliteTable('tasks', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull(),
  title: text('title').notNull(),
  status: text('status').notNull(),
  position: integer('position').notNull()
})

export const notes = sqliteTable('notes', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  content: text('content').notNull().default(''),
  folder: text('folder').notNull().default(''),
  tags: json<string[]>('tags').notNull(),
  pinned: bool('pinned').notNull().default(false),
  favorite: bool('favorite').notNull().default(false),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull()
})

export const noteFolders = sqliteTable('note_folders', {
  name: text('name').primaryKey()
})

export const reminders = sqliteTable('reminders', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  dueAt: integer('due_at'),
  recurrence: json<unknown>('recurrence').notNull(),
  priority: text('priority').notNull(),
  completed: bool('completed').notNull().default(false),
  completedAt: integer('completed_at'),
  notifiedAt: integer('notified_at'),
  category: text('category').notNull().default('general'),
  gameId: text('game_id'),
  createdAt: integer('created_at').notNull()
})

export const automations = sqliteTable('automations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  enabled: bool('enabled').notNull().default(true),
  trigger: json<unknown>('trigger').notNull(),
  conditions: json<unknown[]>('conditions').notNull(),
  actions: json<unknown[]>('actions').notNull(),
  lastRunAt: integer('last_run_at'),
  nextRunAt: integer('next_run_at'),
  createdAt: integer('created_at').notNull()
})

export const automationRuns = sqliteTable('automation_runs', {
  id: text('id').primaryKey(),
  automationId: text('automation_id').notNull(),
  status: text('status').notNull(),
  startedAt: integer('started_at').notNull(),
  finishedAt: integer('finished_at'),
  log: text('log').notNull().default(''),
  error: text('error')
})

export const games = sqliteTable('games', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  exePath: text('exe_path'),
  launchUri: text('launch_uri'),
  args: text('args').notNull().default(''),
  source: text('source').notNull(),
  category: text('category').notNull().default('Uncategorized'),
  notes: text('notes').notNull().default(''),
  favorite: bool('favorite').notNull().default(false),
  createdAt: integer('created_at').notNull(),
  lastPlayedAt: integer('last_played_at'),
  totalMinutes: integer('total_minutes').notNull().default(0)
})

export const gameSessions = sqliteTable('game_sessions', {
  id: text('id').primaryKey(),
  gameId: text('game_id').notNull(),
  startedAt: integer('started_at').notNull(),
  minutes: integer('minutes').notNull(),
  notes: text('notes').notNull().default('')
})

export const memories = sqliteTable('memories', {
  id: text('id').primaryKey(),
  scope: text('scope').notNull(),
  projectId: text('project_id'),
  category: text('category').notNull(),
  content: text('content').notNull(),
  source: text('source').notNull().default('user'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull()
})

export const usage = sqliteTable('usage', {
  id: text('id').primaryKey(),
  threadId: text('thread_id'),
  model: text('model').notNull(),
  inputTokens: integer('input_tokens').notNull(),
  outputTokens: integer('output_tokens').notNull(),
  cacheReadTokens: integer('cache_read_tokens').notNull(),
  cacheWriteTokens: integer('cache_write_tokens').notNull(),
  costUsd: real('cost_usd').notNull(),
  createdAt: integer('created_at').notNull()
})

export const auditLog = sqliteTable('audit_log', {
  id: text('id').primaryKey(),
  ts: integer('ts').notNull(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  detail: text('detail').notNull(),
  decision: text('decision').notNull()
})

export const integrations = sqliteTable('integrations', {
  id: text('id').primaryKey(),
  enabled: bool('enabled').notNull().default(false),
  config: json<Record<string, unknown>>('config').notNull(),
  status: text('status').notNull().default('disconnected'),
  error: text('error'),
  updatedAt: integer('updated_at').notNull()
})

export const DDL = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, last_opened_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, role TEXT NOT NULL, model TEXT NOT NULL, effort TEXT NOT NULL, project_id TEXT, folder TEXT, worktree_path TEXT, parent_id TEXT, status TEXT NOT NULL, status_detail TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at);
CREATE TABLE IF NOT EXISTS tool_calls (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, tool_use_id TEXT NOT NULL, name TEXT NOT NULL, input TEXT, output TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_tool_calls_thread ON tool_calls(thread_id);
CREATE TABLE IF NOT EXISTS file_changes (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, path TEXT NOT NULL, action TEXT NOT NULL, before TEXT, after TEXT, created_at INTEGER NOT NULL, reverted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, favorite INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS note_folders (name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS reminders (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', due_at INTEGER, recurrence TEXT NOT NULL, priority TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, completed_at INTEGER, notified_at INTEGER, category TEXT NOT NULL DEFAULT 'general', game_id TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS automations (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1, trigger TEXT NOT NULL, conditions TEXT NOT NULL, actions TEXT NOT NULL, last_run_at INTEGER, next_run_at INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS automation_runs (id TEXT PRIMARY KEY, automation_id TEXT NOT NULL, status TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, log TEXT NOT NULL DEFAULT '', error TEXT);
CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, name TEXT NOT NULL, exe_path TEXT, launch_uri TEXT, args TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Uncategorized', notes TEXT NOT NULL DEFAULT '', favorite INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_played_at INTEGER, total_minutes INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS game_sessions (id TEXT PRIMARY KEY, game_id TEXT NOT NULL, started_at INTEGER NOT NULL, minutes INTEGER NOT NULL, notes TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS memories (id TEXT PRIMARY KEY, scope TEXT NOT NULL, project_id TEXT, category TEXT NOT NULL, content TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS usage (id TEXT PRIMARY KEY, thread_id TEXT, model TEXT NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cache_read_tokens INTEGER NOT NULL, cache_write_tokens INTEGER NOT NULL, cost_usd REAL NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, decision TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS integrations (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, config TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'disconnected', error TEXT, updated_at INTEGER NOT NULL);
`
