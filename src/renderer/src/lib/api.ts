import { useEffect, useRef } from 'react'
import type { Handlers, Method } from '../../../main/ipc'
import type { UiEvent } from '@shared/types'

interface Bridge {
  invoke(method: string, ...args: unknown[]): Promise<{ ok: boolean; value?: unknown; error?: string }>
  onEvent(cb: (e: unknown) => void): () => void
}

declare global {
  interface Window {
    nova: Bridge
  }
}

type Fn<M extends Method> = Handlers[M] extends (...a: infer A) => infer R ? { args: A; ret: Awaited<R> } : never

/** Typed call into the main process. Throws with the main-process error message. */
export async function call<M extends Method>(method: M, ...args: Fn<M>['args']): Promise<Fn<M>['ret']> {
  const res = await window.nova.invoke(method, ...args)
  if (!res.ok) throw new Error(res.error ?? 'Unknown error')
  return res.value as Fn<M>['ret']
}

type Listener = (e: UiEvent) => void
const listeners = new Set<Listener>()
let subscribed = false
function ensureSubscribed(): void {
  if (subscribed || !window.nova) return
  subscribed = true
  window.nova.onEvent((e) => {
    for (const l of listeners) l(e as UiEvent)
  })
}

export function onUiEvent(l: Listener): () => void {
  ensureSubscribed()
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Subscribe to main-process events for the lifetime of a component. */
export function useUiEvent(handler: Listener): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => onUiEvent((e) => ref.current(e)), [])
}

export const fmt = {
  date: (t: number | null | undefined): string => (t ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(t).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }) : '—'),
  dateTime: (t: number | null | undefined): string => (t ? new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'),
  time: (t: number): string => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
  rel: (t: number | null | undefined): string => {
    if (!t) return '—'
    const d = t - Date.now()
    const a = Math.abs(d)
    const units: [number, Intl.RelativeTimeFormatUnit][] = [
      [60_000, 'second'],
      [3_600_000, 'minute'],
      [86_400_000, 'hour'],
      [7 * 86_400_000, 'day'],
      [30 * 86_400_000, 'week'],
      [365 * 86_400_000, 'month'],
      [Infinity, 'year']
    ]
    const div: Record<string, number> = { second: 1000, minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000, year: 365 * 86_400_000 }
    const [, unit] = units.find(([lim]) => a < lim)!
    return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(Math.round(d / div[unit]), unit)
  },
  tokens: (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)),
  usd: (n: number): string => (n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`),
  minutes: (m: number): string => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim() : `${m}m`),
  bytes: (b: number): string => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : b > 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`)
}

export function toLocalInput(t: number | null): string {
  if (!t) return ''
  const d = new Date(t)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
export function fromLocalInput(s: string): number | null {
  if (!s) return null
  const t = new Date(s).getTime()
  return isNaN(t) ? null : t
}
