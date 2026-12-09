import { useEffect, useMemo, useState } from 'react'
import { Bell, Bot, Clock, Gamepad2, Play, Plus, Radar, Star, Trash2, BarChart3 } from 'lucide-react'
import { call, fmt, fromLocalInput, toLocalInput, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Textarea, cx } from '../components/ui'
import type { Game, GameSession, Reminder } from '@shared/types'

type Detected = Awaited<ReturnType<typeof call<'games.detect'>>>[number]
type Stats = Awaited<ReturnType<typeof call<'games.stats'>>>

function GameForm({ game, onClose }: { game: Partial<Game> | null; onClose: () => void }): React.JSX.Element {
  const act = useAction()
  const [g, setG] = useState<Partial<Game>>(game ?? {})
  useEffect(() => setG(game ?? {}), [game])
  return (
    <Modal
      open={!!game}
      onClose={onClose}
      title={g.id ? `Edit ${g.name}` : 'Add game'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!g.name?.trim() || (!g.exePath && !g.launchUri)}
            onClick={async () => {
              const ok = await act(() => (g.id ? call('games.update', g.id, g) : call('games.create', { ...g, name: g.name! })), 'Saved')
              if (ok) onClose()
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name">
          <Input value={g.name ?? ''} onChange={(e) => setG({ ...g, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Executable" hint="The game's .exe, or a shortcut (.lnk / .url)">
          <div className="flex gap-2">
            <Input value={g.exePath ?? ''} onChange={(e) => setG({ ...g, exePath: e.target.value || null })} />
            <Button onClick={async () => {
              const f = await call('dialog.openFile', 'Choose game executable', ['exe', 'lnk', 'url'])
              if (f) setG({ ...g, exePath: f, name: g.name || f.split(/[\\/]/).pop()!.replace(/\.(exe|lnk|url)$/i, '') })
            }}>Browse</Button>
          </div>
        </Field>
        <Field label="…or launcher URI" hint="e.g. steam://rungameid/570 or com.epicgames.launcher://apps/…">
          <Input value={g.launchUri ?? ''} onChange={(e) => setG({ ...g, launchUri: e.target.value || null })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <Input value={g.category ?? ''} onChange={(e) => setG({ ...g, category: e.target.value })} placeholder="RPG, Shooter…" />
          </Field>
          <Field label="Launch arguments">
            <Input value={g.args ?? ''} onChange={(e) => setG({ ...g, args: e.target.value })} />
          </Field>
        </div>
      </div>
    </Modal>
  )
}

export function GamesPage({ param }: { param?: string }): React.JSX.Element {
  const { navigate, confirm } = useApp()
  const act = useAction()
  const [list, setList] = useState<Game[]>([])
  const [sel, setSel] = useState<string | null>(param ?? null)
  const [editing, setEditing] = useState<Partial<Game> | null>(null)
  const [detected, setDetected] = useState<Detected[] | null>(null)
  const [pick, setPick] = useState<Set<number>>(new Set())
  const [detecting, setDetecting] = useState(false)
  const [stats, setStats] = useState<Stats | null>(null)
  const [cat, setCat] = useState('All')
  const [q, setQ] = useState('')
  const load = async (): Promise<void> => {
    setList(await call('games.list'))
    setStats(await call('games.stats'))
  }
  useEffect(() => void load(), [])
  useUiEvent((e) => e.type === 'data.changed' && e.entity === 'games' && void load())
  const cats = useMemo(() => ['All', 'Favorites', ...new Set(list.map((g) => g.category || 'Uncategorized'))], [list])
  const shown = list.filter((g) => (cat === 'All' || (cat === 'Favorites' ? g.favorite : (g.category || 'Uncategorized') === cat)) && g.name.toLowerCase().includes(q.toLowerCase()))
  const game = list.find((g) => g.id === sel)

  return (
    <div className="flex h-full">
      <div className="flex-1 overflow-y-auto min-w-0">
        <PageHeader
          icon={<Gamepad2 className="size-5" />}
          title="Games"
          subtitle="Your library, playtime and game notes — Nova never modifies games or builds cheats"
          actions={
            <>
              <Button
                icon={<Radar className="size-4" />}
                loading={detecting}
                onClick={async () => {
                  setDetecting(true)
                  const d = await act(() => call('games.detect'))
                  setDetecting(false)
                  if (d) {
                    const existing = new Set(list.map((g) => (g.launchUri ?? g.exePath ?? '').toLowerCase()))
                    const fresh = d.filter((x) => !existing.has((x.launchUri ?? x.exePath ?? '').toLowerCase()))
                    setDetected(fresh)
                    setPick(new Set(fresh.map((_, i) => i)))
                  }
                }}
              >
                Detect installed
              </Button>
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing({ category: '' })}>
                Add game
              </Button>
            </>
          }
        />
        {stats && stats.games > 0 && (
          <div className="px-8 grid grid-cols-4 gap-3 mb-5">
            <Card>
              <div className="text-xs text-muted">Games</div>
              <div className="text-2xl font-semibold">{stats.games}</div>
            </Card>
            <Card>
              <div className="text-xs text-muted">Total playtime</div>
              <div className="text-2xl font-semibold">{fmt.minutes(stats.totalMinutes)}</div>
            </Card>
            <Card>
              <div className="text-xs text-muted">Sessions</div>
              <div className="text-2xl font-semibold">{stats.sessions}</div>
            </Card>
            <Card>
              <div className="text-xs text-muted mb-1.5 flex items-center gap-1"><BarChart3 className="size-3" /> Last 7 days</div>
              <div className="flex items-end gap-1 h-10">
                {stats.last7Days.map((d) => {
                  const max = Math.max(1, ...stats.last7Days.map((x) => x.minutes))
                  return <div key={d.day} title={`${d.day}: ${fmt.minutes(d.minutes)}`} className="flex-1 bg-accent/70 rounded-sm" style={{ height: `${Math.max(4, (d.minutes / max) * 100)}%` }} />
                })}
              </div>
            </Card>
          </div>
        )}
        <div className="px-8 flex items-center gap-2 mb-4 flex-wrap">
          {cats.map((c) => (
            <button key={c} onClick={() => setCat(c)} className={cx('px-3 h-7 rounded-full text-xs border', cat === c ? 'border-accent bg-accent-soft' : 'border-line text-muted hover:text-fg')}>
              {c}
            </button>
          ))}
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search games…" className="ml-auto h-8 w-56 text-xs" />
        </div>
        <div className="px-8 pb-10 grid grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
          {list.length === 0 && (
            <div className="col-span-full">
              <Empty icon={<Gamepad2 className="size-10" />} title="No games yet">
                Use “Detect installed” to find Steam, Epic and desktop games, or add one manually.
              </Empty>
            </div>
          )}
          {shown.map((g) => (
            <Card key={g.id} onClick={() => setSel(g.id)} className={cx('cursor-pointer', sel === g.id && 'border-accent/60')}>
              <div className="flex items-start gap-3">
                <div className="size-10 rounded-lg bg-gradient-to-br from-accent/40 to-fuchsia-500/30 flex items-center justify-center font-semibold">{g.name.slice(0, 1).toUpperCase()}</div>
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate flex items-center gap-1">
                    {g.name} {g.favorite && <Star className="size-3 fill-amber-400 text-amber-400" />}
                  </div>
                  <div className="text-xs text-muted">{g.category || 'Uncategorized'} · {fmt.minutes(g.totalMinutes)}</div>
                  <div className="text-xs text-muted">Last played {fmt.rel(g.lastPlayedAt)}</div>
                </div>
                <Button
                  size="icon"
                  variant="primary"
                  title="Launch"
                  onClick={async (e) => {
                    e.stopPropagation()
                    await act(() => call('games.launch', g.id), `Launching ${g.name}`)
                  }}
                >
                  <Play className="size-4" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      </div>

      {game && <GameDetail key={game.id} game={game} onClose={() => setSel(null)} onEdit={() => setEditing(game)} onDelete={async () => {
        if (await confirm({ title: 'Remove game?', message: `Remove ${game.name} and its play history from Nova? The game itself is not uninstalled.`, danger: true, confirmLabel: 'Remove' })) {
          await act(() => call('games.delete', game.id))
          setSel(null)
        }
      }} onAssistant={async () => {
        const t = await act(async () => {
          const th = await call('threads.create', { name: `${game.name} assistant`, kind: 'chat', role: 'games' })
          await call('threads.send', th.id, `I'm playing ${game.name}. My notes so far:\n${game.notes || '(none)'}\n\nGive me a short overview of what you can help with for this game (strategies, builds, progress planning), then ask what I need.`)
          return th
        })
        if (t) navigate('threads', t.id, { newTab: true, title: t.name })
      }} />}

      <GameForm game={editing} onClose={() => setEditing(null)} />
      <Modal
        open={!!detected}
        onClose={() => setDetected(null)}
        title="Detected games"
        width={600}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDetected(null)}>Cancel</Button>
            <Button variant="primary" disabled={pick.size === 0} onClick={async () => {
              await act(() => call('games.import', detected!.filter((_, i) => pick.has(i))), `Imported ${pick.size} games`)
              setDetected(null)
            }}>
              Import {pick.size}
            </Button>
          </>
        }
      >
        {detected?.length === 0 ? (
          <div className="text-sm text-muted">No new games found. Steam, Epic Games and Start-menu/desktop game shortcuts were scanned.</div>
        ) : (
          <div className="max-h-96 overflow-y-auto space-y-1">
            {detected?.map((d, i) => (
              <label key={i} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-panel-2 text-sm">
                <input type="checkbox" checked={pick.has(i)} onChange={(e) => {
                  const n = new Set(pick)
                  if (e.target.checked) n.add(i)
                  else n.delete(i)
                  setPick(n)
                }} />
                <span className="flex-1 truncate">{d.name}</span>
                <Badge>{d.source}</Badge>
              </label>
            ))}
          </div>
        )}
      </Modal>
    </div>
  )
}

function GameDetail({ game, onClose, onEdit, onDelete, onAssistant }: { game: Game; onClose: () => void; onEdit: () => void; onDelete: () => void; onAssistant: () => void }): React.JSX.Element {
  const act = useAction()
  const [notes, setNotes] = useState(game.notes)
  const [sessions, setSessions] = useState<GameSession[]>([])
  const [rems, setRems] = useState<Reminder[]>([])
  const [mins, setMins] = useState('60')
  const [sessNote, setSessNote] = useState('')
  const [remTitle, setRemTitle] = useState('')
  const [remAt, setRemAt] = useState('')
  const load = async (): Promise<void> => {
    setSessions(await call('games.sessions', game.id))
    setRems((await call('reminders.list')).filter((r) => r.gameId === game.id && !r.completed))
  }
  useEffect(() => void load(), [game.id])
  useEffect(() => {
    if (notes === game.notes) return
    const t = setTimeout(() => void call('games.update', game.id, { notes }), 700)
    return () => clearTimeout(t)
  }, [notes, game.id, game.notes])
  return (
    <div className="w-[380px] border-l border-line bg-panel overflow-y-auto shrink-0">
      <div className="p-5 space-y-5">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <div className="text-lg font-semibold truncate">{game.name}</div>
            <div className="text-xs text-muted truncate">{game.launchUri ?? game.exePath}</div>
          </div>
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon={<Play className="size-4" />} onClick={() => void act(() => call('games.launch', game.id), `Launching ${game.name}`)}>Play</Button>
          <Button icon={<Bot className="size-4" />} onClick={onAssistant}>Game assistant</Button>
          <Button size="icon" variant="ghost" title="Favorite" onClick={() => void act(() => call('games.update', game.id, { favorite: !game.favorite }))}>
            <Star className={cx('size-4', game.favorite && 'fill-amber-400 text-amber-400')} />
          </Button>
          <Button size="sm" variant="ghost" onClick={onEdit}>Edit</Button>
          <Button size="sm" variant="ghost" onClick={onDelete}><Trash2 className="size-3.5" /></Button>
        </div>
        <Field label="Game notes (goals, builds, progress)">
          <Textarea rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <div>
          <div className="text-xs uppercase tracking-wide text-muted mb-2 flex items-center gap-1"><Clock className="size-3" /> Log a session</div>
          <div className="flex gap-2">
            <Input type="number" min={1} value={mins} onChange={(e) => setMins(e.target.value)} className="w-20" />
            <Input value={sessNote} onChange={(e) => setSessNote(e.target.value)} placeholder="What did you do?" />
            <Button onClick={async () => {
              const m = parseInt(mins, 10)
              if (!m) return
              await act(() => call('games.logSession', game.id, m, sessNote), 'Session logged')
              setSessNote('')
              void load()
            }}>Log</Button>
          </div>
          <div className="mt-3 space-y-1">
            {sessions.slice(0, 15).map((s) => (
              <div key={s.id} className="group flex items-center gap-2 text-xs">
                <span className="text-muted w-24">{fmt.date(s.startedAt)}</span>
                <span className="w-14">{fmt.minutes(s.minutes)}</span>
                <span className="flex-1 truncate text-muted">{s.notes}</span>
                <button className="opacity-0 group-hover:opacity-100 text-muted hover:text-red-400" onClick={async () => { await act(() => call('games.deleteSession', s.id)); void load() }}>
                  <Trash2 className="size-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="text-xs uppercase tracking-wide text-muted mb-2 flex items-center gap-1"><Bell className="size-3" /> Gaming reminders</div>
          <div className="flex gap-2">
            <Input value={remTitle} onChange={(e) => setRemTitle(e.target.value)} placeholder="Daily quest, event…" />
            <Input type="datetime-local" value={remAt} onChange={(e) => setRemAt(e.target.value)} className="w-44" />
          </div>
          <Button size="sm" className="mt-2" disabled={!remTitle.trim()} onClick={async () => {
            await act(() => call('reminders.create', { title: remTitle, dueAt: fromLocalInput(remAt), gameId: game.id, category: 'Gaming' }), 'Reminder added')
            setRemTitle('')
            setRemAt(toLocalInput(null))
            void load()
          }}>Add reminder</Button>
          <div className="mt-2 space-y-1">
            {rems.map((r) => (
              <div key={r.id} className="flex items-center gap-2 text-xs">
                <input type="checkbox" onChange={async () => { await call('reminders.complete', r.id, true); void load() }} />
                <span className="flex-1">{r.title}</span>
                <span className="text-muted">{fmt.dateTime(r.dueAt)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}


