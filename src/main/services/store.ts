// Repository layer for agent threads and their artefacts.
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { getDb, schema } from '../db'
import { bus } from '../events'
import { estimateCost } from '@shared/models'
import type {
  AgentRole,
  AuditEntry,
  Effort,
  FileChange,
  StoredMessage,
  TaskItem,
  Thread,
  ThreadKind,
  ThreadStatus,
  ToolCallRecord,
  UsageTotals
} from '@shared/types'
import { now, redactSecrets, uid } from '../util'

type ThreadRow = typeof schema.threads.$inferSelect

function emptyUsage(): UsageTotals {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }
}

export function threadUsage(threadId: string): UsageTotals {
  const rows = getDb().select().from(schema.usage).where(eq(schema.usage.threadId, threadId)).all()
  const u = emptyUsage()
  for (const r of rows) {
    u.inputTokens += r.inputTokens
    u.outputTokens += r.outputTokens
    u.cacheReadTokens += r.cacheReadTokens
    u.cacheWriteTokens += r.cacheWriteTokens
    u.costUsd += r.costUsd
  }
  return u
}

function toThread(r: ThreadRow): Thread {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    kind: r.kind as ThreadKind,
    role: r.role as AgentRole,
    model: r.model,
    effort: r.effort as Effort,
    projectId: r.projectId,
    folder: r.folder,
    worktreePath: r.worktreePath,
    parentId: r.parentId,
    status: r.status as ThreadStatus,
    statusDetail: r.statusDetail,
    archived: r.archived,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    usage: threadUsage(r.id)
  }
}

export interface NewThread {
  name: string
  description?: string
  kind: ThreadKind
  role: AgentRole
  model: string
  effort: Effort
  projectId?: string | null
  folder?: string | null
  worktreePath?: string | null
  parentId?: string | null
}

export const threads = {
  create(input: NewThread): Thread {
    const t = now()
    const row: ThreadRow = {
      id: uid(),
      name: input.name,
      description: input.description ?? '',
      kind: input.kind,
      role: input.role,
      model: input.model,
      effort: input.effort,
      projectId: input.projectId ?? null,
      folder: input.folder ?? null,
      worktreePath: input.worktreePath ?? null,
      parentId: input.parentId ?? null,
      status: 'idle',
      statusDetail: '',
      archived: false,
      createdAt: t,
      updatedAt: t
    }
    getDb().insert(schema.threads).values(row).run()
    const thread = toThread(row)
    bus.ui({ type: 'thread.updated', thread })
    return thread
  },
  get(id: string): Thread | null {
    const r = getDb().select().from(schema.threads).where(eq(schema.threads.id, id)).get()
    return r ? toThread(r) : null
  },
  list(filter: { kind?: ThreadKind[]; archived?: boolean; parentId?: string } = {}): Thread[] {
    const conds = []
    if (filter.kind?.length) conds.push(inArray(schema.threads.kind, filter.kind))
    if (filter.archived !== undefined) conds.push(eq(schema.threads.archived, filter.archived))
    if (filter.parentId) conds.push(eq(schema.threads.parentId, filter.parentId))
    const rows = getDb()
      .select()
      .from(schema.threads)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.threads.updatedAt))
      .all()
    return rows.map(toThread)
  },
  update(id: string, patch: Partial<Omit<ThreadRow, 'id'>>): Thread | null {
    getDb()
      .update(schema.threads)
      .set({ ...patch, updatedAt: now() })
      .where(eq(schema.threads.id, id))
      .run()
    const t = threads.get(id)
    if (t) bus.ui({ type: 'thread.updated', thread: t })
    return t
  },
  setStatus(id: string, status: ThreadStatus, detail = ''): void {
    threads.update(id, { status, statusDetail: detail })
  },
  delete(id: string): void {
    const db = getDb()
    const children = db.select().from(schema.threads).where(eq(schema.threads.parentId, id)).all()
    for (const c of children) threads.delete(c.id)
    db.delete(schema.messages).where(eq(schema.messages.threadId, id)).run()
    db.delete(schema.toolCalls).where(eq(schema.toolCalls.threadId, id)).run()
    db.delete(schema.tasks).where(eq(schema.tasks.threadId, id)).run()
    db.delete(schema.fileChanges).where(eq(schema.fileChanges.threadId, id)).run()
    db.delete(schema.threads).where(eq(schema.threads.id, id)).run()
    bus.ui({ type: 'thread.deleted', threadId: id })
  }
}

let lastMessageTs = 0
export const messages = {
  add(threadId: string, role: 'user' | 'assistant', content: unknown[]): StoredMessage {
    // strictly increasing timestamps keep message order stable
    lastMessageTs = Math.max(now(), lastMessageTs + 1)
    const msg: StoredMessage = { id: uid(), threadId, role, content, createdAt: lastMessageTs }
    getDb().insert(schema.messages).values(msg).run()
    getDb().update(schema.threads).set({ updatedAt: msg.createdAt }).where(eq(schema.threads.id, threadId)).run()
    bus.ui({ type: 'thread.message', threadId, message: msg })
    return msg
  },
  list(threadId: string): StoredMessage[] {
    return getDb()
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.threadId, threadId))
      .orderBy(asc(schema.messages.createdAt))
      .all()
      .map((r) => ({ ...r, role: r.role as 'user' | 'assistant' }))
  },
  replaceContent(id: string, content: unknown[]): void {
    getDb().update(schema.messages).set({ content }).where(eq(schema.messages.id, id)).run()
  }
}

export const toolCalls = {
  start(threadId: string, toolUseId: string, name: string, input: unknown): ToolCallRecord {
    const rec: ToolCallRecord = {
      id: uid(),
      threadId,
      toolUseId,
      name,
      input,
      output: '',
      status: 'running',
      startedAt: now(),
      finishedAt: null
    }
    getDb().insert(schema.toolCalls).values(rec).run()
    bus.ui({ type: 'thread.tool', threadId, call: rec })
    return rec
  },
  update(rec: ToolCallRecord, patch: Partial<ToolCallRecord>): ToolCallRecord {
    const next = { ...rec, ...patch }
    if (patch.output !== undefined) next.output = redactSecrets(patch.output)
    getDb()
      .update(schema.toolCalls)
      .set({ output: next.output, status: next.status, finishedAt: next.finishedAt })
      .where(eq(schema.toolCalls.id, rec.id))
      .run()
    bus.ui({ type: 'thread.tool', threadId: rec.threadId, call: next })
    return next
  },
  list(threadId: string): ToolCallRecord[] {
    return getDb()
      .select()
      .from(schema.toolCalls)
      .where(eq(schema.toolCalls.threadId, threadId))
      .orderBy(asc(schema.toolCalls.startedAt))
      .all() as ToolCallRecord[]
  }
}

export const fileChanges = {
  record(threadId: string, p: string, action: FileChange['action'], before: string | null, after: string | null): FileChange {
    const change: FileChange = { id: uid(), threadId, path: p, action, before, after, createdAt: now(), reverted: false }
    getDb().insert(schema.fileChanges).values(change).run()
    bus.ui({ type: 'thread.fileChange', threadId, change })
    return change
  },
  list(threadId?: string): FileChange[] {
    const q = getDb().select().from(schema.fileChanges)
    const rows = threadId
      ? q.where(eq(schema.fileChanges.threadId, threadId)).orderBy(desc(schema.fileChanges.createdAt)).all()
      : q.orderBy(desc(schema.fileChanges.createdAt)).limit(200).all()
    return rows as FileChange[]
  },
  get(id: string): FileChange | null {
    return (getDb().select().from(schema.fileChanges).where(eq(schema.fileChanges.id, id)).get() as FileChange) ?? null
  },
  markReverted(id: string): void {
    getDb().update(schema.fileChanges).set({ reverted: true }).where(eq(schema.fileChanges.id, id)).run()
  }
}

export const tasks = {
  replace(threadId: string, items: { title: string; status: TaskItem['status'] }[]): TaskItem[] {
    const db = getDb()
    db.delete(schema.tasks).where(eq(schema.tasks.threadId, threadId)).run()
    const rows = items.map((it, i) => ({ id: uid(), threadId, title: it.title, status: it.status, position: i }))
    if (rows.length) db.insert(schema.tasks).values(rows).run()
    bus.ui({ type: 'thread.tasks', threadId, tasks: rows })
    return rows
  },
  list(threadId: string): TaskItem[] {
    return getDb()
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.threadId, threadId))
      .orderBy(asc(schema.tasks.position))
      .all() as TaskItem[]
  }
}

export const usageLog = {
  record(threadId: string | null, model: string, u: Omit<UsageTotals, 'costUsd'>): void {
    const costUsd = estimateCost(model, u)
    getDb()
      .insert(schema.usage)
      .values({ id: uid(), threadId, model, ...u, costUsd, createdAt: now() })
      .run()
  }
}

export const audit = {
  log(actor: string, action: string, detail: string, decision = 'n/a'): void {
    getDb()
      .insert(schema.auditLog)
      .values({ id: uid(), ts: now(), actor, action, detail: redactSecrets(detail).slice(0, 4000), decision })
      .run()
  },
  list(limit = 200): AuditEntry[] {
    return getDb().select().from(schema.auditLog).orderBy(desc(schema.auditLog.ts)).limit(limit).all()
  }
}
