import { forwardRef, useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Loader2, X } from 'lucide-react'
import type { ThreadStatus } from '@shared/types'

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ')
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline'
export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  icon,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'icon'; loading?: boolean; icon?: ReactNode }): React.JSX.Element {
  const v: Record<Variant, string> = {
    primary: 'bg-accent text-white hover:brightness-110 shadow-[0_0_0_1px_rgba(255,255,255,0.08)_inset]',
    secondary: 'bg-panel-2 text-fg hover:bg-line/70 border border-line',
    ghost: 'text-muted hover:text-fg hover:bg-panel-2',
    danger: 'bg-red-500/15 text-red-400 hover:bg-red-500/25 border border-red-500/30',
    outline: 'border border-line text-fg hover:border-accent/60'
  }
  const s = { sm: 'h-7 px-2.5 text-xs gap-1.5', md: 'h-9 px-3.5 text-sm gap-2', icon: 'h-8 w-8 justify-center' }[size]
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx('inline-flex items-center rounded-lg font-medium transition-all disabled:opacity-50 disabled:pointer-events-none select-none whitespace-nowrap', v[variant], s, className)}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  )
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      {...rest}
      className={cx('h-9 w-full rounded-lg border border-line bg-panel-2 px-3 text-sm outline-none placeholder:text-muted/70 focus:border-accent/70 focus:ring-2 focus:ring-accent/20 transition', className)}
    />
  )
})

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      {...rest}
      className={cx('w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm outline-none placeholder:text-muted/70 focus:border-accent/70 focus:ring-2 focus:ring-accent/20 transition resize-none', className)}
    />
  )
})

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>): React.JSX.Element {
  return (
    <select {...rest} className={cx('h-9 rounded-lg border border-line bg-panel-2 px-2.5 text-sm outline-none focus:border-accent/70', className)}>
      {children}
    </select>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }): React.JSX.Element {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-muted uppercase tracking-wide">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </label>
  )
}

export function Card({ className, children, onClick }: { className?: string; children: ReactNode; onClick?: () => void }): React.JSX.Element {
  return (
    <div onClick={onClick} className={cx('rounded-2xl border border-line bg-panel p-4', onClick && 'cursor-pointer hover:border-accent/40 transition', className)}>
      {children}
    </div>
  )
}

export function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }): React.JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx('relative h-5 w-9 rounded-full transition-colors shrink-0', checked ? 'bg-accent' : 'bg-line', disabled && 'opacity-50')}
    >
      <span className={cx('absolute top-0.5 size-4 rounded-full bg-white shadow transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
    </button>
  )
}

export function Badge({ children, color, className }: { children: ReactNode; color?: string; className?: string }): React.JSX.Element {
  return (
    <span
      className={cx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium border', className)}
      style={color ? { color, borderColor: `${color}55`, background: `${color}18` } : undefined}
    >
      {children}
    </span>
  )
}

export const STATUS_META: Record<ThreadStatus, { label: string; color: string; live?: boolean }> = {
  idle: { label: 'Idle', color: '#8b8b9c' },
  planning: { label: 'Planning', color: '#60a5fa', live: true },
  working: { label: 'Working', color: '#a78bfa', live: true },
  waiting_approval: { label: 'Needs approval', color: '#f5a524', live: true },
  paused: { label: 'Paused', color: '#94a3b8' },
  completed: { label: 'Completed', color: '#22c55e' },
  failed: { label: 'Failed', color: '#ef4444' }
}

export function StatusBadge({ status }: { status: ThreadStatus }): React.JSX.Element {
  const m = STATUS_META[status]
  return (
    <Badge color={m.color}>
      <span className={cx('size-1.5 rounded-full', m.live && 'animate-pulse-dot')} style={{ background: m.color }} />
      {m.label}
    </Badge>
  )
}

export function Modal({ open, onClose, title, children, width = 520, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: number; footer?: ReactNode }): React.JSX.Element {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.div
            onMouseDown={(e) => e.stopPropagation()}
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            style={{ width }}
            className="max-h-[88vh] max-w-full flex flex-col rounded-2xl border border-line bg-panel shadow-2xl"
          >
            <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-line">
              <div className="font-semibold">{title}</div>
              <Button variant="ghost" size="icon" onClick={onClose}>
                <X className="size-4" />
              </Button>
            </div>
            <div className="p-5 overflow-y-auto">{children}</div>
            {footer && <div className="flex justify-end gap-2 px-5 py-3 border-t border-line">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }): React.JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center text-center py-16 px-6 text-muted">
      {icon && <div className="mb-3 opacity-60">{icon}</div>}
      <div className="text-fg font-medium">{title}</div>
      {children && <div className="mt-1 text-sm max-w-md">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions, icon }: { title: string; subtitle?: ReactNode; actions?: ReactNode; icon?: ReactNode }): React.JSX.Element {
  return (
    <div className="flex items-start justify-between gap-4 px-8 pt-7 pb-5">
      <div className="flex items-center gap-3 min-w-0">
        {icon && <div className="size-10 rounded-xl bg-accent-soft text-accent flex items-center justify-center shrink-0">{icon}</div>}
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <div className="text-sm text-muted mt-0.5">{subtitle}</div>}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  )
}

export function Spinner({ className }: { className?: string }): React.JSX.Element {
  return <Loader2 className={cx('size-4 animate-spin text-muted', className)} />
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode }[] }): React.JSX.Element {
  return (
    <div className="inline-flex rounded-lg border border-line bg-panel-2 p-0.5">
      {items.map((i) => (
        <button key={i.id} onClick={() => onChange(i.id)} className={cx('px-3 h-7 rounded-md text-xs font-medium transition', value === i.id ? 'bg-panel text-fg shadow-sm' : 'text-muted hover:text-fg')}>
          {i.label}
        </button>
      ))}
    </div>
  )
}

export function Kbd({ children }: { children: ReactNode }): React.JSX.Element {
  return <kbd className="rounded border border-line bg-panel-2 px-1.5 py-0.5 text-[10px] font-mono text-muted">{children}</kbd>
}
