import { z } from 'zod'
import { registry } from '../tools/registry'
import { threadManager } from './threads'
import { PROFILES } from './profiles'
import { messages, tasks, threads } from '../services/store'
import { getSettings } from '../services/settings'
import { bus } from '../events'
import { Semaphore, errorMessage } from '../util'
import type { AgentRole, SwarmAgentView } from '@shared/types'

const SPECIALISTS = ['research', 'developer', 'testing', 'documentation', 'planning', 'productivity'] as const

export interface AgentReport {
  status: 'success' | 'partial' | 'failed'
  summary: string
  details?: string
  files_changed?: string[]
  follow_ups?: string[]
}

const reportSchema = z.object({
  status: z.enum(['success', 'partial', 'failed']),
  summary: z.string().describe('2-5 sentence summary of what you did and found'),
  details: z.string().optional().describe('Key findings, plan, test output excerpts, etc.'),
  files_changed: z.array(z.string()).optional(),
  follow_ups: z.array(z.string()).optional().describe('Remaining work or issues the Captain should know about')
})

registry.register({
  name: 'submit_report',
  group: 'report',
  description: 'Finish your assignment by returning a structured report to Nova Captain. Call exactly once when done (or when blocked).',
  schema: reportSchema,
  async run(input) {
    return `Report submitted (${input.status}).`
  }
})

/** Assignment text per child thread, for the orchestration panel. */
const assignments = new Map<string, string>()
const semaphore = new Semaphore(3)

const taskSchema = z.object({
  id: z.string().describe('Short unique id, e.g. "t1"'),
  agent: z.enum(SPECIALISTS),
  title: z.string(),
  instructions: z.string().describe('Complete, self-contained instructions including paths, scope (which files this agent owns) and acceptance criteria'),
  depends_on: z.array(z.string()).optional()
})

registry.register({
  name: 'delegate_tasks',
  group: 'orchestration',
  description:
    'Delegate subtasks to specialist agents. Independent tasks run in parallel (bounded by the user\'s parallelism limit); tasks with depends_on wait and receive their dependencies\' reports. Returns every agent\'s structured report.',
  schema: z.object({ tasks: z.array(taskSchema).min(1).max(12) }),
  async run({ tasks: plan }, ctx) {
    const captain = ctx.thread
    semaphore.setLimit(getSettings().maxParallelAgents)
    const ids = new Set(plan.map((t) => t.id))
    for (const t of plan) for (const d of t.depends_on ?? []) if (!ids.has(d)) throw new Error(`Task ${t.id} depends on unknown task ${d}`)

    const reports = new Map<string, AgentReport & { agent: string; title: string; threadId: string }>()
    const started = new Map<string, Promise<void>>()

    const runTask = (t: z.infer<typeof taskSchema>): Promise<void> => {
      if (started.has(t.id)) return started.get(t.id)!
      const p = (async () => {
        await Promise.all((t.depends_on ?? []).map((d) => runTask(plan.find((x) => x.id === d)!)))
        if (ctx.signal.aborted) return
        const role = t.agent as AgentRole
        const profile = PROFILES[role]
        const child = await threadManager.create({
          name: `${profile.name}: ${t.title}`,
          description: t.instructions,
          kind: 'agent',
          role,
          model: captain.model,
          effort: captain.effort,
          projectId: captain.projectId,
          folder: captain.worktreePath ?? captain.folder,
          parentId: captain.id
        })
        assignments.set(child.id, t.title)
        const depReports = (t.depends_on ?? [])
          .map((d) => reports.get(d))
          .filter(Boolean)
          .map((r) => `### Report from ${r!.agent} (${r!.title})\nStatus: ${r!.status}\n${r!.summary}\n${r!.details ?? ''}\nFiles: ${(r!.files_changed ?? []).join(', ')}`)
        const prompt = `Assignment from Nova Captain — "${t.title}"\n\n${t.instructions}${depReports.length ? `\n\nContext from earlier agents:\n${depReports.join('\n\n')}` : ''}\n\nWhen finished, call submit_report.`
        messages.add(child.id, 'user', [{ type: 'text', text: prompt }])
        threads.setStatus(child.id, 'idle', 'Queued — waiting for a free agent slot')
        const release = await semaphore.acquire()
        try {
          if (ctx.signal.aborted) {
            threads.setStatus(child.id, 'paused', 'Captain was stopped')
            return
          }
          const onAbort = (): void => threadManager.interrupt(child.id)
          ctx.signal.addEventListener('abort', onAbort, { once: true })
          const result = await threadManager.start(child.id, { terminalTool: 'submit_report' })
          ctx.signal.removeEventListener('abort', onAbort)
          const rep = (result?.report as AgentReport | undefined) ?? {
            status: 'failed' as const,
            summary: result ? `Agent ended (${result.outcome}) without submitting a report. Last message: ${result.finalText.slice(0, 1500)}` : threads.get(child.id)?.statusDetail || 'Agent failed'
          }
          reports.set(t.id, { ...rep, agent: profile.name, title: t.title, threadId: child.id })
          const done = [...reports.values()]
          tasks.replace(
            captain.id,
            plan.map((p) => ({ title: `${PROFILES[p.agent as AgentRole].emoji} ${p.title}`, status: reports.has(p.id) ? (reports.get(p.id)!.status === 'failed' ? 'failed' : 'completed') : started.has(p.id) ? 'in_progress' : 'pending' }))
          )
          bus.ui({ type: 'toast', level: rep.status === 'failed' ? 'warning' : 'success', message: `${profile.name} finished "${t.title}" (${done.length}/${plan.length})` })
        } catch (e) {
          reports.set(t.id, { status: 'failed', summary: errorMessage(e), agent: profile.name, title: t.title, threadId: child.id })
        } finally {
          release()
        }
      })()
      started.set(t.id, p)
      return p
    }

    tasks.replace(captain.id, plan.map((p) => ({ title: `${PROFILES[p.agent as AgentRole].emoji} ${p.title}`, status: 'in_progress' as const })))
    await Promise.all(plan.map(runTask))
    if (ctx.signal.aborted) throw new Error('Delegation interrupted by the user')
    const out = plan.map((t) => {
      const r = reports.get(t.id)
      if (!r) return { task: t.id, title: t.title, agent: t.agent, status: 'not_run' }
      return { task: t.id, title: t.title, agent: r.agent, thread_id: r.threadId, status: r.status, summary: r.summary, details: r.details?.slice(0, 6000), files_changed: r.files_changed ?? [], follow_ups: r.follow_ups ?? [] }
    })
    return JSON.stringify(out, null, 2)
  }
})

export function swarmView(captainId: string): SwarmAgentView[] {
  return threads.list({ parentId: captainId }).reverse().map((t) => ({ thread: t, assignment: assignments.get(t.id) ?? t.description.slice(0, 160), tasks: tasks.list(t.id) }))
}
