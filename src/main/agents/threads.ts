import fs from 'fs'
import path from 'path'
import { complete, repairHistory, runAgentLoop, type RunResult } from '../ai/engine'
import { describeApiError } from '../ai/client'
import { bus } from '../events'
import { getSettings } from '../services/settings'
import { messages, threads, type NewThread } from '../services/store'
import { clearThreadGrants } from '../services/permissions'
import { memory, memoryContextBlock } from '../services/memory'
import { projects } from '../services/projects'
import * as gitSvc from '../services/git'
import { platform } from '../platform'
import { registry, ROLE_TOOLS } from '../tools/registry'
import { fileLocks } from './locks'
import { PROFILES, dynamicContext } from './profiles'
import type { AgentRole, Thread } from '@shared/types'
import { isContextBlock } from '@shared/context'
import { errorMessage, uid } from '../util'

interface Runner {
  threadId: string
  runId: string
  controller: AbortController
  paused: boolean
  resume: (() => void) | null
  queue: string[]
  promise: Promise<RunResult | null>
}

export interface CreateThreadInput extends Partial<NewThread> {
  name: string
  isolateWorktree?: boolean
}

class ThreadManager {
  private runners = new Map<string, Runner>()

  isRunning(threadId: string): boolean {
    return this.runners.has(threadId)
  }

  runningIds(): string[] {
    return [...this.runners.keys()]
  }

  async create(input: CreateThreadInput): Promise<Thread> {
    const s = getSettings()
    const project = projects.get(input.projectId)
    let folder = input.folder ?? project?.path ?? null
    let worktreePath: string | null = null
    const thread = threads.create({
      name: input.name,
      description: input.description ?? '',
      kind: input.kind ?? 'thread',
      role: input.role ?? 'nova',
      model: input.model || s.defaultModel,
      effort: input.effort || s.effort,
      projectId: project?.id ?? null,
      folder,
      parentId: input.parentId ?? null
    })
    if (input.isolateWorktree && folder && (await gitSvc.isRepo(folder))) {
      const target = path.join(platform.userDataDir, 'worktrees', thread.id.slice(0, 8))
      const branch = `nova/${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}-${thread.id.slice(0, 6)}`
      try {
        worktreePath = await gitSvc.addWorktree(folder, target, branch)
        folder = worktreePath
        return threads.update(thread.id, { worktreePath, folder })!
      } catch (e) {
        bus.toast('warning', `Could not create git worktree: ${errorMessage(e)}`)
      }
    }
    return thread
  }

  cwdFor(thread: Thread): string {
    const s = getSettings()
    const dir = thread.worktreePath ?? thread.folder ?? s.workspaceRoot
    fs.mkdirSync(dir, { recursive: true })
    return dir
  }

  /** Send a user message. If the agent is busy it is queued and injected at the next step. */
  send(threadId: string, text: string): { queued: boolean } {
    const runner = this.runners.get(threadId)
    if (runner) {
      runner.queue.push(text)
      threads.update(threadId, { statusDetail: `${runner.queue.length} queued instruction(s)` })
      return { queued: true }
    }
    repairHistory(threadId)
    messages.add(threadId, 'user', [{ type: 'text', text }])
    this.start(threadId)
    return { queued: false }
  }

  /** Start (or continue) the agent loop for a thread without adding a message. */
  start(threadId: string, overrides: { system?: string; terminalTool?: string; actor?: string } = {}): Promise<RunResult | null> {
    const existing = this.runners.get(threadId)
    if (existing) return existing.promise
    const thread = threads.get(threadId)
    if (!thread) throw new Error('Thread not found')
    const controller = new AbortController()
    const runner: Runner = { threadId, runId: uid(), controller, paused: false, resume: null, queue: [], promise: Promise.resolve(null) }
    this.runners.set(threadId, runner)
    runner.promise = this.execute(thread, runner, overrides).finally(() => {
      this.runners.delete(threadId)
      fileLocks.releaseAll(runner.runId)
    })
    return runner.promise
  }

  private async execute(thread: Thread, runner: Runner, overrides: { system?: string; terminalTool?: string; actor?: string }): Promise<RunResult | null> {
    const s = getSettings()
    const profile = PROFILES[thread.role] ?? PROFILES.nova
    const groups = [...ROLE_TOOLS[thread.role]]
    if (overrides.terminalTool && !groups.includes('report')) groups.push('report')
    const tools = registry.byGroups(groups)
    const project = projects.get(thread.projectId)
    const cwd = this.cwdFor(thread)
    const lastUser = [...messages.list(thread.id)].reverse().find((m) => m.role === 'user')
    const query = (lastUser?.content as { type: string; text?: string }[] | undefined)?.filter((b) => !isContextBlock(b)).map((b) => b.text ?? '').join(' ') ?? ''
    const timeout = setTimeout(() => {
      bus.toast('warning', `${thread.name}: stopped after the ${s.agentTimeoutMinutes}-minute agent timeout`)
      runner.controller.abort()
    }, s.agentTimeoutMinutes * 60_000)

    threads.setStatus(thread.id, 'planning', '')
    try {
      const result = await runAgentLoop({
        thread,
        runId: runner.runId,
        actor: overrides.actor ?? profile.name,
        cwd,
        system: overrides.system ?? profile.prompt,
        dynamicContext: dynamicContext({
          cwd,
          memory: memoryContextBlock(query, project),
          projectName: project?.name,
          folderNote: thread.worktreePath ? `You are working in an isolated git worktree (${thread.worktreePath}).` : undefined
        }),
        tools,
        webSearch: profile.webSearch,
        signal: runner.controller.signal,
        terminalTool: overrides.terminalTool,
        hooks: {
          waitIfPaused: async () => {
            if (!runner.paused) return
            threads.setStatus(thread.id, 'paused', '')
            await new Promise<void>((r) => (runner.resume = r))
            threads.setStatus(thread.id, 'working', '')
          },
          drainQueue: () => {
            const q = runner.queue.splice(0)
            if (q.length) threads.update(thread.id, { statusDetail: '' })
            return q
          },
          onWorking: () => {
            const t = threads.get(thread.id)
            if (t && t.status === 'planning') threads.setStatus(thread.id, 'working', '')
          }
        }
      })
      const status = result.outcome === 'interrupted' ? 'paused' : result.outcome === 'refused' ? 'failed' : 'completed'
      const detail =
        result.outcome === 'interrupted' ? 'Interrupted' : result.outcome === 'refused' ? 'The model declined this request' : result.outcome === 'max_iterations' ? 'Stopped at the step limit' : ''
      threads.setStatus(thread.id, status, detail)
      if (status === 'completed' && thread.kind !== 'agent') void this.maybeSummarize(thread.id)
      return result
    } catch (err) {
      const msg = describeApiError(err)
      threads.setStatus(thread.id, 'failed', msg)
      bus.ui({ type: 'thread.error', threadId: thread.id, error: msg })
      return null
    } finally {
      clearTimeout(timeout)
      clearThreadGrants(thread.id)
    }
  }

  pause(threadId: string): void {
    const r = this.runners.get(threadId)
    if (r) {
      r.paused = true
      threads.update(threadId, { statusDetail: 'Pausing after the current step…' })
    }
  }

  resume(threadId: string): void {
    const r = this.runners.get(threadId)
    if (r) {
      r.paused = false
      r.resume?.()
      r.resume = null
      return
    }
    // Not running (e.g. interrupted earlier or after restart): continue the conversation.
    const t = threads.get(threadId)
    if (t && t.status !== 'completed') {
      repairHistory(threadId)
      messages.add(threadId, 'user', [{ type: 'text', text: 'Continue where you left off.' }])
      this.start(threadId)
    }
  }

  interrupt(threadId: string): void {
    const r = this.runners.get(threadId)
    if (!r) return
    r.paused = false
    r.resume?.()
    r.controller.abort()
    // stop child agents too
    for (const child of threads.list({ parentId: threadId })) this.interrupt(child.id)
  }

  async archive(threadId: string, archived = true): Promise<void> {
    this.interrupt(threadId)
    threads.update(threadId, { archived })
  }

  async remove(threadId: string): Promise<void> {
    this.interrupt(threadId)
    const t = threads.get(threadId)
    if (t?.worktreePath && t.folder) {
      const project = projects.get(t.projectId)
      if (project) await gitSvc.removeWorktree(project.path, t.worktreePath).catch(() => {})
    }
    threads.delete(threadId)
  }

  /** On startup, threads that were mid-run when Nova closed become "paused" so the user can resume. */
  recoverAfterRestart(): void {
    for (const t of threads.list()) {
      if (['planning', 'working', 'waiting_approval'].includes(t.status)) threads.setStatus(t.id, 'paused', 'Nova was closed while this was running — resume to continue')
    }
  }

  /** Store a short summary of finished conversations in memory (auto summarization). */
  private async maybeSummarize(threadId: string): Promise<void> {
    const s = getSettings()
    if (!s.autoSummarize) return
    const list = messages.list(threadId)
    if (list.length < 6) return
    const t = threads.get(threadId)
    if (!t) return
    const transcript = list
      .map((m) => {
        const text = (m.content as { type: string; text?: string }[])
          .filter((b) => b.type === 'text' && !isContextBlock(b))
          .map((b) => b.text)
          .join(' ')
        return text ? `${m.role}: ${text.slice(0, 1500)}` : ''
      })
      .filter(Boolean)
      .join('\n')
      .slice(-20_000)
    try {
      const summary = await complete(
        `Summarize this conversation in at most 3 sentences for long-term memory: focus on decisions, outcomes, user preferences and facts worth remembering. Output only the summary.\n\n<transcript>\n${transcript}\n</transcript>`,
        { threadId, maxTokens: 2000 }
      )
      if (summary) memory.create({ content: `[${t.name}] ${summary}`, category: 'summary', projectId: t.projectId, source: `thread:${threadId}` })
    } catch {
      /* summarization is best-effort */
    }
  }
}

export const threadManager = new ThreadManager()

export function roleName(role: AgentRole): string {
  return PROFILES[role]?.name ?? role
}
