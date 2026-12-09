import { useEffect } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useApp, type PageId } from './lib/app-state'
import { NAV, Sidebar, TabBar } from './components/Shell'
import { ApprovalDialog, CommandPalette, ConfirmDialog, Toasts } from './components/Overlays'
import { Spinner } from './components/ui'
import { Onboarding } from './pages/Onboarding'
import { Home } from './pages/Home'
import { ChatPage, SwarmsPage, ThreadsPage } from './pages/Threads'
import { ProjectsPage } from './pages/Projects'
import { CodePage, FilesPage } from './pages/Code'
import { GamesPage } from './pages/Games'
import { NotesPage } from './pages/Notes'
import { RemindersPage } from './pages/Reminders'
import { AutomationsPage } from './pages/Automations'
import { IntegrationsPage } from './pages/Integrations'
import { ActivityPage } from './pages/Activity'
import { SettingsPage } from './pages/Settings'

function Page({ page, param }: { page: PageId; param?: string }): React.JSX.Element {
  switch (page) {
    case 'home': return <Home />
    case 'chat': return <ChatPage param={param} />
    case 'threads': return <ThreadsPage param={param} />
    case 'swarms': return <SwarmsPage param={param} />
    case 'projects': return <ProjectsPage param={param} />
    case 'code': return <CodePage param={param} />
    case 'games': return <GamesPage param={param} />
    case 'notes': return <NotesPage param={param} />
    case 'reminders': return <RemindersPage />
    case 'automations': return <AutomationsPage />
    case 'files': return <FilesPage />
    case 'integrations': return <IntegrationsPage />
    case 'activity': return <ActivityPage />
    case 'settings': return <SettingsPage param={param} />
  }
}

export function App(): React.JSX.Element {
  const app = useApp()
  const { settings, apiKey, tabs, activeTab, navigate, closeTab, setPaletteOpen, paletteOpen, sidebarCollapsed, setSidebarCollapsed } = app

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'k') { e.preventDefault(); setPaletteOpen(!paletteOpen) }
      else if (k === ',') { e.preventDefault(); navigate('settings') }
      else if (k === 't') { e.preventDefault(); navigate('home', `new-${Date.now()}`, { newTab: true, title: 'Home' }) }
      else if (k === 'w') { e.preventDefault(); closeTab(activeTab) }
      else if (k === 'b') { e.preventDefault(); setSidebarCollapsed(!sidebarCollapsed) }
      else if (/^[1-9]$/.test(k) && !e.shiftKey) {
        const item = NAV[parseInt(k, 10) - 1]
        if (item) { e.preventDefault(); navigate(item.id) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, closeTab, activeTab, paletteOpen, setPaletteOpen, sidebarCollapsed, setSidebarCollapsed])

  if (!settings || !apiKey) {
    return <div className="h-screen flex items-center justify-center bg-bg"><Spinner /></div>
  }
  if (!settings.onboarded || !apiKey.configured) {
    return (
      <>
        <Onboarding />
        <Toasts />
      </>
    )
  }

  return (
    <div className="h-screen flex bg-bg text-fg overflow-hidden">
      <Sidebar />
      <main className="flex-1 flex flex-col min-w-0">
        <TabBar />
        <div className="flex-1 min-h-0 relative">
          {tabs.map((t) => (
            <div key={t.id} className="absolute inset-0" style={{ display: t.id === activeTab ? 'block' : 'none' }}>
              <AnimatePresence mode="wait">
                <motion.div key={`${t.page}:${t.param ?? ''}`} className="h-full" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                  <Page page={t.page} param={t.param?.startsWith('new-') ? undefined : t.param} />
                </motion.div>
              </AnimatePresence>
            </div>
          ))}
        </div>
      </main>
      <Toasts />
      <ConfirmDialog />
      <ApprovalDialog />
      <CommandPalette />
    </div>
  )
}
