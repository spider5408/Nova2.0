import { useEffect, useState } from 'react'
import { Calendar, CheckCircle2, GitBranch as Github, Globe, MessageCircle, Plug, Plus, Server, Hash as Slack, Trash2, XCircle, CircleDashed } from 'lucide-react'
import { call, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { Badge, Button, Card, Field, Input, Modal, PageHeader, Toggle, cx } from '../components/ui'
import type { IntegrationId, IntegrationState, McpServerState } from '@shared/types'

const ICONS: Record<IntegrationId, typeof Github> = { github: Github, google_calendar: Calendar, discord: MessageCircle, slack: Slack, browser: Globe, mcp: Server }

function StatusPill({ i }: { i: IntegrationState }): React.JSX.Element {
  if (i.error) return <Badge color="#ef4444"><XCircle className="size-3" /> Error</Badge>
  if (i.connected) return <Badge color="#10b981"><CheckCircle2 className="size-3" /> Connected</Badge>
  return <Badge color="#64748b"><CircleDashed className="size-3" /> Not connected</Badge>
}

export function IntegrationsPage(): React.JSX.Element {
  const { confirm } = useApp()
  const act = useAction()
  const [list, setList] = useState<IntegrationState[]>([])
  const [mcp, setMcp] = useState<McpServerState[]>([])
  const [form, setForm] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [repos, setRepos] = useState<{ full_name: string; html_url: string; private: boolean }[] | null>(null)
  const [events, setEvents] = useState<{ id: string; summary?: string; start: { dateTime?: string; date?: string } }[] | null>(null)
  const [mcpEdit, setMcpEdit] = useState<{ id?: string; name: string; command: string; args: string; env: string; enabled: boolean } | null>(null)
  const load = async (): Promise<void> => {
    setList(await call('integrations.list'))
    setMcp(await call('mcp.list'))
  }
  useEffect(() => void load(), [])
  useUiEvent((e) => e.type === 'data.changed' && e.entity === 'integrations' && void load())
  const f = (k: string): string => form[k] ?? ''
  const setF = (k: string, v: string): void => setForm({ ...form, [k]: v })
  const run = async (key: string, fn: () => Promise<unknown>, ok: string): Promise<void> => {
    setBusy(key)
    await act(fn, ok)
    setBusy(null)
    void load()
  }
  const disconnect = async (i: IntegrationState): Promise<void> => {
    if (await confirm({ title: `Disconnect ${i.name}?`, message: 'Stored credentials for this integration will be deleted from this computer.', confirmLabel: 'Disconnect', danger: true }))
      await run(i.id, () => call('integrations.disconnect', i.id), `${i.name} disconnected`)
  }

  const body = (i: IntegrationState): React.ReactNode => {
    switch (i.id) {
      case 'github':
        return i.connected ? (
          <div className="space-y-2">
            <div className="text-xs text-muted">Signed in as <b className="text-fg">{String(i.config.login ?? '')}</b>. Agents can list repos/issues and (with your approval) create issues.</div>
            <div className="flex gap-2">
              <Button size="sm" onClick={async () => setRepos((await act(() => call('integrations.githubRepos'))) ?? null)}>Show my repositories</Button>
            </div>
            {repos && <div className="max-h-40 overflow-y-auto text-xs space-y-1">{repos.map((r) => <div key={r.full_name} className="flex gap-2"><span className="truncate">{r.full_name}</span>{r.private && <Badge>private</Badge>}</div>)}</div>}
          </div>
        ) : (
          <div className="space-y-2">
            <Field label="Personal access token" hint={<>Create a fine-grained token at github.com → Settings → Developer settings. Stored encrypted with Windows DPAPI.</>}>
              <Input type="password" value={f('gh')} onChange={(e) => setF('gh', e.target.value)} placeholder="github_pat_…" />
            </Field>
            <Button size="sm" variant="primary" loading={busy === 'github'} disabled={f('gh').length < 10} onClick={() => run('github', () => call('integrations.connectGithub', f('gh')), 'GitHub connected')}>Connect</Button>
          </div>
        )
      case 'google_calendar':
        return i.connected ? (
          <div className="space-y-2">
            <div className="text-xs text-muted">Agents can read upcoming events and (with approval) create events.</div>
            <Button size="sm" onClick={async () => setEvents((await act(() => call('integrations.googleEvents')))?.items ?? null)}>Show upcoming events</Button>
            {events && <div className="text-xs space-y-1">{events.length === 0 ? 'No upcoming events' : events.map((e) => <div key={e.id} className="flex gap-2"><span className="text-muted w-36">{new Date(e.start.dateTime ?? e.start.date ?? '').toLocaleString()}</span>{e.summary}</div>)}</div>}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="text-xs text-muted">Create an OAuth client of type <b>Desktop app</b> in Google Cloud Console with the Calendar API enabled, then paste its credentials. Your browser will open to sign in.</div>
            <div className="grid grid-cols-2 gap-2">
              <Input value={f('gid')} onChange={(e) => setF('gid', e.target.value)} placeholder="Client ID" />
              <Input type="password" value={f('gsec')} onChange={(e) => setF('gsec', e.target.value)} placeholder="Client secret" />
            </div>
            <Button size="sm" variant="primary" loading={busy === 'google_calendar'} disabled={!f('gid') || !f('gsec')} onClick={() => run('google_calendar', () => call('integrations.connectGoogle', f('gid'), f('gsec')), 'Google Calendar connected')}>Sign in with Google</Button>
          </div>
        )
      case 'discord':
      case 'slack':
        return i.connected ? (
          <div className="space-y-2">
            <div className="text-xs text-muted">Posting to <b className="text-fg">{String(i.config.label ?? 'webhook')}</b>. Agents must get your approval before each message.</div>
            <Button size="sm" loading={busy === i.id} onClick={() => run(i.id, () => call('integrations.testWebhook', i.id as 'discord'), 'Test message sent')}>Send test message</Button>
          </div>
        ) : (
          <div className="space-y-2">
            <Field label="Incoming webhook URL" hint={i.id === 'discord' ? 'Channel → Edit → Integrations → Webhooks → New webhook → Copy URL' : 'api.slack.com/apps → Incoming Webhooks → Add New Webhook'}>
              <Input type="password" value={f(i.id)} onChange={(e) => setF(i.id, e.target.value)} placeholder={i.id === 'discord' ? 'https://discord.com/api/webhooks/…' : 'https://hooks.slack.com/services/…'} />
            </Field>
            <Input value={f(`${i.id}-label`)} onChange={(e) => setF(`${i.id}-label`, e.target.value)} placeholder="Label (e.g. #general)" />
            <Button size="sm" variant="primary" loading={busy === i.id} disabled={!f(i.id)} onClick={() => run(i.id, async () => { await call('integrations.connectWebhook', i.id as 'discord', f(i.id), f(`${i.id}-label`) || i.name); await call('integrations.testWebhook', i.id as 'discord') }, `${i.name} connected — test message sent`)}>Connect & test</Button>
          </div>
        )
      case 'browser':
        return i.connected ? (
          <div className="text-xs text-muted">Using <span className="font-mono">{String(i.config.executable ?? '')}</span> in a separate automation profile. Each navigation asks permission under “External network actions”.</div>
        ) : (
          <div className="space-y-2">
            <div className="text-xs text-muted">Lets agents open pages, read text, click and type using Playwright with your installed Microsoft Edge or Chrome (isolated profile, no access to your logins).</div>
            <Button size="sm" variant="primary" loading={busy === 'browser'} onClick={() => run('browser', () => call('integrations.enableBrowser'), 'Browser automation enabled')}>Enable</Button>
          </div>
        )
      case 'mcp':
        return (
          <div className="space-y-2">
            {mcp.length === 0 && <div className="text-xs text-muted">No MCP servers. Add a local stdio server (e.g. <span className="font-mono">npx -y @modelcontextprotocol/server-filesystem C:\path</span>). Their tools become available to agents and always ask permission.</div>}
            {mcp.map((s) => (
              <div key={s.id} className="rounded-lg border border-line px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className={cx('size-2 rounded-full', s.connected ? 'bg-emerald-400' : s.error ? 'bg-red-400' : 'bg-slate-500')} />
                  <b className="flex-1">{s.name}</b>
                  <Toggle checked={s.enabled} onChange={(v) => void act(async () => setMcp(await call('mcp.upsert', { ...s, enabled: v })))} />
                  <Button size="sm" variant="ghost" onClick={() => setMcpEdit({ id: s.id, name: s.name, command: s.command, args: s.args.join('\n'), env: Object.entries(s.env).map(([k, v]) => `${k}=${v}`).join('\n'), enabled: s.enabled })}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: 'Remove MCP server?', message: s.name, danger: true })) await act(async () => setMcp(await call('mcp.remove', s.id))) }}><Trash2 className="size-3" /></Button>
                </div>
                <div className="font-mono text-muted mt-1 truncate">{s.command} {s.args.join(' ')}</div>
                {s.error && <div className="text-red-400 mt-1">{s.error}</div>}
                {s.connected && <div className="text-muted mt-1">{s.tools.length} tools: {s.tools.slice(0, 8).map((t) => t.name).join(', ')}{s.tools.length > 8 ? '…' : ''}</div>}
              </div>
            ))}
            <Button size="sm" icon={<Plus className="size-3" />} onClick={() => setMcpEdit({ name: '', command: 'npx', args: '', env: '', enabled: true })}>Add MCP server</Button>
          </div>
        )
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader icon={<Plug className="size-5" />} title="Integrations" subtitle="Real connections only — nothing is shown as connected until it has been verified." />
      <div className="px-8 pb-10 grid grid-cols-1 xl:grid-cols-2 gap-4">
        {list.map((i) => {
          const Icon = ICONS[i.id]
          return (
            <Card key={i.id} className="space-y-3">
              <div className="flex items-start gap-3">
                <div className="size-9 rounded-lg bg-panel-2 flex items-center justify-center"><Icon className="size-4" /></div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium">{i.name}</div>
                  <div className="text-xs text-muted">{i.description}</div>
                </div>
                <StatusPill i={i} />
              </div>
              {i.error && <div className="text-xs text-red-400 bg-red-500/10 rounded-lg px-3 py-2">{i.error}</div>}
              {body(i)}
              {(i.connected || i.error) && i.id !== 'mcp' && <Button size="sm" variant="ghost" onClick={() => void disconnect(i)}>Disconnect</Button>}
            </Card>
          )
        })}
      </div>
      <Modal open={!!mcpEdit} onClose={() => setMcpEdit(null)} title={mcpEdit?.id ? 'Edit MCP server' : 'Add MCP server'} footer={
        <>
          <Button variant="ghost" onClick={() => setMcpEdit(null)}>Cancel</Button>
          <Button variant="primary" disabled={!mcpEdit?.name || !mcpEdit.command} onClick={async () => {
            const m = mcpEdit!
            const env = Object.fromEntries(m.env.split('\n').map((l) => l.trim()).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
            const r = await act(() => call('mcp.upsert', { id: m.id, name: m.name, command: m.command, args: m.args.split('\n').map((a) => a.trim()).filter(Boolean), env, enabled: m.enabled }), 'MCP server saved')
            if (r) { setMcp(r); setMcpEdit(null) }
          }}>Save & connect</Button>
        </>
      }>
        {mcpEdit && (
          <div className="space-y-3">
            <Field label="Name"><Input value={mcpEdit.name} onChange={(e) => setMcpEdit({ ...mcpEdit, name: e.target.value })} /></Field>
            <Field label="Command"><Input value={mcpEdit.command} onChange={(e) => setMcpEdit({ ...mcpEdit, command: e.target.value })} className="font-mono" /></Field>
            <Field label="Arguments (one per line)"><textarea rows={3} value={mcpEdit.args} onChange={(e) => setMcpEdit({ ...mcpEdit, args: e.target.value })} className="w-full rounded-lg bg-panel-2 border border-line px-3 py-2 text-sm font-mono outline-none" /></Field>
            <Field label="Environment (KEY=value per line)" hint="Stored in Nova's local database. Do not put your Anthropic key here."><textarea rows={2} value={mcpEdit.env} onChange={(e) => setMcpEdit({ ...mcpEdit, env: e.target.value })} className="w-full rounded-lg bg-panel-2 border border-line px-3 py-2 text-sm font-mono outline-none" /></Field>
          </div>
        )}
      </Modal>
    </div>
  )
}
