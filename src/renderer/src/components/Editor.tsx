import * as monaco from 'monaco-editor'
import Editor, { DiffEditor, loader } from '@monaco-editor/react'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker?worker'
import CssWorker from 'monaco-editor/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import { useApp } from '../lib/app-state'

// Bundle Monaco locally (no CDN) — required by the app's Content-Security-Policy.
self.MonacoEnvironment = {
  getWorker(_: string, label: string) {
    if (label === 'json') return new JsonWorker()
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker()
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker()
    if (label === 'typescript' || label === 'javascript') return new TsWorker()
    return new EditorWorker()
  }
}
loader.config({ monaco })

const EXT_LANG: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  py: 'python',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  md: 'markdown',
  cs: 'csharp',
  cpp: 'cpp',
  cc: 'cpp',
  h: 'cpp',
  hpp: 'cpp',
  c: 'c',
  java: 'java',
  rs: 'rust',
  go: 'go',
  rb: 'ruby',
  php: 'php',
  sh: 'shell',
  ps1: 'powershell',
  yml: 'yaml',
  yaml: 'yaml',
  xml: 'xml',
  sql: 'sql',
  toml: 'ini',
  ini: 'ini',
  bat: 'bat'
}

export function languageFor(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return EXT_LANG[ext] ?? 'plaintext'
}

const options: monaco.editor.IStandaloneEditorConstructionOptions = {
  fontSize: 13,
  fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
  fontLigatures: true,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  padding: { top: 12 },
  renderLineHighlight: 'gutter',
  automaticLayout: true
}

export function CodeEditor({ path, value, onChange, onSave, readOnly }: { path: string; value: string; onChange?: (v: string) => void; onSave?: () => void; readOnly?: boolean }): React.JSX.Element {
  const { settings } = useApp()
  return (
    <Editor
      path={path}
      value={value}
      language={languageFor(path)}
      theme={settings?.theme === 'light' ? 'vs' : 'vs-dark'}
      onChange={(v) => onChange?.(v ?? '')}
      options={{ ...options, readOnly }}
      onMount={(editor) => {
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => onSave?.())
      }}
    />
  )
}

export function DiffView({ path, before, after, inline }: { path: string; before: string; after: string; inline?: boolean }): React.JSX.Element {
  const { settings } = useApp()
  return (
    <DiffEditor
      original={before}
      modified={after}
      language={languageFor(path)}
      theme={settings?.theme === 'light' ? 'vs' : 'vs-dark'}
      options={{ ...options, readOnly: true, renderSideBySide: !inline, originalEditable: false }}
    />
  )
}
