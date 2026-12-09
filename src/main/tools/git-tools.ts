import { z } from 'zod'
import { registry } from './registry'
import { resolveAgentPath } from './fs-tools'
import * as gitSvc from '../services/git'
import { isPathAllowed, requirePermission } from '../services/permissions'
import { truncate } from '../util'

const repoArg = z.string().optional().describe('Repository folder; defaults to the working directory')

function repoPath(p: string | undefined, ctx: Parameters<typeof resolveAgentPath>[1]): string {
  const abs = p ? resolveAgentPath(p, ctx) : ctx.cwd
  if (!isPathAllowed(abs, ctx.cwd)) throw new Error(`${abs} is outside the allowed folders`)
  return abs
}

registry.register({
  name: 'git_status',
  group: 'git',
  description: 'Show the current branch and changed files of a git repository.',
  schema: z.object({ repo: repoArg }),
  async run({ repo }, ctx) {
    const s = await gitSvc.status(repoPath(repo, ctx))
    if (!s.isRepo) return 'Not a git repository.'
    const files = s.files.map((f) => `${f.index}${f.workTree} ${f.path}`).join('\n') || '(clean)'
    return `branch: ${s.branch} (ahead ${s.ahead}, behind ${s.behind})\nbranches: ${s.branches.join(', ')}\n${files}`
  }
})

registry.register({
  name: 'git_diff',
  group: 'git',
  untrusted: true,
  description: 'Show the unified diff of uncommitted changes (optionally for one file, or staged changes).',
  schema: z.object({ repo: repoArg, file: z.string().optional(), staged: z.boolean().optional() }),
  async run({ repo, file, staged }, ctx) {
    const d = await gitSvc.diff(repoPath(repo, ctx), file, staged)
    return truncate(d || '(no changes)', 60_000)
  }
})

registry.register({
  name: 'git_log',
  group: 'git',
  description: 'Show recent commits.',
  schema: z.object({ repo: repoArg, count: z.number().int().min(1).max(100).optional() }),
  async run({ repo, count }, ctx) {
    return (await gitSvc.log(repoPath(repo, ctx), count ?? 20)) || '(no commits)'
  }
})

registry.register({
  name: 'git_create_branch',
  group: 'git',
  description: 'Create and check out a new git branch.',
  schema: z.object({ repo: repoArg, name: z.string() }),
  async run({ repo, name }, ctx) {
    const dir = repoPath(repo, ctx)
    await requirePermission({
      threadId: ctx.thread.id,
      actor: ctx.actor,
      category: 'git_commit',
      title: 'Create git branch',
      detail: `Create and switch to branch "${name}" in ${dir}`,
      target: `git checkout -b ${name}`,
      signal: ctx.signal
    })
    await gitSvc.createBranch(dir, name)
    return `Switched to new branch ${name}`
  }
})

registry.register({
  name: 'git_commit',
  group: 'git',
  description: 'Stage files (all changes if none listed) and create a commit. Always requires user confirmation.',
  schema: z.object({ repo: repoArg, message: z.string().min(3), files: z.array(z.string()).optional() }),
  async run({ repo, message, files }, ctx) {
    const dir = repoPath(repo, ctx)
    const s = await gitSvc.status(dir)
    await requirePermission({
      threadId: ctx.thread.id,
      actor: ctx.actor,
      category: 'git_commit',
      title: 'Create git commit',
      detail: `Message: ${message}\nFiles:\n${(files ?? s.files.map((f) => f.path)).join('\n')}`,
      target: `git commit in ${dir}`,
      dangerous: false,
      signal: ctx.signal
    })
    return await gitSvc.commit(dir, message, files)
  }
})
