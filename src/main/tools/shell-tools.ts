import { spawn, execFile } from 'child_process'
import fs from 'fs'
import { z } from 'zod'
import { registry } from './registry'
import { resolveAgentPath } from './fs-tools'
import { isPathAllowed, requirePermission } from '../services/permissions'
import { truncate } from '../util'

export interface ProcessResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  durationMs: number
}

const MAX_CAPTURE = 400_000

function killTree(pid: number): void {
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {})
  } else {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
  }
}

/** Run a shell command (PowerShell on Windows) with timeout + cancellation. */
export function runShell(
  command: string,
  opts: { cwd: string; timeoutMs?: number; signal?: AbortSignal; onData?: (chunk: string) => void }
): Promise<ProcessResult> {
  const started = Date.now()
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32'
    const child = isWin
      ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], {
          cwd: opts.cwd,
          windowsHide: true,
          env: { ...process.env, ANTHROPIC_API_KEY: '' }
        })
      : spawn('/bin/sh', ['-c', command], { cwd: opts.cwd, detached: true, env: { ...process.env, ANTHROPIC_API_KEY: '' } })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const onOut = (d: Buffer): void => {
      const s = d.toString()
      if (stdout.length < MAX_CAPTURE) stdout += s
      opts.onData?.(s)
    }
    const onErr = (d: Buffer): void => {
      const s = d.toString()
      if (stderr.length < MAX_CAPTURE) stderr += s
      opts.onData?.(s)
    }
    child.stdout.on('data', onOut)
    child.stderr.on('data', onErr)
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid) killTree(child.pid)
    }, opts.timeoutMs ?? 120_000)
    const onAbort = (): void => {
      if (child.pid) killTree(child.pid)
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (err) => {
      stderr += `\n${err.message}`
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      resolve({ code, stdout, stderr, timedOut, durationMs: Date.now() - started })
    })
  })
}

const INSTALL_PATTERNS = [
  /\b(npm|pnpm|yarn|bun)\s+(i|install|add)\b/i,
  /\bpip3?\s+install\b/i,
  /\bpython\s+-m\s+pip\s+install\b/i,
  /\b(winget|choco|scoop)\s+install\b/i,
  /\bcargo\s+(install|add)\b/i,
  /\bdotnet\s+(add\s+package|tool\s+install)\b/i,
  /\bgem\s+install\b/i,
  /\bnpx\s+/i,
  /\bInstall-(Module|Package)\b/i
]

const DANGEROUS_PATTERNS = [
  /\b(format|diskpart|bcdedit|cipher\s+\/w)\b/i,
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\b/i,
  /\bRemove-Item\b.*-Recurse/i,
  /\b(del|erase)\b.*\s\/s\b/i,
  /\brd\b.*\s\/s\b/i,
  /\brmdir\b.*\s\/s\b/i,
  /\b(shutdown|Restart-Computer|Stop-Computer)\b/i,
  /\breg\s+(delete|add)\b/i,
  /\bSet-ItemProperty\b.*HKLM/i,
  /\bgit\s+(push\s+.*--force|reset\s+--hard|clean\s+-[a-z]*f)/i,
  /\bInvoke-Expression\b|\biex\b/i,
  /\b(curl|wget|Invoke-WebRequest|iwr)\b.*\|\s*(sh|bash|iex|powershell)/i,
  /\bSet-ExecutionPolicy\b/i,
  /\bnet\s+user\b/i,
  /\bvssadmin\b/i
]

export function classifyCommand(command: string): { install: boolean; dangerous: boolean } {
  return {
    install: INSTALL_PATTERNS.some((r) => r.test(command)),
    dangerous: DANGEROUS_PATTERNS.some((r) => r.test(command))
  }
}

function formatResult(command: string, r: ProcessResult): string {
  const parts = [`$ ${command}`, `exit code: ${r.code ?? 'killed'}${r.timedOut ? ' (timed out)' : ''} · ${(r.durationMs / 1000).toFixed(1)}s`]
  if (r.stdout.trim()) parts.push(`--- stdout ---\n${truncate(r.stdout, 30_000)}`)
  if (r.stderr.trim()) parts.push(`--- stderr ---\n${truncate(r.stderr, 15_000)}`)
  return parts.join('\n')
}

registry.register({
  name: 'run_command',
  group: 'shell',
  untrusted: true,
  description:
    'Run a terminal command (PowerShell on Windows) in a working directory and return stdout/stderr and the exit code. Use for builds, tests, scripts, git, package managers. Avoid interactive commands; they will hang until timeout.',
  schema: z.object({
    command: z.string().min(1),
    cwd: z.string().optional().describe('Working directory; defaults to the thread working directory'),
    timeout_seconds: z.number().int().min(1).max(1800).optional().describe('Default 120'),
    purpose: z.string().describe('One sentence explaining why you are running this')
  }),
  async run({ command, cwd, timeout_seconds = 120, purpose }, ctx) {
    const dir = cwd ? resolveAgentPath(cwd, ctx) : ctx.cwd
    if (!fs.existsSync(dir)) throw new Error(`Working directory does not exist: ${dir}`)
    if (!isPathAllowed(dir, ctx.cwd)) throw new Error(`${dir} is outside the allowed folders.`)
    const cls = classifyCommand(command)
    await requirePermission({
      threadId: ctx.thread.id,
      actor: ctx.actor,
      category: cls.install ? 'install' : 'execute',
      title: cls.install ? 'Install software / dependencies' : 'Run command',
      detail: `${purpose}\nWorking directory: ${dir}${cls.dangerous ? '\n⚠ This command matches a destructive pattern.' : ''}`,
      target: command,
      dangerous: cls.dangerous,
      signal: ctx.signal
    })
    const r = await runShell(command, { cwd: dir, timeoutMs: timeout_seconds * 1000, signal: ctx.signal })
    return formatResult(command, r)
  }
})
