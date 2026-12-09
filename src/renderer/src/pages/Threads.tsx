import { useEffect, useMemo, useState } from 'react'
import { Bot, MessageSquare, Network, Plus, Search, Archive } from 'lucide-react'
import { call, fmt, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { ThreadView } from '../components/ThreadView'
import { Badge, Button, Empty, Field, Input, Modal, Select, StatusBadge, Textarea, Toggle, cx } from '../components/ui'
import { EFFORTS } from '@shared/models'
import type { AgentRole, Effort, ModelInfo, Project, Thread, ThreadKind, SwarmAgentView } from '@shared/types'

const ROLES: { id: AgentRole; label: string }[] = [
  { id: 'nova', label: 'Nova (all tools)' },
  { id: 'developer', label: 'Developer Agent' },
  { id: 'research', label: 'Research Agent' },
  { id: 'testing', label: 'Testing Agent' },
  { id: 'documentation', label: 'Documentation Agent' },
  { id: 'planning', label: 'Planning Agent' },
  { id: 'productivity', label: 'Productivity Agent' },
  { id: 'games', label: 'Game Assistant' }
]

function ThreadList({ kinds, selected, onSelect, onNew, title, icon }: { kinds: ThreadKind[]; selected?: string; onSelect: (id: string) => void; onNew: () => void; title: string; icon: React.ReactNode }): React.JSX.Element {
  const [list, setList] = useState<Thread[]>([])
  const [q, setQ] = useState('')
  const [archived, setArchived] = useState(false)
  const load = (): void => void call('threads.list', { kind: kinds, archived }).then(setList)
  useEffect(load, [archived, kinds.join()])
  useUiEvent((e) => {
    if (e.type === 'thread.updated' || e.type === 'thread.deleted') load()
  })
  const filtered = list.filter((t) => !q || `${t.name} ${t.description}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="w-[290px] border-r border-line bg-panel flex flex-col shrink-0">
      <div className="p-3 space-y-2 border-b border-line">
        <div className="flex items-center gap-2">
          <span className="text-accent">{icon}</span>
          <span className="font-medium text-sm flex-1">{title}</span>
          <Button size="icon" variant="ghost" title={archived ? 'Show active' : 'Show archived'} onClick={() => setArchived(!archived)}>
            <Archive className={cx('size-4', archived && 'text-accent')} />
          </Button>
          <Button size="icon" variant="primary" onClick={onNew} title="New">
            <Plus className="size-4" />
          </Button>
        </div>
        <div className="relative">
          <Search className="size-3.5 absolute left-2.5 top-2.5 text-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-8 pl-8 text-xs" />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {filtered.length === 0 && <div className="text-xs text-muted p-4 text-center">{archived ? 'No archived items' : 'Nothing here yet'}</div>}
        {filtered.map((t) => (
          <button key={t.id} onClick={() => onSelect(t.id)} className={cx('w-full text-left rounded-lg px-3 py-2', selected === t.id ? 'bg-accent-soft' : 'hover:bg-panel-2')}>
            <div className="flex items-center gap-2">
              <span className="text-sm truncate flex-1">{t.name}</span>
              {['planning', 'working', 'waiting_approval'].includes(t.status) && <span className="size-2 rounded-full bg-accent animate-pulse-dot" />}
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-[11px] text-muted flex-1 truncate">{fmt.rel(t.updatedAt)}</span>
              {t.kind !== 'chat' && <StatusBadge status={t.status} />}
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

export function NewThreadModal({ open, onClose, onCreated, swarm }: { open: boolean; onClose: () => void; onCreated: (t: Thread) => void; swarm?: boolean }): React.JSX.Element {
  const { settings } = useApp()
  const act = useAction()
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [role, setRole] = useState<AgentRole>('nova')
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState<Effort>('high')
  const [projectId, setProjectId] = useState('')
  const [folder, setFolder] = useState('')
  const [isolate, setIsolate] = useState(false)
  const [projects, setProjects] = useState<Project[]>([])
  const [models, setModels] = useState<ModelInfo[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setName('')
    setDesc('')
    setModel(settings?.defaultModel ?? '')
    setEffort(settings?.effort ?? 'high')
    void call('projects.list').then(setProjects)
    void call('models.list').then(setModels)
  }, [open, settings])
  const create = async (): Promise<void> => {
    setBusy(true)
    const goal = desc.trim()
    const t = swarm
      ? await act(() => call('swarm.start', { goal, name: name.trim() || undefined, projectId: projectId || null, model, effort, isolateWorktree: isolate }))
      : await act(async () => {
          const th = await call('threads.create', { name: name.trim() || goal.slice(0, 60) || 'New thread', description: goal, kind: 'thread', role, model, effort, projectId: projectId || null, folder: folder || null, isolateWorktree: isolate })
          if (goal) await call('threads.send', th.id, goal)
          return th
        })
    setBusy(false)
    if (t) {
      onCreated(t)
      onClose()
    }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={swarm ? 'New agent swarm' : 'New agent thread'}
      width={600}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void create()} loading={busy} disabled={swarm ? !desc.trim() : !(name.trim() || desc.trim())}>
            {swarm ? 'Launch Nova Captain' : desc.trim() ? 'Create & start' : 'Create'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={swarm ? 'e.g. Build habit tracker app' : 'e.g. Fix login bug'} autoFocus />
        </Field>
        <Field label={swarm ? 'Goal for Nova Captain' : 'Task / instructions'} hint={swarm ? 'Captain plans the work, delegates to specialists (research, developer, testing, docs, planning, productivity) and combines the results.' : 'Leave empty to create an idle thread.'}>
          <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={4} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          {!swarm && (
            <Field label="Agent">
              <Select value={role} onChange={(e) => setRole(e.target.value as AgentRole)} className="w-full">
                {ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Model">
            <Select value={model} onChange={(e) => setModel(e.target.value)} className="w-full">
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Effort">
            <Select value={effort} onChange={(e) => setEffort(e.target.value as Effort)} className="w-full">
              {EFFORTS.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </Select>
          </Field>
          <Field label="Project">
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-full">
              <option value="">— Default workspace —</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {!swarm && !projectId && (
          <Field label="Folder access (optional)" hint="The folder this thread works in. Defaults to the workspace.">
            <div className="flex gap-2">
              <Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={settings?.workspaceRoot} />
              <Button onClick={async () => setFolder((await call('dialog.openFolder', 'Thread folder')) ?? folder)}>Browse</Button>
            </div>
          </Field>
        )}
        {projectId && (
          <label className="flex items-center gap-3 text-sm">
            <Toggle checked={isolate} onChange={setIsolate} />
            Isolate in a new git worktree + branch (recommended for parallel agents)
          </label>
        )}
      </div>
    </Modal>
  )
}

export function ThreadsPage({ param }: { param?: string }): React.JSX.Element {
  const { navigate } = useApp()
  const [open, setOpen] = useState(param === 'new')
  useEffect(() => setOpen(param === 'new'), [param])
  const selected = param && param !== 'new' ? param : undefined
  return (
    <div className="flex h-full">
      <ThreadList kinds={['thread', 'agent', 'automation']} selected={selected} onSelect={(id) => navigate('threads', id)} onNew={() => setOpen(true)} title="Agent Threads" icon={<Bot className="size-4" />} />
      <div className="flex-1 min-w-0">
        {selected ? (
          <ThreadView threadId={selected} />
        ) : (
          <Empty icon={<Bot className="size-10" />} title="Agent threads" action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>New thread</Button>}>
            Each thread is an independent agent task with its own history, model, folder access, live progress, tool log and file changes. Threads persist across restarts.
          </Empty>
        )}
      </div>
      <NewThreadModal open={open} onClose={() => setOpen(false)} onCreated={(t) => navigate('threads', t.id)} />
    </div>
  )
}

export function ChatPage({ param }: { param?: string }): React.JSX.Element {
  const { navigate } = useApp()
  const act = useAction()
  const newChat = async (): Promise<void> => {
    const t = await act(() => call('threads.create', { name: 'New chat', kind: 'chat', role: 'nova' }))
    if (t) navigate('chat', t.id)
  }
  return (
    <div className="flex h-full">
      <ThreadList kinds={['chat']} selected={param} onSelect={(id) => navigate('chat', id)} onNew={() => void newChat()} title="AI Chat" icon={<MessageSquare className="size-4" />} />
      <div className="flex-1 min-w-0">
        {param ? (
          <ThreadView threadId={param} compact />
        ) : (
          <Empty icon={<MessageSquare className="size-10" />} title="Chat with Nova" action={<Button variant="primary" onClick={() => void newChat()}>Start a chat</Button>}>
            Nova can use every tool — files, code, commands, notes, reminders, games, web research — and remembers what matters between conversations.
          </Empty>
        )}
      </div>
    </div>
  )
}

const ROLE_COLORS: Record<string, string> = { research: '#06b6d4', developer: '#22c55e', testing: '#ef4444', documentation: '#a855f7', planning: '#3b82f6', productivity: '#ec4899' }

function OrchestrationPanel({ captainId }: { captainId: string }): React.JSX.Element {
  const { navigate } = useApp()
  const [agents, setAgents] = useState<SwarmAgentView[]>([])
  const load = (): void => void call('swarm.agents', captainId).then(setAgents)
  useEffect(load, [captainId])
  useUiEvent((e) => {
    if ((e.type === 'thread.updated' && e.thread.parentId === captainId) || (e.type === 'thread.tasks' && agents.some((a) => a.thread.id === e.threadId))) load()
  })
  const running = agents.filter((a) => ['planning', 'working', 'waiting_approval'].includes(a.thread.status)).length
  return (
    <div className="border-b border-line bg-panel/60 px-6 py-4 shrink-0">
      <div className="flex items-center gap-2 mb-3">
        <Network className="size-4 text-accent" />
        <span className="text-sm font-medium">Orchestration</span>
        <span className="text-xs text-muted">
          {agents.length} agents · {running} running
        </span>
      </div>
      {agents.length === 0 ? (
        <div className="text-xs text-muted">Nova Captain is planning. Specialist agents will appear here as work is delegated.</div>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-1">
          {agents.map((a) => {
            const done = a.tasks.filter((t) => t.status === 'completed').length
            const color = ROLE_COLORS[a.thread.role] ?? '#7c5cff'
            return (
              <div key={a.thread.id} className="w-64 shrink-0 rounded-xl border bg-panel p-3 space-y-2" style={{ borderColor: `${color}55` }}>
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full" style={{ background: color }} />
                  <span className="text-xs font-semibold" style={{ color }}>
                    {a.thread.name.split(':')[0]}
                  </span>
                  <div className="flex-1" />
                  <StatusBadge status={a.thread.status} />
                </div>
                <div className="text-sm line-clamp-2 min-h-[2.5em]">{a.assignment}</div>
                {a.tasks.length > 0 && (
                  <div className="h-1.5 rounded-full bg-line overflow-hidden">
                    <div className="h-full rounded-full transition-all" style={{ width: `${(done / a.tasks.length) * 100}%`, background: color }} />
                  </div>
                )}
                <div className="text-[11px] text-muted truncate">{a.thread.statusDetail || a.tasks.find((t) => t.status === 'in_progress')?.title || ' '}</div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => navigate('threads', a.thread.id, { newTab: true, title: a.thread.name })}>
                    Inspect
                  </Button>
                  {['planning', 'working', 'waiting_approval', 'idle'].includes(a.thread.status) && (
                    <Button size="sm" variant="ghost" onClick={() => void call('threads.interrupt', a.thread.id)}>
                      Stop
                    </Button>
                  )}
                  <Badge className="ml-auto" color="#8b8b9c">
                    {fmt.usd(a.thread.usage.costUsd)}
                  </Badge>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function SwarmsPage({ param }: { param?: string }): React.JSX.Element {
  const { navigate } = useApp()
  const [open, setOpen] = useState(param === 'new')
  useEffect(() => setOpen(param === 'new'), [param])
  const selected = param && param !== 'new' ? param : undefined
  const kinds = useMemo<ThreadKind[]>(() => ['swarm'], [])
  return (
    <div className="flex h-full">
      <ThreadList kinds={kinds} selected={selected} onSelect={(id) => navigate('swarms', id)} onNew={() => setOpen(true)} title="Agent Swarms" icon={<Network className="size-4" />} />
      <div className="flex-1 min-w-0 flex flex-col">
        {selected ? (
          <>
            <OrchestrationPanel captainId={selected} />
            <div className="flex-1 min-h-0">
              <ThreadView threadId={selected} />
            </div>
          </>
        ) : (
          <Empty icon={<Network className="size-10" />} title="Agent swarms" action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>New swarm</Button>}>
            Give Nova Captain a complex goal. It plans the work, delegates subtasks to specialist agents (research, developer, testing, documentation, planning, productivity) running in parallel with their own contexts, and combines their reports.
          </Empty>
        )}
      </div>
      <NewThreadModal swarm open={open} onClose={() => setOpen(false)} onCreated={(t) => navigate('swarms', t.id)} />
    </div>
  )
}
