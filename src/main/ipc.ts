import fs from 'fs'
import path from 'path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { z } from 'zod'
import { getSettings, updateSettings, apiKeyStatus, setSecret } from './services/settings'
import { listModels, resetClient, testApiKey } from './ai/client'
import { threads, messages, toolCalls, fileChanges, tasks, audit } from './services/store'
import { threadManager } from './agents/threads'
import { swarmView } from './agents/swarm'
import { listPendingApprovals, respondToApproval } from './services/permissions'
import { projects, type ProjectTemplate } from './services/projects'
import * as gitSvc from './services/git'
import * as files from './services/files'
import { notes } from './services/notes'
import { noteAi, type NoteAiAction } from './services/note-ai'
import { reminders, parseNaturalDate } from './services/reminders'
import { automations } from './services/automations'
import { games, detectInstalledGames, type DetectedGame } from './services/games'
import { memory } from './services/memory'
import { activitySummary } from './services/activity'
import { runShell } from './tools/shell-tools'
import * as integ from './integrations'
import * as mcp from './integrations/mcp'
import { detectBrowser, closeBrowser } from './integrations/browser'
import { backupDatabase } from './db'
import { platform } from './platform'
import { fileLocks } from './agents/locks'
import type {
  ActivityFilter,
  AgentRole,
  ApprovalDecision,
  Automation,
  Effort,
  Game,
  Memory,
  Note,
  Reminder,
  Settings,
  ThreadKind
} from '@shared/types'

const str = z.string()

export const handlers = {
  // ---------------------------------------------------------------- settings & AI
  'settings.get': (): Settings => getSettings(),
  'settings.update': (patch: Partial<Settings>): Settings => {
    const s = updateSettings(patch)
    if (patch.globalShortcut) registerShortcutHook?.(s.globalShortcut)
    return s
  },
  'apiKey.status': () => apiKeyStatus(),
  'apiKey.test': async (key: string) => testApiKey(str.min(10).parse(key.trim())),
  'apiKey.save': async (key: string) => {
    const k = str.min(10).parse(key.trim())
    const res = await testApiKey(k)
    if (!res.ok) return res
    setSecret('anthropic_api_key', k)
    resetClient()
    audit.log('user', 'update API key', 'Anthropic API key saved to secure storage', 'user-action')
    return { ok: true, models: res.models }
  },
  'apiKey.clear': () => {
    setSecret('anthropic_api_key', null)
    resetClient()
    return apiKeyStatus()
  },
  'models.list': () => listModels(),

  // ---------------------------------------------------------------- threads
  'threads.list': (filter: { kind?: ThreadKind[]; archived?: boolean } = {}) => threads.list(filter),
  'threads.get': (id: string) => threads.get(id),
  'threads.create': (input: { name: string; description?: string; kind?: ThreadKind; role?: AgentRole; model?: string; effort?: Effort; projectId?: string | null; folder?: string | null; isolateWorktree?: boolean }) =>
    threadManager.create(input),
  'threads.update': (id: string, patch: { name?: string; description?: string; model?: string; effort?: Effort; projectId?: string | null; folder?: string | null }) => threads.update(id, patch),
  'threads.send': (id: string, text: string) => threadManager.send(id, str.min(1).parse(text)),
  'threads.pause': (id: string) => threadManager.pause(id),
  'threads.resume': (id: string) => threadManager.resume(id),
  'threads.interrupt': (id: string) => threadManager.interrupt(id),
  'threads.archive': (id: string, archived: boolean) => threadManager.archive(id, archived),
  'threads.delete': (id: string) => threadManager.remove(id),
  'threads.detail': (id: string) => ({
    thread: threads.get(id),
    messages: messages.list(id),
    toolCalls: toolCalls.list(id),
    fileChanges: fileChanges.list(id),
    tasks: tasks.list(id),
    running: threadManager.isRunning(id),
    children: threads.list({ parentId: id })
  }),
  'threads.revertChange': (changeId: string) => {
    const c = fileChanges.get(changeId)
    if (!c || c.reverted) throw new Error('Change not found or already reverted')
    if (c.action === 'create') files.deletePath(c.path)
    else if ((c.action === 'modify' || c.action === 'delete') && c.before !== null) files.writeFileText(c.path, c.before)
    else if (c.action === 'mkdir') fs.rmdirSync(c.path)
    else throw new Error('This change cannot be reverted automatically (binary or large file)')
    fileChanges.markReverted(changeId)
    audit.log('user', 'revert agent change', `${c.action} ${c.path}`, 'user-action')
    return true
  },
  'swarm.start': async (input: { goal: string; name?: string; projectId?: string | null; model?: string; effort?: Effort; isolateWorktree?: boolean }) => {
    const captain = await threadManager.create({
      name: input.name || input.goal.slice(0, 60),
      description: input.goal,
      kind: 'swarm',
      role: 'captain',
      model: input.model,
      effort: input.effort,
      projectId: input.projectId ?? null,
      isolateWorktree: input.isolateWorktree
    })
    threadManager.send(captain.id, input.goal)
    return captain
  },
  'swarm.agents': (captainId: string) => swarmView(captainId),
  'swarm.locks': () => fileLocks.list(),

  // ---------------------------------------------------------------- approvals (user decisions only)
  'approvals.list': () => listPendingApprovals(),
  'approvals.respond': (id: string, decision: ApprovalDecision) => respondToApproval(id, z.enum(['approve', 'approve_thread', 'deny']).parse(decision)),

  // ---------------------------------------------------------------- projects & code
  'projects.list': () => projects.list(),
  'projects.open': (folder: string) => projects.open(folder),
  'projects.create': (input: { parentDir: string; name: string; template: ProjectTemplate; initGit: boolean; description?: string }) =>
    projects.create(input.parentDir, input.name, input.template, input.initGit, input.description),
  'projects.update': (id: string, patch: { name?: string; description?: string }) => projects.update(id, patch),
  'projects.remove': (id: string) => projects.remove(id),
  'projects.touch': (id: string) => projects.touch(id),
  'git.status': (root: string) => gitSvc.status(root),
  'git.diff': (root: string, file?: string) => gitSvc.diff(root, file),
  'git.headContent': (root: string, file: string) => gitSvc.headContent(root, file),
  'git.log': (root: string) => gitSvc.log(root, 30).catch(() => ''),
  'git.revertFile': async (root: string, file: string) => {
    await gitSvc.revertFile(root, file)
    audit.log('user', 'git revert file', `${root}: ${file}`, 'user-action')
  },
  'git.createBranch': (root: string, name: string) => gitSvc.createBranch(root, name),
  'git.checkout': (root: string, name: string) => gitSvc.checkout(root, name),
  'git.commit': async (root: string, message: string, fileList?: string[]) => {
    const out = await gitSvc.commit(root, str.min(1).parse(message), fileList)
    audit.log('user', 'git commit', `${root}: ${message}`, 'user-action')
    return out
  },
  'git.init': (root: string) => gitSvc.init(root),
  'terminal.run': async (cwd: string, command: string) => {
    audit.log('user', 'terminal command', `${cwd}> ${command}`, 'user-action')
    return runShell(str.min(1).parse(command), { cwd, timeoutMs: 10 * 60_000 })
  },

  // ---------------------------------------------------------------- files
  'files.list': (dir: string, showHidden?: boolean) => files.listDir(dir, showHidden),
  'files.read': (p: string) => files.readFileText(p),
  'files.write': (p: string, content: string) => files.writeFileText(p, content),
  'files.mkdir': (p: string) => files.makeDir(p),
  'files.rename': (from: string, to: string) => files.renamePath(from, to),
  'files.delete': (p: string) => files.deletePath(p),
  'files.reveal': (p: string) => shell.showItemInFolder(p),
  'files.open': (p: string) => shell.openPath(p),
  'files.roots': () => {
    const s = getSettings()
    return [...new Set([s.workspaceRoot, ...s.allowedRoots, ...projects.list().map((p) => p.path)])].filter((r) => fs.existsSync(r))
  },

  // ---------------------------------------------------------------- notes
  'notes.list': () => notes.list(),
  'notes.create': (input: Partial<Note> & { title: string }) => notes.create(input),
  'notes.update': (id: string, patch: Partial<Note>) => notes.update(id, patch),
  'notes.delete': (id: string) => notes.delete(id),
  'notes.folders': () => notes.folders(),
  'notes.addFolder': (name: string) => notes.addFolder(str.min(1).parse(name.trim())),
  'notes.deleteFolder': (name: string) => notes.deleteFolder(name),
  'notes.renameFolder': (from: string, to: string) => notes.renameFolder(from, str.min(1).parse(to.trim())),
  'notes.ai': (action: NoteAiAction, ids: string[], question?: string) => noteAi(action, ids, question),

  // ---------------------------------------------------------------- reminders
  'reminders.list': () => reminders.list(),
  'reminders.create': (input: Partial<Reminder> & { title: string }) => reminders.create(input),
  'reminders.update': (id: string, patch: Partial<Reminder>) => reminders.update(id, patch),
  'reminders.complete': (id: string, done: boolean) => reminders.complete(id, done),
  'reminders.delete': (id: string) => reminders.delete(id),
  'reminders.parse': (text: string) => parseNaturalDate(text),

  // ---------------------------------------------------------------- automations
  'automations.list': () => automations.list(),
  'automations.create': (input: Omit<Automation, 'id' | 'createdAt' | 'lastRunAt' | 'nextRunAt'>) => automations.create(input),
  'automations.update': (id: string, patch: Partial<Automation>) => automations.update(id, patch),
  'automations.delete': (id: string) => automations.delete(id),
  'automations.run': (id: string) => automations.runNow(id, 'manual'),
  'automations.runs': (id?: string) => automations.runs(id),
  'automations.retry': (runId: string) => automations.retry(runId),

  // ---------------------------------------------------------------- games
  'games.list': () => games.list(),
  'games.create': (input: Partial<Game> & { name: string }) => games.create(input),
  'games.update': (id: string, patch: Partial<Game>) => games.update(id, patch),
  'games.delete': (id: string) => games.delete(id),
  'games.launch': (id: string) => {
    audit.log('user', 'launch game', id, 'user-action')
    return games.launch(id)
  },
  'games.detect': () => detectInstalledGames(),
  'games.import': (list: DetectedGame[]) => list.map((g) => games.create({ ...g, category: g.source === 'steam' ? 'Steam' : g.source === 'epic' ? 'Epic Games' : 'Uncategorized' })),
  'games.sessions': (gameId?: string) => games.sessions(gameId),
  'games.logSession': (gameId: string, minutes: number, notesText?: string, startedAt?: number) => games.logSession(gameId, minutes, notesText, startedAt),
  'games.deleteSession': (id: string) => games.deleteSession(id),
  'games.stats': () => games.stats(),

  // ---------------------------------------------------------------- memory
  'memory.list': () => memory.list(),
  'memory.create': (input: Pick<Memory, 'content' | 'category'> & { projectId?: string | null }) => memory.create({ ...input, source: 'user' }),
  'memory.update': (id: string, patch: Partial<Memory>) => memory.update(id, patch),
  'memory.delete': (id: string) => memory.delete(id),
  'memory.clear': (scope?: 'global' | 'project') => memory.clear(scope),

  // ---------------------------------------------------------------- integrations
  'integrations.list': () => integ.listIntegrations(),
  'integrations.connectGithub': (token: string) => integ.connectGitHub(str.min(10).parse(token.trim())),
  'integrations.githubRepos': () => integ.github<{ full_name: string; html_url: string; private: boolean; updated_at: string }[]>('/user/repos?sort=updated&per_page=20'),
  'integrations.connectWebhook': (id: 'discord' | 'slack', url: string, label: string) => integ.connectWebhook(id, url, label),
  'integrations.testWebhook': (id: 'discord' | 'slack') => integ.postWebhook(id, '👋 Nova is connected to this channel.'),
  'integrations.connectGoogle': (clientId: string, secret: string) => integ.connectGoogleCalendar(str.min(5).parse(clientId.trim()), str.min(5).parse(secret.trim())),
  'integrations.googleEvents': () =>
    integ.gcal<{ items: { id: string; summary?: string; start: { dateTime?: string; date?: string } }[] }>(
      `/calendars/primary/events?${new URLSearchParams({ timeMin: new Date().toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '10' })}`
    ),
  'integrations.disconnect': async (id: 'github' | 'google_calendar' | 'discord' | 'slack' | 'browser' | 'mcp') => {
    if (id === 'browser') await closeBrowser()
    if (id === 'mcp') await mcp.disconnectAll()
    integ.disconnect(id)
  },
  'integrations.enableBrowser': () => {
    const exe = detectBrowser()
    if (!exe) {
      integ.setIntegration('browser', { enabled: false, status: 'error', error: 'Microsoft Edge or Google Chrome was not found' })
      throw new Error('Microsoft Edge or Google Chrome was not found')
    }
    integ.setIntegration('browser', { enabled: true, status: 'connected', error: null, config: { executable: exe } })
  },
  'mcp.list': () => mcp.listServers(),
  'mcp.upsert': (cfg: { id?: string; name: string; command: string; args: string[]; env: Record<string, string>; enabled: boolean }) => mcp.upsertServer(cfg),
  'mcp.remove': (id: string) => mcp.removeServer(id),

  // ---------------------------------------------------------------- activity
  'activity.summary': (filter: ActivityFilter) => activitySummary(filter),

  // ---------------------------------------------------------------- app & dialogs
  'app.info': () => ({ version: app.getVersion(), userData: platform.userDataDir, platform: process.platform, electron: process.versions.electron }),
  'app.backup': () => backupDatabase(),
  'app.openUserData': () => shell.openPath(platform.userDataDir),
  'dialog.openFolder': async (title?: string) => {
    const win = BrowserWindow.getFocusedWindow()
    const res = win ? await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] }) : await dialog.showOpenDialog({ title, properties: ['openDirectory', 'createDirectory'] })
    return res.canceled ? null : res.filePaths[0]
  },
  'dialog.openFile': async (title?: string, extensions?: string[]) => {
    const win = BrowserWindow.getFocusedWindow()
    const opts: Electron.OpenDialogOptions = { title, properties: ['openFile'], filters: extensions ? [{ name: 'Files', extensions }] : undefined }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : res.filePaths[0]
  },
  'path.join': (...parts: string[]) => path.join(...parts),
  'path.dirname': (p: string) => path.dirname(p)
}

export type Handlers = typeof handlers
export type Method = keyof Handlers

let registerShortcutHook: ((accel: string) => void) | null = null
export function setShortcutHook(fn: (accel: string) => void): void {
  registerShortcutHook = fn
}

/** Single restricted IPC entry point: only methods in `handlers` can be invoked. */
export function registerIpc(): void {
  ipcMain.handle('nova:invoke', async (event, method: unknown, args: unknown) => {
    // Only accept calls from our own renderer
    const url = event.senderFrame?.url ?? ''
    if (!url.startsWith('file://') && !url.startsWith('http://localhost') && !url.startsWith('http://127.0.0.1')) throw new Error('Untrusted sender')
    if (typeof method !== 'string' || !Object.prototype.hasOwnProperty.call(handlers, method)) throw new Error(`Unknown method ${String(method)}`)
    if (!Array.isArray(args)) throw new Error('Invalid arguments')
    const fn = handlers[method as Method] as (...a: unknown[]) => unknown
    try {
      return { ok: true, value: await fn(...args) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}
