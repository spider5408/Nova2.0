import fs from 'fs'
import path from 'path'
import { z } from 'zod'
import { registry, type ToolContext } from './registry'
import { isPathAllowed, isProtectedPath, requirePermission } from '../services/permissions'
import { fileChanges } from '../services/store'
import { fileLocks } from '../agents/locks'
import { truncate } from '../util'

const MAX_READ = 120_000
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', '__pycache__', '.venv', 'venv', 'target', 'bin', 'obj'])

export function resolveAgentPath(p: string, ctx: ToolContext): string {
  const expanded = p.replace(/^~(?=$|[\\/])/, process.env.USERPROFILE ?? process.env.HOME ?? '~')
  return path.resolve(ctx.cwd, expanded)
}

async function ensureReadable(abs: string, ctx: ToolContext): Promise<void> {
  if (isPathAllowed(abs, ctx.cwd)) {
    await requirePermission({
      threadId: ctx.thread.id,
      actor: ctx.actor,
      category: 'read',
      title: 'Read files',
      detail: `Read ${abs}`,
      target: abs,
      signal: ctx.signal
    })
    return
  }
  await requirePermission({
    threadId: ctx.thread.id,
    actor: ctx.actor,
    category: 'read_outside',
    title: 'Read outside allowed folders',
    detail: `${ctx.actor} wants to read a location outside your allowed folders.`,
    target: abs,
    signal: ctx.signal
  })
}

function ensureWritableLocation(abs: string, ctx: ToolContext): void {
  if (isProtectedPath(abs)) throw new Error(`Refusing to modify protected system location: ${abs}`)
  if (!isPathAllowed(abs, ctx.cwd)) {
    throw new Error(
      `${abs} is outside the folders Nova is allowed to modify. Ask the user to add it in Settings → Permissions → Allowed folders.`
    )
  }
}

function takeLock(abs: string, ctx: ToolContext): void {
  const holder = fileLocks.acquire(abs, ctx.runId, ctx.actor)
  if (holder) throw new Error(`File is locked by ${holder}, which is currently working on it. Coordinate through the Captain or choose another file.`)
}

function readText(abs: string): string | null {
  try {
    return fs.readFileSync(abs, 'utf8')
  } catch {
    return null
  }
}

function preview(text: string, lines = 40): string {
  const all = text.split('\n')
  return all.slice(0, lines).join('\n') + (all.length > lines ? `\n… (${all.length - lines} more lines)` : '')
}

registry.register({
  name: 'list_directory',
  group: 'files',
  description: 'List files and folders in a directory (non-recursive unless depth > 1). Paths may be relative to the working directory.',
  schema: z.object({
    path: z.string().describe('Directory path; "." for the working directory'),
    depth: z.number().int().min(1).max(4).optional().describe('Recursion depth, default 1')
  }),
  async run({ path: p, depth = 1 }, ctx) {
    const abs = resolveAgentPath(p, ctx)
    await ensureReadable(abs, ctx)
    const out: string[] = []
    const walk = (dir: string, d: number, prefix: string): void => {
      if (out.length > 800) return
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch (e) {
        out.push(`${prefix}(unreadable: ${(e as Error).message})`)
        return
      }
      entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
      for (const e of entries) {
        if (e.isDirectory()) {
          out.push(`${prefix}${e.name}/`)
          if (d > 1 && !IGNORED_DIRS.has(e.name)) walk(path.join(dir, e.name), d - 1, prefix + '  ')
        } else {
          let size = 0
          try {
            size = fs.statSync(path.join(dir, e.name)).size
          } catch {
            /* ignore */
          }
          out.push(`${prefix}${e.name} (${size} B)`)
        }
      }
    }
    walk(abs, depth, '')
    return `${abs}\n${out.join('\n') || '(empty)'}`
  }
})

registry.register({
  name: 'read_file',
  group: 'files',
  untrusted: true,
  description: 'Read a text file. Returns numbered lines. Use offset/limit for large files.',
  schema: z.object({
    path: z.string(),
    offset: z.number().int().min(1).optional().describe('1-based starting line'),
    limit: z.number().int().min(1).max(5000).optional().describe('Number of lines to read (default 2000)')
  }),
  async run({ path: p, offset = 1, limit = 2000 }, ctx) {
    const abs = resolveAgentPath(p, ctx)
    await ensureReadable(abs, ctx)
    const stat = fs.statSync(abs)
    if (stat.isDirectory()) throw new Error(`${abs} is a directory; use list_directory`)
    if (stat.size > 20 * 1024 * 1024) throw new Error('File is larger than 20 MB')
    const text = fs.readFileSync(abs, 'utf8')
    const lines = text.split('\n')
    const slice = lines.slice(offset - 1, offset - 1 + limit)
    const numbered = slice.map((l, i) => `${String(offset + i).padStart(5)}  ${l}`).join('\n')
    const more = offset - 1 + limit < lines.length ? `\n… ${lines.length - (offset - 1 + limit)} more lines` : ''
    return truncate(`${abs} (${lines.length} lines)\n${numbered}${more}`, MAX_READ)
  }
})

registry.register({
  name: 'search_files',
  group: 'files',
  untrusted: true,
  description:
    'Search a directory tree. Matches file names against `name_pattern` (case-insensitive substring or *.ext glob) and/or file contents against `content_query` (case-insensitive substring or /regex/).',
  schema: z.object({
    path: z.string(),
    name_pattern: z.string().optional(),
    content_query: z.string().optional(),
    max_results: z.number().int().min(1).max(500).optional()
  }),
  async run({ path: p, name_pattern, content_query, max_results = 100 }, ctx) {
    const abs = resolveAgentPath(p, ctx)
    await ensureReadable(abs, ctx)
    const nameRe = name_pattern
      ? new RegExp(
          '^' + name_pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$',
          'i'
        )
      : null
    let contentRe: RegExp | null = null
    if (content_query) {
      const m = content_query.match(/^\/(.+)\/([a-z]*)$/)
      contentRe = m ? new RegExp(m[1], m[2].includes('i') ? m[2] : m[2] + 'i') : new RegExp(content_query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    }
    const results: string[] = []
    let scanned = 0
    const walk = (dir: string): void => {
      if (results.length >= max_results || scanned > 20000) return
      let entries: fs.Dirent[] = []
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (results.length >= max_results) return
        const full = path.join(dir, e.name)
        if (e.isDirectory()) {
          if (!IGNORED_DIRS.has(e.name)) walk(full)
          continue
        }
        scanned++
        const nameOk = nameRe ? nameRe.test(e.name) || e.name.toLowerCase().includes(name_pattern!.toLowerCase()) : true
        if (!nameOk) continue
        if (!contentRe) {
          results.push(full)
          continue
        }
        try {
          if (fs.statSync(full).size > 2 * 1024 * 1024) continue
          const lines = fs.readFileSync(full, 'utf8').split('\n')
          lines.forEach((line, i) => {
            if (results.length < max_results && contentRe!.test(line)) results.push(`${full}:${i + 1}: ${line.trim().slice(0, 200)}`)
          })
        } catch {
          /* binary or unreadable */
        }
      }
    }
    walk(abs)
    return results.length ? results.join('\n') : 'No matches.'
  }
})

registry.register({
  name: 'write_file',
  group: 'files',
  description: 'Create a new file or completely overwrite an existing one with the given content. Parent folders are created automatically.',
  schema: z.object({ path: z.string(), content: z.string() }),
  async run({ path: p, content }, ctx) {
    const abs = resolveAgentPath(p, ctx)
    ensureWritableLocation(abs, ctx)
    takeLock(abs, ctx)
    const before = readText(abs)
    await requirePermission({
      threadId: ctx.thread.id,
      actor: ctx.actor,
      category: 'edit',
      title: before === null ? 'Create file' : 'Overwrite file',
      detail: preview(content),
      target: abs,
      signal: ctx.signal
    })
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content, 'utf8')
    fileChanges.record(ctx.thread.id, abs, before === null ? 'create' : 'modify', before, content)
    return `${before === null ? 'Created' : 'Overwrote'} ${abs} (${content.split('\n').length} lines)`
  }
})

registry.register({
  name: 'edit_file',
  group: 'files',
  description:
    'Replace an exact string in a file. `old_string` must match exactly once (include surrounding lines for uniqueness) unless replace_all is true.',
  schema: z.object({
    path: z.string(),
    old_string: z.string().min(1),
    new_string: z.string(),
    replace_all: z.boolean().optional()
  }),
  async run({ path: p, old_string, new_string, replace_all }, ctx) {
    const abs = resolveAgentPath(p, ctx)
    ensureWritableLocation(abs, ctx)
    const before = readText(abs)
    if (before === null) throw new Error(`File not found: ${abs}`)
    const count = before.split(old_string).length - 1
    if (count === 0) throw new Error('old_string not found in file. Read the file again and copy the text exactly.')
    if (count > 1 && !replace_all) throw new Error(`old_string matches ${count} times; add more context or set replace_all.`)
    takeLock(abs, ctx)
    const after = replace_all ? before.split(old_string).join(new_string) : before.replace(old_string, () => new_string)
    await requirePermission({
      threadId: ctx.thread.id,
      actor: ctx.actor,
      category: 'edit',
      title: 'Edit file',
      detail: `- ${preview(old_string, 20).split('\n').join('\n- ')}\n+ ${preview(new_string, 20).split('\n').join('\n+ ')}`,
      target: abs,
      signal: ctx.signal
    })
    fs.writeFileSync(abs, after, 'utf8')
    fileChanges.record(ctx.thread.id, abs, 'modify', before, after)
    return `Edited ${abs} (${count} replacement${count > 1 ? 's' : ''})`
  }
})

registry.register({
  name: 'create_directory',
  group: 'files',
  description: 'Create a directory (and parents).',
  schema: z.object({ path: z.string() }),
  async run({ path: p }, ctx) {
    const abs = resolveAgentPath(p, ctx)
    ensureWritableLocation(abs, ctx)
    if (fs.existsSync(abs)) return `${abs} already exists`
    await requirePermission({
      threadId: ctx.thread.id,
      actor: ctx.actor,
      category: 'edit',
      title: 'Create folder',
      detail: `Create directory ${abs}`,
      target: abs,
      signal: ctx.signal
    })
    fs.mkdirSync(abs, { recursive: true })
    fileChanges.record(ctx.thread.id, abs, 'mkdir', null, null)
    return `Created ${abs}`
  }
})

registry.register({
  name: 'delete_path',
  group: 'files',
  description: 'Delete a file or folder. Always requires explicit user confirmation. Files are moved to a Nova recycle folder so they can be restored.',
  schema: z.object({ path: z.string(), reason: z.string().describe('Why this should be deleted') }),
  async run({ path: p, reason }, ctx) {
    const abs = resolveAgentPath(p, ctx)
    ensureWritableLocation(abs, ctx)
    if (!fs.existsSync(abs)) return `${abs} does not exist`
    takeLock(abs, ctx)
    const stat = fs.statSync(abs)
    const before = stat.isFile() && stat.size < 2 * 1024 * 1024 ? readText(abs) : null
    await requirePermission({
      threadId: ctx.thread.id,
      actor: ctx.actor,
      category: 'delete',
      title: stat.isDirectory() ? 'Delete folder' : 'Delete file',
      detail: `Reason: ${reason}`,
      target: abs,
      signal: ctx.signal,
      dangerous: stat.isDirectory()
    })
    const { platform } = await import('../platform')
    const bin = path.join(platform.userDataDir || ctx.cwd, 'recycle', `${Date.now()}-${path.basename(abs)}`)
    fs.mkdirSync(path.dirname(bin), { recursive: true })
    try {
      fs.renameSync(abs, bin)
    } catch {
      fs.cpSync(abs, bin, { recursive: true })
      fs.rmSync(abs, { recursive: true, force: true })
    }
    fileChanges.record(ctx.thread.id, abs, 'delete', before, null)
    return `Deleted ${abs} (recoverable copy kept at ${bin})`
  }
})
