import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import type { GitStatus } from '@shared/types'

export function git(cwd: string, args: string[], timeoutMs = 60_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0
      resolve({ code, stdout: stdout.toString(), stderr: stderr.toString() || (err && !stderr ? err.message : '') })
    })
  })
}

async function ok(cwd: string, args: string[]): Promise<string> {
  const r = await git(cwd, args)
  if (r.code !== 0) throw new Error(r.stderr.trim() || `git ${args.join(' ')} failed`)
  return r.stdout
}

export async function isRepo(cwd: string): Promise<boolean> {
  if (!fs.existsSync(cwd)) return false
  const r = await git(cwd, ['rev-parse', '--is-inside-work-tree'])
  return r.code === 0 && r.stdout.trim() === 'true'
}

export async function status(cwd: string): Promise<GitStatus> {
  if (!(await isRepo(cwd))) return { isRepo: false, branch: '', ahead: 0, behind: 0, files: [], branches: [] }
  const out = await ok(cwd, ['status', '--porcelain=v1', '-b', '-uall'])
  const lines = out.split('\n').filter(Boolean)
  let branch = ''
  let ahead = 0
  let behind = 0
  const files: GitStatus['files'] = []
  for (const line of lines) {
    if (line.startsWith('## ')) {
      const m = line.slice(3)
      branch = m.split('...')[0].replace('No commits yet on ', '')
      ahead = Number(m.match(/ahead (\d+)/)?.[1] ?? 0)
      behind = Number(m.match(/behind (\d+)/)?.[1] ?? 0)
      continue
    }
    let p = line.slice(3)
    if (p.includes(' -> ')) p = p.split(' -> ')[1]
    files.push({ index: line[0], workTree: line[1], path: p.replace(/^"|"$/g, '') })
  }
  const br = await git(cwd, ['branch', '--format=%(refname:short)'])
  return { isRepo: true, branch, ahead, behind, files, branches: br.stdout.split('\n').filter(Boolean) }
}

export async function diff(cwd: string, file?: string, staged = false): Promise<string> {
  const args = ['diff', '--no-color']
  if (staged) args.push('--cached')
  if (file) args.push('--', file)
  return ok(cwd, args)
}

/** Content of a file at HEAD (empty string when new/untracked). */
export async function headContent(cwd: string, file: string): Promise<string> {
  const rel = path.isAbsolute(file) ? path.relative(cwd, file) : file
  const r = await git(cwd, ['show', `HEAD:${rel.split(path.sep).join('/')}`])
  return r.code === 0 ? r.stdout : ''
}

export async function log(cwd: string, n = 20): Promise<string> {
  return ok(cwd, ['log', `-${n}`, '--pretty=format:%h %ad %an %s', '--date=short'])
}

export async function createBranch(cwd: string, name: string, checkout = true): Promise<string> {
  if (!/^[\w./-]+$/.test(name)) throw new Error('Invalid branch name')
  return ok(cwd, checkout ? ['checkout', '-b', name] : ['branch', name])
}

export async function checkout(cwd: string, name: string): Promise<string> {
  if (!/^[\w./-]+$/.test(name)) throw new Error('Invalid branch name')
  return ok(cwd, ['checkout', name])
}

export async function commit(cwd: string, message: string, files?: string[]): Promise<string> {
  if (files?.length) await ok(cwd, ['add', '--', ...files])
  else await ok(cwd, ['add', '-A'])
  return ok(cwd, ['commit', '-m', message])
}

/** Discard working-tree changes for one file (restores HEAD; removes if untracked). */
export async function revertFile(cwd: string, file: string): Promise<void> {
  const tracked = (await git(cwd, ['ls-files', '--error-unmatch', '--', file])).code === 0
  if (tracked) {
    await ok(cwd, ['checkout', 'HEAD', '--', file])
  } else {
    fs.rmSync(path.resolve(cwd, file), { force: true, recursive: true })
  }
}

export async function init(cwd: string): Promise<string> {
  return ok(cwd, ['init'])
}

/** Create an isolated worktree on a new branch for an agent thread. */
export async function addWorktree(repo: string, target: string, branch: string): Promise<string> {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  await ok(repo, ['worktree', 'add', '-b', branch, target])
  return target
}

export async function removeWorktree(repo: string, target: string): Promise<void> {
  await git(repo, ['worktree', 'remove', '--force', target])
}
