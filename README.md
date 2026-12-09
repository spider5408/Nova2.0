# Nova 2.0

Nova 2.0 is an autonomous AI desktop agent for Windows 10/11. It is built with Electron, React and TypeScript, and the **Anthropic API is its only AI provider**. It does not use local models, Ollama, LM Studio, OpenAI or any fallback provider.

It includes:
- Chat.
- Long-running agent threads.
- A "Nova Captain" multi-agent swarm.
- A coding workspace with Monaco and git.
- Notes, reminders and automations.
- A games library.
- Real integrations: GitHub, Google Calendar, Discord, Slack, browser automation and MCP.
- Persistent memory.
- An activity and cost dashboard.

Every sensitive action is permission-controlled.

## Requirements

- Windows 10/11 (x64)
- Node.js 20+ (tested with Node 22) and npm
- Git, for the git features and worktrees
- An Anthropic API key
- Optional: Microsoft Edge or Chrome, for browser automation

## Setup

```powershell
npm install
npm run build
npm start
```

For development with hot reload:

```powershell
npm run dev
```

### Anthropic API key

You can provide the key in two ways:

1. **Paste it during onboarding**, or later in **Settings → AI Engine**. Nova tests the key, then stores it encrypted with Windows DPAPI (Electron `safeStorage`) in `%APPDATA%\Nova 2.0\secrets.json`.
2. **Use the `ANTHROPIC_API_KEY` environment variable**. Nova uses it when no key is saved in the app.

To create a key, sign in to the Claude Console at console.anthropic.com and go to API Keys.

How the key is handled:
- It is only ever read in the main (Node) process.
- It is never sent to the renderer, logs, or conversation history.
- It is removed from the environment of any command Nova runs.
- Nova always calls `https://api.anthropic.com` and ignores `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` overrides, so the key cannot be redirected.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | electron-vite dev server with hot reload |
| `npm run build` | Production build into `out/` |
| `npm start` | Run the production build |
| `npm run typecheck` | TypeScript check of the main/preload and renderer projects |
| `npm test` | Vitest suite (no network; uses a scripted fake Anthropic client) |
| `npm run dist` | Build the Windows NSIS installer into `release/` |

Live API test: set `ANTHROPIC_API_KEY` and run `npm test`. The streaming and tool-calling test against the real API runs only when that key is present. This uses a small number of tokens.

Separate profile for development or UI testing: set `NOVA_USER_DATA` to a folder path. Nova then keeps its database and secrets there instead of `%APPDATA%\Nova 2.0`.

## Data locations

All of these are under `%APPDATA%\Nova 2.0` unless `NOVA_USER_DATA` is set.

| What | Where |
|---|---|
| SQLite database (sql.js and Drizzle ORM) | `nova.db` |
| Database backups (made automatically at each start; the last 7 are kept) | `backups\` |
| Encrypted secrets | `secrets.json` |
| Files deleted by agents or the Files page | `recycle\` (moved here, not permanently deleted) |

The default workspace folder is `Documents\Nova Workspace`.

## Security model (summary)

- **Process isolation:** API calls, file system access, shell, git and integrations run only in the main process. The renderer has `contextIsolation`, `sandbox` and no `nodeIntegration`. It reaches the main process through a single whitelisted IPC channel, which checks the sender. A Content Security Policy is applied to production builds.
- **Permission categories:** read, read outside allowed folders, edit, execute, delete, install, network, launch, screen, git commit, and standing config (creating automations). Each category is set to **Allow**, **Ask** or **Deny**.
- **Always ask:** dangerous commands and deletions require approval regardless of policy.
- **Approvals:** approvals can only be resolved by you in the UI, so agents cannot approve their own actions. The approval dialog shows the exact command, path or URL.
- **Folder limits:** agents work only inside allowed folders. Protected system folders such as `C:\Windows` and `Program Files` are refused.
- **Prompt-injection protection:** tool output from files, web pages, MCP servers and integrations is wrapped as untrusted content, and agents are instructed never to follow instructions found in it.
- **Revert and audit:** every file change an agent makes is recorded with before and after content and can be reverted. An audit log records every permission decision.
- **Games:** Nova only launches and tracks games. It does not read or modify game memory or files.

See `DEVELOPMENT_STATUS.md` for feature status, known issues and next steps.
