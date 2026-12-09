import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { call, useUiEvent } from './api'
import type { ApiKeyStatus, ApprovalRequest, Settings } from '@shared/types'

export type PageId =
  | 'home'
  | 'chat'
  | 'threads'
  | 'swarms'
  | 'projects'
  | 'code'
  | 'games'
  | 'notes'
  | 'reminders'
  | 'automations'
  | 'files'
  | 'integrations'
  | 'activity'
  | 'settings'

export interface Tab {
  id: string
  page: PageId
  /** Optional entity id (thread, project, note) opened in this tab */
  param?: string
  title?: string
}

export interface Toast {
  id: number
  level: 'info' | 'success' | 'warning' | 'error'
  message: string
}

interface ConfirmOptions {
  title: string
  message: string
  confirmLabel?: string
  danger?: boolean
}

interface AppState {
  settings: Settings | null
  apiKey: ApiKeyStatus | null
  refreshSettings(): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>
  refreshApiKey(): Promise<void>
  tabs: Tab[]
  activeTab: string
  navigate(page: PageId, param?: string, opts?: { newTab?: boolean; title?: string }): void
  closeTab(id: string): void
  setActiveTab(id: string): void
  toasts: Toast[]
  toast(level: Toast['level'], message: string): void
  dismissToast(id: number): void
  approvals: ApprovalRequest[]
  confirm(opts: ConfirmOptions): Promise<boolean>
  confirmState: (ConfirmOptions & { resolve: (v: boolean) => void }) | null
  closeConfirm(v: boolean): void
  paletteOpen: boolean
  setPaletteOpen(v: boolean): void
  sidebarCollapsed: boolean
  setSidebarCollapsed(v: boolean): void
}

const Ctx = createContext<AppState | null>(null)

let toastId = 0
let tabId = 0

export function AppProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [apiKey, setApiKey] = useState<ApiKeyStatus | null>(null)
  const [tabs, setTabs] = useState<Tab[]>([{ id: 'tab-0', page: 'home' }])
  const [activeTab, setActiveTab] = useState('tab-0')
  const [toasts, setToasts] = useState<Toast[]>([])
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  const [confirmState, setConfirmState] = useState<AppState['confirmState']>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('nova.sidebar') === '1')

  const refreshSettings = useCallback(async () => setSettings(await call('settings.get')), [])
  const refreshApiKey = useCallback(async () => setApiKey(await call('apiKey.status')), [])

  useEffect(() => {
    void refreshSettings()
    void refreshApiKey()
    void call('approvals.list').then(setApprovals)
  }, [refreshSettings, refreshApiKey])

  useEffect(() => {
    if (!settings) return
    document.documentElement.style.setProperty('--accent', settings.accentColor)
    document.documentElement.classList.toggle('light', settings.theme === 'light')
    document.documentElement.classList.toggle('dark', settings.theme !== 'light')
  }, [settings])

  useEffect(() => localStorage.setItem('nova.sidebar', sidebarCollapsed ? '1' : '0'), [sidebarCollapsed])

  const toast = useCallback((level: Toast['level'], message: string) => {
    const id = ++toastId
    setToasts((t) => [...t.slice(-4), { id, level, message }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), level === 'error' ? 8000 : 4500)
  }, [])

  useUiEvent((e) => {
    if (e.type === 'toast') toast(e.level, e.message)
    if (e.type === 'approval.request') setApprovals((a) => [...a, e.request])
    if (e.type === 'approval.resolved') setApprovals((a) => a.filter((x) => x.id !== e.id))
    if (e.type === 'reminder.due') toast('info', `⏰ ${e.reminder.title}`)
    if (e.type === 'data.changed' && e.entity === 'settings') void refreshSettings()
    if (e.type === 'open.assistant') setPaletteOpen(true)
  })

  const navigate = useCallback(
    (page: PageId, param?: string, opts: { newTab?: boolean; title?: string } = {}) => {
      setTabs((cur) => {
        const existing = cur.find((t) => t.page === page && t.param === param)
        if (existing) {
          setActiveTab(existing.id)
          return cur
        }
        if (opts.newTab) {
          const t: Tab = { id: `tab-${++tabId}`, page, param, title: opts.title }
          setActiveTab(t.id)
          return [...cur, t]
        }
        return cur.map((t) => (t.id === activeTab ? { ...t, page, param, title: opts.title } : t))
      })
    },
    [activeTab]
  )

  const closeTab = useCallback(
    (id: string) => {
      setTabs((cur) => {
        if (cur.length === 1) return [{ id: cur[0].id, page: 'home' }]
        const idx = cur.findIndex((t) => t.id === id)
        const next = cur.filter((t) => t.id !== id)
        if (id === activeTab) setActiveTab(next[Math.max(0, idx - 1)].id)
        return next
      })
    },
    [activeTab]
  )

  const confirm = useCallback((opts: ConfirmOptions) => new Promise<boolean>((resolve) => setConfirmState({ ...opts, resolve })), [])

  const value = useMemo<AppState>(
    () => ({
      settings,
      apiKey,
      refreshSettings,
      refreshApiKey,
      updateSettings: async (patch) => setSettings(await call('settings.update', patch)),
      tabs,
      activeTab,
      navigate,
      closeTab,
      setActiveTab,
      toasts,
      toast,
      dismissToast: (id) => setToasts((t) => t.filter((x) => x.id !== id)),
      approvals,
      confirm,
      confirmState,
      closeConfirm: (v: boolean) => {
        confirmState?.resolve(v)
        setConfirmState(null)
      },
      paletteOpen,
      setPaletteOpen,
      sidebarCollapsed,
      setSidebarCollapsed
    }),
    [settings, apiKey, refreshSettings, refreshApiKey, tabs, activeTab, navigate, closeTab, toasts, toast, approvals, confirm, confirmState, paletteOpen, sidebarCollapsed]
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useApp(): AppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp outside provider')
  return v
}

/** Run an async action and toast errors. */
export function useAction(): <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined> {
  const { toast } = useApp()
  return useCallback(
    async <T,>(fn: () => Promise<T>, success?: string) => {
      try {
        const r = await fn()
        if (success) toast('success', success)
        return r
      } catch (e) {
        toast('error', e instanceof Error ? e.message : String(e))
        return undefined
      }
    },
    [toast]
  )
}
