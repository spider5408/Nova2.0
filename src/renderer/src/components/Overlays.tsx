import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, Sparkles, XCircle, X, ArrowRight, Search } from 'lucide-react'
import { useApp, type PageId } from '../lib/app-state'
import { call } from '../lib/api'
import { Button, Kbd, Modal, cx } from './ui'
import { PERMISSION_LABELS } from '@shared/models'
import { NAV } from './Shell'

export function Toasts(): React.JSX.Element {
  const { toasts, dismissToast } = useApp()
  const icon = { info: Info, success: CheckCircle2, warning: AlertTriangle, error: XCircle }
  const color = { info: 'text-sky-400', success: 'text-emerald-400', warning: 'text-amber-400', error: 'text-red-400' }
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[360px]">
      <AnimatePresence>
        {toasts.map((t) => {
          const I = icon[t.level]
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, x: 40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 40 }}
              className="flex items-start gap-3 rounded-xl border border-line bg-panel/95 backdrop-blur px-4 py-3 shadow-xl"
            >
              <I className={cx('size-4 mt-0.5 shrink-0', color[t.level])} />
              <div className="text-sm flex-1 break-words">{t.message}</div>
              <button onClick={() => dismissToast(t.id)} className="text-muted hover:text-fg">
                <X className="size-3.5" />
              </button>
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}

export function ConfirmDialog(): React.JSX.Element {
  const { confirmState, closeConfirm } = useApp()
  return (
    <Modal
      open={Boolean(confirmState)}
      onClose={() => closeConfirm(false)}
      title={confirmState?.title}
      width={440}
      footer={
        <>
          <Button variant="ghost" onClick={() => closeConfirm(false)}>
            Cancel
          </Button>
          <Button variant={confirmState?.danger ? 'danger' : 'primary'} onClick={() => closeConfirm(true)} autoFocus>
            {confirmState?.confirmLabel ?? 'Confirm'}
          </Button>
        </>
      }
    >
      <div className="text-sm text-muted whitespace-pre-wrap">{confirmState?.message}</div>
    </Modal>
  )
}

/** Global approval queue: shows exactly what an agent wants to do. Only the user can resolve it. */
export function ApprovalDialog(): React.JSX.Element {
  const { approvals, navigate } = useApp()
  const req = approvals[0]
  const [busy, setBusy] = useState(false)
  const respond = async (decision: 'approve' | 'approve_thread' | 'deny'): Promise<void> => {
    if (!req) return
    setBusy(true)
    try {
      await call('approvals.respond', req.id, decision)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open={Boolean(req)}
      onClose={() => {}}
      width={600}
      title={
        <div className="flex items-center gap-2">
          <ShieldAlert className={cx('size-5', req?.dangerous ? 'text-red-400' : 'text-amber-400')} />
          Approval needed{approvals.length > 1 ? ` (${approvals.length} pending)` : ''}
        </div>
      }
      footer={
        req && (
          <>
            {req.threadId && (
              <Button variant="ghost" className="mr-auto" onClick={() => navigate('threads', req.threadId!, { newTab: true })}>
                Open thread
              </Button>
            )}
            <Button variant="danger" onClick={() => respond('deny')} disabled={busy}>
              Deny
            </Button>
            {req.threadId && !req.dangerous && req.category !== 'delete' && (
              <Button onClick={() => respond('approve_thread')} disabled={busy}>
                Allow for this thread
              </Button>
            )}
            <Button variant="primary" onClick={() => respond('approve')} disabled={busy}>
              Allow once
            </Button>
          </>
        )
      }
    >
      {req && (
        <div className="space-y-4">
          <div className="text-sm">
            <span className="font-semibold">{req.actor}</span> wants to <span className="font-semibold">{req.title.toLowerCase()}</span>.
          </div>
          {req.dangerous && (
            <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              <AlertTriangle className="size-4" /> This action matches a potentially destructive pattern. Review it carefully.
            </div>
          )}
          <div>
            <div className="text-xs uppercase tracking-wide text-muted mb-1">Exact target</div>
            <pre className="rounded-lg bg-black/40 border border-line p-3 text-xs font-mono whitespace-pre-wrap break-all max-h-40 overflow-auto">{req.target}</pre>
          </div>
          {req.detail && (
            <div>
              <div className="text-xs uppercase tracking-wide text-muted mb-1">Details</div>
              <pre className="rounded-lg bg-black/40 border border-line p-3 text-xs font-mono whitespace-pre-wrap break-words max-h-72 overflow-auto">{req.detail}</pre>
            </div>
          )}
          <div className="text-xs text-muted">
            Permission: {PERMISSION_LABELS[req.category]?.label ?? req.category}. Change defaults in Settings → Permissions.
          </div>
        </div>
      )}
    </Modal>
  )
}

interface PaletteItem {
  id: string
  label: string
  hint?: string
  run: () => void
}

export function CommandPalette(): React.JSX.Element {
  const { paletteOpen, setPaletteOpen, navigate, toast } = useApp()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (paletteOpen) {
      setQ('')
      setSel(0)
      setTimeout(() => inputRef.current?.focus(), 30)
    }
  }, [paletteOpen])

  const ask = async (text: string): Promise<void> => {
    setPaletteOpen(false)
    try {
      const t = await call('threads.create', { name: text.slice(0, 60), kind: 'chat', role: 'nova' })
      await call('threads.send', t.id, text)
      navigate('chat', t.id)
    } catch (e) {
      toast('error', (e as Error).message)
    }
  }

  const items = useMemo<PaletteItem[]>(() => {
    const nav: PaletteItem[] = NAV.map((n) => ({ id: n.id, label: `Go to ${n.label}`, hint: n.shortcut, run: () => navigate(n.id as PageId) }))
    const actions: PaletteItem[] = [
      { id: 'new-thread', label: 'New agent thread', run: () => navigate('threads', 'new') },
      { id: 'new-swarm', label: 'New agent swarm (Nova Captain)', run: () => navigate('swarms', 'new') },
      { id: 'new-note', label: 'New note', run: () => navigate('notes', 'new') },
      { id: 'new-reminder', label: 'New reminder', run: () => navigate('reminders', 'new') },
      { id: 'open-project', label: 'Open project folder', run: () => navigate('projects', 'open') }
    ]
    const all = [...actions, ...nav]
    const f = q.trim().toLowerCase()
    const filtered = f ? all.filter((i) => i.label.toLowerCase().includes(f)) : all
    return q.trim() ? [{ id: 'ask', label: `Ask Nova: “${q.trim()}”`, run: () => void ask(q.trim()) }, ...filtered] : filtered
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, navigate])

  const runItem = (i: PaletteItem): void => {
    setPaletteOpen(false)
    i.run()
  }

  return (
    <AnimatePresence>
      {paletteOpen && (
        <motion.div className="fixed inset-0 z-[55] bg-black/50 backdrop-blur-sm flex justify-center pt-[14vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={() => setPaletteOpen(false)}>
          <motion.div
            onMouseDown={(e) => e.stopPropagation()}
            initial={{ y: -10, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -10, opacity: 0 }}
            className="w-[640px] h-fit rounded-2xl border border-line bg-panel shadow-2xl overflow-hidden"
          >
            <div className="flex items-center gap-3 px-4 border-b border-line">
              <Sparkles className="size-4 text-accent" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value)
                  setSel(0)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setSel((s) => Math.min(items.length - 1, s + 1))
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setSel((s) => Math.max(0, s - 1))
                  } else if (e.key === 'Enter' && items[sel]) runItem(items[sel])
                  else if (e.key === 'Escape') setPaletteOpen(false)
                }}
                placeholder="Ask Nova anything, or search commands…"
                className="h-14 flex-1 bg-transparent outline-none text-base"
              />
              <Kbd>Esc</Kbd>
            </div>
            <div className="max-h-[360px] overflow-y-auto p-2">
              {items.map((i, idx) => (
                <button
                  key={i.id}
                  onMouseEnter={() => setSel(idx)}
                  onClick={() => runItem(i)}
                  className={cx('w-full flex items-center gap-3 rounded-lg px-3 py-2 text-left text-sm', idx === sel ? 'bg-accent-soft text-fg' : 'text-muted')}
                >
                  {i.id === 'ask' ? <Sparkles className="size-4 text-accent" /> : i.label.startsWith('Go to') ? <ArrowRight className="size-4" /> : <Search className="size-4" />}
                  <span className="flex-1 truncate">{i.label}</span>
                  {i.hint && <Kbd>{i.hint}</Kbd>}
                </button>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
