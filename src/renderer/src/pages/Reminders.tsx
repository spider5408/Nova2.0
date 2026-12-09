import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Bell, CalendarClock, CheckCircle2, Plus, Repeat, Trash2, Sun } from 'lucide-react'
import { call, fmt, fromLocalInput, toLocalInput, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Tabs, Textarea, cx } from '../components/ui'
import type { Priority, Reminder, RecurrenceFreq } from '@shared/types'

const PRIORITY_COLOR: Record<Priority, string> = { low: '#64748b', medium: '#60a5fa', high: '#f59e0b', urgent: '#ef4444' }
const FREQ_LABEL: Record<RecurrenceFreq, string> = { none: 'Does not repeat', daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly', monthly: 'Monthly', interval: 'Every N minutes' }

function startOfDay(d = new Date()): number {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x.getTime()
}

export function RemindersPage(): React.JSX.Element {
  const { confirm } = useApp()
  const act = useAction()
  const [list, setList] = useState<Reminder[]>([])
  const [quick, setQuick] = useState('')
  const [preview, setPreview] = useState<{ dueAt: number | null; title: string } | null>(null)
  const [view, setView] = useState<'upcoming' | 'today' | 'overdue' | 'all' | 'completed'>('upcoming')
  const [editing, setEditing] = useState<Partial<Reminder> | null>(null)
  const load = async (): Promise<void> => setList(await call('reminders.list'))
  useEffect(() => void load(), [])
  useUiEvent((e) => (e.type === 'data.changed' && e.entity === 'reminders') || e.type === 'reminder.due' ? void load() : undefined)
  useEffect(() => {
    if (!quick.trim()) return setPreview(null)
    const t = setTimeout(() => void call('reminders.parse', quick).then(setPreview), 250)
    return () => clearTimeout(t)
  }, [quick])

  const now = Date.now()
  const today0 = startOfDay()
  const tomorrow0 = today0 + 86_400_000
  const groups = useMemo(() => {
    const open = list.filter((r) => !r.completed)
    return {
      overdue: open.filter((r) => r.dueAt && r.dueAt < now),
      today: open.filter((r) => r.dueAt && r.dueAt >= today0 && r.dueAt < tomorrow0),
      upcoming: open.filter((r) => !r.dueAt || r.dueAt >= now).sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity)),
      all: open,
      completed: list.filter((r) => r.completed).sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
    }
  }, [list, now, today0, tomorrow0])
  const shown = groups[view]

  const addQuick = async (): Promise<void> => {
    if (!quick.trim()) return
    const p = preview ?? (await call('reminders.parse', quick))
    const prio: Priority = /\b(urgent|asap)\b/i.test(quick) ? 'urgent' : /\b(important|high priority)\b/i.test(quick) ? 'high' : 'medium'
    const freq: RecurrenceFreq = /\bevery ?day|daily\b/i.test(quick) ? 'daily' : /\bweekdays\b/i.test(quick) ? 'weekdays' : /\bevery week|weekly\b/i.test(quick) ? 'weekly' : /\bevery month|monthly\b/i.test(quick) ? 'monthly' : 'none'
    const title = p.title.replace(/\b(every ?day|daily|weekdays|every week|weekly|every month|monthly|urgent|asap|important|high priority)\b/gi, '').replace(/\s{2,}/g, ' ').trim() || p.title
    await act(() => call('reminders.create', { title, dueAt: p.dueAt, priority: prio, recurrence: { freq } }), 'Reminder added')
    setQuick('')
  }

  // Daily overview
  const overview = `${groups.overdue.length} overdue · ${groups.today.length} due today · ${groups.all.filter((r) => r.dueAt && r.dueAt >= tomorrow0 && r.dueAt < tomorrow0 + 6 * 86_400_000).length} this week`

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader icon={<Bell className="size-5" />} title="Reminders" subtitle="Natural-language reminders with recurrence, priorities and desktop notifications"
        actions={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing({ title: '', priority: 'medium', recurrence: { freq: 'none' }, dueAt: null, description: '', category: '' })}>New reminder</Button>} />
      <div className="px-8 max-w-4xl">
        <Card className="mb-4 flex items-center gap-3">
          <Sun className="size-5 text-amber-400" />
          <div>
            <div className="text-sm font-medium">Today’s overview</div>
            <div className="text-xs text-muted">{overview}</div>
          </div>
        </Card>
        <div className="relative mb-5">
          <Input value={quick} onChange={(e) => setQuick(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void addQuick()}
            placeholder="Try: “Remind me to submit the report tomorrow at 3pm” or “Water plants every day at 8am”" className="h-11 pr-28" />
          <Button size="sm" variant="primary" className="absolute right-2 top-2" onClick={() => void addQuick()}>Add</Button>
          {preview && (
            <div className="text-xs text-muted mt-1.5 px-1 flex items-center gap-2">
              <CalendarClock className="size-3.5" /> “{preview.title}” · {preview.dueAt ? fmt.dateTime(preview.dueAt) : 'no date detected'}
            </div>
          )}
        </div>
        <Tabs value={view} onChange={setView} items={[
          { id: 'upcoming', label: `Upcoming (${groups.upcoming.length})` },
          { id: 'today', label: `Today (${groups.today.length})` },
          { id: 'overdue', label: <span className={cx(groups.overdue.length > 0 && 'text-red-400')}>Overdue ({groups.overdue.length})</span> },
          { id: 'all', label: 'All open' },
          { id: 'completed', label: 'Completed' }
        ]} />
        <div className="mt-4 space-y-2 pb-10">
          {shown.length === 0 && <Empty icon={<CheckCircle2 className="size-8" />} title="Nothing here">You're all caught up.</Empty>}
          {shown.map((r) => {
            const overdue = !r.completed && !!r.dueAt && r.dueAt < now
            return (
              <div key={r.id} className="group flex items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3 hover:border-accent/40">
                <input type="checkbox" checked={r.completed} onChange={(e) => void act(() => call('reminders.complete', r.id, e.target.checked), e.target.checked && r.recurrence.freq !== 'none' ? 'Done — next occurrence scheduled' : undefined)} className="size-4 accent-[var(--accent)]" />
                <button className="flex-1 min-w-0 text-left" onClick={() => setEditing(r)}>
                  <div className={cx('text-sm', r.completed && 'line-through text-muted')}>{r.title}</div>
                  <div className="text-xs text-muted flex items-center gap-2 mt-0.5">
                    {overdue && <AlertTriangle className="size-3 text-red-400" />}
                    <span className={cx(overdue && 'text-red-400')}>{r.dueAt ? `${fmt.dateTime(r.dueAt)} (${fmt.rel(r.dueAt)})` : 'No due date'}</span>
                    {r.recurrence.freq !== 'none' && <span className="flex items-center gap-1"><Repeat className="size-3" />{FREQ_LABEL[r.recurrence.freq]}</span>}
                    {r.category && <span>· {r.category}</span>}
                  </div>
                </button>
                <Badge color={PRIORITY_COLOR[r.priority]}>{r.priority}</Badge>
                <Button size="icon" variant="ghost" className="opacity-0 group-hover:opacity-100" onClick={async () => {
                  if (await confirm({ title: 'Delete reminder?', message: r.title, danger: true, confirmLabel: 'Delete' })) await act(() => call('reminders.delete', r.id))
                }}><Trash2 className="size-4" /></Button>
              </div>
            )
          })}
        </div>
      </div>
      <ReminderModal value={editing} onClose={() => setEditing(null)} />
    </div>
  )
}

function ReminderModal({ value, onClose }: { value: Partial<Reminder> | null; onClose: () => void }): React.JSX.Element {
  const act = useAction()
  const [r, setR] = useState<Partial<Reminder>>({})
  useEffect(() => setR(value ?? {}), [value])
  const rec = r.recurrence ?? { freq: 'none' as RecurrenceFreq }
  return (
    <Modal open={!!value} onClose={onClose} title={r.id ? 'Edit reminder' : 'New reminder'} footer={
      <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!r.title?.trim()} onClick={async () => {
          const ok = await act(() => (r.id ? call('reminders.update', r.id, r) : call('reminders.create', { ...r, title: r.title! })), 'Saved')
          if (ok) onClose()
        }}>Save</Button>
      </>
    }>
      <div className="space-y-4">
        <Field label="Title"><Input value={r.title ?? ''} onChange={(e) => setR({ ...r, title: e.target.value })} autoFocus /></Field>
        <Field label="Details"><Textarea rows={2} value={r.description ?? ''} onChange={(e) => setR({ ...r, description: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Due"><Input type="datetime-local" value={toLocalInput(r.dueAt ?? null)} onChange={(e) => setR({ ...r, dueAt: fromLocalInput(e.target.value) })} /></Field>
          <Field label="Priority">
            <Select className="w-full" value={r.priority ?? 'medium'} onChange={(e) => setR({ ...r, priority: e.target.value as Priority })}>
              {(['low', 'medium', 'high', 'urgent'] as Priority[]).map((p) => <option key={p}>{p}</option>)}
            </Select>
          </Field>
          <Field label="Repeat">
            <Select className="w-full" value={rec.freq} onChange={(e) => setR({ ...r, recurrence: { ...rec, freq: e.target.value as RecurrenceFreq, every: e.target.value === 'interval' ? rec.every ?? 60 : rec.every } })}>
              {Object.entries(FREQ_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          {rec.freq !== 'none' && rec.freq !== 'weekdays' && (
            <Field label={rec.freq === 'interval' ? 'Every (minutes)' : 'Every N'}>
              <Input type="number" min={1} value={rec.every ?? 1} onChange={(e) => setR({ ...r, recurrence: { ...rec, every: Math.max(1, parseInt(e.target.value, 10) || 1) } })} />
            </Field>
          )}
          {rec.freq !== 'none' && (
            <Field label="Repeat until (optional)">
              <Input type="date" value={rec.until ? new Date(rec.until).toISOString().slice(0, 10) : ''} onChange={(e) => setR({ ...r, recurrence: { ...rec, until: e.target.value ? new Date(`${e.target.value}T23:59:59`).getTime() : null } })} />
            </Field>
          )}
          <Field label="Category"><Input value={r.category ?? ''} onChange={(e) => setR({ ...r, category: e.target.value })} placeholder="Work, Personal, Gaming…" /></Field>
        </div>
      </div>
    </Modal>
  )
}
