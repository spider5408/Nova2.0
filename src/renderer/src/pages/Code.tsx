import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Code2, File, FilePlus, Folder, GitBranch, GitCommit, RefreshCw, RotateCcw, Save, TerminalSquare, Undo2, Bot } from 'lucide-react'
import { call, useUiEvent } from '../lib/api'
import { useApp, useAction } from '../lib/app-state'
import { CodeEditor, DiffView } from '../components/Editor'
import { Badge, Button, Empty, Input, Select, Spinner, Textarea, cx } from '../components/ui'
import type { DirEntry, GitStatus, Project } from '@shared/types'

function Tree({ root, onOpen, active, refreshKey }: { root: string; onOpen: (p: string) => void; active?: string; refreshKey: number }): React.JSX.Element {
  const [open, setOpen] = useState<Record<string, DirEntry[] | undefined>>({})
  const load = useCallback(async (dir: string) => {
    const entries = await call('files.list', dir, false)
    setOpen((o) => ({ ...o, [dir]: entries }))
  }, [])
  useEffect(() => {
    setOpen({})
    void load(root)
  }, [root, load, refreshKey])
  const render = (dir: string, depth: number): React.ReactNode =>
    open[dir]?.map((e) => (
      <div key={e.path}>
        <button
          onClick={() => (e.isDir ? (open[e.path] ? setOpen((o) => ({ ...o, [e.path]: undefined })) : void load(e.path)) : onOpen(e.path))}
          className={cx('w-full flex items-center gap-1.5 h-6 text-xs rounded hover:bg-panel-2 pr-2', active === e.path && 'bg-accent-soft text-fg')}
          style={{ paddingLeft: depth * 12 + 6 }}
        >
          {e.isDir ? open[e.path] ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" /> : <span className="w-3" />}
          {e.isDir ? <Folder className="size-3.5 text-accent shrink-0" /> : <File className="size-3.5 text-muted shrink-0" />}
          <span className="truncate">{e.name}</span>
        </button>
        {e.isDir && open[e.path] && render(e.path, depth + 1)}
      </div>
    ))
  return <div className="py-1">{render(root, 0)}</div>
}

export function CodePage({ param }: { param?: string }): React.JSX.Element {
  const { navigate, confirm, toast } = useApp()
  const act = useAction()
  const [projects, setProjects] = useState<Project[]>([])
  const project = projects.find((p) => p.id === param)
  const [file, setFile] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [saved, setSaved] = useState('')
  const [git, setGit] = useState<GitStatus | null>(null)
  const [diffFile, setDiffFile] = useState<{ path: string; before: string; after: string } | null>(null)
  const [bottom, setBottom] = useState<'terminal' | 'git' | null>('git')
  const [cmd, setCmd] = useState('')
  const [term, setTerm] = useState<{ cmd: string; out: string; code: number | null }[]>([])
  const [running, setRunning] = useState(false)
  const [commitMsg, setCommitMsg] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const termRef = useRef<HTMLDivElement>(null)

  useEffect(() => void call('projects.list').then(setProjects), [])
  const refreshGit = useCallback(async () => {
    if (project) setGit(await call('git.status', project.path).catch(() => null))
  }, [project])
  useEffect(() => {
    setFile(null)
    setDiffFile(null)
    void refreshGit()
    if (project) void call('projects.touch', project.id)
  }, [project, refreshGit])
  useUiEvent((e) => {
    if (e.type === 'thread.fileChange' && project && e.change.path.toLowerCase().startsWith(project.path.toLowerCase())) {
      void refreshGit()
      setRefreshKey((k) => k + 1)
      if (file && e.change.path.toLowerCase() === file.toLowerCase() && content === saved) void openFile(file)
    }
  })
  useEffect(() => {
    termRef.current?.scrollTo(0, termRef.current.scrollHeight)
  }, [term])

  const openFile = async (p: string): Promise<void> => {
    if (file && content !== saved && !(await confirm({ title: 'Discard unsaved changes?', message: file, danger: true, confirmLabel: 'Discard' }))) return
    const r = await act(() => call('files.read', p))
    if (!r) return
    if (r.binary) {
      toast('warning', 'Binary or very large file — opening with the default app')
      void call('files.open', p)
      return
    }
    setDiffFile(null)
    setFile(p)
    setContent(r.content)
    setSaved(r.content)
  }
  const save = async (): Promise<void> => {
    if (!file) return
    await act(() => call('files.write', file, content), 'Saved')
    setSaved(content)
    void refreshGit()
  }
  const showDiff = async (rel: string): Promise<void> => {
    if (!project) return
    const abs = await call('path.join', project.path, rel)
    const before = await call('git.headContent', project.path, rel)
    const cur = await call('files.read', abs).catch(() => ({ content: '', binary: false, size: 0 }))
    setDiffFile({ path: rel, before, after: cur.content })
  }
  const runCmd = async (): Promise<void> => {
    if (!project || !cmd.trim()) return
    const c = cmd.trim()
    setCmd('')
    setRunning(true)
    const r = await act(() => call('terminal.run', project.path, c))
    setRunning(false)
    setTerm((t) => [...t, { cmd: c, out: r ? `${r.stdout}${r.stderr}` : '', code: r?.code ?? null }])
    void refreshGit()
    setRefreshKey((k) => k + 1)
  }

  if (!project) {
    return (
      <div className="h-full overflow-y-auto">
        <Empty icon={<Code2 className="size-10" />} title="Code workspace">
          Choose a project to browse files, edit code with Monaco, view git changes and diffs, commit and run commands.
        </Empty>
        <div className="max-w-md mx-auto space-y-2 px-6">
          {projects.map((p) => (
            <button key={p.id} onClick={() => navigate('code', p.id)} className="w-full text-left rounded-xl border border-line bg-panel px-4 py-3 hover:border-accent/50">
              <div className="font-medium">{p.name}</div>
              <div className="text-xs text-muted truncate">{p.path}</div>
            </button>
          ))}
          <Button className="w-full justify-center" onClick={() => navigate('projects', 'open')}>
            Open a folder…
          </Button>
        </div>
      </div>
    )
  }

  const rel = (p: string): string => p.slice(project.path.length + 1)
  return (
    <div className="flex h-full min-h-0">
      <div className="w-64 border-r border-line bg-panel flex flex-col shrink-0">
        <div className="flex items-center gap-1 px-2 h-10 border-b border-line">
          <Select value={project.id} onChange={(e) => navigate('code', e.target.value)} className="h-7 text-xs flex-1 min-w-0">
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Button
            size="icon"
            variant="ghost"
            title="New file"
            onClick={async () => {
              const name = window.prompt('New file path (relative to project):')
              if (!name) return
              const abs = await call('path.join', project.path, name)
              await act(() => call('files.write', abs, ''))
              setRefreshKey((k) => k + 1)
              void openFile(abs)
            }}
          >
            <FilePlus className="size-4" />
          </Button>
          <Button size="icon" variant="ghost" title="Refresh" onClick={() => setRefreshKey((k) => k + 1)}>
            <RefreshCw className="size-3.5" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto">
          <Tree root={project.path} onOpen={(p) => void openFile(p)} active={file ?? undefined} refreshKey={refreshKey} />
        </div>
        <Button
          variant="ghost"
          className="m-2 justify-center"
          icon={<Bot className="size-4" />}
          onClick={async () => {
            const goal = window.prompt('What should the Developer Agent do in this project?')
            if (!goal) return
            const t = await act(async () => {
              const th = await call('threads.create', { name: goal.slice(0, 60), kind: 'thread', role: 'developer', projectId: project.id })
              await call('threads.send', th.id, goal)
              return th
            })
            if (t) navigate('threads', t.id, { newTab: true, title: t.name })
          }}
        >
          Ask an agent
        </Button>
      </div>

      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex items-center gap-2 h-10 px-3 border-b border-line text-xs">
          {diffFile ? (
            <>
              <Badge color="#60a5fa">diff</Badge>
              <span className="font-mono truncate">{diffFile.path}</span>
              <span className="text-muted">HEAD ↔ working tree</span>
              <div className="flex-1" />
              <Button size="sm" variant="ghost" onClick={() => setDiffFile(null)}>
                Close diff
              </Button>
            </>
          ) : file ? (
            <>
              <span className="font-mono truncate">{rel(file)}</span>
              {content !== saved && <span className="size-2 rounded-full bg-amber-400" title="Unsaved" />}
              <div className="flex-1" />
              <Button size="sm" variant={content !== saved ? 'primary' : 'ghost'} icon={<Save className="size-3.5" />} onClick={() => void save()} disabled={content === saved}>
                Save (Ctrl+S)
              </Button>
            </>
          ) : (
            <span className="text-muted">Select a file</span>
          )}
        </div>
        <div className="flex-1 min-h-0">
          {diffFile ? (
            <DiffView path={diffFile.path} before={diffFile.before} after={diffFile.after} />
          ) : file ? (
            <CodeEditor path={file} value={content} onChange={setContent} onSave={() => void save()} />
          ) : (
            <Empty icon={<Code2 className="size-8" />} title={project.name}>
              {project.path}
            </Empty>
          )}
        </div>

        <div className="border-t border-line shrink-0">
          <div className="flex items-center gap-1 px-2 h-9 bg-panel">
            <button onClick={() => setBottom(bottom === 'git' ? null : 'git')} className={cx('flex items-center gap-1.5 px-2.5 h-7 rounded text-xs', bottom === 'git' ? 'bg-panel-2 text-fg' : 'text-muted')}>
              <GitBranch className="size-3.5" /> Git {git?.isRepo && `· ${git.branch} · ${git.files.length}`}
            </button>
            <button onClick={() => setBottom(bottom === 'terminal' ? null : 'terminal')} className={cx('flex items-center gap-1.5 px-2.5 h-7 rounded text-xs', bottom === 'terminal' ? 'bg-panel-2 text-fg' : 'text-muted')}>
              <TerminalSquare className="size-3.5" /> Terminal
            </button>
          </div>
          {bottom === 'terminal' && (
            <div className="h-56 flex flex-col bg-[#07070b]">
              <div ref={termRef} className="flex-1 overflow-y-auto p-3 font-mono text-xs space-y-2">
                {term.map((t, i) => (
                  <div key={i}>
                    <div className="text-accent">PS {project.name}&gt; {t.cmd}</div>
                    <pre className="whitespace-pre-wrap text-[#cfcfd8]">{t.out}</pre>
                    {t.code !== 0 && <div className="text-red-400">exit {t.code}</div>}
                  </div>
                ))}
                {running && <Spinner />}
              </div>
              <div className="flex items-center gap-2 px-3 pb-2">
                <span className="font-mono text-xs text-accent">&gt;</span>
                <input
                  value={cmd}
                  onChange={(e) => setCmd(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void runCmd()}
                  placeholder="Run a command in the project folder (e.g. npm test)"
                  className="flex-1 bg-transparent outline-none font-mono text-xs"
                  disabled={running}
                />
              </div>
            </div>
          )}
          {bottom === 'git' && (
            <div className="h-56 flex bg-panel">
              {!git?.isRepo ? (
                <div className="flex-1 flex items-center justify-center gap-3 text-sm text-muted">
                  Not a git repository.
                  <Button size="sm" onClick={() => void act(() => call('git.init', project.path).then(refreshGit), 'Initialized git')}>
                    Initialize git
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex-1 overflow-y-auto p-2">
                    {git.files.length === 0 && <div className="text-xs text-muted p-3">Working tree clean.</div>}
                    {git.files.map((f) => (
                      <div key={f.path} className="group flex items-center gap-2 h-7 px-2 rounded hover:bg-panel-2 text-xs">
                        <span className={cx('font-mono w-5', f.workTree === '?' ? 'text-emerald-400' : f.workTree === 'D' || f.index === 'D' ? 'text-red-400' : 'text-amber-400')}>
                          {f.index === '?' ? 'U' : (f.index + f.workTree).trim()}
                        </span>
                        <button className="truncate flex-1 text-left font-mono" onClick={() => void showDiff(f.path)}>
                          {f.path}
                        </button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="opacity-0 group-hover:opacity-100"
                          title="Revert this file"
                          icon={<Undo2 className="size-3.5" />}
                          onClick={async () => {
                            if (await confirm({ title: 'Revert file?', message: `Discard all uncommitted changes to ${f.path}?${f.workTree === '?' ? '\nThis untracked file will be deleted.' : ''}`, danger: true, confirmLabel: 'Revert' })) {
                              await act(() => call('git.revertFile', project.path, f.path), 'Reverted')
                              void refreshGit()
                              setRefreshKey((k) => k + 1)
                            }
                          }}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="w-80 border-l border-line p-3 space-y-2">
                    <div className="flex gap-2">
                      <Select
                        value={git.branch}
                        className="h-7 text-xs flex-1"
                        onChange={async (e) => {
                          await act(() => call('git.checkout', project.path, e.target.value), `Switched to ${e.target.value}`)
                          void refreshGit()
                          setRefreshKey((k) => k + 1)
                        }}
                      >
                        {git.branches.map((b) => (
                          <option key={b}>{b}</option>
                        ))}
                        {!git.branches.includes(git.branch) && <option>{git.branch}</option>}
                      </Select>
                      <Button
                        size="sm"
                        icon={<GitBranch className="size-3.5" />}
                        onClick={async () => {
                          const name = window.prompt('New branch name')
                          if (name) {
                            await act(() => call('git.createBranch', project.path, name), `Created ${name}`)
                            void refreshGit()
                          }
                        }}
                      >
                        Branch
                      </Button>
                    </div>
                    <Textarea rows={3} value={commitMsg} onChange={(e) => setCommitMsg(e.target.value)} placeholder="Commit message" className="text-xs" />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        icon={<GitCommit className="size-3.5" />}
                        disabled={!commitMsg.trim() || git.files.length === 0}
                        onClick={async () => {
                          if (await confirm({ title: 'Create commit?', message: `Commit ${git.files.length} changed file(s) on ${git.branch}:\n\n${commitMsg}`, confirmLabel: 'Commit' })) {
                            await act(() => call('git.commit', project.path, commitMsg), 'Committed')
                            setCommitMsg('')
                            void refreshGit()
                          }
                        }}
                      >
                        Commit all
                      </Button>
                      <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => void refreshGit()}>
                        Refresh
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function FilesPage(): React.JSX.Element {
  const { confirm, updateSettings, settings } = useApp()
  const act = useAction()
  const [roots, setRoots] = useState<string[]>([])
  const [dir, setDir] = useState<string>('')
  const [entries, setEntries] = useState<DirEntry[]>([])
  const [preview, setPreview] = useState<{ path: string; content: string; dirty: string } | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    void call('files.roots').then((r) => {
      setRoots(r)
      if (!dir && r[0]) setDir(r[0])
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings])
  const load = useCallback(async () => {
    if (dir) setEntries((await act(() => call('files.list', dir, false))) ?? [])
  }, [dir, act])
  useEffect(() => void load(), [load])
  const crumbs = dir.split(/[\\/]/).filter(Boolean)
  const shown = entries.filter((e) => !q || e.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="flex h-full">
      <div className="w-60 border-r border-line bg-panel p-3 space-y-1 shrink-0">
        <div className="text-xs uppercase tracking-wide text-muted px-2 mb-2">Allowed folders</div>
        {roots.map((r) => (
          <button key={r} onClick={() => setDir(r)} className={cx('w-full text-left rounded-lg px-2 py-1.5 text-xs truncate', dir.startsWith(r) ? 'bg-accent-soft' : 'hover:bg-panel-2')} title={r}>
            <Folder className="size-3.5 inline mr-1.5 text-accent" />
            {r.split(/[\\/]/).pop()}
          </button>
        ))}
        <Button
          size="sm"
          variant="ghost"
          className="w-full mt-2"
          icon={<FilePlus className="size-3.5" />}
          onClick={async () => {
            const f = await call('dialog.openFolder', 'Allow Nova to work in this folder')
            if (f && settings) await updateSettings({ allowedRoots: [...new Set([...settings.allowedRoots, f])] })
          }}
        >
          Add allowed folder
        </Button>
      </div>
      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex items-center gap-2 px-4 h-12 border-b border-line">
          <div className="flex items-center gap-1 text-xs text-muted min-w-0 flex-1 overflow-hidden">
            {crumbs.map((c, i) => (
              <span key={i} className="flex items-center gap-1 shrink-0">
                <button className="hover:text-fg" onClick={() => setDir(crumbs.slice(0, i + 1).join('\\') + (i === 0 ? '\\' : ''))}>
                  {c}
                </button>
                {i < crumbs.length - 1 && <ChevronRight className="size-3" />}
              </span>
            ))}
          </div>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" className="h-8 w-48 text-xs" />
          <Button
            size="sm"
            onClick={async () => {
              const name = window.prompt('New folder name')
              if (name) {
                await act(() => call('files.mkdir', `${dir}\\${name}`))
                void load()
              }
            }}
          >
            New folder
          </Button>
          <Button
            size="sm"
            onClick={async () => {
              const name = window.prompt('New file name')
              if (name) {
                await act(() => call('files.write', `${dir}\\${name}`, ''))
                void load()
              }
            }}
          >
            New file
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void call('files.open', dir)}>
            Explorer
          </Button>
        </div>
        <div className="flex-1 flex min-h-0">
          <div className="flex-1 overflow-y-auto">
            <table className="w-full text-sm">
              <tbody>
                {shown.map((e) => (
                  <tr key={e.path} className="group border-b border-line/50 hover:bg-panel-2/50">
                    <td className="px-4 py-1.5">
                      <button
                        className="flex items-center gap-2"
                        onClick={async () => {
                          if (e.isDir) setDir(e.path)
                          else {
                            const r = await act(() => call('files.read', e.path))
                            if (r && !r.binary) setPreview({ path: e.path, content: r.content, dirty: r.content })
                            else void call('files.open', e.path)
                          }
                        }}
                      >
                        {e.isDir ? <Folder className="size-4 text-accent" /> : <File className="size-4 text-muted" />}
                        {e.name}
                      </button>
                    </td>
                    <td className="text-xs text-muted w-24">{e.isDir ? '' : `${(e.size / 1024).toFixed(1)} KB`}</td>
                    <td className="text-xs text-muted w-40">{new Date(e.modifiedAt).toLocaleString()}</td>
                    <td className="w-48 text-right pr-3">
                      <span className="opacity-0 group-hover:opacity-100 inline-flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => void call('files.reveal', e.path)}>
                          Reveal
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const n = window.prompt('Rename to', e.name)
                            if (n && n !== e.name) {
                              await act(() => call('files.rename', e.path, `${dir}\\${n}`))
                              void load()
                            }
                          }}
                        >
                          Rename
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            if (await confirm({ title: `Delete ${e.isDir ? 'folder' : 'file'}?`, message: `${e.path}\n\nIt will be moved to Nova's recycle folder.`, danger: true, confirmLabel: 'Delete' })) {
                              await act(() => call('files.delete', e.path))
                              void load()
                            }
                          }}
                        >
                          Delete
                        </Button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && <div className="text-center text-sm text-muted py-12">Empty folder</div>}
          </div>
          {preview && (
            <div className="w-[48%] border-l border-line flex flex-col">
              <div className="flex items-center gap-2 h-10 px-3 border-b border-line text-xs">
                <span className="font-mono truncate flex-1">{preview.path.split(/[\\/]/).pop()}</span>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={preview.dirty === preview.content}
                  onClick={async () => {
                    await act(() => call('files.write', preview.path, preview.dirty), 'Saved')
                    setPreview({ ...preview, content: preview.dirty })
                  }}
                >
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>
                  Close
                </Button>
              </div>
              <div className="flex-1 min-h-0">
                <CodeEditor path={preview.path} value={preview.dirty} onChange={(v) => setPreview({ ...preview, dirty: v })} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
