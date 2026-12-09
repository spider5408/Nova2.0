import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowUp, Bell, Bot, FolderGit2, NotebookPen, Sparkles, Workflow, Activity as ActivityIcon, Network, Plus } from 'lucide-react'
import { call, fmt, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { Badge, Button, Card, StatusBadge, Textarea, cx } from '../components/ui'
import type { Automation, Note, Project, Reminder, Thread, AuditEntry } from '@shared/types'

const SUGGESTIONS = [
  'Create a Python application that tracks my computer\'s performance',
  'Remind me to finish my science project tomorrow at 6 PM',
  'Research the latest Rust web frameworks and summarize them in a note',
  'Organize my notes into folders'
]

export function Home(): React.JSX.Element {
  const { navigate, settings } = useApp()
  const act = useAction()
  const [input, setInput] = useState('')
  const [mode, setMode] = useState<'chat' | 'swarm'>('chat')
  const [threads, setThreads] = useState<Thread[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [notes, setNotes] = useState<Note[]>([])
  const [autos, setAutos] = useState<Automation[]>([])
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [quick, setQuick] = useState('')

  const load = (): void => {
    void call('threads.list', { archived: false }).then(setThreads)
    void call('projects.list').then(setProjects)
    void call('reminders.list').then(setReminders)
    void call('notes.list').then(setNotes)
    void call('automations.list').then(setAutos)
    void call('activity.summary', { from: Date.now() - 7 * 86_400_000 }).then((s) => setAudit(s.audit.slice(0, 8)))
  }
  useEffect(load, [])
  useUiEvent((e) => {
    if (e.type === 'thread.updated' || e.type === 'data.changed') load()
  })

  const submit = async (): Promise<void> => {
    const text = input.trim()
    if (!text) return
    setInput('')
    if (mode === 'swarm') {
      const t = await act(() => call('swarm.start', { goal: text }))
      if (t) navigate('swarms', t.id)
      return
    }
    const t = await act(() => call('threads.create', { name: text.slice(0, 60), kind: 'chat', role: 'nova' }))
    if (!t) return
    await act(() => call('threads.send', t.id, text))
    navigate('chat', t.id)
  }

  const h = new Date().getHours()
  const greeting = h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  const active = threads.filter((t) => t.kind !== 'chat' && t.kind !== 'agent' && t.kind !== 'automation').slice(0, 5)
  const upcoming = reminders.filter((r) => !r.completed).slice(0, 6)
  const overdue = upcoming.filter((r) => r.dueAt && r.dueAt < Date.now()).length

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-6xl mx-auto px-8 py-10">
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <div className="text-sm text-muted">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
          <h1 className="text-3xl font-semibold tracking-tight mt-1">
            {greeting}. <span className="text-muted">What should we get done?</span>
          </h1>
        </motion.div>

        <div className="mt-6 rounded-2xl border border-line bg-panel shadow-xl focus-within:border-accent/60 transition">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void submit()
              }
            }}
            rows={3}
            autoFocus
            placeholder={mode === 'swarm' ? 'Describe a complex goal — Nova Captain will plan it and delegate to specialist agents…' : 'Ask Nova to build, fix, research, remind, organize or open something…'}
            className="border-0 bg-transparent focus:ring-0 px-5 pt-4 text-base"
          />
          <div className="flex items-center gap-2 px-4 pb-3">
            <div className="inline-flex rounded-lg border border-line bg-panel-2 p-0.5">
              {(['chat', 'swarm'] as const).map((m) => (
                <button key={m} onClick={() => setMode(m)} className={cx('px-3 h-7 rounded-md text-xs font-medium flex items-center gap-1.5', mode === m ? 'bg-panel text-fg' : 'text-muted')}>
                  {m === 'chat' ? <Sparkles className="size-3.5" /> : <Network className="size-3.5" />}
                  {m === 'chat' ? 'Nova' : 'Agent swarm'}
                </button>
              ))}
            </div>
            <span className="text-xs text-muted">{settings?.defaultModel}</span>
            <div className="flex-1" />
            <Button variant="primary" size="icon" onClick={() => void submit()} disabled={!input.trim()}>
              <ArrowUp className="size-4" />
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          {SUGGESTIONS.map((s) => (
            <button key={s} onClick={() => setInput(s)} className="text-xs rounded-full border border-line px-3 py-1.5 text-muted hover:text-fg hover:border-accent/50 transition">
              {s}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-4 mt-8">
          <Card className="col-span-2">
            <SectionTitle icon={<Bot className="size-4" />} title="Active agent threads" action={() => navigate('threads', 'new')} />
            {active.length === 0 ? (
              <div className="text-sm text-muted py-6 text-center">No agent threads yet.</div>
            ) : (
              <div className="divide-y divide-line">
                {active.map((t) => (
                  <button key={t.id} onClick={() => navigate(t.kind === 'swarm' ? 'swarms' : 'threads', t.id)} className="w-full flex items-center gap-3 py-2.5 text-left hover:bg-panel-2/50 rounded-lg px-2 -mx-2">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm truncate">{t.name}</div>
                      <div className="text-xs text-muted truncate">{t.statusDetail || t.description || fmt.rel(t.updatedAt)}</div>
                    </div>
                    {t.kind === 'swarm' && <Badge color="#f5a524">swarm</Badge>}
                    <StatusBadge status={t.status} />
                  </button>
                ))}
              </div>
            )}
          </Card>
          <Card>
            <SectionTitle icon={<Bell className="size-4" />} title="Upcoming reminders" action={() => navigate('reminders', 'new')} />
            {overdue > 0 && <div className="text-xs text-red-400 mb-2">{overdue} overdue</div>}
            {upcoming.length === 0 ? (
              <div className="text-sm text-muted py-6 text-center">Nothing scheduled.</div>
            ) : (
              <div className="space-y-2">
                {upcoming.map((r) => (
                  <div key={r.id} className="flex items-center gap-2 text-sm">
                    <button
                      onClick={() => void act(() => call('reminders.complete', r.id, true))}
                      className="size-4 rounded-full border border-line hover:border-accent shrink-0"
                      title="Mark done"
                    />
                    <span className="flex-1 truncate">{r.title}</span>
                    <span className={cx('text-xs', r.dueAt && r.dueAt < Date.now() ? 'text-red-400' : 'text-muted')}>{fmt.dateTime(r.dueAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card>
            <SectionTitle icon={<FolderGit2 className="size-4" />} title="Recent projects" action={() => navigate('projects', 'open')} />
            {projects.length === 0 ? (
              <div className="text-sm text-muted py-6 text-center">No projects yet.</div>
            ) : (
              projects.slice(0, 5).map((p) => (
                <button key={p.id} onClick={() => navigate('code', p.id)} className="w-full text-left py-1.5">
                  <div className="text-sm truncate">{p.name}</div>
                  <div className="text-xs text-muted truncate">{p.path}</div>
                </button>
              ))
            )}
          </Card>
          <Card>
            <SectionTitle icon={<NotebookPen className="size-4" />} title="Quick note" />
            <Textarea value={quick} onChange={(e) => setQuick(e.target.value)} rows={3} placeholder="Jot something down…" />
            <div className="flex justify-between items-center mt-2">
              <span className="text-xs text-muted">{notes.length} notes</span>
              <Button
                size="sm"
                variant="primary"
                disabled={!quick.trim()}
                onClick={async () => {
                  await act(() => call('notes.create', { title: quick.split('\n')[0].slice(0, 60), content: quick, folder: 'Quick notes' }), 'Note saved')
                  setQuick('')
                }}
              >
                Save
              </Button>
            </div>
            <div className="mt-3 space-y-1">
              {notes.slice(0, 3).map((n) => (
                <button key={n.id} onClick={() => navigate('notes', n.id)} className="block w-full text-left text-xs text-muted hover:text-fg truncate">
                  {n.pinned ? '📌 ' : ''}
                  {n.title}
                </button>
              ))}
            </div>
          </Card>
          <Card>
            <SectionTitle icon={<Workflow className="size-4" />} title="Automations" action={() => navigate('automations', 'new')} />
            {autos.length === 0 ? (
              <div className="text-sm text-muted py-6 text-center">No automations.</div>
            ) : (
              autos.slice(0, 5).map((a) => (
                <div key={a.id} className="flex items-center gap-2 py-1.5 text-sm">
                  <span className={cx('size-2 rounded-full', a.enabled ? 'bg-emerald-400' : 'bg-line')} />
                  <span className="flex-1 truncate">{a.name}</span>
                  <span className="text-xs text-muted">{a.nextRunAt ? fmt.rel(a.nextRunAt) : a.trigger.type}</span>
                </div>
              ))
            )}
          </Card>
          <Card className="col-span-3">
            <SectionTitle icon={<ActivityIcon className="size-4" />} title="Recent activity" action={() => navigate('activity')} actionLabel="View all" />
            {audit.length === 0 ? (
              <div className="text-sm text-muted py-4 text-center">Agent actions and approvals will show up here.</div>
            ) : (
              <div className="grid grid-cols-2 gap-x-6">
                {audit.map((a) => (
                  <div key={a.id} className="flex items-center gap-2 py-1.5 text-xs min-w-0">
                    <span className="text-muted w-16 shrink-0">{fmt.time(a.ts)}</span>
                    <span className="truncate flex-1">
                      <b className="font-medium">{a.actor}</b> · {a.action} <span className="text-muted">{a.detail.split('\n')[0].slice(0, 60)}</span>
                    </span>
                    <Badge color={a.decision.includes('den') ? '#ef4444' : '#8b8b9c'}>{a.decision}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}

function SectionTitle({ icon, title, action, actionLabel }: { icon: React.ReactNode; title: string; action?: () => void; actionLabel?: string }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 mb-3">
      <span className="text-accent">{icon}</span>
      <span className="text-sm font-medium flex-1">{title}</span>
      {action && (
        <button onClick={action} className="text-xs text-muted hover:text-fg flex items-center gap-1">
          {actionLabel ?? <Plus className="size-3.5" />}
        </button>
      )}
    </div>
  )
}
