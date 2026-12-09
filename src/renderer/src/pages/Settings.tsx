import { useEffect, useState } from 'react'
import { Brain, Cpu, Database, Keyboard, KeyRound, Palette, Plus, Shield, Trash2, Users, Bell, CheckCircle2, XCircle, FolderOpen } from 'lucide-react'
import { call, fmt, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { Badge, Button, Card, Field, Input, Select, Textarea, Toggle, cx } from '../components/ui'
import { EFFORTS, PERMISSION_LABELS, FALLBACK_CAPABLE, MODEL_PRICING } from '@shared/models'
import type { Memory, MemoryCategory, ModelInfo, PermissionCategory, PermissionPolicy, Project, Settings } from '@shared/types'

type Section = 'ai' | 'permissions' | 'agents' | 'appearance' | 'shortcuts' | 'notifications' | 'memory' | 'data'
const SECTIONS: { id: Section; label: string; icon: typeof Brain }[] = [
  { id: 'ai', label: 'AI Engine', icon: Cpu },
  { id: 'permissions', label: 'Permissions', icon: Shield },
  { id: 'agents', label: 'Agents', icon: Users },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'memory', label: 'Memory', icon: Brain },
  { id: 'data', label: 'Data & About', icon: Database }
]

function Row({ title, desc, children }: { title: string; desc?: React.ReactNode; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex items-center gap-6 py-3.5 border-b border-line/60 last:border-0">
      <div className="flex-1 min-w-0">
        <div className="text-sm">{title}</div>
        {desc && <div className="text-xs text-muted mt-0.5">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function SettingsPage({ param }: { param?: string }): React.JSX.Element {
  const { settings, updateSettings } = useApp()
  const [section, setSection] = useState<Section>((param as Section) ?? 'ai')
  if (!settings) return <div />
  const set = (patch: Partial<Settings>): void => void updateSettings(patch)
  return (
    <div className="flex h-full">
      <div className="w-56 border-r border-line bg-panel p-3 space-y-0.5 shrink-0">
        <div className="px-3 py-3 text-lg font-semibold">Settings</div>
        {SECTIONS.map((s) => (
          <button key={s.id} onClick={() => setSection(s.id)} className={cx('w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm', section === s.id ? 'bg-accent-soft text-fg' : 'text-muted hover:bg-panel-2 hover:text-fg')}>
            <s.icon className="size-4" /> {s.label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-3xl px-10 py-8">
          {section === 'ai' && <AiSection settings={settings} set={set} />}
          {section === 'permissions' && <PermissionsSection settings={settings} set={set} />}
          {section === 'agents' && (
            <Card>
              <Row title="Parallel agents" desc="How many swarm agents may run at the same time (resource limit).">
                <Input type="number" min={1} max={8} value={settings.maxParallelAgents} onChange={(e) => set({ maxParallelAgents: Math.min(8, Math.max(1, parseInt(e.target.value, 10) || 1)) })} className="w-20" />
              </Row>
              <Row title="Agent timeout (minutes)" desc="Agents are stopped after running this long without finishing.">
                <Input type="number" min={1} max={240} value={settings.agentTimeoutMinutes} onChange={(e) => set({ agentTimeoutMinutes: Math.max(1, parseInt(e.target.value, 10) || 30) })} className="w-20" />
              </Row>
              <Row title="Auto-summarize long threads into memory" desc="After a thread finishes, Nova stores a short summary so future conversations can recall it.">
                <Toggle checked={settings.autoSummarize} onChange={(v) => set({ autoSummarize: v })} />
              </Row>
              <Row title="Default workspace folder" desc={settings.workspaceRoot}>
                <Button size="sm" onClick={async () => { const f = await call('dialog.openFolder', 'Workspace folder'); if (f) set({ workspaceRoot: f }) }}>Change</Button>
              </Row>
            </Card>
          )}
          {section === 'appearance' && (
            <Card>
              <Row title="Theme">
                <Select value={settings.theme} onChange={(e) => set({ theme: e.target.value as Settings['theme'] })}><option value="dark">Dark</option><option value="light">Light</option></Select>
              </Row>
              <Row title="Accent color">
                <div className="flex items-center gap-2">
                  {['#7c5cff', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899'].map((c) => (
                    <button key={c} onClick={() => set({ accentColor: c })} className={cx('size-7 rounded-full border-2', settings.accentColor === c ? 'border-white' : 'border-transparent')} style={{ background: c }} />
                  ))}
                  <input type="color" value={settings.accentColor} onChange={(e) => set({ accentColor: e.target.value })} className="size-7 bg-transparent" />
                </div>
              </Row>
            </Card>
          )}
          {section === 'shortcuts' && <ShortcutSection settings={settings} set={set} />}
          {section === 'notifications' && (
            <Card>
              <Row title="Desktop notifications" desc="Reminders, finished threads and automation results."><Toggle checked={settings.notifications} onChange={(v) => set({ notifications: v })} /></Row>
              <Row title="Daily overview time" desc="A notification summarizing overdue and today's reminders.">
                <Input type="time" value={settings.dailyOverviewTime} onChange={(e) => set({ dailyOverviewTime: e.target.value })} className="w-32" />
              </Row>
            </Card>
          )}
          {section === 'memory' && <MemorySection />}
          {section === 'data' && <DataSection />}
        </div>
      </div>
    </div>
  )
}

function AiSection({ settings, set }: { settings: Settings; set: (p: Partial<Settings>) => void }): React.JSX.Element {
  const { apiKey, refreshApiKey, confirm } = useApp()
  const act = useAction()
  const [key, setKey] = useState('')
  const [models, setModels] = useState<ModelInfo[]>([])
  const [test, setTest] = useState<{ ok: boolean; error?: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => void call('models.list').then(setModels).catch(() => undefined), [apiKey?.configured])
  const opts = models.length ? models : Object.keys(MODEL_PRICING).map((id) => ({ id, displayName: id }))
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold mb-1">AI Engine</h2>
        <p className="text-sm text-muted">Nova uses the Anthropic API exclusively. No local models and no other providers are used.</p>
      </div>
      <Card>
        <div className="flex items-center gap-3 mb-4">
          <KeyRound className="size-5 text-accent" />
          <div className="flex-1">
            <div className="text-sm font-medium">Anthropic API key</div>
            <div className="text-xs text-muted">
              {apiKey?.configured ? <>Configured from {apiKey.source === 'environment' ? 'the ANTHROPIC_API_KEY environment variable' : 'secure storage'} · <span className="font-mono">{apiKey.masked}</span></> : 'Not configured'}
              {apiKey && !apiKey.encryptionAvailable && <span className="text-amber-400"> · OS encryption unavailable</span>}
            </div>
          </div>
          {apiKey?.configured ? <Badge color="#10b981"><CheckCircle2 className="size-3" /> Ready</Badge> : <Badge color="#ef4444"><XCircle className="size-3" /> Missing</Badge>}
        </div>
        <div className="flex gap-2">
          <Input type="password" value={key} onChange={(e) => { setKey(e.target.value); setTest(null) }} placeholder={apiKey?.configured ? 'Paste a new key to replace' : 'sk-ant-…'} autoComplete="off" />
          <Button loading={busy === 'test'} disabled={key.length < 10} onClick={async () => { setBusy('test'); const r = await act(() => call('apiKey.test', key)); setBusy(null); if (r) setTest(r) }}>Test</Button>
          <Button variant="primary" loading={busy === 'save'} disabled={key.length < 10} onClick={async () => {
            setBusy('save')
            const r = await act(() => call('apiKey.save', key))
            setBusy(null)
            if (r) { setTest(r); if (r.ok) { setKey(''); void refreshApiKey(); void call('models.list').then(setModels) } }
          }}>Save</Button>
        </div>
        {test && <div className={cx('text-xs mt-2', test.ok ? 'text-emerald-400' : 'text-red-400')}>{test.ok ? 'Connection successful.' : test.error}</div>}
        <div className="flex gap-2 mt-3">
          {apiKey?.configured && <Button size="sm" variant="ghost" loading={busy === 'live'} onClick={async () => { setBusy('live'); const r = await act(() => call('models.list')); setBusy(null); if (r) setTest({ ok: true }) }}>Test current key</Button>}
          {apiKey?.source === 'secure-store' && <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: 'Remove API key?', message: 'Nova will stop working until a new key is added.', danger: true, confirmLabel: 'Remove' })) { await act(() => call('apiKey.clear')); void refreshApiKey() } }}>Remove key</Button>}
        </div>
        <div className="text-[11px] text-muted mt-3">The key is encrypted with Windows DPAPI and only used by Nova's background process — it is never sent to the interface, logs or conversation history.</div>
      </Card>
      <Card>
        <Row title="Default model" desc="Used for new chats and agents.">
          <Select value={settings.defaultModel} onChange={(e) => set({ defaultModel: e.target.value })} className="w-60">{opts.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</Select>
        </Row>
        <Row title="Utility model" desc="Used for summaries, note AI actions and titles.">
          <Select value={settings.utilityModel} onChange={(e) => set({ utilityModel: e.target.value })} className="w-60">{opts.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</Select>
        </Row>
        <Row title="Effort" desc="Higher effort = more thorough reasoning, more tokens.">
          <Select value={settings.effort} onChange={(e) => set({ effort: e.target.value as Settings['effort'] })}>{EFFORTS.map((e) => <option key={e}>{e}</option>)}</Select>
        </Row>
        <Row title="Max output tokens" desc="Upper bound per response (responses are streamed).">
          <Input type="number" min={1024} max={128000} step={1024} value={settings.maxTokens} onChange={(e) => set({ maxTokens: Math.min(128000, Math.max(1024, parseInt(e.target.value, 10) || 32000)) })} className="w-28" />
        </Row>
        <Row title="Temperature" desc="Not supported with adaptive thinking on current Claude models; Nova controls behaviour with Effort instead.">
          <Input disabled value="Unsupported" className="w-28" />
        </Row>
        <Row title="Show thinking summaries"><Toggle checked={settings.showThinking} onChange={(v) => set({ showThinking: v })} /></Row>
        <Row title="Web search & fetch" desc="Lets the model search the web (billed per search by Anthropic)."><Toggle checked={settings.webSearch} onChange={(v) => set({ webSearch: v })} /></Row>
        <Row title="Automatic context compaction" desc="Summarizes older context server-side when a long conversation nears the limit."><Toggle checked={settings.compaction} onChange={(v) => set({ compaction: v })} /></Row>
        <Row title="Server-side refusal fallback" desc={`If a request is declined by a safety classifier, the API retries on an approved fallback Claude model. ${FALLBACK_CAPABLE.has(settings.defaultModel) ? '' : '(Not available for the selected model.)'}`}>
          <Toggle checked={settings.refusalFallback} onChange={(v) => set({ refusalFallback: v })} />
        </Row>
      </Card>
    </div>
  )
}

function PermissionsSection({ settings, set }: { settings: Settings; set: (p: Partial<Settings>) => void }): React.JSX.Element {
  const levels: { id: PermissionPolicy; label: string }[] = [{ id: 'allow', label: 'Allow' }, { id: 'ask', label: 'Ask' }, { id: 'deny', label: 'Deny' }]
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold mb-1">Permissions</h2>
        <p className="text-sm text-muted">What agents may do without asking. Destructive and dangerous commands always ask, regardless of these settings. Agents can never approve their own actions.</p>
      </div>
      <Card>
        {(Object.keys(PERMISSION_LABELS) as PermissionCategory[]).map((c) => (
          <Row key={c} title={PERMISSION_LABELS[c].label} desc={PERMISSION_LABELS[c].description}>
            <div className="flex rounded-lg border border-line overflow-hidden">
              {levels.map((l) => (
                <button key={l.id} onClick={() => set({ permissions: { ...settings.permissions, [c]: l.id } })}
                  className={cx('px-3 h-7 text-xs', settings.permissions[c] === l.id ? (l.id === 'allow' ? 'bg-emerald-500/20 text-emerald-300' : l.id === 'deny' ? 'bg-red-500/20 text-red-300' : 'bg-accent-soft text-fg') : 'text-muted hover:bg-panel-2')}>
                  {l.label}
                </button>
              ))}
            </div>
          </Row>
        ))}
      </Card>
      <Card>
        <div className="text-sm font-medium mb-1">Allowed folders</div>
        <div className="text-xs text-muted mb-3">Agents can read and work inside these folders (plus your workspace and project folders). Everything else is treated as “outside”.</div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs"><FolderOpen className="size-3.5 text-accent" /><span className="font-mono flex-1">{settings.workspaceRoot}</span><span className="text-muted">workspace</span></div>
          {settings.allowedRoots.map((r) => (
            <div key={r} className="flex items-center gap-2 text-xs">
              <FolderOpen className="size-3.5 text-accent" /><span className="font-mono flex-1">{r}</span>
              <Button size="sm" variant="ghost" onClick={() => set({ allowedRoots: settings.allowedRoots.filter((x) => x !== r) })}><Trash2 className="size-3" /></Button>
            </div>
          ))}
        </div>
        <Button size="sm" className="mt-3" icon={<Plus className="size-3" />} onClick={async () => { const f = await call('dialog.openFolder', 'Allow Nova to work in this folder'); if (f) set({ allowedRoots: [...new Set([...settings.allowedRoots, f])] }) }}>Add folder</Button>
      </Card>
    </div>
  )
}

function ShortcutSection({ settings, set }: { settings: Settings; set: (p: Partial<Settings>) => void }): React.JSX.Element {
  const [recording, setRecording] = useState(false)
  useEffect(() => {
    if (!recording) return
    const h = (e: KeyboardEvent): void => {
      e.preventDefault()
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
      const parts = [e.ctrlKey && 'CommandOrControl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean) as string[]
      if (!parts.length) return
      const key = e.code === 'Space' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key
      set({ globalShortcut: [...parts, key].join('+') })
      setRecording(false)
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [recording, set])
  const list = [['Ctrl+K', 'Command palette / ask Nova'], ['Ctrl+1 … Ctrl+9', 'Jump to sidebar sections'], ['Ctrl+,', 'Settings'], ['Ctrl+T', 'New tab'], ['Ctrl+W', 'Close tab'], ['Ctrl+B', 'Toggle sidebar'], ['Ctrl+S', 'Save file (Code workspace)'], ['Enter / Shift+Enter', 'Send / new line in composer']]
  return (
    <div className="space-y-6">
      <Card>
        <Row title="Global shortcut" desc="Brings Nova to the front and opens the assistant from anywhere in Windows.">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs bg-panel-2 border border-line rounded px-2 py-1">{recording ? 'Press keys…' : settings.globalShortcut}</span>
            <Button size="sm" onClick={() => setRecording(!recording)}>{recording ? 'Cancel' : 'Change'}</Button>
          </div>
        </Row>
      </Card>
      <Card>
        <div className="text-sm font-medium mb-2">In-app shortcuts</div>
        {list.map(([k, v]) => <div key={k} className="flex text-sm py-1.5"><span className="flex-1 text-muted">{v}</span><span className="font-mono text-xs">{k}</span></div>)}
      </Card>
    </div>
  )
}

const CATS: MemoryCategory[] = ['preference', 'instruction', 'workflow', 'project', 'fact', 'summary']
function MemorySection(): React.JSX.Element {
  const { confirm } = useApp()
  const act = useAction()
  const [list, setList] = useState<Memory[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [q, setQ] = useState('')
  const [scope, setScope] = useState<'all' | 'global' | 'project'>('all')
  const [cat, setCat] = useState('')
  const [draft, setDraft] = useState({ content: '', category: 'preference' as MemoryCategory, projectId: '' })
  const [editing, setEditing] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const load = async (): Promise<void> => setList(await call('memory.list'))
  useEffect(() => { void load(); void call('projects.list').then(setProjects) }, [])
  useUiEvent((e) => e.type === 'data.changed' && e.entity === 'memories' && void load())
  const pname = Object.fromEntries(projects.map((p) => [p.id, p.name]))
  const shown = list.filter((m) => (scope === 'all' || m.scope === scope) && (!cat || m.category === cat) && m.content.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold mb-1">Memory</h2>
        <p className="text-sm text-muted">What Nova remembers about you and your projects. Relevant memories are retrieved before each response. Project memories are only used inside that project.</p>
      </div>
      <Card className="space-y-2">
        <Textarea rows={2} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} placeholder="e.g. I prefer TypeScript with strict mode and pnpm." />
        <div className="flex gap-2">
          <Select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as MemoryCategory })}>{CATS.map((c) => <option key={c}>{c}</option>)}</Select>
          <Select value={draft.projectId} onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}><option value="">Global</option>{projects.map((p) => <option key={p.id} value={p.id}>Project: {p.name}</option>)}</Select>
          <Button variant="primary" className="ml-auto" disabled={!draft.content.trim()} onClick={async () => {
            await act(() => call('memory.create', { content: draft.content.trim(), category: draft.category, projectId: draft.projectId || null }), 'Remembered')
            setDraft({ ...draft, content: '' })
            void load()
          }}>Add memory</Button>
        </div>
      </Card>
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search memories…" />
        <Select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}><option value="all">All scopes</option><option value="global">Global</option><option value="project">Project</option></Select>
        <Select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{CATS.map((c) => <option key={c}>{c}</option>)}</Select>
        <Button variant="danger" onClick={async () => {
          if (await confirm({ title: 'Clear memories?', message: scope === 'all' ? 'All memories will be permanently deleted.' : `All ${scope} memories will be permanently deleted.`, danger: true, confirmLabel: 'Clear' })) { await act(() => call('memory.clear', scope === 'all' ? undefined : scope)); void load() }
        }}>Clear</Button>
      </div>
      <div className="space-y-2">
        {shown.length === 0 && <div className="text-sm text-muted text-center py-8">No memories.</div>}
        {shown.map((m) => (
          <div key={m.id} className="group rounded-xl border border-line bg-panel px-4 py-3">
            {editing === m.id ? (
              <div className="space-y-2">
                <Textarea rows={2} value={editText} onChange={(e) => setEditText(e.target.value)} />
                <div className="flex gap-2"><Button size="sm" variant="primary" onClick={async () => { await act(() => call('memory.update', m.id, { content: editText })); setEditing(null); void load() }}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></div>
              </div>
            ) : (
              <div className="flex gap-3">
                <div className="flex-1 text-sm">{m.content}</div>
                <div className="opacity-0 group-hover:opacity-100 flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => { setEditing(m.id); setEditText(m.content) }}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={async () => { await act(() => call('memory.delete', m.id)); void load() }}><Trash2 className="size-3.5" /></Button>
                </div>
              </div>
            )}
            <div className="flex gap-2 mt-1.5 text-[11px] text-muted">
              <Badge>{m.category}</Badge>
              <span>{m.scope === 'project' ? `Project: ${pname[m.projectId ?? ''] ?? 'unknown'}` : 'Global'}</span>
              <span>· {m.source}</span>
              <span>· {fmt.rel(m.updatedAt)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function DataSection(): React.JSX.Element {
  const act = useAction()
  const { updateSettings } = useApp()
  const [info, setInfo] = useState<{ version: string; userData: string; platform: string; electron: string } | null>(null)
  useEffect(() => void call('app.info').then(setInfo), [])
  return (
    <div className="space-y-5">
      <Card>
        <Row title="Back up database now" desc="A copy is also made automatically each time Nova starts (last 7 kept).">
          <Button size="sm" onClick={async () => { const p = await act(() => call('app.backup'), 'Backup created'); if (p) void call('files.reveal', p) }}>Back up</Button>
        </Row>
        <Row title="Open data folder" desc={info?.userData}>
          <Button size="sm" onClick={() => void call('app.openUserData')}>Open</Button>
        </Row>
        <Row title="Run onboarding again"><Button size="sm" onClick={() => void updateSettings({ onboarded: false })}>Restart onboarding</Button></Row>
      </Card>
      <Card>
        <div className="text-sm font-medium mb-2">About Nova</div>
        <div className="text-xs text-muted space-y-1">
          <div>Version {info?.version} · Electron {info?.electron} · {info?.platform}</div>
          <div>AI inference: Anthropic API only.</div>
        </div>
      </Card>
    </div>
  )
}
