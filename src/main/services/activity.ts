import { getDb, schema } from '../db'
import { threads, audit } from './store'
import { automations } from './automations'
import type { ActivityFilter, ActivitySummary, UsageTotals } from '@shared/types'

export function activitySummary(f: ActivityFilter = {}): ActivitySummary {
  const from = f.from ?? 0
  const to = f.to ?? Date.now() + 1
  let all = threads.list()
  if (f.projectId) all = all.filter((t) => t.projectId === f.projectId)
  if (f.role) all = all.filter((t) => t.role === f.role)
  if (f.threadId) all = all.filter((t) => t.id === f.threadId || t.parentId === f.threadId)
  const inRange = all.filter((t) => t.updatedAt >= from && t.updatedAt <= to)
  const ids = new Set(all.map((t) => t.id))
  const names = new Map(all.map((t) => [t.id, t.name]))
  const filterByThread = Boolean(f.projectId || f.role || f.threadId)

  const usageRows = getDb()
    .select()
    .from(schema.usage)
    .all()
    .filter((u) => u.createdAt >= from && u.createdAt <= to && (!filterByThread || (u.threadId && ids.has(u.threadId))))
  const totals: UsageTotals = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }
  const byDay = new Map<string, { inputTokens: number; outputTokens: number; costUsd: number }>()
  const byModel = new Map<string, { inputTokens: number; outputTokens: number; costUsd: number }>()
  for (const u of usageRows) {
    totals.inputTokens += u.inputTokens
    totals.outputTokens += u.outputTokens
    totals.cacheReadTokens += u.cacheReadTokens
    totals.cacheWriteTokens += u.cacheWriteTokens
    totals.costUsd += u.costUsd
    const day = new Date(u.createdAt).toISOString().slice(0, 10)
    for (const [map, key] of [
      [byDay, day],
      [byModel, u.model]
    ] as const) {
      const cur = map.get(key) ?? { inputTokens: 0, outputTokens: 0, costUsd: 0 }
      cur.inputTokens += u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens
      cur.outputTokens += u.outputTokens
      cur.costUsd += u.costUsd
      map.set(key, cur)
    }
  }

  const changes = getDb()
    .select()
    .from(schema.fileChanges)
    .all()
    .filter((c) => c.createdAt >= from && c.createdAt <= to && (!filterByThread || ids.has(c.threadId)))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 100)
    .map((c) => ({ ...c, action: c.action as 'create', threadName: names.get(c.threadId) ?? threads.get(c.threadId)?.name ?? 'deleted thread' }))

  const autoNames = new Map(automations.list().map((a) => [a.id, a.name]))
  const runs = automations
    .runs(undefined, 200)
    .filter((r) => r.startedAt >= from && r.startedAt <= to)
    .map((r) => ({ ...r, automationName: autoNames.get(r.automationId) ?? 'deleted automation' }))

  return {
    running: all.filter((t) => ['planning', 'working', 'waiting_approval'].includes(t.status)),
    completed: inRange.filter((t) => t.status === 'completed').slice(0, 50),
    failed: inRange.filter((t) => t.status === 'failed').slice(0, 50),
    recentChats: inRange.filter((t) => t.kind === 'chat' || t.kind === 'thread').slice(0, 20),
    fileChanges: changes,
    automationRuns: runs,
    audit: audit.list(300).filter((a) => a.ts >= from && a.ts <= to),
    usageByDay: [...byDay.entries()].sort().map(([day, v]) => ({ day, ...v })),
    usageByModel: [...byModel.entries()].map(([model, v]) => ({ model, ...v })),
    totals
  }
}
