import fs from 'fs'
import path from 'path'
import { Cron } from 'croner'
import { desc, eq } from 'drizzle-orm'
import { getDb, schema } from '../db'
import { bus } from '../events'
import { platform } from '../platform'
import { notes } from './notes'
import { reminders } from './reminders'
import { projects } from './projects'
import { requirePermission, isProtectedPath } from './permissions'
import { getSettings } from './settings'
import { runShell, classifyCommand } from '../tools/shell-tools'
import type { Automation, AutomationAction, AutomationCondition, AutomationRun, AutomationTrigger } from '@shared/types'
import { errorMessage, now, truncate, uid } from '../util'

type Row = typeof schema.automations.$inferSelect
const toAutomation = (r: Row): Automation => ({
  ...r,
  trigger: r.trigger as AutomationTrigger,
  conditions: r.conditions as AutomationCondition[],
  actions: r.actions as AutomationAction[]
})
const changed = (): void => bus.ui({ type: 'data.changed', entity: 'automations' })

/** Hook installed by the app so automations can run agent prompts without a circular import. */
export let agentPromptRunner: ((name: string, prompt: string, projectId?: string) => Promise<string>) | null = null
export function setAgentPromptRunner(fn: typeof agentPromptRunner): void {
  agentPromptRunner = fn
}

function cronFor(t: AutomationTrigger): string | null {
  const [h, m] = (t.time ?? '09:00').split(':').map(Number)
  switch (t.type) {
    case 'daily':
      return `${m} ${h} * * *`
    case 'weekly':
      return `${m} ${h} * * ${(t.days?.length ? t.days : [1]).join(',')}`
    case 'cron':
      return t.cron ?? null
    default:
      return null
  }
}

/** Compute the next run time for a trigger, or null for manual/startup/webhook triggers. */
export function computeNextRun(t: AutomationTrigger, from = new Date()): number | null {
  if (t.type === 'interval') return from.getTime() + Math.max(1, t.minutes ?? 60) * 60_000
  const expr = cronFor(t)
  if (!expr) return null
  try {
    const next = new Cron(expr, { paused: true }).nextRun(from)
    return next ? next.getTime() : null
  } catch {
    return null
  }
}

export function validateTrigger(t: AutomationTrigger): string | null {
  if (t.type === 'cron') {
    try {
      new Cron(t.cron ?? '', { paused: true })
    } catch (e) {
      return `Invalid cron expression: ${errorMessage(e)}`
    }
  }
  if ((t.type === 'daily' || t.type === 'weekly') && !/^\d{1,2}:\d{2}$/.test(t.time ?? '')) return 'Time must be HH:MM'
  if (t.type === 'interval' && !(t.minutes && t.minutes >= 1)) return 'Interval must be at least 1 minute'
  if (t.type === 'webhook') return 'Webhook triggers are not available yet'
  return null
}

function hm(s: string): number {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}

export function evaluateConditions(conds: AutomationCondition[], at = new Date()): { ok: boolean; reason: string } {
  for (const c of conds) {
    if (c.type === 'weekdays_only' && (at.getDay() === 0 || at.getDay() === 6)) return { ok: false, reason: 'Weekend' }
    if (c.type === 'has_overdue_reminders' && reminders.overdue(at.getTime()).length === 0) return { ok: false, reason: 'No overdue reminders' }
    if (c.type === 'path_exists' && (!c.path || !fs.existsSync(c.path))) return { ok: false, reason: `Path missing: ${c.path}` }
    if (c.type === 'time_between' && c.start && c.end) {
      const cur = at.getHours() * 60 + at.getMinutes()
      const s = hm(c.start)
      const e = hm(c.end)
      const inside = s <= e ? cur >= s && cur <= e : cur >= s || cur <= e
      if (!inside) return { ok: false, reason: `Outside ${c.start}–${c.end}` }
    }
  }
  return { ok: true, reason: '' }
}

const running = new Set<string>()

async function executeAction(a: Automation, action: AutomationAction, log: (s: string) => void): Promise<void> {
  const actor = `Automation: ${a.name}`
  switch (action.type) {
    case 'notify':
      platform.notify(action.title || a.name, action.body || '')
      bus.toast('info', `${action.title || a.name}${action.body ? ` — ${action.body}` : ''}`)
      log(`Notification sent: ${action.title}`)
      return
    case 'create_note': {
      const n = notes.create({ title: (action.title || a.name).replace('{date}', new Date().toLocaleDateString()), content: action.body ?? '', folder: action.folder || 'Automations', tags: ['automation'] })
      log(`Created note ${n.title}`)
      return
    }
    case 'daily_summary': {
      const open = reminders.list().filter((r) => !r.completed)
      const overdue = reminders.overdue()
      const today = open.filter((r) => r.dueAt && new Date(r.dueAt).toDateString() === new Date().toDateString())
      let body = `## Daily summary — ${new Date().toLocaleDateString()}\n\n### Overdue (${overdue.length})\n${overdue.map((r) => `- [ ] ${r.title}`).join('\n') || '_none_'}\n\n### Due today (${today.length})\n${today.map((r) => `- [ ] ${r.title} — ${new Date(r.dueAt!).toLocaleTimeString()}`).join('\n') || '_none_'}\n\n### Open tasks: ${open.length}`
      if (agentPromptRunner && action.prompt) {
        body += `\n\n### Nova's take\n${await agentPromptRunner(a.name, `${action.prompt}\n\n${body}`)}`
      }
      notes.create({ title: `Daily summary ${new Date().toLocaleDateString()}`, content: body, folder: 'Summaries', tags: ['summary', 'automation'] })
      platform.notify('Nova daily summary', `${overdue.length} overdue · ${today.length} due today`)
      log('Daily summary note created')
      return
    }
    case 'agent_prompt': {
      if (!agentPromptRunner) throw new Error('Agent runner unavailable')
      if (!action.prompt) throw new Error('No prompt configured')
      const out = await agentPromptRunner(a.name, action.prompt, action.projectId)
      log(`Agent result:\n${truncate(out, 4000)}`)
      return
    }
    case 'organize_folder': {
      const dir = action.folder
      if (!dir || !fs.existsSync(dir)) throw new Error(`Folder not found: ${dir}`)
      if (isProtectedPath(dir)) throw new Error('Refusing to organize a protected system folder')
      const files = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile())
      const plan = files.map((f) => {
        const ext = path.extname(f.name).slice(1).toLowerCase() || 'other'
        return { from: path.join(dir, f.name), to: path.join(dir, ext.toUpperCase(), f.name) }
      })
      if (!plan.length) return log('Nothing to organize')
      await requirePermission({ threadId: null, actor, category: 'edit', title: 'Organize folder', detail: plan.slice(0, 30).map((p) => `${path.basename(p.from)} → ${path.relative(dir, p.to)}`).join('\n') + (plan.length > 30 ? `\n… and ${plan.length - 30} more` : ''), target: dir })
      for (const p of plan) {
        fs.mkdirSync(path.dirname(p.to), { recursive: true })
        if (!fs.existsSync(p.to)) fs.renameSync(p.from, p.to)
      }
      log(`Moved ${plan.length} files into type folders`)
      return
    }
    case 'run_command':
    case 'project_check': {
      const project = projects.get(action.projectId)
      const cwd = project?.path ?? action.cwd ?? getSettings().workspaceRoot
      const command = action.command || (action.type === 'project_check' ? 'npm test' : '')
      if (!command) throw new Error('No command configured')
      const cls = classifyCommand(command)
      await requirePermission({ threadId: null, actor, category: cls.install ? 'install' : 'execute', title: action.type === 'project_check' ? 'Check project' : 'Run command', detail: `Working directory: ${cwd}`, target: command, dangerous: cls.dangerous })
      const r = await runShell(command, { cwd, timeoutMs: 10 * 60_000 })
      log(`$ ${command}\nexit ${r.code}\n${truncate(r.stdout + r.stderr, 6000)}`)
      if (r.code !== 0) throw new Error(`Command exited with code ${r.code}`)
      if (action.type === 'project_check') platform.notify(`${project?.name ?? 'Project'} check passed`, command)
      return
    }
  }
}

export const automations = {
  list(): Automation[] {
    return getDb().select().from(schema.automations).orderBy(desc(schema.automations.createdAt)).all().map(toAutomation)
  },
  get(id: string): Automation | null {
    const r = getDb().select().from(schema.automations).where(eq(schema.automations.id, id)).get()
    return r ? toAutomation(r) : null
  },
  create(input: Pick<Automation, 'name' | 'trigger' | 'actions'> & Partial<Automation>): Automation {
    const err = validateTrigger(input.trigger)
    if (err) throw new Error(err)
    const a: Automation = {
      id: uid(),
      name: input.name,
      description: input.description ?? '',
      enabled: input.enabled ?? true,
      trigger: input.trigger,
      conditions: input.conditions ?? [],
      actions: input.actions,
      lastRunAt: null,
      nextRunAt: computeNextRun(input.trigger),
      createdAt: now()
    }
    getDb().insert(schema.automations).values(a).run()
    changed()
    return a
  },
  update(id: string, patch: Partial<Omit<Automation, 'id'>>): Automation | null {
    if (patch.trigger) {
      const err = validateTrigger(patch.trigger)
      if (err) throw new Error(err)
    }
    const cur = automations.get(id)
    if (!cur) return null
    const next = { ...cur, ...patch }
    next.nextRunAt = next.enabled ? computeNextRun(next.trigger) : null
    getDb().update(schema.automations).set({ ...patch, nextRunAt: next.nextRunAt }).where(eq(schema.automations.id, id)).run()
    changed()
    return automations.get(id)
  },
  delete(id: string): void {
    getDb().delete(schema.automations).where(eq(schema.automations.id, id)).run()
    getDb().delete(schema.automationRuns).where(eq(schema.automationRuns.automationId, id)).run()
    changed()
  },
  runs(automationId?: string, limit = 100): AutomationRun[] {
    const q = getDb().select().from(schema.automationRuns)
    return (automationId ? q.where(eq(schema.automationRuns.automationId, automationId)) : q)
      .orderBy(desc(schema.automationRuns.startedAt))
      .limit(limit)
      .all() as AutomationRun[]
  },
  async runNow(id: string, reason: 'manual' | 'schedule' | 'startup' | 'agent' | 'retry' = 'manual'): Promise<AutomationRun> {
    const a = automations.get(id)
    if (!a) throw new Error('Automation not found')
    const run: AutomationRun = { id: uid(), automationId: id, status: 'running', startedAt: now(), finishedAt: null, log: '', error: null }
    getDb().insert(schema.automationRuns).values(run).run()
    changed()
    const lines: string[] = [`Triggered (${reason}) at ${new Date().toLocaleString()}`]
    const log = (s: string): void => {
      lines.push(s)
    }
    if (running.has(id)) {
      run.status = 'skipped'
      log('Skipped: previous run still in progress')
    } else {
      running.add(id)
      try {
        const cond = reason === 'schedule' || reason === 'startup' ? evaluateConditions(a.conditions) : { ok: true, reason: '' }
        if (!cond.ok) {
          run.status = 'skipped'
          log(`Skipped: ${cond.reason}`)
        } else {
          for (const action of a.actions) {
            log(`▶ ${action.type}`)
            await executeAction(a, action, log)
          }
          run.status = 'success'
        }
      } catch (e) {
        run.status = 'failed'
        run.error = errorMessage(e)
        log(`✖ ${run.error}`)
        bus.toast('error', `Automation "${a.name}" failed: ${run.error}`)
      } finally {
        running.delete(id)
      }
    }
    run.finishedAt = now()
    run.log = lines.join('\n')
    getDb().update(schema.automationRuns).set({ status: run.status, finishedAt: run.finishedAt, log: run.log, error: run.error }).where(eq(schema.automationRuns.id, run.id)).run()
    getDb().update(schema.automations).set({ lastRunAt: run.startedAt, nextRunAt: a.enabled ? computeNextRun(a.trigger) : null }).where(eq(schema.automations.id, id)).run()
    changed()
    return run
  },
  async retry(runId: string): Promise<AutomationRun> {
    const r = getDb().select().from(schema.automationRuns).where(eq(schema.automationRuns.id, runId)).get()
    if (!r) throw new Error('Run not found')
    return automations.runNow(r.automationId, 'retry')
  }
}

let timer: NodeJS.Timeout | null = null
/** Poll-based scheduler: robust against sleep/resume and clock changes. */
export function startAutomationScheduler(): void {
  if (timer) return
  for (const a of automations.list()) {
    if (a.enabled && a.trigger.type === 'startup') void automations.runNow(a.id, 'startup')
    // Re-seed next run times (they may be stale after downtime)
    if (a.enabled && (a.nextRunAt === null || a.nextRunAt < Date.now() - 60_000)) {
      getDb().update(schema.automations).set({ nextRunAt: computeNextRun(a.trigger) }).where(eq(schema.automations.id, a.id)).run()
    }
  }
  timer = setInterval(() => void tickAutomations(), 20_000)
}

export async function tickAutomations(at = Date.now()): Promise<string[]> {
  const fired: string[] = []
  for (const a of automations.list()) {
    if (!a.enabled || a.nextRunAt === null || a.nextRunAt > at || running.has(a.id)) continue
    fired.push(a.id)
    void automations.runNow(a.id, 'schedule')
  }
  return fired
}

export function stopAutomationScheduler(): void {
  if (timer) clearInterval(timer)
  timer = null
}
