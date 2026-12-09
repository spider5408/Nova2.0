import { randomUUID } from 'crypto'

export const uid = (): string => randomUUID()
export const now = (): number => Date.now()

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.floor(max * 0.7)
  const tail = max - head
  return `${text.slice(0, head)}\n\n…[${text.length - max} characters truncated]…\n\n${text.slice(-tail)}`
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/** Simple counting semaphore for bounded parallelism. */
export class Semaphore {
  private queue: (() => void)[] = []
  private active = 0
  constructor(private limit: number) {}
  setLimit(n: number): void {
    this.limit = Math.max(1, n)
    this.drain()
  }
  async acquire(): Promise<() => void> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.queue.push(r))
    this.active++
    let released = false
    return () => {
      if (released) return
      released = true
      this.active--
      this.drain()
    }
  }
  private drain(): void {
    while (this.active < this.limit && this.queue.length) this.queue.shift()!()
  }
}

/** Strip anything that looks like an Anthropic key from text destined for logs. */
export function redactSecrets(text: string): string {
  return text.replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, 'sk-ant-***REDACTED***').replace(/gh[pousr]_[A-Za-z0-9]{20,}/g, 'gh*_***REDACTED***')
}
