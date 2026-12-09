import { and, desc, eq, or, isNull } from 'drizzle-orm'
import { getDb, schema } from '../db'
import { bus } from '../events'
import type { Memory, MemoryCategory, MemoryScope, Project } from '@shared/types'
import { now, uid } from '../util'

type Row = typeof schema.memories.$inferSelect
const toMemory = (r: Row): Memory => ({ ...r, scope: r.scope as MemoryScope, category: r.category as MemoryCategory })
const changed = (): void => bus.ui({ type: 'data.changed', entity: 'memories' })

const STOP = new Set('the a an and or of to in on for with is are was be this that it my me i you your please can could would should do does how what when where which who will just about from into'.split(' '))

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_.-]+/)
    .filter((t) => t.length > 2 && !STOP.has(t))
}

export const memory = {
  list(filter: { scope?: MemoryScope; projectId?: string | null } = {}): Memory[] {
    const conds = []
    if (filter.scope) conds.push(eq(schema.memories.scope, filter.scope))
    if (filter.projectId) conds.push(eq(schema.memories.projectId, filter.projectId))
    return getDb()
      .select()
      .from(schema.memories)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.memories.updatedAt))
      .all()
      .map(toMemory)
  },
  create(input: { content: string; category: MemoryCategory; scope?: MemoryScope; projectId?: string | null; source?: string }): Memory {
    const t = now()
    const scope: MemoryScope = input.projectId ? 'project' : (input.scope ?? 'global')
    // de-duplicate identical memories
    const dup = memory.list({ scope }).find((m) => m.content.trim().toLowerCase() === input.content.trim().toLowerCase() && m.projectId === (input.projectId ?? null))
    if (dup) return memory.update(dup.id, { content: input.content })!
    const m: Memory = {
      id: uid(),
      scope,
      projectId: input.projectId ?? null,
      category: input.category,
      content: input.content.trim(),
      source: input.source ?? 'user',
      createdAt: t,
      updatedAt: t
    }
    getDb().insert(schema.memories).values(m).run()
    changed()
    return m
  },
  update(id: string, patch: Partial<Pick<Memory, 'content' | 'category' | 'scope' | 'projectId'>>): Memory | null {
    getDb().update(schema.memories).set({ ...patch, updatedAt: now() }).where(eq(schema.memories.id, id)).run()
    changed()
    const r = getDb().select().from(schema.memories).where(eq(schema.memories.id, id)).get()
    return r ? toMemory(r) : null
  },
  delete(id: string): void {
    getDb().delete(schema.memories).where(eq(schema.memories.id, id)).run()
    changed()
  },
  clear(scope?: MemoryScope): void {
    getDb().delete(schema.memories).where(scope ? eq(schema.memories.scope, scope) : undefined).run()
    changed()
  },
  /**
   * Relevance search over global memories plus (optionally) one project's memories.
   * Project memory stays separate: other projects' memories are never returned.
   */
  search(query: string, projectId: string | null = null, limit = 10): Memory[] {
    const scopeCond = projectId
      ? or(eq(schema.memories.scope, 'global'), eq(schema.memories.projectId, projectId))
      : and(eq(schema.memories.scope, 'global'), isNull(schema.memories.projectId))
    const pool = getDb().select().from(schema.memories).where(scopeCond).all().map(toMemory)
    const q = tokens(query)
    const scored = pool.map((m) => {
      const mt = new Set(tokens(m.content))
      let score = 0
      for (const t of q) if (mt.has(t)) score += 2
      else if (m.content.toLowerCase().includes(t)) score += 1
      if (m.category === 'instruction' || m.category === 'preference') score += 1.5
      if (m.projectId && m.projectId === projectId) score += 1
      score += Math.max(0, 1 - (Date.now() - m.updatedAt) / (30 * 86_400_000)) // recency
      return { m, score }
    })
    return scored
      .filter((s) => s.score > 0.5)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.m)
  }
}

export function memoryContextBlock(query: string, project: Project | null): string {
  const found = memory.search(query, project?.id ?? null, 12)
  if (!found.length) return ''
  const lines = found.map((m) => `- [${m.category}${m.scope === 'project' ? ' · project' : ''}] ${m.content}`)
  return `Things you remember about the user and their work (from Nova memory; may be outdated):\n${lines.join('\n')}`
}
