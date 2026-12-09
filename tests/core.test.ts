import fs from 'fs'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setup, teardown, notified } from './helpers'
import { closeDatabase, openDatabase } from '../src/main/db'
import { resetSettingsCache, updateSettings, getSettings, setSecret, getSecret, apiKeyStatus } from '../src/main/services/settings'
import { notes } from '../src/main/services/notes'
import { reminders, nextOccurrence, parseNaturalDate, checkDueReminders } from '../src/main/services/reminders'
import { automations, computeNextRun, evaluateConditions, tickAutomations } from '../src/main/services/automations'
import { memory } from '../src/main/services/memory'
import { games } from '../src/main/services/games'
import { threads, messages } from '../src/main/services/store'
import { projects } from '../src/main/services/projects'
import { bus } from '../src/main/events'
import { requirePermission, respondToApproval, PermissionDeniedError, isPathAllowed, isProtectedPath } from '../src/main/services/permissions'
import { registry } from '../src/main/tools/registry'
import { classifyCommand } from '../src/main/tools/shell-tools'
import { fileLocks } from '../src/main/agents/locks'
import type { ApprovalRequest, Thread, UiEvent } from '../src/shared/types'

let env: { dir: string; workspace: string }
beforeEach(async () => {
  env = await setup()
})
afterEach(() => teardown())

function onApproval(decision: 'approve' | 'approve_thread' | 'deny'): { seen: ApprovalRequest[]; off: () => void } {
  const seen: ApprovalRequest[] = []
  const l = (e: UiEvent): void => {
    if (e.type === 'approval.request') {
      seen.push(e.request)
      setTimeout(() => respondToApproval(e.request.id, decision), 0)
    }
  }
  bus.on('ui', l)
  return { seen, off: () => bus.off('ui', l) }
}

function ctxFor(thread: Thread, runId = 'run-1') {
  return { thread, runId, actor: 'Test Agent', cwd: env.workspace, signal: new AbortController().signal }
}

describe('database persistence', () => {
  it('persists data to disk and reloads it', async () => {
    const file = path.join(env.dir, 'persist.db')
    closeDatabase()
    await openDatabase(file)
    resetSettingsCache()
    updateSettings({ workspaceRoot: env.workspace })
    notes.create({ title: 'Persistent note', content: 'hello' })
    const t = threads.create({ name: 'Persisted thread', kind: 'thread', role: 'nova', model: 'claude-opus-5-5', effort: 'high' })
    messages.add(t.id, 'user', [{ type: 'text', text: 'hi' }])
    closeDatabase()
    expect(fs.existsSync(file)).toBe(true)
    await openDatabase(file)
    resetSettingsCache()
    expect(notes.list().map((n) => n.title)).toContain('Persistent note')
    expect(threads.get(t.id)?.name).toBe('Persisted thread')
    expect(messages.list(t.id)).toHaveLength(1)
    expect(getSettings().workspaceRoot).toBe(env.workspace)
  })
})

describe('secure settings', () => {
  it('stores secrets encrypted and never in settings', () => {
    setSecret('anthropic_api_key', 'sk-ant-test-1234567890')
    const raw = fs.readFileSync(path.join(env.dir, 'secrets.json'), 'utf8')
    expect(raw).not.toContain('sk-ant-test-1234567890')
    expect(getSecret('anthropic_api_key')).toBe('sk-ant-test-1234567890')
    const st = apiKeyStatus()
    expect(st.configured).toBe(true)
    expect(st.masked).not.toContain('1234567890'.slice(0, 6) + '7890')
    expect(JSON.stringify(getSettings())).not.toContain('sk-ant')
  })
})

describe('permissions', () => {
  const thread = (): Thread => threads.create({ name: 't', kind: 'thread', role: 'nova', model: 'claude-opus-5-5', effort: 'high' })

  it('allows, asks and denies according to policy', async () => {
    const t = thread()
    updateSettings({ permissions: { ...getSettings().permissions, edit: 'allow', execute: 'deny', network: 'ask' } })
    await expect(requirePermission({ threadId: t.id, actor: 'x', category: 'edit', title: 'e', detail: '', target: 'f' })).resolves.toBeUndefined()
    await expect(requirePermission({ threadId: t.id, actor: 'x', category: 'execute', title: 'e', detail: '', target: 'cmd' })).rejects.toBeInstanceOf(PermissionDeniedError)
    const a = onApproval('deny')
    await expect(requirePermission({ threadId: t.id, actor: 'x', category: 'network', title: 'n', detail: '', target: 'https://x' })).rejects.toBeInstanceOf(PermissionDeniedError)
    expect(a.seen).toHaveLength(1)
    expect(a.seen[0].target).toBe('https://x')
    a.off()
  })

  it('remembers "approve for this thread" but always re-asks for dangerous actions', async () => {
    const t = thread()
    const a = onApproval('approve_thread')
    await requirePermission({ threadId: t.id, actor: 'x', category: 'execute', title: 'run', detail: '', target: 'npm test' })
    await requirePermission({ threadId: t.id, actor: 'x', category: 'execute', title: 'run', detail: '', target: 'npm test' })
    expect(a.seen).toHaveLength(1)
    await requirePermission({ threadId: t.id, actor: 'x', category: 'execute', title: 'run', detail: '', target: 'rm -rf x', dangerous: true })
    expect(a.seen).toHaveLength(2)
    a.off()
  })

  it('sets thread status to waiting_approval while pending', async () => {
    const t = thread()
    threads.setStatus(t.id, 'working')
    let statusDuring = ''
    const l = (e: UiEvent): void => {
      if (e.type === 'approval.request') {
        statusDuring = threads.get(t.id)!.status
        respondToApproval(e.request.id, 'approve')
      }
    }
    bus.on('ui', l)
    await requirePermission({ threadId: t.id, actor: 'x', category: 'delete', title: 'd', detail: '', target: 'file' })
    bus.off('ui', l)
    expect(statusDuring).toBe('waiting_approval')
  })

  it('scopes paths to allowed roots and protects system folders', () => {
    expect(isPathAllowed(path.join(env.workspace, 'a', 'b.txt'))).toBe(true)
    expect(isPathAllowed(path.join(env.dir, 'outside.txt'))).toBe(false)
    expect(isPathAllowed(path.join(env.workspace, '..', 'escape.txt'))).toBe(false)
    expect(isProtectedPath('C:\\Windows\\System32\\drivers\\etc\\hosts')).toBe(true)
    expect(isProtectedPath('C:\\')).toBe(true)
  })

  it('classifies install and destructive commands', () => {
    expect(classifyCommand('npm install react').install).toBe(true)
    expect(classifyCommand('pip install requests').install).toBe(true)
    expect(classifyCommand('Remove-Item -Recurse -Force C:\\stuff').dangerous).toBe(true)
    expect(classifyCommand('git reset --hard HEAD~3').dangerous).toBe(true)
    expect(classifyCommand('npm test')).toEqual({ install: false, dangerous: false })
  })
})

describe('file tools', () => {
  it('writes, edits and records changes inside allowed roots', async () => {
    updateSettings({ permissions: { ...getSettings().permissions, edit: 'allow' } })
    const t = threads.create({ name: 'files', kind: 'thread', role: 'developer', model: 'claude-opus-5-5', effort: 'high' })
    const ctx = ctxFor(t)
    await registry.get('write_file')!.run({ path: 'src/app.py', content: 'print("hi")\n' }, ctx)
    const f = path.join(env.workspace, 'src', 'app.py')
    expect(fs.readFileSync(f, 'utf8')).toBe('print("hi")\n')
    await registry.get('edit_file')!.run({ path: 'src/app.py', old_string: '"hi"', new_string: '"hello"' }, ctx)
    expect(fs.readFileSync(f, 'utf8')).toContain('hello')
    const out = (await registry.get('read_file')!.run({ path: 'src/app.py' }, ctx)) as string
    expect(out).toContain('print("hello")')
    const search = (await registry.get('search_files')!.run({ path: '.', content_query: 'hello' }, ctx)) as string
    expect(search).toContain('app.py:1')
  })

  it('refuses writes outside allowed folders', async () => {
    updateSettings({ permissions: { ...getSettings().permissions, edit: 'allow' } })
    const t = threads.create({ name: 'files', kind: 'thread', role: 'developer', model: 'claude-opus-5-5', effort: 'high' })
    await expect(registry.get('write_file')!.run({ path: path.join(env.dir, 'evil.txt'), content: 'x' }, ctxFor(t))).rejects.toThrow(/outside the folders/)
  })

  it('delete always asks and is recoverable', async () => {
    const t = threads.create({ name: 'files', kind: 'thread', role: 'developer', model: 'claude-opus-5-5', effort: 'high' })
    const f = path.join(env.workspace, 'old.txt')
    fs.writeFileSync(f, 'bye')
    const a = onApproval('deny')
    await expect(registry.get('delete_path')!.run({ path: 'old.txt', reason: 'cleanup' }, ctxFor(t))).rejects.toBeInstanceOf(PermissionDeniedError)
    expect(fs.existsSync(f)).toBe(true)
    a.off()
    const b = onApproval('approve')
    await registry.get('delete_path')!.run({ path: 'old.txt', reason: 'cleanup' }, ctxFor(t))
    expect(fs.existsSync(f)).toBe(false)
    expect(fs.readdirSync(path.join(env.dir, 'recycle')).some((n) => n.endsWith('old.txt'))).toBe(true)
    b.off()
  })

  it('file locks stop two agents from overwriting each other', async () => {
    updateSettings({ permissions: { ...getSettings().permissions, edit: 'allow' } })
    const t = threads.create({ name: 'files', kind: 'thread', role: 'developer', model: 'claude-opus-5-5', effort: 'high' })
    await registry.get('write_file')!.run({ path: 'shared.ts', content: 'a' }, ctxFor(t, 'agent-A'))
    await expect(registry.get('write_file')!.run({ path: 'shared.ts', content: 'b' }, ctxFor(t, 'agent-B'))).rejects.toThrow(/locked/)
    fileLocks.releaseAll('agent-A')
    await registry.get('write_file')!.run({ path: 'shared.ts', content: 'b' }, ctxFor(t, 'agent-B'))
    fileLocks.releaseAll('agent-B')
  })
})

describe('notes', () => {
  it('creates, searches, folders, pins and deletes', () => {
    const a = notes.create({ title: 'Science project', content: 'Volcano model\n- [ ] buy baking soda', tags: ['school'], folder: 'School' })
    notes.create({ title: 'Groceries', content: 'milk eggs' })
    expect(notes.search('volcano')[0].id).toBe(a.id)
    expect(notes.search('school')[0].id).toBe(a.id)
    expect(notes.folders()).toContain('School')
    notes.update(a.id, { pinned: true })
    expect(notes.list()[0].id).toBe(a.id)
    notes.renameFolder('School', 'Classes')
    expect(notes.get(a.id)?.folder).toBe('Classes')
    notes.delete(a.id)
    expect(notes.get(a.id)).toBeNull()
  })
})

describe('reminders', () => {
  it('parses natural language dates', () => {
    const ref = new Date(2026, 11, 9, 10, 0, 0)
    const r = parseNaturalDate('Remind me to finish my science project tomorrow at 6 PM', ref)
    const d = new Date(r.dueAt!)
    expect(d.getDate()).toBe(10)
    expect(d.getHours()).toBe(18)
    expect(r.title.toLowerCase()).toContain('finish my science project')
  })

  it('computes recurrences', () => {
    const base = new Date(2026, 0, 31, 9, 0).getTime()
    expect(new Date(nextOccurrence(base, { freq: 'daily' }, base)!).getDate()).toBe(1)
    expect(new Date(nextOccurrence(base, { freq: 'monthly' }, base)!).getDate()).toBe(28) // Feb clamp
    const fri = new Date(2026, 11, 11, 9, 0).getTime() // Friday
    expect(new Date(nextOccurrence(fri, { freq: 'weekdays' }, fri)!).getDay()).toBe(1)
    expect(nextOccurrence(base, { freq: 'interval', every: 30 }, base)).toBe(base + 30 * 60_000)
    expect(nextOccurrence(base, { freq: 'none' })).toBeNull()
  })

  it('notifies due reminders once and advances recurring ones on completion', () => {
    notified.length = 0
    const past = Date.now() - 60_000
    const r = reminders.create({ title: 'Take a break', dueAt: past, recurrence: { freq: 'daily' } })
    expect(checkDueReminders().map((x) => x.id)).toContain(r.id)
    expect(checkDueReminders()).toHaveLength(0)
    expect(notified.some((n) => n.title.includes('Take a break'))).toBe(true)
    const after = reminders.complete(r.id)!
    expect(after.completed).toBe(false)
    expect(after.dueAt!).toBeGreaterThan(Date.now())
    const once = reminders.create({ title: 'Once', dueAt: past })
    expect(reminders.overdue().map((x) => x.id)).toContain(once.id)
    expect(reminders.complete(once.id)!.completed).toBe(true)
  })
})

describe('automations', () => {
  it('computes schedules', () => {
    const from = new Date(2026, 11, 9, 10, 0)
    expect(computeNextRun({ type: 'interval', minutes: 15 }, from)).toBe(from.getTime() + 15 * 60_000)
    const daily = new Date(computeNextRun({ type: 'daily', time: '08:30' }, from)!)
    expect([daily.getDate(), daily.getHours(), daily.getMinutes()]).toEqual([10, 8, 30])
    const weekly = new Date(computeNextRun({ type: 'weekly', time: '09:00', days: [1] }, from)!)
    expect(weekly.getDay()).toBe(1)
    expect(computeNextRun({ type: 'cron', cron: '0 12 * * *' }, from)).toBe(new Date(2026, 11, 9, 12, 0).getTime())
    expect(computeNextRun({ type: 'manual' }, from)).toBeNull()
    expect(() => automations.create({ name: 'bad', trigger: { type: 'cron', cron: 'nope' }, actions: [{ type: 'notify' }] })).toThrow(/cron/)
  })

  it('evaluates conditions', () => {
    expect(evaluateConditions([{ type: 'weekdays_only' }], new Date(2026, 11, 12)).ok).toBe(false) // Saturday
    expect(evaluateConditions([{ type: 'time_between', start: '09:00', end: '17:00' }], new Date(2026, 11, 9, 12)).ok).toBe(true)
    expect(evaluateConditions([{ type: 'has_overdue_reminders' }]).ok).toBe(false)
  })

  it('runs due automations on tick and records history', async () => {
    notified.length = 0
    const a = automations.create({ name: 'Ping', trigger: { type: 'interval', minutes: 5 }, actions: [{ type: 'notify', title: 'Ping!', body: 'hello' }, { type: 'create_note', title: 'Auto note', body: 'x' }] })
    expect(await tickAutomations(Date.now())).toHaveLength(0)
    const fired = await tickAutomations(Date.now() + 6 * 60_000)
    expect(fired).toEqual([a.id])
    await new Promise((r) => setTimeout(r, 50))
    const runs = automations.runs(a.id)
    expect(runs[0].status).toBe('success')
    expect(notified.some((n) => n.title === 'Ping!')).toBe(true)
    expect(notes.list().some((n) => n.title === 'Auto note')).toBe(true)
    expect(automations.get(a.id)!.nextRunAt!).toBeGreaterThan(Date.now())
  })

  it('records failures and supports retry', async () => {
    const a = automations.create({ name: 'Broken', trigger: { type: 'manual' }, actions: [{ type: 'organize_folder', folder: path.join(env.dir, 'missing') }] })
    const run = await automations.runNow(a.id)
    expect(run.status).toBe('failed')
    expect(run.error).toMatch(/not found/)
    fs.mkdirSync(path.join(env.dir, 'missing'))
    const retry = await automations.retry(run.id)
    expect(retry.status).toBe('success')
  })
})

describe('memory', () => {
  it('keeps project memory separate and retrieves relevant entries', () => {
    const p1 = projects.open(env.workspace, 'Alpha')
    fs.mkdirSync(path.join(env.dir, 'beta'))
    const p2 = projects.open(path.join(env.dir, 'beta'), 'Beta')
    memory.create({ content: 'User prefers TypeScript with strict mode', category: 'preference' })
    memory.create({ content: 'Alpha uses PostgreSQL database', category: 'project', projectId: p1.id })
    memory.create({ content: 'Beta uses MongoDB database', category: 'project', projectId: p2.id })
    const forAlpha = memory.search('which database', p1.id).map((m) => m.content)
    expect(forAlpha).toContain('Alpha uses PostgreSQL database')
    expect(forAlpha).not.toContain('Beta uses MongoDB database')
    const global = memory.search('typescript', null).map((m) => m.content)
    expect(global).toContain('User prefers TypeScript with strict mode')
    expect(global.some((c) => c.includes('PostgreSQL'))).toBe(false)
  })
})

describe('games', () => {
  it('manages library, sessions and stats', () => {
    const g = games.create({ name: 'Minecraft', launchUri: 'minecraft://', category: 'Sandbox' })
    expect(games.findByName('minecraft')?.id).toBe(g.id)
    games.logSession(g.id, 90, 'built a castle')
    games.logSession(g.id, 30)
    expect(games.get(g.id)!.totalMinutes).toBe(120)
    const st = games.stats()
    expect(st.totalMinutes).toBe(120)
    expect(st.byGame[0].name).toBe('Minecraft')
    expect(() => games.create({ name: 'Evil', launchUri: 'file:///c:/windows/system32/cmd.exe' })).toThrow()
  })
})
