import { useEffect, useState } from 'react'
import {
  Activity,
  Bot,
  Boxes,
  Bell,
  ChevronsLeft,
  ChevronsRight,
  Code2,
  FolderGit2,
  FolderOpen,
  Gamepad2,
  Home,
  MessageSquare,
  NotebookPen,
  Plug,
  Plus,
  Search,
  Settings,
  Workflow,
  X,
  Network
} from 'lucide-react'
import { useApp, type PageId } from '../lib/app-state'
import { call, useUiEvent } from '../lib/api'
import { cx, Kbd } from './ui'

export const NAV: { id: PageId; label: string; icon: typeof Home; shortcut?: string }[] = [
  { id: 'home', label: 'Home', icon: Home, shortcut: 'Ctrl+1' },
  { id: 'chat', label: 'AI Chat', icon: MessageSquare, shortcut: 'Ctrl+2' },
  { id: 'threads', label: 'Agent Threads', icon: Bot, shortcut: 'Ctrl+3' },
  { id: 'swarms', label: 'Agent Swarms', icon: Network, shortcut: 'Ctrl+4' },
  { id: 'projects', label: 'Projects', icon: FolderGit2, shortcut: 'Ctrl+5' },
  { id: 'code', label: 'Code Workspace', icon: Code2, shortcut: 'Ctrl+6' },
  { id: 'games', label: 'Games', icon: Gamepad2, shortcut: 'Ctrl+7' },
  { id: 'notes', label: 'Notes', icon: NotebookPen, shortcut: 'Ctrl+8' },
  { id: 'reminders', label: 'Reminders', icon: Bell, shortcut: 'Ctrl+9' },
  { id: 'automations', label: 'Automations', icon: Workflow },
  { id: 'files', label: 'Files', icon: FolderOpen },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings, shortcut: 'Ctrl+,' }
]

export function Sidebar(): React.JSX.Element {
  const { tabs, activeTab, navigate, sidebarCollapsed, setSidebarCollapsed, setPaletteOpen, approvals } = useApp()
  const current = tabs.find((t) => t.id === activeTab)?.page
  const [running, setRunning] = useState(0)
  const refresh = (): void => {
    void call('threads.list', {}).then((ts) => setRunning(ts.filter((t) => ['planning', 'working', 'waiting_approval'].includes(t.status)).length))
  }
  useEffect(refresh, [])
  useUiEvent((e) => {
    if (e.type === 'thread.updated') refresh()
  })
  return (
    <aside className={cx('flex flex-col border-r border-line bg-panel transition-[width] duration-200', sidebarCollapsed ? 'w-[60px]' : 'w-[232px]')}>
      <div className="drag h-12 flex items-center gap-2.5 px-4 shrink-0">
        <div className="size-7 rounded-lg bg-gradient-to-br from-accent to-fuchsia-500 flex items-center justify-center text-white text-sm font-bold shadow-lg shadow-accent/30">N</div>
        {!sidebarCollapsed && (
          <div className="font-semibold tracking-tight">
            Nova <span className="text-muted font-normal">2.0</span>
          </div>
        )}
      </div>
      <div className="px-2.5 pb-2">
        <button
          onClick={() => setPaletteOpen(true)}
          className={cx('w-full flex items-center gap-2 rounded-lg border border-line bg-panel-2 text-muted text-sm hover:text-fg transition', sidebarCollapsed ? 'h-9 justify-center' : 'h-9 px-3')}
          title="Search or ask (Ctrl+K)"
        >
          <Search className="size-4" />
          {!sidebarCollapsed && (
            <>
              <span className="flex-1 text-left">Search or ask…</span>
              <Kbd>Ctrl K</Kbd>
            </>
          )}
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-2.5 space-y-0.5">
        {NAV.map((n) => {
          const I = n.icon
          const active = current === n.id
          return (
            <button
              key={n.id}
              onClick={() => navigate(n.id)}
              title={sidebarCollapsed ? n.label : undefined}
              className={cx(
                'relative w-full flex items-center gap-3 rounded-lg h-9 text-sm transition',
                sidebarCollapsed ? 'justify-center' : 'px-3',
                active ? 'bg-accent-soft text-fg' : 'text-muted hover:text-fg hover:bg-panel-2'
              )}
            >
              {active && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-accent" />}
              <I className={cx('size-[18px] shrink-0', active && 'text-accent')} />
              {!sidebarCollapsed && <span className="flex-1 text-left truncate">{n.label}</span>}
              {!sidebarCollapsed && n.id === 'threads' && running > 0 && <span className="text-[10px] rounded-full bg-accent text-white px-1.5">{running}</span>}
              {!sidebarCollapsed && n.id === 'activity' && approvals.length > 0 && <span className="text-[10px] rounded-full bg-amber-500 text-black px-1.5">{approvals.length}</span>}
            </button>
          )
        })}
      </nav>
      <div className="p-2.5 border-t border-line">
        <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)} className="w-full h-8 flex items-center justify-center gap-2 rounded-lg text-muted hover:text-fg hover:bg-panel-2 text-xs">
          {sidebarCollapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
          {!sidebarCollapsed && 'Collapse'}
        </button>
      </div>
    </aside>
  )
}

export function TabBar(): React.JSX.Element {
  const { tabs, activeTab, setActiveTab, closeTab, navigate } = useApp()
  return (
    <div className="drag h-12 flex items-end gap-1 px-2 border-b border-line bg-panel pr-[150px] shrink-0">
      {tabs.map((t) => {
        const meta = NAV.find((n) => n.id === t.page)!
        const I = meta?.icon ?? Boxes
        return (
          <div
            key={t.id}
            onClick={() => setActiveTab(t.id)}
            onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
            className={cx(
              'no-drag group flex items-center gap-2 h-9 pl-3 pr-1.5 rounded-t-lg text-xs cursor-pointer max-w-[220px] border border-b-0',
              t.id === activeTab ? 'bg-bg border-line text-fg' : 'border-transparent text-muted hover:text-fg'
            )}
          >
            <I className="size-3.5 shrink-0" />
            <span className="truncate">{t.title ?? meta?.label}</span>
            <button
              onClick={(e) => {
                e.stopPropagation()
                closeTab(t.id)
              }}
              className="opacity-0 group-hover:opacity-100 rounded p-0.5 hover:bg-panel-2"
            >
              <X className="size-3" />
            </button>
          </div>
        )
      })}
      <button onClick={() => navigate('home', undefined, { newTab: true })} className="no-drag h-8 w-8 mb-0.5 flex items-center justify-center rounded-lg text-muted hover:text-fg hover:bg-panel-2" title="New tab (Ctrl+T)">
        <Plus className="size-4" />
      </button>
    </div>
  )
}
