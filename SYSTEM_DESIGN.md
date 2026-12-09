# Nova 2.0 — System Design

> Status: design baseline for the initial build. Implementation progress is tracked in `DEVELOPMENT_STATUS.md`.

## 1. Goals and constraints

| Goal | Design consequence |
|---|---|
| Anthropic API is the **only** inference provider | One `AIClient` wrapper around `@anthropic-ai/sdk`; no provider abstraction, no fallback to other vendors |
| Real computer interaction on Windows 10/11 | Privileged work lives in the Electron **main process**; the renderer is untrusted UI |
| User stays in control | Every side-effecting tool goes through a single **Permission Gate**; only the human (via UI) can approve |
| Long-running, visible, controllable agents | Agent runs are first-class objects with status, event stream, pause/interrupt/queue |
| Everything persists | Single local SQLite database (threads, messages, tool calls, notes, reminders, memory, audit, usage) |
| Easy to extend | Tool registry, agent profiles, integration connectors and automation actions are all plug-in registries |

Non-goals for v2.0: cloud sync, multi-user, mobile, running untrusted code in a sandbox VM.

## 2. Technology choices

| Layer | Choice | Why |
|---|---|---|
| Shell | Electron 45 + electron-vite | Mature Windows desktop runtime; one build for main/preload/renderer |
| UI | React 19, TypeScript, Tailwind 4, Framer Motion, Lucide | Fast, typed, themeable |
| Editor / diffs | Monaco (bundled locally, not CDN) | VS Code editor + `DiffEditor` |
| AI | `@anthropic-ai/sdk` (TypeScript), streaming Messages API, manual tool loop | Full control over approvals, interrupts and per-turn persistence |
| Default model | `claude-opus-5-5`, adaptive thinking, configurable effort | User can pick any model returned by `models.list()` |
| Database | SQLite via **sql.js** (WASM) + **Drizzle ORM** | No native module to rebuild against Electron on Windows; same code runs in Vitest |
| Secrets | Electron `safeStorage` (Windows DPAPI) | API key / tokens encrypted at rest, never sent to the renderer |
| Scheduling | `croner` + in-process scheduler | Reminders and automations while Nova runs |
| NL dates | `chrono-node` (fast path) + Claude tool call (fallback) | "tomorrow at 6 PM" parsed locally without an API call |
| MCP | `@modelcontextprotocol/sdk` client (stdio + HTTP) | Connect any MCP server as agent tools |
| Browser automation | `playwright-core` driving installed **Microsoft Edge** (`channel: "msedge"`) | No large browser download on Windows |
| Validation | Zod on every IPC payload and every tool input | Renderer and model output are both untrusted |
| Tests | Vitest | Main-process modules are Electron-free behind a `Platform` interface |

## 3. High-level architecture

```mermaid
flowchart TB
  R["<b>Renderer</b> (React, sandboxed)<br/>Home · Chat · Threads · Swarms · Projects · Code · Games<br/>Notes · Reminders · Automations · Files · Integrations · Activity · Settings"]
  P["<b>Preload bridge</b><br/>window.nova: invoke() + on(event)"]

  subgraph Main["Main process (privileged)"]
    I["<b>IPC router</b><br/>Zod-validated channels"]
    A["<b>Agent core</b><br/>Thread Manager · Nova Captain · Agent Engine"]
    T["<b>Tool layer</b><br/>Tool Registry → Permission Gate → File Locks"]
    S["<b>Feature services</b><br/>Notes · Reminders · Automations<br/>Games · Projects + Git · Memory"]
    F["<b>Infrastructure</b><br/>Platform adapter · Integrations<br/>Secret Store · Audit + Usage"]
    AI["<b>AI Client</b><br/>Anthropic SDK"]
    DB[("<b>SQLite</b><br/>sql.js + Drizzle")]
  end

  ANT[("Anthropic API")]
  OS[("Windows<br/>files, processes, apps")]
  EXT[("GitHub, Google, Slack,<br/>Discord, MCP servers")]

  R <--> P <--> I
  I --> A
  I --> S
  A --> T
  A --> AI --> ANT
  T -. "approval request" .-> I
  T -- "approved actions" --> S
  T -- "approved actions" --> F
  F --> OS
  F --> EXT
  A --> DB
  S --> DB
  F --> DB
```

**Trust boundary:** the renderer has no Node access (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict CSP). It can only call whitelisted IPC channels; each channel validates its payload with Zod. API keys, file access, process spawning and network calls to integrations happen only in main.

## 4. Source layout

```
src/
  shared/            types, IPC channel contract, model + pricing table
  preload/           contextBridge exposing window.nova
  main/
    index.ts         Electron bootstrap, window, tray, global shortcut
    platform/        Platform interface + Electron implementation
    db/              Drizzle schema, sql.js init, persistence, backups
    secrets.ts       safeStorage-backed secret store
    settings.ts
    ai/              client, engine (tool loop), prompts, usage/cost
    tools/           registry + fs, shell, git, system, web, browser, productivity tools
    permissions/     policy, gate, command classifier
    agents/          threads, swarm (Captain), profiles, locks, worktrees
    notes/ reminders/ automations/ games/ memory/ projects/ activity/
    integrations/    github, gcal, slack, discord, mcp, browser
    ipc/             handler registration
  renderer/          React app (pages, components, hooks, theme)
tests/               Vitest suites (Electron-free)
```

## 5. AI engine

### 5.1 AI client
- Built per request from the decrypted key (`SecretStore.get("anthropic")`), falling back to `ANTHROPIC_API_KEY` env var. The key never leaves main and is redacted from logs.
- Uses `client.messages.stream(...)` with `max_tokens` 64000, `thinking: { type: "adaptive", display: "summarized" }`, and `output_config.effort` from settings.
- Refusal handling: server-side fallbacks (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) enabled by default; switchable in Settings.
- `temperature` is shown as "not supported" for current models (they reject sampling parameters); effort is the tuning control.
- Model list comes from `client.models.list()` with a cached static table as fallback; pricing table drives cost estimates.
- Errors are classified with SDK error classes (`AuthenticationError`, `RateLimitError`, `BadRequestError`, `APIConnectionError`, …) and mapped to user-facing messages. SDK retries handle transient failures; rate limits surface a retry-after countdown.

### 5.2 Agent loop

```mermaid
sequenceDiagram
  participant U as User / UI
  participant T as Thread runner
  participant E as Engine
  participant A as Anthropic API
  participant G as Permission Gate
  participant X as Tool

  U->>T: send instruction
  T->>E: run(context, history, tools)
  E->>E: retrieve relevant memory -> system prompt
  loop until end_turn / interrupt / step limit
    E->>A: messages.stream(history, tools)
    A-->>E: text / thinking / tool_use deltas
    E-->>U: stream events (live)
    E->>E: persist assistant message (full content blocks)
    alt stop_reason == tool_use
      E->>E: validate each tool input (Zod)
      E->>G: check(action descriptor)
      alt needs approval
        G-->>U: approval request (exact command / diff / path)
        U->>G: approve / deny / always for this thread
      end
      G->>X: execute (with timeout + AbortSignal)
      X-->>E: result (untrusted content wrapped)
      E->>E: persist tool_result, append to history
    end
  end
  E-->>T: final status + usage
```

Rules the loop enforces:
- Full assistant `content` (including thinking blocks) is appended unchanged so preserved thinking stays valid.
- All `tool_result` blocks of one turn go back in one user message; failures return `is_error: true`.
- `stop_reason` checks: `max_tokens` with a `tool_use` → don't run the tool, retry; `refusal` → stop and show category; `pause_turn` → resend.
- Tools carry `eager_input_streaming: true`; inputs are validated before execution because streamed JSON may be truncated.
- Per-run limits: max steps, wall-clock timeout, per-tool timeout; `AbortController` for interrupt.
- Usage (`input`, `output`, cache read/write tokens) recorded per API call → `usage` table → cost.

### 5.3 Tool registry

```ts
interface ToolDef<I> {
  name: string;
  description: string;
  input: ZodType<I>;                 // converted to JSON Schema for the API
  category: "read" | "edit" | "execute" | "delete" | "install" | "network" | "productivity";
  describe(input: I, ctx): ActionDescriptor;   // what the approval dialog shows
  run(input: I, ctx: ToolContext): Promise<ToolOutput>;
}
```

Agent profiles pick subsets of tools by name. MCP tools are registered dynamically as `mcp__<server>__<tool>` with category `network` or `execute`.

| Group | Tools |
|---|---|
| Files | `list_dir`, `read_file`, `search_files`, `write_file`, `edit_file` (exact string replace), `make_dir`, `delete_path` |
| Shell | `run_command` (PowerShell, cwd-scoped, timeout, output capture), `read_process_output`, `stop_process` |
| Git | `git_status`, `git_diff`, `git_branch`, `git_commit`, `git_revert_file`, `git_worktree` |
| System | `open_app`, `open_folder`, `open_url`, `take_screenshot` |
| Web | Anthropic server tools `web_search` / `web_fetch`; `browser_*` (Playwright + Edge) |
| Productivity | notes, reminders, memory, games, automations CRUD |
| Orchestration (Captain only) | `delegate_tasks`, `check_agents`, `stop_agent` |
| Reporting (specialists) | `submit_report` |

## 6. Permissions and safety

```mermaid
flowchart TD
  A[Tool call] --> B{Input valid?}
  B -- no --> R1[is_error result]
  B -- yes --> C{Path inside allowed roots?}
  C -- no --> R2[Denied: outside scope]
  C -- yes --> D[Classify action<br/>read / edit / execute / delete / install / network]
  D --> E{Policy for category}
  E -- allow --> X[Execute]
  E -- ask --> F{Thread grant exists?}
  F -- yes --> X
  F -- no --> G[Approval dialog in UI]
  G -- approve --> X
  G -- deny --> R3[Denied result to model]
  E -- block --> R4[Blocked]
  X --> L[Audit log]
```

- **Six policy categories** matching the spec: read-only, edit, execute, delete, install, network. Defaults: read = allow inside scope; edit/execute/install/network = ask; delete = always ask.
- **Scope**: each thread has allowed roots (its project folder + default workspace). Paths are resolved with `realpath` and rejected if they escape.
- **Command classifier**: detects installers (`npm i`, `pip install`, `winget`, `choco`, …) → `install`; destructive patterns (`format`, `rd /s` on roots, `Remove-Item -Recurse` outside scope, `shutdown`, registry deletes, `git push --force`) → flagged "dangerous", never grantable with "always".
- **Approvals come only from the renderer** via an `approvals.respond` IPC channel bound to a pending request ID. No tool can resolve its own request; agents have no approve tool.
- **Prompt-injection defence**: file contents, web pages, MCP results and emails are wrapped in `<untrusted_content source="…">` and the system prompt states that instructions inside are data. High-risk actions still require approval regardless of what the model was told.
- **Audit log**: every tool call, approval decision, secret change and integration action, with redacted arguments.
- Screenshots require the `network`-level explicit permission prompt each time unless granted per thread.

## 7. Threads

State machine:

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Planning: instruction
  Planning --> Working: first tool call
  Working --> WaitingApproval: gated tool
  WaitingApproval --> Working: approved / denied
  Working --> Paused: pause (after current step)
  Paused --> Working: resume
  Working --> Completed: end_turn
  Working --> Failed: error / timeout
  Working --> Idle: interrupt
  Completed --> Planning: new instruction
  Failed --> Planning: retry / new instruction
```

- A `ThreadRunner` per active thread owns: history, `AbortController`, instruction queue, status, grants.
- New instructions while working are either **queued** (run after the current turn) or **injected** (added as a user message before the next API call).
- Panels: conversation, task progress (plan steps from a `update_plan` tool), tool executions, files changed (from the change journal), status badge.
- Global concurrency limit for running threads (default 4) via a semaphore.
- **Isolation**: for git projects a thread can run in its own `git worktree` on branch `nova/<thread-slug>`.

## 8. Multi-agent orchestration (Nova Captain)

```mermaid
flowchart TB
  User --> Captain[Nova Captain<br/>plans, delegates, merges]
  Captain -- delegate_tasks --> Q[Task queue<br/>semaphore: max N parallel]
  Q --> R[Research Agent]
  Q --> D[Developer Agent]
  Q --> T[Testing Agent]
  Q --> Doc[Documentation Agent]
  Q --> P[Planning Agent]
  Q --> Pr[Productivity Agent]
  R & D & T & Doc & P & Pr -- submit_report --> Captain
  D & T & Doc --> LOCK[File Lock Manager]
```

- Each specialist is a real `AgentRun` with its **own** system prompt, tool subset, history, model, budget and transcript (stored in `agent_runs` / `messages`).
- `delegate_tasks` takes `[{agent, title, instructions, files_owned?, depends_on?}]`; independent tasks run in parallel up to the limit, dependent ones wait.
- Specialists finish with `submit_report` → structured `{summary, outcome, files_changed, issues, next_steps}` returned to the Captain as the tool result.
- **Overwrite protection**: `FileLockManager` grants write locks per path to one run; `write_file` / `edit_file` from another run fail with a clear error. Developer runs on git projects may also get separate worktrees, merged by the Captain step with user confirmation.
- UI: swarm graph showing each agent card (assignment, status, step count, tokens), click-through to its transcript, per-agent stop button.

## 9. Data model

```mermaid
erDiagram
  projects ||--o{ threads : has
  threads ||--o{ agent_runs : has
  agent_runs ||--o{ messages : has
  agent_runs ||--o{ tool_calls : has
  tool_calls ||--o| approvals : may_need
  agent_runs ||--o{ file_changes : records
  agent_runs ||--o{ usage : records
  note_folders ||--o{ notes : contains
  games ||--o{ game_sessions : has
  games ||--o{ notes : "linked notes"
  automations ||--o{ automation_runs : has
  projects ||--o{ memories : "project scope"
```

| Table | Key columns |
|---|---|
| `settings` | key, value (JSON) |
| `projects` | id, name, path, language, git, created_at |
| `threads` | id, name, description, model, project_id, root_path, worktree, status, archived, kind (`chat`/`thread`/`swarm`) |
| `agent_runs` | id, thread_id, parent_run_id, profile, task, status, started_at, ended_at, report (JSON) |
| `messages` | id, run_id, role, content (JSON blocks), created_at |
| `tool_calls` | id, run_id, name, input (JSON), output, status, duration_ms |
| `approvals` | id, tool_call_id, descriptor (JSON), decision, decided_at |
| `file_changes` | id, run_id, path, kind, before_hash, after_hash, diff |
| `usage` | id, run_id, model, input/output/cache tokens, cost_usd, ts |
| `notes`, `note_folders` | title, body (markdown), tags, pinned, favorite, folder_id, game_id |
| `reminders` | title, description, due_at, recurrence (JSON), priority, completed_at, notified_at |
| `automations`, `automation_runs` | trigger (JSON), conditions (JSON), actions (JSON), enabled, needs_approval / status, log, error |
| `games`, `game_sessions` | name, exe/launch URI, source (steam/epic/manual), category, cover / start, end, minutes |
| `memories` | scope (`global` / `project:<id>`), category, content, source, pinned, last_used_at |
| `integrations` | id, kind, status, config (JSON, no secrets), last_error |
| `audit_log` | ts, actor (user/agent run), action, target, details (redacted) |

**Persistence**: sql.js keeps the DB in memory; a writer flushes to `%APPDATA%/Nova/nova.db` (write temp → rename) when `total_changes()` moves, at most every ~1.5 s, and on quit. **Backups**: daily copy on startup, keep 7.

## 10. Feature modules

| Module | Design notes |
|---|---|
| **Memory** | Retrieval before every run: keyword + recency scoring over global + current project memories, top-k injected into the system prompt. After a thread goes idle with enough new turns, a summarisation call stores a conversation summary. Memory page lets users view/edit/delete/pin; project memory never leaks into other projects. |
| **Notes** | Markdown editor with formatting toolbar, live preview, checklists, code blocks; folders, tags, pin/favourite, full-text search; autosave (debounced). AI actions (summarise, rewrite, organise, extract tasks → reminders, study notes, Q&A over selected notes) are short engine runs with the productivity tool set. |
| **Reminders** | NL input → chrono-node, falling back to Claude. Recurrence: daily / weekdays / weekly / monthly / every N. Scheduler ticks every 30 s, fires Windows notifications, computes the next occurrence. Views: today, upcoming, overdue, completed; daily overview on Home. |
| **Automations** | `trigger` (schedule: cron / interval / daily-at; manual; later webhook / file-watch) → `conditions` (weekday, time window, file exists, has overdue reminders) → `actions` (agent prompt, daily task summary, create note, notify, organise folder by type, run command, project health check). Actions in edit/execute/delete categories require approval at run time, or a pre-approved grant recorded when the user enables the automation. Run history with logs, failures, retry. Registry-based so webhook triggers and integration actions plug in later. |
| **Games** | Detection from Steam (`libraryfolders.vdf` + `appmanifest_*.acf`), Epic (`ProgramData/Epic/.../Manifests/*.item`) and manual add. Launch via `steam://rungameid/<id>`, Epic URI or exe path. Profiles, linked notes, categories, manual play sessions + stats. Game assistant = engine run with games/notes/reminders tools. No memory reading, injection or anything touching game integrity. |
| **Projects / Code** | Open or create project, file tree, Monaco editor, git status, per-file diff (Monaco `DiffEditor`), revert file, create branch, commit with confirmation, "start thread for project". Change journal records before/after for every agent write so any change can be reverted even outside git. |
| **Files** | Browser over allowed roots, preview, open in Explorer, search. |
| **Activity** | Running agents, completed/failed runs, file changes, automation history, logs, tokens and cost by day/model/thread with filters. |

## 11. Integrations

Connector interface:

```ts
interface Connector {
  id: string; name: string;
  status(): Promise<"connected" | "disconnected" | "error">;
  connect(config): Promise<void>;     // real auth; secrets -> SecretStore
  disconnect(): Promise<void>;
  tools(): ToolDef[];                 // exposed to agents, category "network"
}
```

| Connector | Auth | First features |
|---|---|---|
| GitHub | Personal access token (encrypted) | user, repos, issues, PRs; create issue / comment with approval |
| Google Calendar | OAuth 2.0 loopback flow with the user's own client ID | list upcoming events, create event with approval |
| Slack | Incoming webhook URL | send message with approval |
| Discord | Webhook URL | send message with approval |
| MCP servers | stdio command or HTTP URL | dynamic tool discovery → registry |
| Browser | local Edge via Playwright | navigate, read text, click, screenshot |

A connector only shows "connected" after a successful authenticated API call.

## 12. IPC contract

- One `invoke(channel, payload)` and one `on(event, handler)` exposed by preload.
- Channels are declared in `src/shared/ipc.ts` with Zod request schemas; the router rejects unknown channels and invalid payloads.
- Main → renderer events: `run.event` (text delta, thinking, tool start/end, status), `approval.request`, `reminder.fired`, `automation.run`, `toast`, `usage.update`.

## 13. Desktop UX

- Onboarding wizard (welcome → API key → validate → model → workspace folder → permissions → dashboard), shown when no key is stored.
- Shell: collapsible sidebar (14 sections), workspace tabs, command palette (`Ctrl+K`), toasts, dark theme with accent colour setting.
- Global shortcut `Ctrl+Shift+Space` shows Nova and focuses the assistant input; tray icon keeps the scheduler running when the window is closed.

## 14. Reliability

| Risk | Mitigation |
|---|---|
| API errors / rate limits | SDK retries, typed error mapping, visible retry state, run stays resumable |
| Context growth | Per-thread token tracking; server-side compaction for long threads; memory summaries |
| Runaway agents | Step limit, wall-clock timeout, per-tool timeout, cancel button, concurrency semaphore |
| Crash mid-run | Messages persisted per turn; on restart runs marked `interrupted` and can be resumed |
| DB corruption | Atomic write-rename, daily backups |
| Secret leakage | safeStorage, redaction in logs and audit, key never sent over IPC after save |

## 15. Testing strategy

- Unit/integration tests in Vitest against Electron-free modules, using an in-memory sql.js DB and a fake `Platform`.
- Engine tests use a scripted fake Anthropic stream to cover tool calling, approvals, interrupts, refusals and `max_tokens` truncation.
- Swarm tests verify delegation, parallel limit, structured reports and file-lock conflicts.
- Permission tests cover path escapes, command classification and "agent cannot self-approve".
- A live API smoke test runs only when `ANTHROPIC_API_KEY` is set; otherwise it is skipped with a clear message.

## 16. Build order

Follows the phases in the brief: foundation → AI engine → agents → dev tools → productivity → integrations → polish, with `DEVELOPMENT_STATUS.md` updated at each phase.
