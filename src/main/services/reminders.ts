import { asc, eq } from 'drizzle-orm'
import * as chrono from 'chrono-node'
import { getDb, schema } from '../db'
import { bus } from '../events'
import { platform } from '../platform'
import { getSettings } from './settings'
import type { Priority, Recurrence, Reminder } from '@shared/types'
import { now, uid } from '../util'

type Row = typeof schema.reminders.$inferSelect
const toReminder = (r: Row): Reminder => ({ ...r, recurrence: r.recurrence as Recurrence, priority: r.priority as Priority })
const changed = (): void => bus.ui({ type: 'data.changed', entity: 'reminders' })

/** Compute the next occurrence strictly after `from` for a recurring reminder. */
export function nextOccurrence(due: number, rec: Recurrence, from = Date.now()): number | null {
  if (rec.freq === 'none') return null
  const every = Math.max(1, rec.every ?? 1)
  let d = new Date(due)
  let guard = 0
  const step = (): void => {
    switch (rec.freq) {
      case 'interval':
        d = new Date(d.getTime() + every * 60_000)
        break
      case 'daily':
        d.setDate(d.getDate() + every)
        break
      case 'weekly':
        d.setDate(d.getDate() + 7 * every)
        break
      case 'monthly': {
        const day = new Date(due).getDate()
        d.setDate(1)
        d.setMonth(d.getMonth() + every)
        const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
        d.setDate(Math.min(day, lastDay))
        break
      }
      case 'weekdays':
        do d.setDate(d.getDate() + 1)
        while (d.getDay() === 0 || d.getDay() === 6)
        break
    }
  }
  do {
    step()
    guard++
  } while (d.getTime() <= from && guard < 100_000)
  const next = d.getTime()
  if (rec.until && next > rec.until) return null
  return next
}

/** Parse natural-language date text ("tomorrow at 6pm") into a timestamp. */
export function parseNaturalDate(text: string, ref = new Date()): { dueAt: number | null; title: string } {
  const results = chrono.parse(text, ref, { forwardDate: true })
  if (!results.length) return { dueAt: null, title: text.trim() }
  const r = results[0]
  const date = r.start.date()
  if (!r.start.isCertain('hour')) date.setHours(9, 0, 0, 0)
  const title = (text.slice(0, r.index) + text.slice(r.index + r.text.length))
    .replace(/^\s*(remind me to|remind me|reminder to|reminder:?)\s*/i, '')
    .replace(/\s+(on|at|by)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return { dueAt: date.getTime(), title: title || text.trim() }
}

export const reminders = {
  list(): Reminder[] {
    return getDb().select().from(schema.reminders).orderBy(asc(schema.reminders.completed), asc(schema.reminders.dueAt)).all().map(toReminder)
  },
  get(id: string): Reminder | null {
    const r = getDb().select().from(schema.reminders).where(eq(schema.reminders.id, id)).get()
    return r ? toReminder(r) : null
  },
  create(input: Partial<Reminder> & { title: string }): Reminder {
    const rem: Reminder = {
      id: uid(),
      title: input.title,
      description: input.description ?? '',
      dueAt: input.dueAt ?? null,
      recurrence: input.recurrence ?? { freq: 'none' },
      priority: input.priority ?? 'medium',
      completed: false,
      completedAt: null,
      notifiedAt: null,
      category: input.category ?? 'general',
      gameId: input.gameId ?? null,
      createdAt: now()
    }
    getDb().insert(schema.reminders).values(rem).run()
    changed()
    return rem
  },
  update(id: string, patch: Partial<Omit<Reminder, 'id'>>): Reminder | null {
    const p: Partial<Row> = { ...patch }
    if (patch.dueAt !== undefined) p.notifiedAt = null
    getDb().update(schema.reminders).set(p).where(eq(schema.reminders.id, id)).run()
    changed()
    return reminders.get(id)
  },
  /** Completing a recurring reminder advances it to the next occurrence. */
  complete(id: string, completed = true): Reminder | null {
    const r = reminders.get(id)
    if (!r) return null
    if (completed && r.recurrence.freq !== 'none' && r.dueAt) {
      const next = nextOccurrence(r.dueAt, r.recurrence)
      if (next) return reminders.update(id, { dueAt: next, notifiedAt: null })
    }
    return reminders.update(id, { completed, completedAt: completed ? now() : null })
  },
  delete(id: string): void {
    getDb().delete(schema.reminders).where(eq(schema.reminders.id, id)).run()
    changed()
  },
  overdue(at = Date.now()): Reminder[] {
    return reminders.list().filter((r) => !r.completed && r.dueAt !== null && r.dueAt < at)
  },
  upcoming(hours = 24 * 7, at = Date.now()): Reminder[] {
    return reminders.list().filter((r) => !r.completed && r.dueAt !== null && r.dueAt >= at && r.dueAt <= at + hours * 3600_000)
  }
}

/** Fire notifications for due reminders. Returns the reminders that fired. */
export function checkDueReminders(at = Date.now()): Reminder[] {
  const fired: Reminder[] = []
  for (const r of reminders.list()) {
    if (r.completed || r.dueAt === null || r.dueAt > at) continue
    if (r.notifiedAt && r.notifiedAt >= r.dueAt) continue
    fired.push(r)
    getDb().update(schema.reminders).set({ notifiedAt: at }).where(eq(schema.reminders.id, r.id)).run()
    if (getSettings().notifications) platform.notify(`⏰ ${r.title}`, r.description || `Due ${new Date(r.dueAt).toLocaleString()}`)
    bus.ui({ type: 'reminder.due', reminder: r })
  }
  if (fired.length) changed()
  return fired
}

let lastOverviewDay = ''
export function maybeDailyOverview(at = new Date()): boolean {
  const s = getSettings()
  const [h, m] = (s.dailyOverviewTime || '08:30').split(':').map(Number)
  const day = at.toDateString()
  if (lastOverviewDay === day) return false
  if (at.getHours() < h || (at.getHours() === h && at.getMinutes() < m)) return false
  lastOverviewDay = day
  const end = new Date(at)
  end.setHours(23, 59, 59, 999)
  const today = reminders.list().filter((r) => !r.completed && r.dueAt !== null && r.dueAt <= end.getTime())
  if (!today.length) return false
  if (s.notifications) platform.notify('Nova — today', `${today.length} task${today.length > 1 ? 's' : ''} due today: ${today.slice(0, 3).map((r) => r.title).join(', ')}`)
  return true
}

let timer: NodeJS.Timeout | null = null
export function startReminderScheduler(): void {
  if (timer) return
  const tick = (): void => {
    try {
      checkDueReminders()
      maybeDailyOverview()
    } catch (e) {
      console.error('reminder tick failed', e)
    }
  }
  tick()
  timer = setInterval(tick, 15_000)
}
export function stopReminderScheduler(): void {
  if (timer) clearInterval(timer)
  timer = null
}
