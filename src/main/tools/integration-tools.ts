import { z } from 'zod'
import { registry, type ToolContext } from './registry'
import { requirePermission } from '../services/permissions'
import { github, gcal, isConnected, postWebhook } from '../integrations'
import { getPage, pageText, closeBrowser } from '../integrations/browser'
import { truncate } from '../util'

function needs(id: Parameters<typeof isConnected>[0], label: string): void {
  if (!isConnected(id)) throw new Error(`${label} is not connected. The user can connect it on the Integrations page.`)
}

async function ask(ctx: ToolContext, title: string, target: string, detail: string): Promise<void> {
  await requirePermission({ threadId: ctx.thread.id, actor: ctx.actor, category: 'network', title, target, detail, signal: ctx.signal })
}

// ------------------------------------------------------------------ GitHub
registry.register({
  name: 'github_list_repos',
  group: 'integrations',
  description: 'List the connected GitHub user\'s repositories (most recently updated first).',
  schema: z.object({ limit: z.number().int().min(1).max(100).optional() }),
  async run({ limit = 30 }) {
    needs('github', 'GitHub')
    const repos = await github<{ full_name: string; private: boolean; description: string | null; open_issues_count: number; html_url: string }[]>(`/user/repos?sort=updated&per_page=${limit}`)
    return repos.map((r) => `${r.full_name}${r.private ? ' (private)' : ''} · ${r.open_issues_count} open issues · ${r.description ?? ''}`).join('\n') || 'No repositories.'
  }
})

registry.register({
  name: 'github_list_issues',
  group: 'integrations',
  untrusted: true,
  description: 'List issues (and PRs) in a GitHub repository.',
  schema: z.object({ repo: z.string().describe('owner/name'), state: z.enum(['open', 'closed', 'all']).optional() }),
  async run({ repo, state = 'open' }) {
    needs('github', 'GitHub')
    const issues = await github<{ number: number; title: string; state: string; pull_request?: unknown; user: { login: string }; html_url: string }[]>(`/repos/${repo}/issues?state=${state}&per_page=50`)
    return issues.map((i) => `#${i.number} [${i.pull_request ? 'PR' : 'issue'}/${i.state}] ${i.title} — @${i.user.login}`).join('\n') || 'No issues.'
  }
})

registry.register({
  name: 'github_create_issue',
  group: 'integrations',
  description: 'Create an issue in a GitHub repository (requires user approval).',
  schema: z.object({ repo: z.string(), title: z.string(), body: z.string().optional(), labels: z.array(z.string()).optional() }),
  async run({ repo, title, body, labels }, ctx) {
    needs('github', 'GitHub')
    await ask(ctx, 'Create GitHub issue', `${repo}: ${title}`, body ?? '')
    const issue = await github<{ number: number; html_url: string }>(`/repos/${repo}/issues`, { method: 'POST', body: { title, body, labels } })
    return `Created issue #${issue.number}: ${issue.html_url}`
  }
})

// ------------------------------------------------------------------ Google Calendar
registry.register({
  name: 'calendar_list_events',
  group: 'integrations',
  untrusted: true,
  description: 'List upcoming Google Calendar events in a time window.',
  schema: z.object({ days_ahead: z.number().int().min(1).max(60).optional(), query: z.string().optional() }),
  async run({ days_ahead = 7, query }) {
    needs('google_calendar', 'Google Calendar')
    const params = new URLSearchParams({ timeMin: new Date().toISOString(), timeMax: new Date(Date.now() + days_ahead * 86_400_000).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '50' })
    if (query) params.set('q', query)
    const res = await gcal<{ items: { summary?: string; start: { dateTime?: string; date?: string }; location?: string }[] }>(`/calendars/primary/events?${params}`)
    return res.items.map((e) => `${new Date(e.start.dateTime ?? e.start.date ?? '').toLocaleString()} — ${e.summary ?? '(no title)'}${e.location ? ` @ ${e.location}` : ''}`).join('\n') || 'No events.'
  }
})

registry.register({
  name: 'calendar_create_event',
  group: 'integrations',
  description: 'Create a Google Calendar event (requires user approval). Times are local ISO-8601 datetimes.',
  schema: z.object({ title: z.string(), start: z.string(), end: z.string(), description: z.string().optional(), location: z.string().optional() }),
  async run({ title, start, end, description, location }, ctx) {
    needs('google_calendar', 'Google Calendar')
    await ask(ctx, 'Create calendar event', title, `${new Date(start).toLocaleString()} → ${new Date(end).toLocaleString()}\n${description ?? ''}`)
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    const ev = await gcal<{ htmlLink: string }>('/calendars/primary/events', {
      method: 'POST',
      body: { summary: title, description, location, start: { dateTime: new Date(start).toISOString(), timeZone: tz }, end: { dateTime: new Date(end).toISOString(), timeZone: tz } }
    })
    return `Created event: ${ev.htmlLink}`
  }
})

// ------------------------------------------------------------------ Discord / Slack
for (const id of ['discord', 'slack'] as const) {
  registry.register({
    name: `${id}_send_message`,
    group: 'integrations',
    description: `Send a message to the connected ${id === 'discord' ? 'Discord' : 'Slack'} channel webhook (requires user approval).`,
    schema: z.object({ text: z.string().min(1).max(3500) }),
    async run({ text }, ctx) {
      needs(id, id === 'discord' ? 'Discord' : 'Slack')
      await ask(ctx, `Send ${id} message`, `${id} channel`, text)
      await postWebhook(id, text)
      return 'Message sent.'
    }
  })
}

// ------------------------------------------------------------------ Browser automation
registry.register({
  name: 'browser_open',
  group: 'browser',
  untrusted: true,
  description: 'Open a URL in Nova\'s automated browser window (Edge) and return the page title and readable text.',
  schema: z.object({ url: z.string().url() }),
  async run({ url }, ctx) {
    needs('browser', 'Browser automation')
    await ask(ctx, 'Browse web page', url, 'Open this page in the automated browser')
    const p = await getPage()
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    return `Title: ${await p.title()}\nURL: ${p.url()}\n\n${await pageText(p)}`
  }
})

registry.register({
  name: 'browser_action',
  group: 'browser',
  untrusted: true,
  description: 'Interact with the page open in the automated browser: click a CSS selector or visible text, type into an input, press a key, read text, or list links.',
  schema: z.object({
    action: z.enum(['click', 'type', 'press', 'read', 'links', 'screenshot', 'close']),
    selector: z.string().optional().describe('CSS selector, or text=Visible Text'),
    text: z.string().optional()
  }),
  async run({ action, selector, text }, ctx) {
    needs('browser', 'Browser automation')
    if (action === 'close') {
      await closeBrowser()
      return 'Browser closed.'
    }
    const p = await getPage()
    if (action === 'read') return `URL: ${p.url()}\n\n${await pageText(p)}`
    if (action === 'links') {
      const links = await p.$$eval('a[href]', (as) => as.slice(0, 150).map((a) => `${(a as HTMLAnchorElement).innerText.trim().slice(0, 80)} → ${(a as HTMLAnchorElement).href}`))
      return links.join('\n')
    }
    if (action === 'screenshot') {
      const buf = await p.screenshot({ type: 'png' })
      return { content: [{ type: 'text', text: `Screenshot of ${p.url()}` }, { type: 'image', mediaType: 'image/png', data: buf.toString('base64') }] }
    }
    if (!selector && action !== 'press') throw new Error('selector is required')
    await ask(ctx, `Browser ${action}`, p.url(), `${action} ${selector ?? ''} ${text ? `"${text}"` : ''}`)
    if (action === 'click') await p.click(selector!, { timeout: 15_000 })
    if (action === 'type') await p.fill(selector!, text ?? '', { timeout: 15_000 })
    if (action === 'press') await p.keyboard.press(text ?? 'Enter')
    await p.waitForLoadState('domcontentloaded').catch(() => {})
    return `Done. Now at ${p.url()} — ${truncate(await pageText(p), 4000)}`
  }
})
