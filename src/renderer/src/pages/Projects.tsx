import { useEffect, useState } from 'react'
import { Bot, Code2, FolderGit2, FolderOpen, GitBranch, Plus, Trash2, Network } from 'lucide-react'
import { call, fmt, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Textarea, Toggle } from '../components/ui'
import { NewThreadModal } from './Threads'
import type { GitStatus, Project, Thread } from '@shared/types'

export function ProjectsPage({ param }: { param?: string }): React.JSX.Element {
  const { navigate, settings, confirm } = useApp()
  const act = useAction()
  const [list, setList] = useState<Project[]>([])
  const [git, setGit] = useState<Record<string, GitStatus>>({})
  const [threads, setThreads] = useState<Thread[]>([])
  const [creating, setCreating] = useState(false)
  const [threadFor, setThreadFor] = useState<Project | null>(null)
  const [form, setForm] = useState({ name: '', parentDir: '', template: 'node-ts', initGit: true, description: '' })

  const load = async (): Promise<void> => {
    const ps = await call('projects.list')
    setList(ps)
    setThreads(await call('threads.list', { archived: false }))
    const entries = await Promise.all(ps.map(async (p) => [p.id, await call('git.status', p.path).catch(() => null)] as const))
    setGit(Object.fromEntries(entries.filter(([, g]) => g)) as Record<string, GitStatus>)
  }
  useEffect(() => void load(), [])
  useUiEvent((e) => {
    if (e.type === 'data.changed' && e.entity === 'projects') void load()
  })
  useEffect(() => {
    if (param === 'open') void openExisting()
    if (param === 'new') setCreating(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param])

  const openExisting = async (): Promise<void> => {
    const folder = await call('dialog.openFolder', 'Open project folder')
    if (!folder) return
    const p = await act(() => call('projects.open', folder), 'Project added')
    if (p) navigate('code', p.id)
  }

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        icon={<FolderGit2 className="size-5" />}
        title="Projects"
        subtitle="Local project folders Nova can read, edit, build and test"
        actions={
          <>
            <Button icon={<FolderOpen className="size-4" />} onClick={() => void openExisting()}>
              Open folder
            </Button>
            <Button
              variant="primary"
              icon={<Plus className="size-4" />}
              onClick={() => {
                setForm((f) => ({ ...f, parentDir: settings?.workspaceRoot ?? '' }))
                setCreating(true)
              }}
            >
              New project
            </Button>
          </>
        }
      />
      <div className="px-8 pb-10 grid grid-cols-2 xl:grid-cols-3 gap-4">
        {list.length === 0 && (
          <div className="col-span-full">
            <Empty icon={<FolderGit2 className="size-10" />} title="No projects yet">
              Open an existing folder or create a new project from a template.
            </Empty>
          </div>
        )}
        {list.map((p) => {
          const g = git[p.id]
          const pt = threads.filter((t) => t.projectId === p.id)
          return (
            <Card key={p.id} className="flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <div className="size-9 rounded-lg bg-accent-soft text-accent flex items-center justify-center">
                  <FolderGit2 className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate">{p.name}</div>
                  <div className="text-xs text-muted truncate" title={p.path}>
                    {p.path}
                  </div>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  title="Remove from Nova (files are kept)"
                  onClick={async () => {
                    if (await confirm({ title: 'Remove project?', message: `“${p.name}” will be removed from Nova. Files on disk are not touched.` })) await act(() => call('projects.remove', p.id))
                  }}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              {p.description && <div className="text-sm text-muted line-clamp-2">{p.description}</div>}
              <div className="flex items-center gap-3 text-xs text-muted">
                {g?.isRepo ? (
                  <span className="flex items-center gap-1">
                    <GitBranch className="size-3.5" /> {g.branch} · {g.files.length} changed
                  </span>
                ) : (
                  <span>No git</span>
                )}
                <span>{pt.length} threads</span>
                <span className="ml-auto">opened {fmt.rel(p.lastOpenedAt)}</span>
              </div>
              <div className="flex gap-2 mt-auto">
                <Button size="sm" variant="primary" icon={<Code2 className="size-3.5" />} onClick={() => navigate('code', p.id)}>
                  Open workspace
                </Button>
                <Button size="sm" icon={<Bot className="size-3.5" />} onClick={() => setThreadFor(p)}>
                  New thread
                </Button>
                <Button
                  size="sm"
                  icon={<Network className="size-3.5" />}
                  onClick={async () => {
                    const goal = window.prompt('Goal for Nova Captain on this project:')
                    if (!goal) return
                    const t = await act(() => call('swarm.start', { goal, projectId: p.id }))
                    if (t) navigate('swarms', t.id)
                  }}
                >
                  Swarm
                </Button>
              </div>
            </Card>
          )
        })}
      </div>

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="New project"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!form.name.trim() || !form.parentDir}
              onClick={async () => {
                const p = await act(() => call('projects.create', { ...form, template: form.template as 'node-ts' }), 'Project created')
                if (p) {
                  setCreating(false)
                  navigate('code', p.id)
                }
              }}
            >
              Create
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Name">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
          </Field>
          <Field label="Location">
            <div className="flex gap-2">
              <Input value={form.parentDir} onChange={(e) => setForm({ ...form, parentDir: e.target.value })} />
              <Button onClick={async () => setForm({ ...form, parentDir: (await call('dialog.openFolder', 'Parent folder')) ?? form.parentDir })}>Browse</Button>
            </div>
          </Field>
          <Field label="Template">
            <Select value={form.template} onChange={(e) => setForm({ ...form, template: e.target.value })} className="w-full">
              <option value="empty">Empty</option>
              <option value="node-ts">Node.js + TypeScript</option>
              <option value="python">Python</option>
              <option value="react-vite">React + Vite</option>
              <option value="html">HTML / CSS / JS</option>
            </Select>
          </Field>
          <Field label="Description">
            <Textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <label className="flex items-center gap-3 text-sm">
            <Toggle checked={form.initGit} onChange={(v) => setForm({ ...form, initGit: v })} /> Initialize a git repository
          </label>
        </div>
      </Modal>
      {threadFor && <ProjectThreadModal project={threadFor} onClose={() => setThreadFor(null)} />}
    </div>
  )
}

function ProjectThreadModal({ project, onClose }: { project: Project; onClose: () => void }): React.JSX.Element {
  const { navigate } = useApp()
  // Reuse the standard dialog; project is preselected through a light wrapper.
  useEffect(() => {
    void call('projects.touch', project.id)
  }, [project.id])
  return <NewThreadModalWithProject project={project} onClose={onClose} onCreated={(t) => navigate('threads', t.id)} />
}

function NewThreadModalWithProject({ project, onClose, onCreated }: { project: Project; onClose: () => void; onCreated: (t: Thread) => void }): React.JSX.Element {
  const act = useAction()
  const [goal, setGoal] = useState('')
  const [isolate, setIsolate] = useState(true)
  const [busy, setBusy] = useState(false)
  return (
    <Modal
      open
      onClose={onClose}
      title={`New thread in ${project.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!goal.trim()}
            onClick={async () => {
              setBusy(true)
              const t = await act(async () => {
                const th = await call('threads.create', { name: goal.slice(0, 60), description: goal, kind: 'thread', role: 'developer', projectId: project.id, isolateWorktree: isolate })
                await call('threads.send', th.id, goal)
                return th
              })
              setBusy(false)
              if (t) {
                onCreated(t)
                onClose()
              }
            }}
          >
            Start Developer Agent
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="What should the agent do?">
          <Textarea rows={4} value={goal} onChange={(e) => setGoal(e.target.value)} autoFocus placeholder="e.g. Find the bug that breaks login and fix it, then run the tests" />
        </Field>
        <label className="flex items-center gap-3 text-sm">
          <Toggle checked={isolate} onChange={setIsolate} /> Work in an isolated git worktree (if the project is a git repo)
        </label>
      </div>
    </Modal>
  )
}

export { NewThreadModal }
