import path from 'path'

interface Lock {
  owner: string
  ownerName: string
  since: number
}

/**
 * Cooperative file locks so parallel agents can't clobber each other's work.
 * A lock is taken on first write and held until the owning agent run finishes.
 */
class FileLockManager {
  private locks = new Map<string, Lock>()

  private key(p: string): string {
    const abs = path.resolve(p)
    return process.platform === 'win32' ? abs.toLowerCase() : abs
  }

  /** Returns null when acquired, or the name of the agent holding the lock. */
  acquire(p: string, owner: string, ownerName: string): string | null {
    const k = this.key(p)
    const existing = this.locks.get(k)
    if (existing && existing.owner !== owner) return existing.ownerName
    this.locks.set(k, { owner, ownerName, since: Date.now() })
    return null
  }

  releaseAll(owner: string): void {
    for (const [k, v] of this.locks) if (v.owner === owner) this.locks.delete(k)
  }

  holder(p: string): Lock | null {
    return this.locks.get(this.key(p)) ?? null
  }

  list(): { path: string; owner: string; ownerName: string }[] {
    return [...this.locks.entries()].map(([p, l]) => ({ path: p, owner: l.owner, ownerName: l.ownerName }))
  }
}

export const fileLocks = new FileLockManager()
