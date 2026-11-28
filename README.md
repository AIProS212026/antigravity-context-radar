# Antigravity Usage Monitor

An Antigravity **skill + plugin** that monitors **token speed (`tok/s`)**, **context window usage**, **prompt cache hit rate**, **request counts**, and **subagent runs** across live and historical Antigravity conversations.

## Features

- **Side-Pane, Left-Sidebar (`open_usage_monitor`) & Frameless Floating HUD Object (`open_floating_monitor` / `close_floating_monitor`)**:
  - Open in Antigravity's top-right side pane (`+` menu → **Usage Monitor**), left sidebar, or click **Float** (or ask *"Open the floating Usage Monitor HUD"*) to launch a borderless, draggable, always-on-top Windows WPF HUD overlay (`Pill` or `Card` style, with standalone window fallback).
  - KPI cards for **Token Speed (`avg` / `median` / `peak tok/s`)**, **Context Window (`tokens` + `%` fill)**, **Cache Efficiency (`warm` vs `overall` hit rate + reset count)**, **Request Counts (`requests`, `turns`, `tool calls`, `compactions`)**, and **Subagents (`runs`, `requests`, `% share`, `output`, `tok/s`)**.
  - Inline SVG charts for per-request context growth/cache split and token speed, plus **Subagents** breakdown & drill-down tab, parent conversation subagent rollups, model breakdown, searchable conversation list, request timeline, and a dedicated **Settings** page.
- **Active Project Auto-Follow**:
  - Automatically detects and follows the active project & conversation (via `~/.gemini/config/projects/*.json`, hook workspace telemetry, `ConversationService/ListConversations`, and `annotations/*.pbtxt` `last_user_view_time`), or lets you filter by **Active Project**, any specific project, or **All Projects**.
- **Dedicated Settings Page & Themes (`${PLUGIN_DATA}/settings.json`)**:
  - Switch live between **Auto (Host)**, **Light**, and **Dark** themes.
  - Configure Default Project Scope (`Active Project` / `All Projects`), Auto-follow active project & chat, Floating HUD style (`Pill` / `Card`), widget scope (`Active Conv` / `Active Project` / `Global`), opacity (`35%–100%`), always-on-top, default timeframe, auto-refresh interval, compact HUD mode, and custom Context Warning/Danger thresholds.
- **Task Sound Effects**:
  - Synthesized Web Audio cues + background OS WAV chimes (via `Stop` hook) for **Turn Complete**, **Error / Budget Alert**, **Context Threshold Crossed**, **Cache Reset Detected**, and **Subagent Completed**, with master mute, volume control, and **Test** buttons.
- **Chat Report Tool & CLI** (`get_usage_report` / `skills/usage-monitor/scripts/usage_report.mjs`):
  - Query metrics in markdown or JSON (`--days 7`, `--all`, `--active-project`, `--project <id|name>`, `--conversation <id>`, `--json`).

## Install as an Antigravity Plugin

### Windows (PowerShell)
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

### macOS / Linux
```bash
bash ./scripts/install.sh
```

## Development / Rebuild

```bash
npm install
npm run build
```

## Repository Structure

```text
usage-monitor/
├── plugin.json
├── mcp_config.json
├── hooks.json
├── assets/logo.svg
├── hooks/record_timing.mjs
├── skills/usage-monitor/
│   ├── SKILL.md
│   └── scripts/usage_report.mjs
├── src/
│   ├── metrics.mjs
│   ├── projects.mjs
│   ├── settings.mjs
│   ├── sound_wav.mjs
│   ├── hook_timing.mjs
│   ├── floating.mjs
│   ├── cli.mjs
│   ├── server.mjs
│   └── ui/
│       ├── app.ts
│       ├── sound.ts
│       └── template.html
├── scripts/
│   ├── build.mjs
│   ├── install.ps1
│   └── install.sh
└── dist/
    ├── server.cjs
    └── app.html
```
