import { useEffect, useState } from 'react'
import { CheckCircle2, Clock, Pencil, Play, Plus, RotateCcw, Trash2, Workflow, XCircle, Zap, Filter, ArrowDown } from 'lucide-react'
import { call, fmt, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Textarea, Toggle, cx } from '../components/ui'
import type { ActionType, Automation, AutomationAction, AutomationCondition, AutomationRun, ConditionType, Project, TriggerType } from '@shared/types'

const TRIGGERS: Record<TriggerType, string> = { manual: 'Manually', interval: 'Every N minutes', daily: 'Every day at…', weekly: 'Weekly on…', cron: 'Cron expression', startup: 'When Nova starts', webhook: 'Webhook (local, coming soon)' }
const CONDITIONS: Record<ConditionType, string> = { weekdays_only: 'Only on weekdays', has_overdue_reminders: 'Only if I have overdue reminders', path_exists: 'Only if a path exists', time_between: 'Only between times' }
const ACTIONS: Record<ActionType, { label: string; sensitive?: boolean }> = {
  agent_prompt: { label: 'Ask a Nova agent' },
  notify: { label: 'Show a notification' },
  create_note: { label: 'Create a note' },
  daily_summary: { label: 'Daily summary (reminders, threads)' },
  organize_folder: { label: 'Organize a folder (asks approval)', sensitive: true },
  run_command: { label: 'Run a command (asks approval)', sensitive: true },
  project_check: { label: 'Check a project (git status + tests)' }
}
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

type Draft = Omit<Automation, 'id' | 'createdAt' | 'lastRunAt' | 'nextRunAt'> & { id?: string }
const blank = (): Draft => ({ name: '', description: '', enabled: true, trigger: { type: 'daily', time: '09:00' }, conditions: [], actions: [{ type: 'notify', title: 'Hello from Nova', body: '' }] })

function describeTrigger(a: Automation): string {
  const t = a.trigger
  switch (t.type) {
    case 'interval': return `Every ${t.minutes} min`
    case 'daily': return `Daily at ${t.time}`
    case 'weekly': return `${(t.days ?? []).map((d) => DAYS[d]).join(', ')} at ${t.time}`
    case 'cron': return `cron ${t.cron}`
    default: return TRIGGERS[t.type]
  }
}

export function AutomationsPage(): React.JSX.Element {
  const { confirm } = useApp()
  const act = useAction()
  const [list, setList] = useState<Automation[]>([])
  const [runs, setRuns] = useState<AutomationRun[]>([])
  const [editing, setEditing] = useState<Draft | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const load = async (): Promise<void> => {
    setList(await call('automations.list'))
    setRuns(await call('automations.runs', sel ?? undefined))
  }
  useEffect(() => void load(), [sel])
  useUiEvent((e) => e.type === 'data.changed' && e.entity === 'automations' && void load())
  const names = Object.fromEntries(list.map((a) => [a.id, a.name]))

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader icon={<Workflow className="size-5" />} title="Automations" subtitle="Triggers → conditions → actions. Sensitive actions always ask for your approval when they run."
        actions={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing(blank())}>New automation</Button>} />
      <div className="px-8 pb-10 grid grid-cols-[1fr_420px] gap-6">
        <div className="space-y-3">
          {list.length === 0 && <Empty icon={<Workflow className="size-10" />} title="No automations">Create one to have Nova summarize your day, check projects, or nudge you on a schedule.</Empty>}
          {list.map((a) => (
            <Card key={a.id} className={cx('cursor-pointer', sel === a.id && 'border-accent/60')} onClick={() => setSel(sel === a.id ? null : a.id)}>
              <div className="flex items-start gap-3">
                <div className={cx('size-9 rounded-lg flex items-center justify-center', a.enabled ? 'bg-accent-soft text-accent' : 'bg-panel-2 text-muted')}><Zap className="size-4" /></div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium">{a.name}</div>
                  <div className="text-xs text-muted">{describeTrigger(a)} · {a.actions.map((x) => ACTIONS[x.type].label).join(' → ')}</div>
                  <div className="text-xs text-muted mt-1">Last run {fmt.rel(a.lastRunAt)}{a.nextRunAt && a.enabled ? ` · next ${fmt.dateTime(a.nextRunAt)}` : ''}</div>
                </div>
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <Toggle checked={a.enabled} onChange={(v) => void act(() => call('automations.update', a.id, { enabled: v }))} />
                  <Button size="icon" variant="ghost" title="Run now" onClick={async () => { await act(() => call('automations.run', a.id), 'Run started'); void load() }}><Play className="size-4" /></Button>
                  <Button size="icon" variant="ghost" title="Edit" onClick={() => setEditing({ ...a })}><Pencil className="size-4" /></Button>
                  <Button size="icon" variant="ghost" title="Delete" onClick={async () => {
                    if (await confirm({ title: 'Delete automation?', message: a.name, danger: true, confirmLabel: 'Delete' })) await act(() => call('automations.delete', a.id))
                  }}><Trash2 className="size-4" /></Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
        <div>
          <div className="text-sm font-medium mb-3 flex items-center gap-2"><Clock className="size-4 text-muted" /> Run history {sel && <Badge>{names[sel]}</Badge>}</div>
          <div className="space-y-2">
            {runs.length === 0 && <div className="text-xs text-muted">No runs yet.</div>}
            {runs.map((r) => (
              <details key={r.id} className="rounded-xl border border-line bg-panel px-3 py-2 text-xs">
                <summary className="flex items-center gap-2 cursor-pointer list-none">
                  {r.status === 'success' ? <CheckCircle2 className="size-4 text-emerald-400" /> : r.status === 'failed' ? <XCircle className="size-4 text-red-400" /> : r.status === 'skipped' ? <Filter className="size-4 text-muted" /> : <Clock className="size-4 text-amber-400 animate-pulse" />}
                  <span className="flex-1 truncate">{names[r.automationId] ?? 'Deleted automation'}</span>
                  <span className="text-muted">{fmt.dateTime(r.startedAt)}</span>
                  {r.status === 'failed' && <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3" />} onClick={async (e) => { e.preventDefault(); await act(() => call('automations.retry', r.id), 'Retrying'); void load() }}>Retry</Button>}
                </summary>
                {r.error && <div className="text-red-400 mt-2">{r.error}</div>}
                <pre className="whitespace-pre-wrap text-muted mt-2 max-h-60 overflow-y-auto">{r.log || '(no output)'}</pre>
              </details>
            ))}
          </div>
        </div>
      </div>
      <Builder draft={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

function Builder({ draft, onClose }: { draft: Draft | null; onClose: () => void }): React.JSX.Element {
  const act = useAction()
  const [d, setD] = useState<Draft>(blank())
  const [projects, setProjects] = useState<Project[]>([])
  useEffect(() => {
    if (draft) setD(structuredClone(draft))
    void call('projects.list').then(setProjects)
  }, [draft])
  const t = d.trigger
  const setCond = (i: number, c: Partial<AutomationCondition>): void => setD({ ...d, conditions: d.conditions.map((x, j) => (j === i ? { ...x, ...c } : x)) })
  const setAct = (i: number, c: Partial<AutomationAction>): void => setD({ ...d, actions: d.actions.map((x, j) => (j === i ? { ...x, ...c } : x)) })
  return (
    <Modal open={!!draft} onClose={onClose} width={720} title={d.id ? 'Edit automation' : 'New automation'} footer={
      <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!d.name.trim() || d.actions.length === 0} onClick={async () => {
          const { id, ...rest } = d
          const ok = await act(() => (id ? call('automations.update', id, rest) : call('automations.create', rest)), 'Automation saved')
          if (ok) onClose()
        }}>Save</Button>
      </>
    }>
      <div className="space-y-5 max-h-[65vh] overflow-y-auto pr-1">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name"><Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} autoFocus /></Field>
          <Field label="Description"><Input value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></Field>
        </div>

        <section className="rounded-xl border border-line p-4 space-y-3">
          <div className="text-xs uppercase tracking-wide text-accent font-medium">When (trigger)</div>
          <Select className="w-full" value={t.type} onChange={(e) => setD({ ...d, trigger: { type: e.target.value as TriggerType, time: t.time ?? '09:00', minutes: t.minutes ?? 60, days: t.days ?? [1, 2, 3, 4, 5], cron: t.cron ?? '0 9 * * 1-5' } })}>
            {Object.entries(TRIGGERS).map(([k, v]) => <option key={k} value={k} disabled={k === 'webhook'}>{v}</option>)}
          </Select>
          {t.type === 'interval' && <Field label="Minutes"><Input type="number" min={5} value={t.minutes ?? 60} onChange={(e) => setD({ ...d, trigger: { ...t, minutes: parseInt(e.target.value, 10) || 60 } })} /></Field>}
          {(t.type === 'daily' || t.type === 'weekly') && <Field label="Time"><Input type="time" value={t.time ?? '09:00'} onChange={(e) => setD({ ...d, trigger: { ...t, time: e.target.value } })} /></Field>}
          {t.type === 'weekly' && (
            <div className="flex gap-1">
              {DAYS.map((name, i) => (
                <button key={i} onClick={() => setD({ ...d, trigger: { ...t, days: t.days?.includes(i) ? t.days.filter((x) => x !== i) : [...(t.days ?? []), i].sort() } })}
                  className={cx('px-2.5 h-7 rounded-lg text-xs border', t.days?.includes(i) ? 'border-accent bg-accent-soft' : 'border-line text-muted')}>{name}</button>
              ))}
            </div>
          )}
          {t.type === 'cron' && <Field label="Cron expression" hint="minute hour day month weekday — e.g. 0 9 * * 1-5"><Input value={t.cron ?? ''} onChange={(e) => setD({ ...d, trigger: { ...t, cron: e.target.value } })} className="font-mono" /></Field>}
        </section>

        <div className="flex justify-center text-muted"><ArrowDown className="size-4" /></div>

        <section className="rounded-xl border border-line p-4 space-y-3">
          <div className="flex items-center text-xs uppercase tracking-wide text-accent font-medium">Only if (conditions, optional)
            <Button size="sm" variant="ghost" className="ml-auto" icon={<Plus className="size-3" />} onClick={() => setD({ ...d, conditions: [...d.conditions, { type: 'weekdays_only' }] })}>Add</Button>
          </div>
          {d.conditions.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              <Select value={c.type} onChange={(e) => setCond(i, { type: e.target.value as ConditionType })} className="flex-1">
                {Object.entries(CONDITIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
              {c.type === 'path_exists' && <Input value={c.path ?? ''} onChange={(e) => setCond(i, { path: e.target.value })} placeholder="C:\path" className="flex-1" />}
              {c.type === 'time_between' && <><Input type="time" value={c.start ?? '09:00'} onChange={(e) => setCond(i, { start: e.target.value })} className="w-28" /><Input type="time" value={c.end ?? '17:00'} onChange={(e) => setCond(i, { end: e.target.value })} className="w-28" /></>}
              <Button size="icon" variant="ghost" onClick={() => setD({ ...d, conditions: d.conditions.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></Button>
            </div>
          ))}
        </section>

        <div className="flex justify-center text-muted"><ArrowDown className="size-4" /></div>

        <section className="rounded-xl border border-line p-4 space-y-3">
          <div className="flex items-center text-xs uppercase tracking-wide text-accent font-medium">Do (actions, in order)
            <Button size="sm" variant="ghost" className="ml-auto" icon={<Plus className="size-3" />} onClick={() => setD({ ...d, actions: [...d.actions, { type: 'notify', title: '' }] })}>Add</Button>
          </div>
          {d.actions.map((a, i) => (
            <div key={i} className="rounded-lg bg-panel-2/50 p-3 space-y-2">
              <div className="flex gap-2">
                <Select value={a.type} onChange={(e) => setAct(i, { type: e.target.value as ActionType })} className="flex-1">
                  {Object.entries(ACTIONS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </Select>
                <Button size="icon" variant="ghost" onClick={() => setD({ ...d, actions: d.actions.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></Button>
              </div>
              {a.type === 'agent_prompt' && <Textarea rows={3} value={a.prompt ?? ''} onChange={(e) => setAct(i, { prompt: e.target.value })} placeholder="What should the agent do? e.g. Check my reminders and write a plan for today as a note." />}
              {(a.type === 'notify' || a.type === 'create_note') && (
                <>
                  <Input value={a.title ?? ''} onChange={(e) => setAct(i, { title: e.target.value })} placeholder={a.type === 'create_note' ? 'Title ({date} is replaced with today)' : 'Title'} />
                  <Textarea rows={2} value={a.body ?? ''} onChange={(e) => setAct(i, { body: e.target.value })} placeholder={a.type === 'notify' ? 'Message' : 'Note content (Markdown)'} />
                </>
              )}
              {a.type === 'organize_folder' && <div className="flex gap-2"><Input value={a.folder ?? ''} onChange={(e) => setAct(i, { folder: e.target.value })} placeholder="Folder to organize by file type" /><Button onClick={async () => { const f = await call('dialog.openFolder'); if (f) setAct(i, { folder: f }) }}>Browse</Button></div>}
              {a.type === 'run_command' && <><Input value={a.command ?? ''} onChange={(e) => setAct(i, { command: e.target.value })} placeholder="Command" className="font-mono" /><Input value={a.cwd ?? ''} onChange={(e) => setAct(i, { cwd: e.target.value })} placeholder="Working folder" /></>}
              {a.type === 'daily_summary' && <Textarea rows={2} value={a.prompt ?? ''} onChange={(e) => setAct(i, { prompt: e.target.value })} placeholder="Optional: ask Nova to add advice, e.g. 'Suggest the 3 most important things to do today.'" />}
              {a.type === 'project_check' && <Input value={a.command ?? ''} onChange={(e) => setAct(i, { command: e.target.value })} placeholder="Check command (default: npm test)" className="font-mono" />}
              {(a.type === 'project_check' || a.type === 'agent_prompt') && (
                <Select value={a.projectId ?? ''} onChange={(e) => setAct(i, { projectId: e.target.value })} className="w-full">
                  <option value="">{a.type === 'agent_prompt' ? 'No project' : 'Choose project…'}</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              )}
              {ACTIONS[a.type].sensitive && <div className="text-[11px] text-amber-400">You’ll be asked to approve this action every time it runs.</div>}
            </div>
          ))}
        </section>
        <label className="flex items-center gap-3 text-sm"><Toggle checked={d.enabled} onChange={(v) => setD({ ...d, enabled: v })} /> Enabled</label>
      </div>
    </Modal>
  )
}
