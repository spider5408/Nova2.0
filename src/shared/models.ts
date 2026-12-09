import type { Effort, ModelInfo, PermissionCategory, PermissionPolicy, Settings } from './types'

/** Anthropic first-party API pricing, USD per 1M tokens. */
export interface ModelPricing {
  input: number
  output: number
  cacheRead: number
}

export const MODEL_PRICING: Record<string, ModelPricing> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 1 },
  'claude-fable-5': { input: 10, output: 50, cacheRead: 1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-6': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheRead: 0.3 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1 }
}

export const FALLBACK_MODELS: ModelInfo[] = [
  { id: 'claude-opus-5-5', displayName: 'Claude Opus 5.5' },
  { id: 'claude-fable-5-2', displayName: 'Claude Fable 5.2' },
  { id: 'claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', displayName: 'Claude Haiku 5.5' },
  { id: 'claude-opus-5', displayName: 'Claude Opus 5' },
  { id: 'claude-opus-4-8', displayName: 'Claude Opus 4.8' },
  { id: 'claude-sonnet-5', displayName: 'Claude Sonnet 5' },
  { id: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5' }
]

export const DEFAULT_MODEL = 'claude-opus-5-5'

/** Models that accept the server-side `fallbacks` parameter. */
export const FALLBACK_CAPABLE = new Set([
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5'
])

/**
 * Sampling parameters (temperature) are rejected by current Claude models.
 * Nova only forwards temperature for older models that still accept it.
 */
export const TEMPERATURE_CAPABLE = new Set(['claude-haiku-4-5', 'claude-sonnet-4-6', 'claude-opus-4-6'])

/** Older models that need budget-based thinking instead of adaptive thinking. */
export const LEGACY_THINKING = new Set(['claude-haiku-4-5'])

export function estimateCost(
  model: string,
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }
): number {
  const p = MODEL_PRICING[model] ?? MODEL_PRICING[DEFAULT_MODEL]
  const m = 1_000_000
  return (
    (usage.inputTokens * p.input) / m +
    (usage.outputTokens * p.output) / m +
    (usage.cacheReadTokens * p.cacheRead) / m +
    (usage.cacheWriteTokens * p.input * 1.25) / m
  )
}

export const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export const DEFAULT_PERMISSIONS: Record<PermissionCategory, PermissionPolicy> = {
  read: 'allow',
  read_outside: 'ask',
  edit: 'ask',
  execute: 'ask',
  delete: 'ask',
  install: 'ask',
  network: 'ask',
  launch: 'allow',
  screen: 'ask',
  git_commit: 'ask',
  standing_config: 'ask'
}

export const PERMISSION_LABELS: Record<PermissionCategory, { label: string; description: string }> = {
  read: { label: 'Read files in allowed folders', description: 'List, read and search files inside your workspace and project folders.' },
  read_outside: { label: 'Read files outside allowed folders', description: 'Reading anything outside the folders you granted.' },
  edit: { label: 'Create & edit files', description: 'Write new files, modify existing ones, create folders.' },
  execute: { label: 'Run commands & open apps', description: 'Run terminal commands and launch arbitrary applications.' },
  delete: { label: 'Delete files', description: 'Remove files or folders. Strongly recommended to keep on Ask.' },
  install: { label: 'Install software & dependencies', description: 'npm/pip/winget/choco installs and similar.' },
  network: { label: 'External network actions', description: 'Open URLs, browser automation, sending messages, creating issues/events.' },
  launch: { label: 'Launch games from your library', description: 'Start games you added to the Games library.' },
  screen: { label: 'Take screenshots', description: 'Capture your screen.' },
  git_commit: { label: 'Git commits & branch changes', description: 'Create commits, branches and revert changes.' },
  standing_config: { label: 'Create automations', description: 'Agents creating scheduled automations that run later.' }
}

export function defaultSettings(workspaceRoot: string): Settings {
  return {
    onboarded: false,
    defaultModel: DEFAULT_MODEL,
    utilityModel: DEFAULT_MODEL,
    effort: 'high',
    maxTokens: 32000,
    temperature: null,
    refusalFallback: true,
    compaction: true,
    showThinking: true,
    webSearch: true,
    workspaceRoot,
    allowedRoots: [],
    permissions: { ...DEFAULT_PERMISSIONS },
    maxParallelAgents: 3,
    agentTimeoutMinutes: 30,
    accentColor: '#7c5cff',
    theme: 'dark',
    globalShortcut: 'CommandOrControl+Shift+Space',
    autoSummarize: true,
    dailyOverviewTime: '08:30',
    notifications: true
  }
}
