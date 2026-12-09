// User-initiated file operations (Files page / Code workspace). These are the user's own
// actions, so they don't go through the agent approval flow, but they are audited and
// protected system locations are refused.
import fs from 'fs'
import path from 'path'
import { platform } from '../platform'
import { isProtectedPath } from './permissions'
import { audit } from './store'
import type { DirEntry } from '@shared/types'

const HIDDEN = new Set(['node_modules', '.git'])

export function listDir(dir: string, showHidden = false): DirEntry[] {
  const abs = path.resolve(dir)
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((e) => showHidden || (!HIDDEN.has(e.name) && !e.name.startsWith('.')) || e.name === '.gitignore' || e.name === '.env.example')
    .map((e) => {
      const full = path.join(abs, e.name)
      let size = 0
      let modifiedAt = 0
      try {
        const st = fs.statSync(full)
        size = st.size
        modifiedAt = st.mtimeMs
      } catch {
        /* broken link */
      }
      return { name: e.name, path: full, isDir: e.isDirectory(), size, modifiedAt }
    })
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
}

export function readFileText(p: string): { content: string; binary: boolean; size: number } {
  const st = fs.statSync(p)
  if (st.size > 10 * 1024 * 1024) return { content: '', binary: true, size: st.size }
  const buf = fs.readFileSync(p)
  const binary = buf.subarray(0, 8000).includes(0)
  return { content: binary ? '' : buf.toString('utf8'), binary, size: st.size }
}

function guard(p: string): string {
  const abs = path.resolve(p)
  if (isProtectedPath(abs)) throw new Error('Nova will not modify protected system locations')
  return abs
}

export function writeFileText(p: string, content: string): void {
  const abs = guard(p)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content, 'utf8')
  audit.log('user', 'write file', abs, 'user-action')
}

export function makeDir(p: string): void {
  const abs = guard(p)
  fs.mkdirSync(abs, { recursive: true })
  audit.log('user', 'create folder', abs, 'user-action')
}

export function renamePath(from: string, to: string): void {
  const a = guard(from)
  const b = guard(to)
  if (fs.existsSync(b)) throw new Error('A file with that name already exists')
  fs.renameSync(a, b)
  audit.log('user', 'rename', `${a} → ${b}`, 'user-action')
}

/** Moves to Nova's recycle folder rather than hard-deleting. */
export function deletePath(p: string): string {
  const abs = guard(p)
  const bin = path.join(platform.userDataDir, 'recycle', `${Date.now()}-${path.basename(abs)}`)
  fs.mkdirSync(path.dirname(bin), { recursive: true })
  try {
    fs.renameSync(abs, bin)
  } catch {
    fs.cpSync(abs, bin, { recursive: true })
    fs.rmSync(abs, { recursive: true, force: true })
  }
  audit.log('user', 'delete', `${abs} (recoverable at ${bin})`, 'user-action')
  return bin
}
