# Nova 2.0 — Development Status

_Last updated: 2026-12-09_

## Verification state

| Check | Result |
|---|---|
| `npm run typecheck` (main/preload and renderer) | ✅ clean |
| `npm test` (Vitest) | ✅ 31 passed, 1 skipped. The skipped test is the live API test, which runs only when `ANTHROPIC_API_KEY` is set. |
| `npm run build` (electron-vite) | ✅ |
| App launch (Electron 45) | ✅ All 14 sidebar pages render with no console errors. |
| Flows exercised in the running app | Onboarding gate, natural-language reminder, note editor with autosave, project created from template with git init, Code workspace (tree, Monaco, git panel), chat error handling with an invalid key |
| Live chat with a real key (`claude-sonnet-5-5`) | ✅ Streamed reply in 1.5s. Usage and cost were recorded, and 14 models were listed from the API. |
| Live Developer agent | ✅ `write_file` and `run_command` each asked for approval with the exact target. It created `hello.py`, ran it (output `5`), and recorded the file change for revert. Prompt cache reads confirmed. About $0.018. |
| Live Nova Captain swarm | ✅ Delegated to Planning and Documentation agents in parallel; both completed, and their reports were combined. 8s, about $0.045. |
| Windows installer (`npm run dist`) | ⚠️ Not yet built or tested |

## Completed features

### Architecture and security
- Electron main/preload/renderer split.
  - contextIsolation, sandbox, single `nova:invoke` IPC channel with a method whitelist and sender check.
  - Navigation and new windows are blocked; CSP is applied in production builds.
- `src/main/platform.ts` abstraction, so core services are unit-testable without Electron.
- SQLite storage: sql.js (WASM, no native rebuild) with Drizzle ORM.
  - Atomic flush to disk, automatic backups (last 7), all data persists across restarts.
- API key storage:
  - Encrypted with DPAPI (safeStorage), with `ANTHROPIC_API_KEY` as a fallback.
  - Never sent to the renderer or logs; removed from child-process environments.
  - Pinned to `api.anthropic.com`; environment base-URL and auth-token overrides are ignored.
- Permission system:
  - 11 categories, each Allow, Ask or Deny.
  - Dangerous commands and deletes always ask.
  - Options: "Allow once" and "Allow for this thread".
  - Approvals are user-only via IPC.
  - Allowed-folder scoping and refusal of protected paths.
- Supporting safeguards:
  - Audit log.
  - Per-run file locks, so swarm agents never overwrite each other.
  - Recycle folder instead of permanent deletion.
  - Command timeouts with process-tree kill.
  - Cancellation through AbortController.
  - Untrusted-content wrapping for prompt-injection defence.

### AI engine (Anthropic only)
- Official `@anthropic-ai/sdk`.
  - Streaming via `messages.stream` and `finalMessage`.
  - Default model `claude-opus-5-5`.
  - Adaptive thinking with summarized display, and an effort setting.
- Context and caching:
  - Server-side compaction beta.
  - Prompt caching.
  - Optional server-side refusal fallback.
  - Web search and web fetch server tools.
- Tool handling:
  - Eager input streaming.
  - Zod validation of every tool input.
  - `INVALID_JSON` handling.
  - `max_tokens`, `refusal` and `pause_turn` handling.
- Typed error messages, automatic retries, and an interrupt that leaves the history valid.
- Token usage and estimated cost recorded per request, thread, model and day.
- Model list fetched from the API, with a static fallback.
- Temperature is shown as unsupported, because current models with adaptive thinking reject it.

### Agents
- Thread manager.
  - Statuses: idle, planning, working, waiting for approval, paused, completed, failed.
  - Actions: pause, resume, interrupt, archive, delete.
  - Queued instructions are injected while an agent is running.
  - Recovery after restart: interrupted runs are repaired and marked.
  - Optional git worktree isolation per thread.
- Agent roles: Nova (main assistant), Research, Developer, Testing, Documentation, Planning, Productivity and Games, each with its own tool set.
- Nova Captain swarm:
  - `delegate_tasks` with dependencies and a parallelism limit.
  - Child agents report back through a structured `submit_report`.
  - Orchestration panel to inspect or stop each agent.
- Memory:
  - Categories and global or project scope.
  - Keyword retrieval before every response.
  - Automatic thread summaries.
  - Full CRUD in Settings → Memory.

### Tools available to agents
- **Files:** list, read, search, write, edit, mkdir, delete.
- **Shell:** run_command, with install and danger classification.
- **Git:** status, diff, log, branch, commit, revert.
- **Notes and reminders.**
- **Memory.**
- **Games:** list, launch, log.
- **Apps and system:** open app, folder or URL; screenshot (with permission).
- **Automations:** create, list, run.
- **Integrations:** GitHub, Google Calendar, Discord, Slack.
- **Browser:** Playwright with the system Edge or Chrome.
- **MCP:** tools from configured servers.
- **Progress updates.**

### UI (renderer)
- **Shell:**
  - Collapsible sidebar with 14 sections, workspace tabs (Ctrl+T, Ctrl+W), command palette (Ctrl+K).
  - Shortcuts Ctrl+1…9, Ctrl+, and Ctrl+B.
  - Toasts, confirm dialogs, an approval dialog that shows the exact target, and Framer Motion transitions.
  - Dark and light themes with a configurable accent color.
- **Onboarding:** 7 steps covering welcome, API key, model, permissions, workspace, integrations and finish. Nova is gated until a key is configured.
- **Home:** quick ask (Nova or swarm), active threads, reminders, projects, quick note, automations, recent activity.
- **AI Chat, Agent Threads and Agent Swarms:**
  - Live streaming, thinking summaries, tool chips.
  - Progress, tools and files panels, with per-change diff and revert.
  - Agents panel and orchestration view.
- **Projects:** open a folder, create from a template (empty, Node+TS, Python, React+Vite, HTML) with git init, start a Developer thread (optional worktree), start a swarm.
- **Code Workspace:**
  - File tree, Monaco editor (Ctrl+S), new file.
  - Git panel: status, diff against HEAD, revert file, branch create and switch, commit with confirmation.
  - Integrated terminal and an "Ask an agent" button.
- **Files:** browse allowed folders, preview and edit, create, rename, delete (moved to recycle), reveal in Explorer.
- **Games:**
  - Detect installed games from Steam, Epic and shortcuts, or add them manually.
  - Launch, favorites, categories, notes.
  - Session log, 7-day playtime chart, gaming reminders, game-assistant chat.
- **Notes:**
  - Folders, tags, search, pin and favorite.
  - Markdown editor with toolbar and live preview, clickable checklists, autosave.
  - AI actions: summarize, rewrite, study notes, ask, extract tasks (creates reminders), and organize (proposes changes, then applies them).
- **Reminders:**
  - Natural-language quick add, including recurrence and priority keywords.
  - Upcoming, today, overdue, all and completed views.
  - Recurrence editor, priorities, desktop notifications, daily overview.
- **Automations:**
  - Visual trigger, condition and action builder. Triggers: manual, interval, daily, weekly, cron, startup.
  - Enable or disable, run now, run history with logs, retry of failed runs.
  - Sensitive actions ask for approval when they run.
- **Integrations:**
  - GitHub (PAT, verified), Google Calendar (OAuth loopback with PKCE), Discord and Slack webhooks (verified with a test message), browser automation, and MCP server editor.
  - Shows real connection status and errors.
- **Activity:**
  - Filters by date, project, agent role and thread.
  - Running, completed and failed counts; pending approvals.
  - Cost by day and model; file changes; automation runs; audit log.
- **Settings:** AI engine, permissions and allowed folders, agents, appearance, global shortcut recorder, notifications, memory manager, data (backup, data folder, rerun onboarding).
- **System integration:** tray icon (Nova keeps running so reminders and automations fire) and a global shortcut (default Ctrl+Shift+Space).

### Tests (`tests/`)
- Database persistence, secrets, permissions and path scoping, file tools, locks, notes, reminders (recurrence and natural-language parsing), automations (scheduling and conditions), memory, games.
- Agent loop with a scripted fake client:
  - Streaming and tool calls, invalid tool input, untrusted-content wrapping.
  - Permission denial, queued instructions, interrupt, API error handling.
  - Restart recovery, request building, and Captain delegation.
- A live API test, gated on `ANTHROPIC_API_KEY`.

## Incomplete / not yet implemented
- **Webhook triggers for automations:** the trigger type exists in the data model, but no local HTTP listener exists yet. The option is shown as disabled.
- **Integrated terminal:** runs one command at a time (non-interactive). There is no PTY or xterm session.
- **Memory retrieval:** uses keyword and token scoring. There is no semantic or embedding search, because no embedding provider is allowed besides Anthropic.
- **Screen capture:** limited to the primary display; window-specific capture is not supported.
- **Code workspace tree:** has no drag-and-drop or multi-select.
- **Swarm orchestration panel:** a list and grid view, not a node graph.
- **Installer:** no auto-update and no code signing.

## Known issues
- The first message in every new thread costs more than later ones because the large tool and system prompt is written to the prompt cache (see Next tasks #1).
- When Nova is launched from a shell that sets `ANTHROPIC_BASE_URL` (for example inside other developer tools), that variable is now ignored on purpose. This was the cause of a false "Authentication failed" during testing, and it is fixed.
- Electron prints a deprecation notice for `safeStorage.isEncryptionAvailable`. It still works; switch to the async API in a later Electron upgrade.
- The renderer bundle is large (~9.5 MB) because Monaco and all of its language modes are bundled locally. It is acceptable for a desktop app, but it could be code-split.
- Game detection covers Steam, Epic and Start-menu or desktop shortcuts. GOG, Xbox and Battle.net libraries are not scanned yet.
- Cost figures are estimates from the per-token prices in `src/shared/models.ts`. Billing in the Anthropic Console is authoritative.

## Next development tasks
1. Reduce the per-request token overhead. The system prompt plus tool definitions is about 14k tokens. It is cached after the first call, but the first message of each thread pays for a cache write (about $0.03 on Sonnet). Consider loading only the tools each role needs, or deferring rarely used tools.
2. Build and smoke-test the NSIS installer (`npm run dist`). Add code signing and auto-update.
3. Add a local webhook listener (bound to 127.0.0.1 with a per-automation secret) for webhook triggers.
4. Make the terminal a PTY (node-pty and xterm.js).
5. Add multi-monitor and per-window screen capture.
6. Build a node-graph view for swarm orchestration.
7. Add GOG, Xbox and Battle.net game detection.
8. Code-split Monaco languages to reduce bundle size.
