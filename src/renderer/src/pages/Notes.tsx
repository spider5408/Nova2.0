import { useEffect, useMemo, useRef, useState } from 'react'
import { Bold, CheckSquare, Code, Eye, FolderPlus, Hash, Heading2, Italic, List, ListTodo, NotebookPen, Pencil, Pin, Plus, Sparkles, Star, Trash2, Wand2 } from 'lucide-react'
import { call, fmt, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { Markdown, toggleTaskInMarkdown } from '../components/Markdown'
import { Button, Empty, Input, Modal, Select, Spinner, cx } from '../components/ui'
import type { Note } from '@shared/types'

type NoteAiAction = 'summarize' | 'rewrite' | 'study_notes' | 'extract_tasks' | 'organize' | 'ask'

type AiResult = Awaited<ReturnType<typeof call<'notes.ai'>>>

export function NotesPage({ param }: { param?: string }): React.JSX.Element {
  const { confirm, toast } = useApp()
  const act = useAction()
  const [list, setList] = useState<Note[]>([])
  const [folders, setFolders] = useState<string[]>([])
  const [folder, setFolder] = useState<string>('__all')
  const [tag, setTag] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<string | null>(param ?? null)
  const [draft, setDraft] = useState<Note | null>(null)
  const [mode, setMode] = useState<'edit' | 'preview' | 'split'>('split')
  const [ai, setAi] = useState<{ title: string; result: AiResult } | null>(null)
  const [aiBusy, setAiBusy] = useState<string | null>(null)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const taRef = useRef<HTMLTextAreaElement>(null)

  const load = async (): Promise<void> => {
    setList(await call('notes.list'))
    setFolders(await call('notes.folders'))
  }
  useEffect(() => void load(), [])
  useUiEvent((e) => e.type === 'data.changed' && e.entity === 'notes' && void load())

  const note = list.find((n) => n.id === sel) ?? null
  useEffect(() => {
    setDraft(note ? { ...note } : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, note?.updatedAt])

  // Autosave
  useEffect(() => {
    if (!draft || !note) return
    if (draft.title === note.title && draft.content === note.content && draft.folder === note.folder && draft.tags.join() === note.tags.join()) return
    const t = setTimeout(() => void call('notes.update', draft.id, { title: draft.title, content: draft.content, folder: draft.folder, tags: draft.tags }), 600)
    return () => clearTimeout(t)
  }, [draft, note])

  const tags = useMemo(() => [...new Set(list.flatMap((n) => n.tags))].sort(), [list])
  const shown = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    return list
      .filter((n) => (folder === '__all' ? true : folder === '__pinned' ? n.pinned : folder === '__fav' ? n.favorite : n.folder === folder))
      .filter((n) => !tag || n.tags.includes(tag))
      .filter((n) => terms.every((t) => `${n.title}\n${n.content}\n${n.tags.join(' ')}`.toLowerCase().includes(t)))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
  }, [list, folder, tag, q])

  const create = async (): Promise<void> => {
    const n = await act(() => call('notes.create', { title: 'Untitled note', content: '', folder: folder.startsWith('__') ? '' : folder }))
    if (n) {
      await load()
      setSel(n.id)
      setMode('edit')
    }
  }

  const wrap = (before: string, after = before, linePrefix = false): void => {
    const ta = taRef.current
    if (!ta || !draft) return
    const { selectionStart: s, selectionEnd: e } = ta
    const v = draft.content
    let next: string
    if (linePrefix) {
      const ls = v.lastIndexOf('\n', s - 1) + 1
      next = v.slice(0, ls) + before + v.slice(ls)
    } else next = v.slice(0, s) + before + v.slice(s, e) + after + v.slice(e)
    setDraft({ ...draft, content: next })
    requestAnimationFrame(() => {
      ta.focus()
      ta.selectionStart = s + before.length
      ta.selectionEnd = e + before.length
    })
  }

  const runAi = async (action: NoteAiAction, label: string, question?: string): Promise<void> => {
    const ids = checked.size ? [...checked] : note ? [note.id] : []
    if (!ids.length && action !== 'organize') return toast('warning', 'Select a note first')
    setAiBusy(action)
    const r = await act(() => call('notes.ai', action, action === 'organize' && !checked.size ? [] : ids, question))
    setAiBusy(null)
    if (r) setAi({ title: label, result: r })
  }

  return (
    <div className="flex h-full">
      {/* Folders */}
      <div className="w-52 border-r border-line bg-panel p-3 space-y-0.5 shrink-0 overflow-y-auto">
        {[
          ['__all', 'All notes'],
          ['__pinned', 'Pinned'],
          ['__fav', 'Favorites']
        ].map(([id, label]) => (
          <button key={id} onClick={() => setFolder(id)} className={cx('w-full text-left rounded-lg px-2.5 py-1.5 text-sm', folder === id ? 'bg-accent-soft' : 'hover:bg-panel-2 text-muted')}>
            {label}
          </button>
        ))}
        <div className="flex items-center justify-between px-2.5 pt-4 pb-1 text-xs uppercase tracking-wide text-muted">
          Folders
          <button title="New folder" onClick={async () => {
            const name = window.prompt('Folder name')
            if (name) { await act(() => call('notes.addFolder', name)); void load() }
          }}>
            <FolderPlus className="size-3.5" />
          </button>
        </div>
        {folders.map((f) => (
          <div key={f} className={cx('group flex items-center rounded-lg', folder === f ? 'bg-accent-soft' : 'hover:bg-panel-2')}>
            <button onClick={() => setFolder(f)} className={cx('flex-1 text-left px-2.5 py-1.5 text-sm truncate', folder !== f && 'text-muted')}>{f}</button>
            <button className="opacity-0 group-hover:opacity-100 px-1 text-muted hover:text-fg" title="Rename" onClick={async () => {
              const to = window.prompt('Rename folder', f)
              if (to && to !== f) { await act(() => call('notes.renameFolder', f, to)); if (folder === f) setFolder(to); void load() }
            }}><Pencil className="size-3" /></button>
            <button className="opacity-0 group-hover:opacity-100 px-1 text-muted hover:text-red-400" title="Delete folder" onClick={async () => {
              if (await confirm({ title: 'Delete folder?', message: `Notes in “${f}” are kept and moved out of the folder.` })) { await act(() => call('notes.deleteFolder', f)); setFolder('__all'); void load() }
            }}><Trash2 className="size-3" /></button>
          </div>
        ))}
        {tags.length > 0 && <div className="px-2.5 pt-4 pb-1 text-xs uppercase tracking-wide text-muted">Tags</div>}
        <div className="flex flex-wrap gap-1 px-2">
          {tags.map((t) => (
            <button key={t} onClick={() => setTag(tag === t ? null : t)} className={cx('px-2 h-6 rounded-full text-xs border', tag === t ? 'border-accent bg-accent-soft' : 'border-line text-muted')}>#{t}</button>
          ))}
        </div>
      </div>

      {/* List */}
      <div className="w-72 border-r border-line flex flex-col shrink-0">
        <div className="p-3 flex gap-2 border-b border-line">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes…" className="h-8 text-xs" />
          <Button size="icon" variant="primary" title="New note" onClick={() => void create()}><Plus className="size-4" /></Button>
        </div>
        {checked.size > 0 && (
          <div className="px-3 py-2 text-xs flex items-center gap-2 border-b border-line bg-accent-soft">
            {checked.size} selected for AI <button className="ml-auto text-muted" onClick={() => setChecked(new Set())}>clear</button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto">
          {shown.map((n) => (
            <div key={n.id} onClick={() => setSel(n.id)} className={cx('group px-3 py-2.5 border-b border-line/50 cursor-pointer', sel === n.id ? 'bg-accent-soft' : 'hover:bg-panel-2/60')}>
              <div className="flex items-center gap-1.5">
                <input type="checkbox" className="opacity-40 group-hover:opacity-100" checked={checked.has(n.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => {
                  const s = new Set(checked)
                  if (e.target.checked) s.add(n.id)
                  else s.delete(n.id)
                  setChecked(s)
                }} />
                <span className="font-medium text-sm truncate flex-1">{n.title || 'Untitled'}</span>
                {n.pinned && <Pin className="size-3 text-accent" />}
                {n.favorite && <Star className="size-3 fill-amber-400 text-amber-400" />}
              </div>
              <div className="text-xs text-muted line-clamp-2 mt-0.5">{n.content.replace(/[#*`>-]/g, '').slice(0, 140) || 'Empty note'}</div>
              <div className="text-[11px] text-muted mt-1">{fmt.rel(n.updatedAt)}{n.folder && ` · ${n.folder}`}</div>
            </div>
          ))}
          {shown.length === 0 && <div className="p-6 text-center text-xs text-muted">No notes</div>}
        </div>
      </div>

      {/* Editor */}
      <div className="flex-1 flex flex-col min-w-0">
        {!draft ? (
          <Empty icon={<NotebookPen className="size-10" />} title="Notes" action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => void create()}>New note</Button>}>
            Markdown notes with folders, tags, checklists and AI actions.
          </Empty>
        ) : (
          <>
            <div className="flex items-center gap-1 px-3 h-11 border-b border-line">
              {[
                [Heading2, () => wrap('## ', '', true), 'Heading'],
                [Bold, () => wrap('**'), 'Bold'],
                [Italic, () => wrap('_'), 'Italic'],
                [Code, () => wrap('`'), 'Code'],
                [List, () => wrap('- ', '', true), 'List'],
                [CheckSquare, () => wrap('- [ ] ', '', true), 'Checklist item']
              ].map(([Icon, fn, title], i) => {
                const I = Icon as typeof Bold
                return <Button key={i} size="icon" variant="ghost" title={title as string} onClick={fn as () => void}><I className="size-4" /></Button>
              })}
              <div className="w-px h-5 bg-line mx-1" />
              <Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className="h-7 text-xs">
                <option value="edit">Edit</option>
                <option value="split">Split</option>
                <option value="preview">Preview</option>
              </Select>
              <div className="flex-1" />
              <Button size="icon" variant="ghost" title={draft.pinned ? 'Unpin' : 'Pin'} onClick={() => void act(() => call('notes.update', draft.id, { pinned: !draft.pinned }))}>
                <Pin className={cx('size-4', draft.pinned && 'text-accent')} />
              </Button>
              <Button size="icon" variant="ghost" title="Favorite" onClick={() => void act(() => call('notes.update', draft.id, { favorite: !draft.favorite }))}>
                <Star className={cx('size-4', draft.favorite && 'fill-amber-400 text-amber-400')} />
              </Button>
              <Button size="icon" variant="ghost" title="Delete" onClick={async () => {
                if (await confirm({ title: 'Delete note?', message: `“${draft.title}” will be permanently deleted.`, danger: true, confirmLabel: 'Delete' })) {
                  await act(() => call('notes.delete', draft.id))
                  setSel(null)
                }
              }}><Trash2 className="size-4" /></Button>
            </div>
            <div className="px-6 pt-4 space-y-2">
              <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="w-full bg-transparent outline-none text-2xl font-semibold" placeholder="Title" />
              <div className="flex items-center gap-2 text-xs">
                <Select value={draft.folder} onChange={(e) => setDraft({ ...draft, folder: e.target.value })} className="h-7 text-xs">
                  <option value="">No folder</option>
                  {folders.map((f) => <option key={f}>{f}</option>)}
                </Select>
                <Hash className="size-3.5 text-muted" />
                <input
                  defaultValue={draft.tags.join(', ')}
                  key={draft.id}
                  onBlur={(e) => setDraft({ ...draft, tags: e.target.value.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean) })}
                  placeholder="tags, comma separated"
                  className="flex-1 bg-transparent outline-none text-muted"
                />
                <span className="text-muted">Saved {fmt.rel(note?.updatedAt)}</span>
              </div>
            </div>
            <div className={cx('flex-1 min-h-0 grid gap-0 mt-2', mode === 'split' ? 'grid-cols-2' : 'grid-cols-1')}>
              {mode !== 'preview' && (
                <textarea
                  ref={taRef}
                  value={draft.content}
                  onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                  className="resize-none bg-transparent outline-none px-6 py-3 font-mono text-sm leading-relaxed border-r border-line"
                  placeholder="Write in Markdown…  Use - [ ] for checklist items."
                />
              )}
              {mode !== 'edit' && (
                <div className="overflow-y-auto px-6 py-3">
                  <Markdown text={draft.content} onToggleTask={(i, c) => setDraft({ ...draft, content: toggleTaskInMarkdown(draft.content, i, c) })} />
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* AI panel */}
      <div className="w-56 border-l border-line bg-panel p-3 space-y-1.5 shrink-0">
        <div className="text-xs uppercase tracking-wide text-muted mb-2 flex items-center gap-1.5"><Sparkles className="size-3.5 text-accent" /> AI actions</div>
        <div className="text-[11px] text-muted mb-2">Applies to {checked.size ? `${checked.size} checked notes` : 'the open note'}.</div>
        {([
          ['summarize', 'Summarize'],
          ['rewrite', 'Rewrite & clean up'],
          ['study_notes', 'Make study notes'],
          ['extract_tasks', 'Extract tasks → reminders']
        ] as const).map(([a, label]) => (
          <Button key={a} size="sm" variant="ghost" className="w-full" loading={aiBusy === a} icon={<Wand2 className="size-3.5" />} onClick={() => void runAi(a, label)}>{label}</Button>
        ))}
        <Button size="sm" variant="ghost" className="w-full" loading={aiBusy === 'ask'} icon={<Eye className="size-3.5" />} onClick={() => {
          const qq = window.prompt('Ask a question about these notes')
          if (qq) void runAi('ask', `Q: ${qq}`, qq)
        }}>Ask about notes</Button>
        <Button size="sm" variant="ghost" className="w-full" loading={aiBusy === 'organize'} icon={<ListTodo className="size-3.5" />} onClick={() => void runAi('organize', 'Organize notes')}>Organize {checked.size ? 'selected' : 'all'}</Button>
        <div className="text-[11px] text-muted pt-2">Uses your Anthropic API key and the utility model in Settings.</div>
      </div>

      <AiResultModal ai={ai} note={draft} onClose={() => setAi(null)} onReplace={(text) => draft && setDraft({ ...draft, content: text })} onSaveNew={async (title, text) => {
        const n = await act(() => call('notes.create', { title, content: text, folder: draft?.folder ?? '' }), 'Saved as new note')
        if (n) { await load(); setSel(n.id) }
      }} onReload={load} />
      {aiBusy && <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-panel border border-line rounded-full px-4 py-2 text-xs flex items-center gap-2 shadow-xl"><Spinner /> Nova is working on your notes…</div>}
    </div>
  )
}

function AiResultModal({ ai, note, onClose, onReplace, onSaveNew, onReload }: { ai: { title: string; result: AiResult } | null; note: Note | null; onClose: () => void; onReplace: (t: string) => void; onSaveNew: (title: string, t: string) => void; onReload: () => Promise<void> }): React.JSX.Element {
  const act = useAction()
  const [taskPick, setTaskPick] = useState<Set<number>>(new Set())
  const [propPick, setPropPick] = useState<Set<number>>(new Set())
  useEffect(() => {
    setTaskPick(new Set(ai?.result.tasks?.map((_, i) => i) ?? []))
    setPropPick(new Set(ai?.result.proposal?.map((_, i) => i) ?? []))
  }, [ai])
  const r = ai?.result
  return (
    <Modal open={!!ai} onClose={onClose} title={ai?.title ?? ''} width={720} footer={
      <>
        <Button variant="ghost" onClick={onClose}>Close</Button>
        {r?.text && note && <Button onClick={() => { onReplace(r.text!); onClose() }}>Replace note content</Button>}
        {r?.text && <Button variant="primary" onClick={() => { onSaveNew(`${ai!.title}${note ? ` — ${note.title}` : ''}`, r.text!); onClose() }}>Save as new note</Button>}
        {r?.tasks && <Button variant="primary" disabled={!taskPick.size} onClick={async () => {
          const list = r.tasks!.filter((_, i) => taskPick.has(i))
          await act(async () => {
            for (const t of list) {
              const parsed = t.due ? await call('reminders.parse', t.due) : { dueAt: null }
              await call('reminders.create', { title: t.title, dueAt: parsed.dueAt, priority: t.priority })
            }
          }, `Created ${list.length} reminders`)
          onClose()
        }}>Create {taskPick.size} reminders</Button>}
        {r?.proposal && <Button variant="primary" disabled={!propPick.size} onClick={async () => {
          await act(async () => {
            for (const [i, p] of r.proposal!.entries()) if (propPick.has(i)) await call('notes.update', p.id, { title: p.title, folder: p.folder, tags: p.tags })
          }, 'Notes organized')
          await onReload()
          onClose()
        }}>Apply {propPick.size} changes</Button>}
      </>
    }>
      <div className="max-h-[60vh] overflow-y-auto">
        {r?.text && <Markdown text={r.text} />}
        {r?.tasks && (r.tasks.length === 0 ? <div className="text-sm text-muted">No tasks found.</div> : r.tasks.map((t, i) => (
          <label key={i} className="flex items-center gap-3 py-1.5 text-sm">
            <input type="checkbox" checked={taskPick.has(i)} onChange={(e) => { const s = new Set(taskPick); if (e.target.checked) s.add(i); else s.delete(i); setTaskPick(s) }} />
            <span className="flex-1">{t.title}</span>
            {t.due && <span className="text-xs text-muted">{t.due}</span>}
            <span className="text-xs text-muted">{t.priority}</span>
          </label>
        )))}
        {r?.proposal && r.proposal.map((p, i) => (
          <label key={i} className="flex items-center gap-3 py-1.5 text-sm">
            <input type="checkbox" checked={propPick.has(i)} onChange={(e) => { const s = new Set(propPick); if (e.target.checked) s.add(i); else s.delete(i); setPropPick(s) }} />
            <span className="flex-1 truncate">{p.title}</span>
            <span className="text-xs text-accent">{p.folder || '—'}</span>
            <span className="text-xs text-muted truncate max-w-48">{p.tags.map((t) => `#${t}`).join(' ')}</span>
          </label>
        ))}
      </div>
    </Modal>
  )
}
