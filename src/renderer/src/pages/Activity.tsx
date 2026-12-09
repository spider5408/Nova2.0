import { useEffect, useMemo, useState } from 'react'
import { Activity as ActivityIcon, CheckCircle2, DollarSign, FileDiff, Loader2, ShieldCheck, XCircle, Workflow } from 'lucide-react'
import { call, fmt, useUiEvent } from '../lib/api'
import { useApp } from '../lib/app-state'
import { Card, PageHeader, Select, StatusBadge, Tabs, cx } from '../components/ui'
import type { ActivityFilter, ActivitySummary, AgentRole, Project, Thread } from '@shared/types'

const RANGES = { '1': 'Today', '7': 'Last 7 days', '30': 'Last 30 days', '0': 'All time' } as const
const ROLES: AgentRole[] = ['nova', 'captain', 'research', 'developer', 'testing', 'documentation', 'planning', 'productivity', 'games']

export function ActivityPage(): React.JSX.Element {
  const { navigate, approvals } = useApp()
  const [range, setRange] = useState<keyof typeof RANGES>('7')
  const [projectId, setProjectId] = useState('')
  const [role, setRole] = useState('')
  const [threadId, setThreadId] = useState('')
  const [projects, setProjects] = useState<Project[]>([])
  const [threadList, setThreadList] = useState<Thread[]>([])
  const [data, setData] = useState<ActivitySummary | null>(null)
  const [tab, setTab] = useState<'threads' | 'files' | 'automations' | 'audit'>('threads')

  const filter = useMemo<ActivityFilter>(() => {
    const f: ActivityFilter = {}
    if (range !== '0') {
      const d = new Date()
      d.setHours(0, 0, 0, 0)
      d.setDate(d.getDate() - (parseInt(range, 10) - 1))
      f.from = d.getTime()
    }
    if (projectId) f.projectId = projectId
    if (role) f.role = role as AgentRole
    if (threadId) f.threadId = threadId
    return f
  }, [range, projectId, role, threadId])

  const load = async (): Promise<void> => setData(await call('activity.summary', filter))
  useEffect(() => {
    void call('projects.list').then(setProjects)
    void call('threads.list', {}).then(setThreadList)
  }, [])
  useEffect(() => void load(), [filter])
  useUiEvent((e) => {
    if (e.type === 'thread.updated' && e.thread.status !== 'working') void load()
  })

  const maxDay = Math.max(0.0001, ...(data?.usageByDay.map((d) => d.costUsd) ?? [0]))
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader icon={<ActivityIcon className="size-5" />} title="Activity" subtitle="Everything Nova and its agents did, what it cost, and what is waiting on you"
        actions={
          <div className="flex gap-2">
            <Select value={range} onChange={(e) => setRange(e.target.value as keyof typeof RANGES)}>{Object.entries(RANGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}><option value="">All projects</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
            <Select value={role} onChange={(e) => setRole(e.target.value)}><option value="">All agents</option>{ROLES.map((r) => <option key={r}>{r}</option>)}</Select>
            <Select value={threadId} onChange={(e) => setThreadId(e.target.value)} className="max-w-48"><option value="">All threads</option>{threadList.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
          </div>
        } />
      {data && (
        <div className="px-8 pb-10 space-y-5">
          <div className="grid grid-cols-5 gap-3">
            <Card><div className="text-xs text-muted flex items-center gap-1"><Loader2 className="size-3" /> Running</div><div className="text-2xl font-semibold">{data.running.length}</div></Card>
            <Card><div className="text-xs text-muted flex items-center gap-1"><CheckCircle2 className="size-3" /> Completed</div><div className="text-2xl font-semibold">{data.completed.length}</div></Card>
            <Card><div className="text-xs text-muted flex items-center gap-1"><XCircle className="size-3" /> Failed</div><div className="text-2xl font-semibold">{data.failed.length}</div></Card>
            <Card><div className="text-xs text-muted flex items-center gap-1"><ShieldCheck className="size-3" /> Pending approvals</div><div className={cx('text-2xl font-semibold', approvals.length > 0 && 'text-amber-400')}>{approvals.length}</div></Card>
            <Card><div className="text-xs text-muted flex items-center gap-1"><DollarSign className="size-3" /> API cost (est.)</div><div className="text-2xl font-semibold">{fmt.usd(data.totals.costUsd)}</div><div className="text-[11px] text-muted">{fmt.tokens(data.totals.inputTokens)} in · {fmt.tokens(data.totals.outputTokens)} out · {fmt.tokens(data.totals.cacheReadTokens)} cached</div></Card>
          </div>

          <div className="grid grid-cols-[1fr_360px] gap-4">
            <Card>
              <div className="text-sm font-medium mb-3">API cost by day</div>
              {data.usageByDay.length === 0 ? <div className="text-xs text-muted py-8 text-center">No API usage in this range.</div> : (
                <div className="flex items-end gap-1.5 h-36">
                  {data.usageByDay.map((d) => (
                    <div key={d.day} className="flex-1 flex flex-col items-center gap-1 min-w-0" title={`${d.day}: ${fmt.usd(d.costUsd)} · ${fmt.tokens(d.inputTokens)} in / ${fmt.tokens(d.outputTokens)} out`}>
                      <div className="w-full bg-accent/70 rounded-t hover:bg-accent" style={{ height: `${Math.max(2, (d.costUsd / maxDay) * 120)}px` }} />
                      <div className="text-[10px] text-muted truncate">{d.day.slice(5)}</div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            <Card>
              <div className="text-sm font-medium mb-3">By model</div>
              <div className="space-y-2">
                {data.usageByModel.map((m) => (
                  <div key={m.model} className="text-xs">
                    <div className="flex justify-between"><span className="font-mono">{m.model}</span><span>{fmt.usd(m.costUsd)}</span></div>
                    <div className="text-muted">{fmt.tokens(m.inputTokens)} in · {fmt.tokens(m.outputTokens)} out</div>
                  </div>
                ))}
                {data.usageByModel.length === 0 && <div className="text-xs text-muted">—</div>}
              </div>
              <div className="text-[11px] text-muted mt-3">Costs are estimates from published per-token prices; check the Anthropic Console for billing.</div>
            </Card>
          </div>

          <Tabs value={tab} onChange={setTab} items={[
            { id: 'threads', label: 'Threads & agents' },
            { id: 'files', label: `File changes (${data.fileChanges.length})` },
            { id: 'automations', label: `Automation runs (${data.automationRuns.length})` },
            { id: 'audit', label: 'Audit log' }
          ]} />

          {tab === 'threads' && (
            <div className="space-y-1">
              {[...data.running, ...data.failed, ...data.completed, ...data.recentChats].filter((t, i, a) => a.findIndex((x) => x.id === t.id) === i).map((t) => (
                <button key={t.id} onClick={() => navigate(t.kind === 'swarm' ? 'swarms' : t.kind === 'chat' ? 'chat' : 'threads', t.id)} className="w-full flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-panel-2 text-sm text-left">
                  <StatusBadge status={t.status} />
                  <span className="flex-1 truncate">{t.name}</span>
                  <span className="text-xs text-muted">{t.role}</span>
                  <span className="text-xs text-muted w-20 text-right">{fmt.usd(t.usage.costUsd)}</span>
                  <span className="text-xs text-muted w-28 text-right">{fmt.rel(t.updatedAt)}</span>
                </button>
              ))}
            </div>
          )}
          {tab === 'files' && (
            <div className="space-y-1">
              {data.fileChanges.map((c) => (
                <button key={c.id} onClick={() => navigate('threads', c.threadId)} className="w-full flex items-center gap-3 rounded-lg px-3 py-1.5 hover:bg-panel-2 text-xs text-left">
                  <FileDiff className={cx('size-3.5', c.action === 'create' ? 'text-emerald-400' : c.action === 'delete' ? 'text-red-400' : 'text-amber-400')} />
                  <span className="w-14">{c.action}</span>
                  <span className="flex-1 truncate font-mono">{c.path}</span>
                  {c.reverted && <span className="text-muted">reverted</span>}
                  <span className="text-muted truncate max-w-48">{c.threadName}</span>
                  <span className="text-muted w-28 text-right">{fmt.rel(c.createdAt)}</span>
                </button>
              ))}
            </div>
          )}
          {tab === 'automations' && (
            <div className="space-y-1">
              {data.automationRuns.map((r) => (
                <button key={r.id} onClick={() => navigate('automations')} className="w-full flex items-center gap-3 rounded-lg px-3 py-1.5 hover:bg-panel-2 text-xs text-left">
                  <Workflow className="size-3.5 text-muted" />
                  <span className="flex-1 truncate">{r.automationName}</span>
                  <span className={cx(r.status === 'failed' && 'text-red-400', r.status === 'success' && 'text-emerald-400')}>{r.status}</span>
                  <span className="text-muted truncate max-w-64">{r.error}</span>
                  <span className="text-muted w-28 text-right">{fmt.dateTime(r.startedAt)}</span>
                </button>
              ))}
            </div>
          )}
          {tab === 'audit' && (
            <table className="w-full text-xs">
              <tbody>
                {data.audit.map((a) => (
                  <tr key={a.id} className="border-b border-line/50 align-top">
                    <td className="py-1.5 pr-3 text-muted whitespace-nowrap">{fmt.dateTime(a.ts)}</td>
                    <td className="pr-3 whitespace-nowrap">{a.actor}</td>
                    <td className="pr-3 whitespace-nowrap">{a.action}</td>
                    <td className="pr-3"><span className={cx('px-1.5 rounded', a.decision.includes('den') ? 'text-red-400' : a.decision.includes('approv') || a.decision === 'allowed' ? 'text-emerald-400' : 'text-muted')}>{a.decision}</span></td>
                    <td className="text-muted font-mono break-all">{a.detail.slice(0, 300)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}
