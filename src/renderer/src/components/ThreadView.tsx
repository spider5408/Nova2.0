import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isContextBlock } from '@shared/context'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Archive,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Circle,
  FileDiff,
  Globe,
  ListChecks,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Wrench,
  XCircle,
  Users,
  ShieldX
} from 'lucide-react'
import { call, fmt, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { Markdown } from './Markdown'
import { Badge, Button, Empty, Modal, Select, StatusBadge, Textarea, cx } from './ui'
import { DiffView } from './Editor'
import { EFFORTS } from '@shared/models'
import type { FileChange, StoredMessage, TaskItem, Thread, ToolCallRecord, ModelInfo, Effort } from '@shared/types'

interface Detail {
  thread: Thread | null
  messages: StoredMessage[]
  toolCalls: ToolCallRecord[]
  fileChanges: FileChange[]
  tasks: TaskItem[]
  running: boolean
  children: Thread[]
}

type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean; [k: string]: unknown }

const ROLE_LABEL: Record<string, string> = { nova: 'Nova', captain: 'Nova Captain', research: 'Research Agent', developer: 'Developer Agent', testing: 'Testing Agent', documentation: 'Documentation Agent', planning: 'Planning Agent', productivity: 'Productivity Agent', games: 'Game Assistant' }

function inputSummary(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>
  const key = ['command', 'path', 'title', 'query', 'url', 'name', 'name_or_id', 'content'].find((k) => typeof i[k] === 'string')
  if (name === 'delegate_tasks' && Array.isArray(i.tasks)) return `${i.tasks.length} subtasks`
  if (name === 'update_progress' && Array.isArray(i.tasks)) return `${i.tasks.length} steps`
  return key ? String(i[key]).split('\n')[0].slice(0, 90) : ''
}

function ToolChip({ block, call: rec }: { block: Block; call?: ToolCallRecord }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const status = rec?.status ?? 'running'
  const icon =
    status === 'success' ? <Check className="size-3.5 text-emerald-400" /> : status === 'error' ? <XCircle className="size-3.5 text-red-400" /> : status === 'denied' ? <ShieldX className="size-3.5 text-amber-400" /> : <Loader2 className="size-3.5 animate-spin text-accent" />
  return (
    <div className="my-1.5 rounded-lg border border-line bg-panel-2/60 text-xs">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left">
        {icon}
        <Wrench className="size-3.5 text-muted" />
        <span className="font-mono text-fg">{block.name}</span>
        <span className="text-muted truncate flex-1">{inputSummary(block.name ?? '', block.input)}</span>
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
      </button>
      {open && (
        <div className="border-t border-line p-2.5 space-y-2">
          <pre className="font-mono text-[11px] whitespace-pre-wrap break-all max-h-60 overflow-auto text-muted">{JSON.stringify(block.input, null, 2)}</pre>
          {rec?.output && <pre className="font-mono text-[11px] whitespace-pre-wrap break-all max-h-72 overflow-auto bg-black/30 rounded p-2">{rec.output}</pre>}
        </div>
      )}
    </div>
  )
}

function Thinking({ text }: { text: string }): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  if (!text.trim()) return null
  return (
    <div className="my-1.5">
      <button onClick={() => setOpen(!open)} className="flex items-center gap-1.5 text-xs text-muted hover:text-fg">
        <Brain className="size-3.5" /> Reasoning {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      </button>
      {open && <div className="mt-1 border-l-2 border-line pl-3 text-xs text-muted whitespace-pre-wrap">{text}</div>}
    </div>
  )
}

function MessageView({ m, calls, assistantName }: { m: StoredMessage; calls: Map<string, ToolCallRecord>; assistantName: string }): React.JSX.Element | null {
  const blocks = m.content as Block[]
  if (m.role === 'user') {
    const texts = blocks.filter((b) => b.type === 'text' && b.text && !isContextBlock(b))
    if (!texts.length) return null // tool results are shown on the tool chips
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-br-md bg-accent/15 border border-accent/25 px-4 py-2.5 text-sm whitespace-pre-wrap break-words">
          {texts.map((b, i) => (
            <div key={i}>{b.text}</div>
          ))}
        </div>
      </div>
    )
  }
  return (
    <div className="flex gap-3">
      <div className="size-7 rounded-lg bg-gradient-to-br from-accent to-fuchsia-500 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">{assistantName[0]}</div>
      <div className="min-w-0 flex-1 text-sm">
        {blocks.map((b, i) => {
          if (b.type === 'thinking') return <Thinking key={i} text={b.thinking ?? ''} />
          if (b.type === 'text') return <Markdown key={i} text={b.text ?? ''} />
          if (b.type === 'tool_use') return <ToolChip key={i} block={b} call={calls.get(b.id ?? '')} />
          if (b.type === 'server_tool_use')
            return (
              <div key={i} className="my-1.5 flex items-center gap-2 text-xs text-muted">
                <Globe className="size-3.5 text-sky-400" /> {b.name === 'web_fetch' ? 'Fetching' : 'Searching the web'}: <span className="text-fg truncate">{inputSummary('', b.input)}</span>
              </div>
            )
          if (b.type === 'fallback') return <div key={i} className="my-1 text-[11px] text-muted italic">A fallback model continued this response.</div>
          if (b.type === 'compaction') return <div key={i} className="my-1 text-[11px] text-muted italic">Earlier context was compacted to stay within the context window.</div>
          return null
        })}
      </div>
    </div>
  )
}

export function ThreadView({ threadId, compact }: { threadId: string; compact?: boolean }): React.JSX.Element {
  const { navigate, confirm } = useApp()
  const act = useAction()
  const [d, setD] = useState<Detail | null>(null)
  const [stream, setStream] = useState({ text: '', thinking: '', tool: false })
  const [input, setInput] = useState('')
  const [panel, setPanel] = useState<'progress' | 'tools' | 'files' | 'agents'>('progress')
  const [diff, setDiff] = useState<FileChange | null>(null)
  const [models, setModels] = useState<ModelInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  const load = useCallback(async () => {
    const det = await call('threads.detail', threadId)
    setD(det as Detail)
  }, [threadId])

  useEffect(() => {
    setD(null)
    setStream({ text: '', thinking: '', tool: false })
    setError(null)
    void load()
    void call('models.list').then(setModels)
  }, [load])

  useUiEvent((e) => {
    if ('threadId' in e && e.threadId !== threadId) return
    switch (e.type) {
      case 'thread.updated':
        if (e.thread.id === threadId) setD((cur) => (cur ? { ...cur, thread: e.thread } : cur))
        else if (e.thread.parentId === threadId) setD((cur) => (cur ? { ...cur, children: [e.thread, ...cur.children.filter((c) => c.id !== e.thread.id)] } : cur))
        break
      case 'thread.message':
        if (e.threadId !== threadId) return
        setD((cur) => (cur ? { ...cur, messages: [...cur.messages, e.message] } : cur))
        if (e.message.role === 'assistant') setStream({ text: '', thinking: '', tool: false })
        break
      case 'thread.streamReset':
        if (e.threadId === threadId) setStream({ text: '', thinking: '', tool: false })
        break
      case 'thread.delta':
        if (e.threadId !== threadId) return
        setStream((s) => (e.kind === 'text' ? { ...s, text: s.text + e.text } : e.kind === 'thinking' ? { ...s, thinking: s.thinking + e.text } : { ...s, tool: true }))
        break
      case 'thread.tool':
        if (e.threadId !== threadId) return
        setD((cur) => (cur ? { ...cur, toolCalls: [...cur.toolCalls.filter((c) => c.id !== e.call.id), e.call] } : cur))
        break
      case 'thread.fileChange':
        if (e.threadId === threadId) setD((cur) => (cur ? { ...cur, fileChanges: [e.change, ...cur.fileChanges] } : cur))
        break
      case 'thread.tasks':
        if (e.threadId === threadId) setD((cur) => (cur ? { ...cur, tasks: e.tasks } : cur))
        break
      case 'thread.error':
        if (e.threadId === threadId) setError(e.error)
        break
    }
  })

  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [d?.messages.length, stream])

  const calls = useMemo(() => new Map((d?.toolCalls ?? []).map((c) => [c.toolUseId, c])), [d?.toolCalls])
  const t = d?.thread
  if (!d || !t) return <div className="p-8 text-muted">Loading…</div>
  const live = ['planning', 'working', 'waiting_approval'].includes(t.status)
  const isRunning = live || t.statusDetail.startsWith('Pausing')

  const send = async (): Promise<void> => {
    const text = input.trim()
    if (!text) return
    setInput('')
    setError(null)
    const r = await act(() => call('threads.send', threadId, text))
    if (r?.queued) setError(null)
  }

  const showSide = !compact
  const assistantName = ROLE_LABEL[t.role] ?? 'Nova'
  return (
    <div className="flex h-full min-h-0">
      <div className="flex-1 flex flex-col min-w-0">
        {/* header */}
        <div className="flex items-center gap-3 px-6 h-14 border-b border-line shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <div className="font-semibold truncate">{t.name}</div>
              <StatusBadge status={t.status} />
              {t.worktreePath && <Badge color="#22c55e">worktree</Badge>}
            </div>
            <div className="text-xs text-muted truncate">
              {assistantName} · {t.folder ?? 'workspace'} {t.statusDetail && `· ${t.statusDetail}`}
            </div>
          </div>
          <Select value={t.model} onChange={(e) => void act(() => call('threads.update', threadId, { model: e.target.value }))} className="h-8 text-xs w-44">
            {[...new Map([...models, { id: t.model, displayName: t.model }].map((m) => [m.id, m])).values()].map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
              </option>
            ))}
          </Select>
          <Select value={t.effort} onChange={(e) => void act(() => call('threads.update', threadId, { effort: e.target.value as Effort }))} className="h-8 text-xs w-24" title="Effort">
            {EFFORTS.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
          <div className="text-[11px] text-muted text-right leading-tight w-24" title="Tokens in / out · estimated cost">
            {fmt.tokens(t.usage.inputTokens + t.usage.cacheReadTokens)} / {fmt.tokens(t.usage.outputTokens)}
            <div className="text-fg">{fmt.usd(t.usage.costUsd)}</div>
          </div>
          {isRunning ? (
            <>
              {t.status === 'paused' || t.statusDetail.startsWith('Pausing') ? null : (
                <Button size="icon" variant="ghost" title="Pause after current step" onClick={() => void call('threads.pause', threadId)}>
                  <Pause className="size-4" />
                </Button>
              )}
              <Button size="icon" variant="ghost" title="Interrupt" onClick={() => void call('threads.interrupt', threadId)}>
                <Square className="size-4 text-red-400" />
              </Button>
            </>
          ) : (
            t.status === 'paused' && (
              <Button size="sm" variant="secondary" icon={<Play className="size-3.5" />} onClick={() => void act(() => call('threads.resume', threadId))}>
                Resume
              </Button>
            )
          )}
          {t.status === 'paused' && d.running && (
            <Button size="sm" variant="secondary" icon={<Play className="size-3.5" />} onClick={() => void call('threads.resume', threadId)}>
              Resume
            </Button>
          )}
          <Button size="icon" variant="ghost" title={t.archived ? 'Unarchive' : 'Archive'} onClick={() => void act(() => call('threads.archive', threadId, !t.archived), t.archived ? 'Unarchived' : 'Archived')}>
            <Archive className="size-4" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            title="Delete thread"
            onClick={async () => {
              if (await confirm({ title: 'Delete thread?', message: `“${t.name}” and its history will be permanently removed.`, danger: true, confirmLabel: 'Delete' })) {
                await act(() => call('threads.delete', threadId))
                navigate(t.kind === 'chat' ? 'chat' : t.kind === 'swarm' ? 'swarms' : 'threads')
              }
            }}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>

        {/* conversation */}
        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
          }}
          className="flex-1 overflow-y-auto"
        >
          <div className="max-w-3xl mx-auto px-6 py-6 space-y-5">
            {d.messages.length === 0 && (
              <Empty icon={<CircleDashed className="size-8" />} title="No messages yet">
                Describe what you want {assistantName} to do.
              </Empty>
            )}
            {d.messages.map((m) => (
              <MessageView key={m.id} m={m} calls={calls} assistantName={assistantName} />
            ))}
            {live && (
              <div className="flex gap-3">
                <div className="size-7 rounded-lg bg-gradient-to-br from-accent to-fuchsia-500 text-white text-xs font-bold flex items-center justify-center shrink-0">{assistantName[0]}</div>
                <div className="min-w-0 flex-1 text-sm">
                  {stream.thinking && <div className="text-xs text-muted italic line-clamp-3 mb-1">{stream.thinking.slice(-400)}</div>}
                  {stream.text ? <Markdown text={stream.text} /> : null}
                  <div className="flex items-center gap-2 text-xs text-muted mt-1">
                    <Loader2 className="size-3.5 animate-spin text-accent" />
                    {t.status === 'waiting_approval' ? 'Waiting for your approval…' : stream.tool ? 'Preparing tool call…' : t.status === 'planning' ? 'Thinking…' : 'Working…'}
                  </div>
                </div>
              </div>
            )}
            {error && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300 flex items-start gap-2">
                <XCircle className="size-4 mt-0.5 shrink-0" />
                <div className="flex-1">{error}</div>
                <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => void act(() => call('threads.resume', threadId))}>
                  Retry
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* composer */}
        <div className="px-6 pb-5 pt-2 shrink-0">
          <div className="max-w-3xl mx-auto rounded-2xl border border-line bg-panel focus-within:border-accent/60 transition shadow-lg">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
              rows={Math.min(8, Math.max(2, input.split('\n').length))}
              placeholder={isRunning ? 'Add an instruction — it will be queued and delivered at the next step…' : `Message ${assistantName}…  (Enter to send, Shift+Enter for a new line)`}
              className="border-0 bg-transparent focus:ring-0 px-4 pt-3"
            />
            <div className="flex items-center justify-between px-3 pb-2.5">
              <div className="text-[11px] text-muted">{isRunning ? 'Agent is working — new messages are queued' : 'Nova asks before sensitive actions'}</div>
              <Button size="icon" variant="primary" onClick={() => void send()} disabled={!input.trim()}>
                <ArrowUp className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* side panels */}
      {showSide && (
        <div className="w-[340px] border-l border-line bg-panel flex flex-col min-h-0 shrink-0">
          <div className="flex gap-1 p-2 border-b border-line">
            {(
              [
                ['progress', ListChecks, 'Progress', d.tasks.length],
                ['tools', Wrench, 'Tools', d.toolCalls.length],
                ['files', FileDiff, 'Files', d.fileChanges.length],
                ...(d.children.length || t.role === 'captain' ? [['agents', Users, 'Agents', d.children.length]] : [])
              ] as [typeof panel, typeof Wrench, string, number][]
            ).map(([id, I, label, n]) => (
              <button key={id} onClick={() => setPanel(id)} className={cx('flex-1 flex items-center justify-center gap-1.5 h-8 rounded-lg text-xs', panel === id ? 'bg-panel-2 text-fg' : 'text-muted hover:text-fg')}>
                <I className="size-3.5" /> {label}
                {n > 0 && <span className="text-[10px] text-muted">{n}</span>}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {panel === 'progress' &&
              (d.tasks.length ? (
                d.tasks.map((task) => (
                  <motion.div layout key={task.id} className="flex items-start gap-2.5 text-sm">
                    {task.status === 'completed' ? (
                      <Check className="size-4 text-emerald-400 mt-0.5" />
                    ) : task.status === 'in_progress' ? (
                      <Loader2 className="size-4 text-accent animate-spin mt-0.5" />
                    ) : task.status === 'failed' ? (
                      <XCircle className="size-4 text-red-400 mt-0.5" />
                    ) : (
                      <Circle className="size-4 text-muted mt-0.5" />
                    )}
                    <span className={cx(task.status === 'completed' && 'text-muted line-through')}>{task.title}</span>
                  </motion.div>
                ))
              ) : (
                <div className="text-xs text-muted p-2">The agent publishes its plan here when it starts multi-step work.</div>
              ))}
            {panel === 'tools' &&
              ([...d.toolCalls].reverse().map((c) => (
                <div key={c.id} className="rounded-lg border border-line p-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className={cx('size-1.5 rounded-full', c.status === 'success' ? 'bg-emerald-400' : c.status === 'running' ? 'bg-accent animate-pulse-dot' : c.status === 'denied' ? 'bg-amber-400' : 'bg-red-400')} />
                    <span className="font-mono">{c.name}</span>
                    <span className="text-muted ml-auto">{fmt.time(c.startedAt)}</span>
                  </div>
                  <div className="text-muted truncate mt-1">{inputSummary(c.name, c.input)}</div>
                  {c.output && <pre className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-all text-[11px] text-muted bg-black/25 rounded p-1.5">{c.output.slice(0, 2000)}</pre>}
                </div>
              )) || null)}
            {panel === 'tools' && d.toolCalls.length === 0 && <div className="text-xs text-muted p-2">No tool calls yet.</div>}
            {panel === 'files' &&
              (d.fileChanges.length ? (
                d.fileChanges.map((c) => (
                  <div key={c.id} className="rounded-lg border border-line p-2 text-xs">
                    <div className="flex items-center gap-2">
                      <Badge color={c.action === 'create' ? '#22c55e' : c.action === 'delete' ? '#ef4444' : '#60a5fa'}>{c.action}</Badge>
                      <span className="truncate flex-1 font-mono" title={c.path}>
                        {c.path.split(/[\\/]/).slice(-2).join('/')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 mt-1.5">
                      <span className="text-muted">{fmt.time(c.createdAt)}</span>
                      <div className="flex-1" />
                      {(c.before !== null || c.after !== null) && (
                        <Button size="sm" variant="ghost" onClick={() => setDiff(c)}>
                          Diff
                        </Button>
                      )}
                      {c.reverted ? (
                        <span className="text-muted">reverted</span>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            if (await confirm({ title: 'Revert this change?', message: `${c.action} ${c.path}`, confirmLabel: 'Revert' })) await act(() => call('threads.revertChange', c.id).then(load), 'Change reverted')
                          }}
                        >
                          Revert
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-xs text-muted p-2">Files the agent creates or modifies appear here, with diffs and one-click revert.</div>
              ))}
            {panel === 'agents' &&
              (d.children.length ? (
                d.children.map((c) => (
                  <div key={c.id} className="rounded-lg border border-line p-2.5 text-xs space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm truncate flex-1">{c.name}</span>
                      <StatusBadge status={c.status} />
                    </div>
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => navigate('threads', c.id, { newTab: true, title: c.name })}>
                        Inspect
                      </Button>
                      {['planning', 'working', 'waiting_approval'].includes(c.status) && (
                        <Button size="sm" variant="ghost" onClick={() => void call('threads.interrupt', c.id)}>
                          Stop
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-xs text-muted p-2">Specialist agents appear here when Nova Captain delegates work.</div>
              ))}
          </div>
        </div>
      )}
      <AnimatePresence>
        {diff && (
          <Modal open onClose={() => setDiff(null)} title={<span className="font-mono text-sm">{diff.path}</span>} width={1100}>
            <div className="h-[65vh] -m-5">
              <DiffView path={diff.path} before={diff.before ?? ''} after={diff.after ?? ''} />
            </div>
          </Modal>
        )}
      </AnimatePresence>
    </div>
  )
}
