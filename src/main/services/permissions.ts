import path from 'path'
import fs from 'fs'

import { getDb, schema } from '../db'
import { bus } from '../events'
import { getSettings } from './settings'
import { audit, threads } from './store'
import type { ApprovalDecision, ApprovalRequest, PermissionCategory, ThreadStatus } from '@shared/types'
import { now, uid } from '../util'

interface Pending {
  request: ApprovalRequest
  resolve: (d: ApprovalDecision) => void
  prevStatus: ThreadStatus | null
}

const pending = new Map<string, Pending>()
/** Per-thread grants created by "approve for this thread". Key: `${threadId}:${category}` */
const threadGrants = new Set<string>()

export class PermissionDeniedError extends Error {}

export interface PermissionCheck {
  threadId: string | null
  actor: string
  category: PermissionCategory
  title: string
  detail: string
  target: string
  dangerous?: boolean
  signal?: AbortSignal
}

/**
 * Gate a sensitive operation. Resolves when allowed, throws PermissionDeniedError otherwise.
 * Approval can only come from the user through the renderer (approvals.respond IPC) —
 * agents have no tool that can resolve a pending request.
 */
export async function requirePermission(check: PermissionCheck): Promise<void> {
  const settings = getSettings()
  const policy = settings.permissions[check.category] ?? 'ask'
  const dangerous = Boolean(check.dangerous)
  const grantKey = `${check.threadId}:${check.category}`

  if (policy === 'deny') {
    audit.log(check.actor, check.title, check.target, 'denied-by-policy')
    throw new PermissionDeniedError(`Blocked by your permission settings (${check.category} = deny).`)
  }
  // Dangerous operations and deletions always ask, regardless of policy or grants.
  const mustAsk = dangerous || check.category === 'delete' && policy !== 'allow'
  if (!mustAsk && (policy === 'allow' || (check.threadId && threadGrants.has(grantKey)))) {
    audit.log(check.actor, check.title, check.target, policy === 'allow' ? 'auto-allowed' : 'thread-grant')
    return
  }

  const request: ApprovalRequest = {
    id: uid(),
    threadId: check.threadId,
    actor: check.actor,
    category: check.category,
    title: check.title,
    detail: check.detail,
    target: check.target,
    dangerous,
    createdAt: now()
  }
  const prev = check.threadId ? threads.get(check.threadId) : null
  if (prev) threads.setStatus(prev.id, 'waiting_approval', check.title)

  const decision = await new Promise<ApprovalDecision>((resolve, reject) => {
    pending.set(request.id, { request, resolve, prevStatus: prev?.status ?? null })
    bus.ui({ type: 'approval.request', request })
    check.signal?.addEventListener(
      'abort',
      () => {
        if (pending.delete(request.id)) {
          bus.ui({ type: 'approval.resolved', id: request.id })
          reject(new PermissionDeniedError('Cancelled'))
        }
      },
      { once: true }
    )
  })

  if (prev) threads.setStatus(prev.id, 'working', '')
  audit.log(check.actor, check.title, `${check.target}\n${check.detail}`, decision)
  if (decision === 'deny') throw new PermissionDeniedError('The user denied this action.')
  if (decision === 'approve_thread' && check.threadId && !dangerous) threadGrants.add(grantKey)
}

/** Called only from the renderer IPC handler — the user's decision. */
export function respondToApproval(id: string, decision: ApprovalDecision): boolean {
  const p = pending.get(id)
  if (!p) return false
  pending.delete(id)
  bus.ui({ type: 'approval.resolved', id })
  p.resolve(decision)
  return true
}

export function listPendingApprovals(): ApprovalRequest[] {
  return [...pending.values()].map((p) => p.request)
}

export function clearThreadGrants(threadId: string): void {
  for (const k of [...threadGrants]) if (k.startsWith(threadId + ':')) threadGrants.delete(k)
}

// ---------------------------------------------------------------------------
// Path scoping
// ---------------------------------------------------------------------------

function canonical(p: string): string {
  let resolved = path.resolve(p)
  try {
    resolved = fs.realpathSync.native(resolved)
  } catch {
    // path may not exist yet; canonicalise the nearest existing parent
    const parent = path.dirname(resolved)
    if (parent !== resolved) resolved = path.join(canonical(parent), path.basename(resolved))
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isWithin(root: string, target: string): boolean {
  const r = canonical(root)
  const t = canonical(target)
  const rel = path.relative(r, t)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** Roots an agent may touch without the read_outside permission. */
export function allowedRoots(threadFolder?: string | null): string[] {
  const s = getSettings()
  const roots = [s.workspaceRoot, ...s.allowedRoots]
  if (threadFolder) roots.push(threadFolder)
  const projects = getDb().select().from(schema.projects).all()
  for (const p of projects) roots.push(p.path)
  return roots.filter(Boolean)
}

export function isPathAllowed(target: string, threadFolder?: string | null): boolean {
  return allowedRoots(threadFolder).some((r) => isWithin(r, target))
}

/** Paths that agents must never modify even with approval. */
const PROTECTED = [/^[a-z]:\\windows(\\|$)/i, /^[a-z]:\\program files( \(x86\))?(\\|$)/i, /\\system32(\\|$)/i]
export function isProtectedPath(target: string): boolean {
  const abs = path.resolve(target)
  if (/^[a-z]:\\?$/i.test(abs)) return true
  return PROTECTED.some((re) => re.test(abs))
}

export function projectIdForPath(target: string): string | null {
  const projects = getDb().select().from(schema.projects).all()
  const match = projects.find((p) => isWithin(p.path, target))
  return match?.id ?? null
}

export function _resetPermissionsForTests(): void {
  pending.clear()
  threadGrants.clear()
}

