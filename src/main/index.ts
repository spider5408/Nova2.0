import path from 'path'
import fs from 'fs'
import { app, BrowserWindow, desktopCapturer, globalShortcut, Menu, Notification, safeStorage, screen, shell, Tray, nativeImage } from 'electron'
import { installPlatform } from './platform'
import { openDatabase, closeDatabase, backupDatabase } from './db'
import { bus } from './events'
import { registerIpc, setShortcutHook } from './ipc'
import { getSettings } from './services/settings'
import { startReminderScheduler, stopReminderScheduler } from './services/reminders'
import { startAutomationScheduler, stopAutomationScheduler, setAgentPromptRunner } from './services/automations'
import { threadManager } from './agents/threads'
import { messages } from './services/store'
import { connectEnabledServers, disconnectAll } from './integrations/mcp'
import { closeBrowser } from './integrations/browser'
// Tool modules register themselves with the registry on import.
import './tools/fs-tools'
import './tools/shell-tools'
import './tools/git-tools'
import './tools/productivity-tools'
import './tools/integration-tools'
import './agents/swarm'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false

// Optional separate profile (used for development / UI testing without touching real data).
if (process.env.NOVA_USER_DATA) app.setPath('userData', path.resolve(process.env.NOVA_USER_DATA))

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()

function installElectronPlatform(): void {
  installPlatform({
    userDataDir: app.getPath('userData'),
    encryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
    decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher, 'base64')),
    notify: (title, body) => {
      if (Notification.isSupported()) {
        const n = new Notification({ title, body, silent: false })
        n.on('click', () => showWindow())
        n.show()
      }
    },
    openPath: (p) => shell.openPath(p),
    openExternal: (url) => shell.openExternal(url),
    captureScreen: async () => {
      const display = screen.getPrimaryDisplay()
      const { width, height } = display.size
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.min(width, 1920), height: Math.round(Math.min(width, 1920) * (height / width)) } })
      const img = sources[0]?.thumbnail
      if (!img || img.isEmpty()) return null
      const size = img.getSize()
      return { pngBase64: img.toPNG().toString('base64'), width: size.width, height: size.height }
    }
  })
}

function showWindow(): void {
  if (!mainWindow) createWindow()
  if (mainWindow?.isMinimized()) mainWindow.restore()
  mainWindow?.show()
  mainWindow?.focus()
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    icon: path.join(app.getAppPath(), 'resources', 'icon.png'),
    minHeight: 640,
    show: false,
    backgroundColor: '#0b0b10',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0b10', symbolColor: '#a1a1aa', height: 36 },
    title: 'Nova 2.0',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true
    }
  })
  mainWindow.on('ready-to-show', () => mainWindow?.show())
  // Never let the renderer open new windows or navigate away; external links go to the browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url !== mainWindow?.webContents.getURL()) {
      e.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    }
  })
  mainWindow.on('close', (e) => {
    // keep running in the tray so reminders and automations keep working
    if (!quitting && tray) {
      e.preventDefault()
      mainWindow?.hide()
    }
  })
  mainWindow.on('closed', () => (mainWindow = null))
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
}

function createTray(): void {
  const icon = nativeImage.createFromPath(path.join(app.getAppPath(), 'resources', 'tray.png'))
  tray = new Tray(icon)
  tray.setToolTip('Nova 2.0')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Nova', click: () => showWindow() },
      { label: 'Ask Nova…', click: () => openAssistant() },
      { type: 'separator' },
      {
        label: 'Quit Nova',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
  tray.on('click', () => showWindow())
}

function openAssistant(): void {
  showWindow()
  bus.ui({ type: 'open.assistant' })
}

function registerShortcut(accel: string): void {
  globalShortcut.unregisterAll()
  try {
    if (!globalShortcut.register(accel, openAssistant)) bus.toast('warning', `Could not register global shortcut ${accel} (in use by another app)`)
  } catch {
    bus.toast('warning', `Invalid global shortcut ${accel}`)
  }
}

app.on('second-instance', () => showWindow())

app.whenReady().then(async () => {
  app.setAppUserModelId('ai.nova.desktop')
  installElectronPlatform()
  await openDatabase(path.join(app.getPath('userData'), 'nova.db'))
  try {
    backupDatabase()
  } catch (e) {
    console.error('backup failed', e)
  }
  const s = getSettings()
  fs.mkdirSync(s.workspaceRoot, { recursive: true })

  registerIpc()
  bus.on('ui', (event) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('nova:event', event)
  })

  // Automations can run headless agent prompts in their own thread.
  setAgentPromptRunner(async (name, prompt, projectId) => {
    const t = await threadManager.create({ name: `⚙ ${name} — ${new Date().toLocaleString()}`, kind: 'automation', role: 'nova', projectId: projectId ?? null })
    messages.add(t.id, 'user', [{ type: 'text', text: prompt }])
    const res = await threadManager.start(t.id, { actor: `Automation: ${name}` })
    return res?.finalText ?? 'The agent run failed — see the thread for details.'
  })

  threadManager.recoverAfterRestart()
  createWindow()
  createTray()
  setShortcutHook(registerShortcut)
  registerShortcut(s.globalShortcut)
  startReminderScheduler()
  startAutomationScheduler()
  void connectEnabledServers()
})

app.on('before-quit', () => {
  quitting = true
})

app.on('will-quit', async () => {
  globalShortcut.unregisterAll()
  stopReminderScheduler()
  stopAutomationScheduler()
  for (const id of threadManager.runningIds()) threadManager.interrupt(id)
  void disconnectAll()
  void closeBrowser()
  closeDatabase()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !tray) app.quit()
})
