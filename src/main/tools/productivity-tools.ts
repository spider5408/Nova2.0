import fs from 'fs'
import { z } from 'zod'
import { registry } from './registry'
import { resolveAgentPath } from './fs-tools'
import { runShell } from './shell-tools'
import { notes } from '../services/notes'
import { reminders, parseNaturalDate } from '../services/reminders'
import { memory } from '../services/memory'
import { games } from '../services/games'
import { automations } from '../services/automations'
import { tasks } from '../services/store'
import { platform } from '../platform'
import { isPathAllowed, requirePermission } from '../services/permissions'
import type { AutomationAction, AutomationCondition, AutomationTrigger } from '@shared/types'

const fmtDate = (t: number | null): string => (t ? new Date(t).toLocaleString() : 'no due date')

// ---------------------------------------------------------------- progress
registry.register({
  name: 'update_progress',
  group: 'progress',
  description:
    'Publish your task plan / progress checklist to the user. Call at the start of multi-step work and whenever a step changes status. Send the full list each time.',
  schema: z.object({
    tasks: z.array(z.object({ title: z.string(), status: z.enum(['pending', 'in_progress', 'completed', 'failed']) })).max(30)
  }),
  async run({ tasks: items }, ctx) {
    tasks.replace(ctx.thread.id, items)
    const done = items.filter((t) => t.status === 'completed').length
    return `Progress updated (${done}/${items.length} complete).`
  }
})

// ---------------------------------------------------------------- notes
registry.register({
  name: 'notes_search',
  group: 'notes',
  untrusted: true,
  description: 'Search the user\'s notes (title, content, tags, folder). Empty query lists recent notes. Returns ids for use with other note tools.',
  schema: z.object({ query: z.string(), include_content: z.boolean().optional(), limit: z.number().int().max(50).optional() }),
  async run({ query, include_content, limit = 15 }) {
    const found = notes.search(query).slice(0, limit)
    if (!found.length) return 'No notes found.'
    return found
      .map((n) => `id=${n.id} | ${n.title} | folder=${n.folder || '/'} | tags=${n.tags.join(',')} | updated ${new Date(n.updatedAt).toLocaleString()}${include_content ? `\n${n.content}\n---` : ''}`)
      .join('\n')
  }
})

registry.register({
  name: 'note_read',
  group: 'notes',
  untrusted: true,
  description: 'Read a note by id.',
  schema: z.object({ id: z.string() }),
  async run({ id }) {
    const n = notes.get(id)
    if (!n) throw new Error('Note not found')
    return `# ${n.title}\nfolder: ${n.folder || '/'} · tags: ${n.tags.join(', ')}\n\n${n.content}`
  }
})

registry.register({
  name: 'note_create',
  group: 'notes',
  description: 'Create a markdown note (supports checklists "- [ ]" and code blocks).',
  schema: z.object({ title: z.string(), content: z.string(), folder: z.string().optional(), tags: z.array(z.string()).optional(), pinned: z.boolean().optional() }),
  async run(input) {
    const n = notes.create(input)
    return `Created note "${n.title}" (id=${n.id})`
  }
})

registry.register({
  name: 'note_update',
  group: 'notes',
  description: 'Update a note. Only provided fields change. Use to rewrite, re-tag, move to a folder, pin or favorite.',
  schema: z.object({
    id: z.string(),
    title: z.string().optional(),
    content: z.string().optional(),
    folder: z.string().optional(),
    tags: z.array(z.string()).optional(),
    pinned: z.boolean().optional(),
    favorite: z.boolean().optional()
  }),
  async run({ id, ...patch }) {
    const n = notes.update(id, patch)
    if (!n) throw new Error('Note not found')
    return `Updated note "${n.title}"`
  }
})

registry.register({
  name: 'note_delete',
  group: 'notes',
  description: 'Delete a note (requires user confirmation).',
  schema: z.object({ id: z.string() }),
  async run({ id }, ctx) {
    const n = notes.get(id)
    if (!n) throw new Error('Note not found')
    await requirePermission({ threadId: ctx.thread.id, actor: ctx.actor, category: 'delete', title: 'Delete note', detail: n.content.slice(0, 400), target: `Note: ${n.title}`, signal: ctx.signal })
    notes.delete(id)
    return `Deleted note "${n.title}"`
  }
})

// ---------------------------------------------------------------- reminders
const recurrenceSchema = z
  .object({ freq: z.enum(['none', 'daily', 'weekdays', 'weekly', 'monthly', 'interval']), every: z.number().int().min(1).optional() })
  .optional()

registry.register({
  name: 'reminder_create',
  group: 'reminders',
  description:
    'Create a reminder / task. Provide due_at as a local ISO-8601 datetime (e.g. 2026-12-10T18:00:00) computed from the current date/time in your context, or natural language in due_text.',
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    due_at: z.string().optional(),
    due_text: z.string().optional().describe('Natural-language fallback such as "tomorrow at 6pm"'),
    priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
    recurrence: recurrenceSchema,
    category: z.string().optional().describe('e.g. general, school, work, gaming'),
    game_name: z.string().optional()
  }),
  async run(input) {
    let dueAt: number | null = null
    if (input.due_at) {
      const d = new Date(input.due_at)
      if (isNaN(d.getTime())) throw new Error('Invalid due_at')
      dueAt = d.getTime()
    } else if (input.due_text) dueAt = parseNaturalDate(input.due_text).dueAt
    const game = input.game_name ? games.findByName(input.game_name) : null
    const r = reminders.create({
      title: input.title,
      description: input.description,
      dueAt,
      priority: input.priority,
      recurrence: input.recurrence ?? { freq: 'none' },
      category: input.category ?? (game ? 'gaming' : 'general'),
      gameId: game?.id ?? null
    })
    return `Created reminder "${r.title}" due ${fmtDate(r.dueAt)}${r.recurrence.freq !== 'none' ? ` (repeats ${r.recurrence.freq})` : ''} (id=${r.id})`
  }
})

registry.register({
  name: 'reminder_list',
  group: 'reminders',
  description: 'List reminders. filter: all | open | overdue | upcoming | completed',
  schema: z.object({ filter: z.enum(['all', 'open', 'overdue', 'upcoming', 'completed']).optional() }),
  async run({ filter = 'open' }) {
    let list = reminders.list()
    if (filter === 'open') list = list.filter((r) => !r.completed)
    if (filter === 'completed') list = list.filter((r) => r.completed)
    if (filter === 'overdue') list = reminders.overdue()
    if (filter === 'upcoming') list = reminders.upcoming()
    if (!list.length) return 'No reminders.'
    return list.map((r) => `id=${r.id} | ${r.completed ? '✓' : '○'} ${r.title} | ${fmtDate(r.dueAt)} | ${r.priority} | ${r.category}${r.recurrence.freq !== 'none' ? ` | repeats ${r.recurrence.freq}` : ''}`).join('\n')
  }
})

registry.register({
  name: 'reminder_update',
  group: 'reminders',
  description: 'Update, complete or delete a reminder.',
  schema: z.object({
    id: z.string(),
    action: z.enum(['update', 'complete', 'reopen', 'delete']),
    title: z.string().optional(),
    description: z.string().optional(),
    due_at: z.string().optional(),
    priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
    recurrence: recurrenceSchema
  }),
  async run({ id, action, due_at, ...patch }, ctx) {
    const r = reminders.get(id)
    if (!r) throw new Error('Reminder not found')
    if (action === 'complete') return `Completed "${reminders.complete(id)?.title}"`
    if (action === 'reopen') return `Reopened "${reminders.complete(id, false)?.title}"`
    if (action === 'delete') {
      await requirePermission({ threadId: ctx.thread.id, actor: ctx.actor, category: 'delete', title: 'Delete reminder', detail: r.description, target: `Reminder: ${r.title}`, signal: ctx.signal })
      reminders.delete(id)
      return `Deleted "${r.title}"`
    }
    const upd = reminders.update(id, { ...patch, ...(due_at ? { dueAt: new Date(due_at).getTime() } : {}) })
    return `Updated "${upd?.title}" — due ${fmtDate(upd?.dueAt ?? null)}`
  }
})

// ---------------------------------------------------------------- memory
registry.register({
  name: 'memory_save',
  group: 'memory',
  description:
    'Remember a durable fact for future conversations: user preferences, important instructions, project facts, frequently used workflows. Do not store secrets. Set project_scoped=true to keep it with the current project only.',
  schema: z.object({
    content: z.string().min(3),
    category: z.enum(['preference', 'project', 'instruction', 'workflow', 'fact']),
    project_scoped: z.boolean().optional()
  }),
  async run({ content, category, project_scoped }, ctx) {
    if (/sk-ant-|password\s*[:=]|api[_ -]?key\s*[:=]/i.test(content)) throw new Error('Refusing to store something that looks like a secret.')
    const m = memory.create({ content, category, projectId: project_scoped ? ctx.thread.projectId : null, source: ctx.actor })
    return `Saved to ${m.scope} memory (id=${m.id}).`
  }
})

registry.register({
  name: 'memory_search',
  group: 'memory',
  description: 'Search Nova memory for relevant stored facts.',
  schema: z.object({ query: z.string() }),
  async run({ query }, ctx) {
    const found = memory.search(query, ctx.thread.projectId, 15)
    return found.length ? found.map((m) => `id=${m.id} [${m.category}/${m.scope}] ${m.content}`).join('\n') : 'Nothing relevant remembered.'
  }
})

registry.register({
  name: 'memory_forget',
  group: 'memory',
  description: 'Delete a memory by id when the user asks you to forget something or it is outdated.',
  schema: z.object({ id: z.string() }),
  async run({ id }) {
    memory.delete(id)
    return 'Forgotten.'
  }
})

// ---------------------------------------------------------------- games
registry.register({
  name: 'games_list',
  group: 'games',
  description: 'List games in the user\'s Nova game library with playtime and notes.',
  schema: z.object({ category: z.string().optional() }),
  async run({ category }) {
    const list = games.list().filter((g) => !category || g.category.toLowerCase() === category.toLowerCase())
    if (!list.length) return 'The game library is empty. The user can add games on the Games page (or run detection).'
    return list.map((g) => `id=${g.id} | ${g.name} | ${g.category} | ${Math.round(g.totalMinutes / 6) / 10}h played | last played ${fmtDate(g.lastPlayedAt)}${g.notes ? ` | notes: ${g.notes.slice(0, 200)}` : ''}`).join('\n')
  }
})

registry.register({
  name: 'launch_game',
  group: 'games',
  description: 'Launch a game from the user\'s library by name or id (e.g. "Minecraft").',
  schema: z.object({ name_or_id: z.string() }),
  async run({ name_or_id }, ctx) {
    const g = games.get(name_or_id) ?? games.findByName(name_or_id)
    if (!g) throw new Error(`"${name_or_id}" is not in the game library. Ask the user to add it on the Games page (with its executable or launcher), then try again.`)
    await requirePermission({ threadId: ctx.thread.id, actor: ctx.actor, category: 'launch', title: 'Launch game', detail: g.exePath ?? g.launchUri ?? '', target: g.name, signal: ctx.signal })
    return games.launch(g.id)
  }
})

registry.register({
  name: 'game_update',
  group: 'games',
  description: 'Append to a game\'s notes, change its category, or log a play session (minutes).',
  schema: z.object({
    name_or_id: z.string(),
    append_notes: z.string().optional(),
    category: z.string().optional(),
    log_session_minutes: z.number().int().min(1).optional(),
    session_notes: z.string().optional()
  }),
  async run({ name_or_id, append_notes, category, log_session_minutes, session_notes }) {
    const g = games.get(name_or_id) ?? games.findByName(name_or_id)
    if (!g) throw new Error('Game not found in library')
    if (append_notes || category) games.update(g.id, { notes: append_notes ? `${g.notes}${g.notes ? '\n' : ''}${append_notes}` : g.notes, category: category ?? g.category })
    if (log_session_minutes) games.logSession(g.id, log_session_minutes, session_notes ?? '')
    return `Updated ${g.name}.`
  }
})

// ---------------------------------------------------------------- system
const KNOWN_APPS: Record<string, string> = {
  notepad: 'notepad.exe',
  calculator: 'calc.exe',
  calc: 'calc.exe',
  paint: 'mspaint.exe',
  explorer: 'explorer.exe',
  'file explorer': 'explorer.exe',
  terminal: 'wt.exe',
  'windows terminal': 'wt.exe',
  powershell: 'powershell.exe',
  cmd: 'cmd.exe',
  'task manager': 'taskmgr.exe',
  'vs code': 'code',
  vscode: 'code',
  'visual studio code': 'code',
  chrome: 'chrome',
  'google chrome': 'chrome',
  edge: 'msedge',
  'microsoft edge': 'msedge',
  firefox: 'firefox',
  spotify: 'spotify',
  discord: 'discord',
  steam: 'steam://open/main',
  settings: 'ms-settings:'
}

registry.register({
  name: 'open_application',
  group: 'system',
  description: 'Open an application by common name (e.g. "notepad", "vs code", "spotify"), game name from the library, or full path to an .exe.',
  schema: z.object({ name: z.string() }),
  async run({ name }, ctx) {
    const game = games.findByName(name)
    if (game && name.length > 2) {
      await requirePermission({ threadId: ctx.thread.id, actor: ctx.actor, category: 'launch', title: 'Launch game', detail: game.exePath ?? game.launchUri ?? '', target: game.name, signal: ctx.signal })
      return games.launch(game.id)
    }
    const key = name.toLowerCase().trim()
    const target = KNOWN_APPS[key] ?? name
    await requirePermission({ threadId: ctx.thread.id, actor: ctx.actor, category: 'execute', title: 'Open application', detail: `Start "${target}"`, target, signal: ctx.signal })
    if (/^[a-z-]+:/.test(target) && !/^[a-z]:\\/i.test(target)) {
      await platform.openExternal(target)
      return `Opened ${name}`
    }
    if (fs.existsSync(target)) {
      const err = await platform.openPath(target)
      if (err) throw new Error(err)
      return `Opened ${target}`
    }
    const safe = target.replace(/'/g, "''")
    const r = await runShell(`Start-Process -FilePath '${safe}'`, { cwd: process.env.USERPROFILE ?? ctx.cwd, timeoutMs: 20_000 })
    if (r.code !== 0) throw new Error(`Could not open "${name}": ${r.stderr.trim().split('\n')[0]}`)
    return `Opened ${name}`
  }
})

registry.register({
  name: 'open_folder',
  group: 'system',
  description: 'Open a folder (or file with its default app) in Windows Explorer.',
  schema: z.object({ path: z.string() }),
  async run({ path: p }, ctx) {
    const abs = resolveAgentPath(p, ctx)
    if (!fs.existsSync(abs)) throw new Error(`Not found: ${abs}`)
    if (!isPathAllowed(abs, ctx.cwd) || fs.statSync(abs).isFile()) {
      await requirePermission({ threadId: ctx.thread.id, actor: ctx.actor, category: 'execute', title: 'Open with default app', detail: abs, target: abs, signal: ctx.signal })
    }
    const err = await platform.openPath(abs)
    if (err) throw new Error(err)
    return `Opened ${abs}`
  }
})

registry.register({
  name: 'open_url',
  group: 'system',
  description: 'Open a web URL in the user\'s default browser.',
  schema: z.object({ url: z.string().url() }),
  async run({ url }, ctx) {
    if (!/^https?:\/\//i.test(url)) throw new Error('Only http(s) URLs can be opened')
    await requirePermission({ threadId: ctx.thread.id, actor: ctx.actor, category: 'network', title: 'Open URL in browser', detail: url, target: url, signal: ctx.signal })
    await platform.openExternal(url)
    return `Opened ${url}`
  }
})

registry.register({
  name: 'take_screenshot',
  group: 'system',
  description: 'Capture the primary screen (requires user permission) and return it as an image you can see.',
  schema: z.object({ reason: z.string() }),
  async run({ reason }, ctx) {
    await requirePermission({ threadId: ctx.thread.id, actor: ctx.actor, category: 'screen', title: 'Take screenshot', detail: reason, target: 'Primary display', signal: ctx.signal })
    const shot = await platform.captureScreen()
    if (!shot) throw new Error('Screen capture is not available')
    return { content: [{ type: 'text', text: `Screenshot ${shot.width}x${shot.height}` }, { type: 'image', mediaType: 'image/png', data: shot.pngBase64 }] }
  }
})

// ---------------------------------------------------------------- automations
registry.register({
  name: 'automation_list',
  group: 'automations',
  description: 'List automations with their schedules and last run status.',
  schema: z.object({}),
  async run() {
    const list = automations.list()
    if (!list.length) return 'No automations.'
    return list.map((a) => `id=${a.id} | ${a.enabled ? 'on' : 'off'} | ${a.name} | trigger=${JSON.stringify(a.trigger)} | next=${fmtDate(a.nextRunAt)}`).join('\n')
  }
})

const triggerSchema = z.object({
  type: z.enum(['manual', 'interval', 'daily', 'weekly', 'cron', 'startup']),
  minutes: z.number().int().min(1).optional(),
  time: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
  days: z.array(z.number().int().min(0).max(6)).optional(),
  cron: z.string().optional()
})
const conditionSchema = z.object({ type: z.enum(['weekdays_only', 'has_overdue_reminders', 'path_exists', 'time_between']), path: z.string().optional(), start: z.string().optional(), end: z.string().optional() })
const actionSchema = z.object({
  type: z.enum(['agent_prompt', 'notify', 'create_note', 'daily_summary', 'organize_folder', 'run_command', 'project_check']),
  prompt: z.string().optional(),
  title: z.string().optional(),
  body: z.string().optional(),
  folder: z.string().optional(),
  command: z.string().optional(),
  cwd: z.string().optional(),
  projectId: z.string().optional()
})

registry.register({
  name: 'automation_create',
  group: 'automations',
  description:
    'Create a scheduled automation (requires user approval). Trigger types: interval(minutes), daily(time HH:MM), weekly(days 0-6 + time), cron(expression), startup, manual. Actions: agent_prompt(prompt), notify(title, body), create_note(title, body), daily_summary, organize_folder(folder), run_command(command, cwd), project_check(projectId, command).',
  schema: z.object({ name: z.string(), description: z.string().optional(), trigger: triggerSchema, conditions: z.array(conditionSchema).optional(), actions: z.array(actionSchema).min(1) }),
  async run(input, ctx) {
    await requirePermission({
      threadId: ctx.thread.id,
      actor: ctx.actor,
      category: 'standing_config',
      title: 'Create automation',
      detail: `Trigger: ${JSON.stringify(input.trigger)}\nActions:\n${input.actions.map((a) => `• ${a.type} ${a.prompt ?? a.command ?? a.title ?? a.folder ?? ''}`).join('\n')}`,
      target: input.name,
      signal: ctx.signal
    })
    const a = automations.create({
      name: input.name,
      description: input.description ?? '',
      trigger: input.trigger as AutomationTrigger,
      conditions: (input.conditions ?? []) as AutomationCondition[],
      actions: input.actions as AutomationAction[]
    })
    return `Created automation "${a.name}" — next run ${fmtDate(a.nextRunAt)}`
  }
})

registry.register({
  name: 'automation_run',
  group: 'automations',
  description: 'Run an automation now by id.',
  schema: z.object({ id: z.string() }),
  async run({ id }) {
    const run = await automations.runNow(id, 'agent')
    return `Run ${run.status}: ${run.log.slice(-1500)}${run.error ? `\nError: ${run.error}` : ''}`
  }
})
