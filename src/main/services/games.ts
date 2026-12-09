import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn, execFile } from 'child_process'
import { desc, eq } from 'drizzle-orm'
import { getDb, schema } from '../db'
import { bus } from '../events'
import { platform } from '../platform'
import type { Game, GameSession } from '@shared/types'
import { now, uid } from '../util'

type Row = typeof schema.games.$inferSelect
const toGame = (r: Row): Game => ({ ...r, source: r.source as Game['source'] })
const changed = (): void => bus.ui({ type: 'data.changed', entity: 'games' })

const ALLOWED_URI = /^(steam|com\.epicgames\.launcher|uplay|origin2?|battlenet|minecraft|xbox|ms-xbl-[a-z0-9]+|goggalaxy):/i

export const games = {
  list(): Game[] {
    return getDb().select().from(schema.games).orderBy(desc(schema.games.favorite), schema.games.name).all().map(toGame)
  },
  get(id: string): Game | null {
    const r = getDb().select().from(schema.games).where(eq(schema.games.id, id)).get()
    return r ? toGame(r) : null
  },
  findByName(name: string): Game | null {
    const n = name.toLowerCase().trim()
    const all = games.list()
    return all.find((g) => g.name.toLowerCase() === n) ?? all.find((g) => g.name.toLowerCase().includes(n)) ?? all.find((g) => n.includes(g.name.toLowerCase())) ?? null
  },
  create(input: Partial<Game> & { name: string }): Game {
    if (input.launchUri && !ALLOWED_URI.test(input.launchUri)) throw new Error('Unsupported launcher URI scheme')
    const g: Game = {
      id: uid(),
      name: input.name,
      exePath: input.exePath ?? null,
      launchUri: input.launchUri ?? null,
      args: input.args ?? '',
      source: input.source ?? 'manual',
      category: input.category || 'Uncategorized',
      notes: input.notes ?? '',
      favorite: input.favorite ?? false,
      createdAt: now(),
      lastPlayedAt: null,
      totalMinutes: 0
    }
    getDb().insert(schema.games).values(g).run()
    changed()
    return g
  },
  update(id: string, patch: Partial<Omit<Game, 'id'>>): Game | null {
    if (patch.launchUri && !ALLOWED_URI.test(patch.launchUri)) throw new Error('Unsupported launcher URI scheme')
    getDb().update(schema.games).set(patch).where(eq(schema.games.id, id)).run()
    changed()
    return games.get(id)
  },
  delete(id: string): void {
    getDb().delete(schema.games).where(eq(schema.games.id, id)).run()
    getDb().delete(schema.gameSessions).where(eq(schema.gameSessions.gameId, id)).run()
    changed()
  },
  async launch(id: string): Promise<string> {
    const g = games.get(id)
    if (!g) throw new Error('Game not found')
    if (g.launchUri) {
      if (!ALLOWED_URI.test(g.launchUri)) throw new Error('Unsupported launcher URI scheme')
      await platform.openExternal(g.launchUri)
    } else if (g.exePath) {
      if (!fs.existsSync(g.exePath)) throw new Error(`Executable not found: ${g.exePath}`)
      const ext = path.extname(g.exePath).toLowerCase()
      if (ext === '.lnk' || ext === '.url') {
        const err = await platform.openPath(g.exePath)
        if (err) throw new Error(err)
      } else {
        const args = g.args ? g.args.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((a) => a.replace(/^"|"$/g, '')) ?? [] : []
        const child = spawn(g.exePath, args, { cwd: path.dirname(g.exePath), detached: true, stdio: 'ignore', windowsHide: false })
        child.on('error', () => {})
        child.unref()
      }
    } else throw new Error('This game has no executable path or launcher URI configured')
    games.update(id, { lastPlayedAt: now() })
    return `Launched ${g.name}`
  },
  sessions(gameId?: string): GameSession[] {
    const q = getDb().select().from(schema.gameSessions)
    return (gameId ? q.where(eq(schema.gameSessions.gameId, gameId)) : q).orderBy(desc(schema.gameSessions.startedAt)).all()
  },
  logSession(gameId: string, minutes: number, notes = '', startedAt = now()): GameSession {
    const s: GameSession = { id: uid(), gameId, minutes: Math.max(0, Math.round(minutes)), notes, startedAt }
    getDb().insert(schema.gameSessions).values(s).run()
    const g = games.get(gameId)
    if (g) games.update(gameId, { totalMinutes: g.totalMinutes + s.minutes, lastPlayedAt: Math.max(g.lastPlayedAt ?? 0, startedAt) })
    return s
  },
  deleteSession(id: string): void {
    const s = getDb().select().from(schema.gameSessions).where(eq(schema.gameSessions.id, id)).get()
    if (!s) return
    getDb().delete(schema.gameSessions).where(eq(schema.gameSessions.id, id)).run()
    const g = games.get(s.gameId)
    if (g) games.update(g.id, { totalMinutes: Math.max(0, g.totalMinutes - s.minutes) })
  },
  stats(): { totalMinutes: number; games: number; sessions: number; byGame: { name: string; minutes: number }[]; byCategory: { category: string; count: number }[]; last7Days: { day: string; minutes: number }[] } {
    const all = games.list()
    const sessions = games.sessions()
    const byCategory = new Map<string, number>()
    for (const g of all) byCategory.set(g.category, (byCategory.get(g.category) ?? 0) + 1)
    const days: { day: string; minutes: number }[] = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date()
      d.setHours(0, 0, 0, 0)
      d.setDate(d.getDate() - i)
      const start = d.getTime()
      const end = start + 86_400_000
      days.push({ day: d.toLocaleDateString(undefined, { weekday: 'short' }), minutes: sessions.filter((s) => s.startedAt >= start && s.startedAt < end).reduce((a, s) => a + s.minutes, 0) })
    }
    return {
      totalMinutes: all.reduce((a, g) => a + g.totalMinutes, 0),
      games: all.length,
      sessions: sessions.length,
      byGame: all.filter((g) => g.totalMinutes > 0).sort((a, b) => b.totalMinutes - a.totalMinutes).slice(0, 10).map((g) => ({ name: g.name, minutes: g.totalMinutes })),
      byCategory: [...byCategory.entries()].map(([category, count]) => ({ category, count })),
      last7Days: days
    }
  }
}

// ---------------------------------------------------------------------------
// Installed-game detection (Steam, Epic, desktop/start-menu launchers)
// ---------------------------------------------------------------------------

export interface DetectedGame {
  name: string
  source: Game['source']
  exePath: string | null
  launchUri: string | null
}

function regQuery(key: string, value: string): Promise<string | null> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null)
    execFile('reg', ['query', key, '/v', value], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null)
      const m = stdout.match(new RegExp(`${value}\\s+REG_\\w+\\s+(.+)`))
      resolve(m ? m[1].trim() : null)
    })
  })
}

/** Minimal Valve KeyValues reader for "key" "value" pairs. */
export function vdfValues(text: string, key: string): string[] {
  const re = new RegExp(`"${key}"\\s+"([^"]*)"`, 'gi')
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) out.push(m[1].replace(/\\\\/g, '\\'))
  return out
}

async function detectSteam(): Promise<DetectedGame[]> {
  const steamPath = (await regQuery('HKCU\\Software\\Valve\\Steam', 'SteamPath'))?.replace(/\//g, '\\') ?? 'C:\\Program Files (x86)\\Steam'
  const libFile = path.join(steamPath, 'steamapps', 'libraryfolders.vdf')
  const libs = new Set([steamPath])
  if (fs.existsSync(libFile)) for (const p of vdfValues(fs.readFileSync(libFile, 'utf8'), 'path')) libs.add(p)
  const found: DetectedGame[] = []
  for (const lib of libs) {
    const apps = path.join(lib, 'steamapps')
    if (!fs.existsSync(apps)) continue
    for (const f of fs.readdirSync(apps)) {
      if (!/^appmanifest_\d+\.acf$/.test(f)) continue
      try {
        const txt = fs.readFileSync(path.join(apps, f), 'utf8')
        const appid = vdfValues(txt, 'appid')[0]
        const name = vdfValues(txt, 'name')[0]
        if (!appid || !name || /redistributable|steamworks|proton|runtime/i.test(name)) continue
        found.push({ name, source: 'steam', exePath: null, launchUri: `steam://rungameid/${appid}` })
      } catch {
        /* skip */
      }
    }
  }
  return found
}

function detectEpic(): DetectedGame[] {
  const dir = 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests'
  if (!fs.existsSync(dir)) return []
  const found: DetectedGame[] = []
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.item')) continue
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
      if (!j.DisplayName) continue
      const uri = `com.epicgames.launcher://apps/${encodeURIComponent(`${j.CatalogNamespace}:${j.CatalogItemId}:${j.AppName}`)}?action=launch&silent=true`
      found.push({ name: j.DisplayName, source: 'epic', exePath: j.InstallLocation && j.LaunchExecutable ? path.join(j.InstallLocation, j.LaunchExecutable) : null, launchUri: uri })
    } catch {
      /* skip */
    }
  }
  return found
}

function detectShortcuts(): DetectedGame[] {
  const found: DetectedGame[] = []
  const known: [string, string][] = [
    ['Minecraft Launcher', 'C:\\XboxGames\\Minecraft Launcher\\Content\\Minecraft.exe'],
    ['Minecraft Launcher', 'C:\\Program Files (x86)\\Minecraft Launcher\\MinecraftLauncher.exe'],
    ['Minecraft Launcher', path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Minecraft Launcher', 'MinecraftLauncher.exe')],
    ['Roblox', path.join(os.homedir(), 'AppData', 'Local', 'Roblox', 'Versions')],
    ['League of Legends', 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe']
  ]
  for (const [name, p] of known) {
    if (fs.existsSync(p) && fs.statSync(p).isFile() && !found.some((g) => g.name === name)) found.push({ name, source: 'shortcut', exePath: p, launchUri: null })
  }
  const desktop = path.join(os.homedir(), 'Desktop')
  const startMenu = path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs')
  for (const dir of [desktop, path.join(startMenu, 'Steam'), path.join(startMenu, 'Epic Games')]) {
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.url')) continue
      try {
        const txt = fs.readFileSync(path.join(dir, f), 'utf8')
        const url = txt.match(/^URL=(.+)$/m)?.[1]?.trim()
        if (url && /^(steam|com\.epicgames\.launcher):/i.test(url)) found.push({ name: f.replace(/\.url$/, ''), source: 'shortcut', exePath: null, launchUri: url })
      } catch {
        /* skip */
      }
    }
  }
  return found
}

export async function detectInstalledGames(): Promise<DetectedGame[]> {
  const all = [...(await detectSteam()), ...detectEpic(), ...detectShortcuts()]
  const existing = new Set(games.list().map((g) => g.name.toLowerCase()))
  const seen = new Set<string>()
  return all.filter((g) => {
    const k = g.name.toLowerCase()
    if (existing.has(k) || seen.has(k)) return false
    seen.add(k)
    return true
  })
}
