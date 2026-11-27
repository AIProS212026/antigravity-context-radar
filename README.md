# Antigravity Usage Monitor

An Antigravity **skill + plugin** that monitors **token speed (`tok/s`)**, **context window usage**, **prompt cache hit rate**, and **request counts** across live and historical Antigravity conversations.

## Features

- **Interactive MCP App Dashboard** (`open_usage_monitor`):
  - Open from the side pane `+` menu, the left sidebar, or by asking Antigravity in chat.
  - KPI cards for **Token Speed (`avg` / `median` / `peak tok/s`)**, **Context Window (`tokens` + `%` fill)**, **Cache Efficiency (`warm` vs `overall` hit rate + reset count)**, **Request Counts (`requests`, `turns`, `tool calls`, `compactions`)**, and **Subagents (`runs`, `requests`, `% share`, `output`, `tok/s`)**.
  - Inline SVG charts for per-request context growth/cache split and token speed, plus **Subagents** breakdown & drill-down tab, parent conversation subagent rollups, model breakdown, searchable conversation list, and request timeline.
- **Chat Report Tool & CLI** (`get_usage_report` / `skills/usage-monitor/scripts/usage_report.mjs`):
  - Query metrics in markdown or JSON (`--days 7`, `--all`, `--conversation <id>`, `--json`).
- **Lightweight Timing Hooks** (`PreInvocation` + `Stop`):
  - Captures exact millisecond turn durations in `${PLUGIN_DATA}/timings.jsonl` with zero per-tool hook overhead, while historical conversations fall back cleanly to transcript step timestamps.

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
│   ├── cli.mjs
│   ├── server.mjs
│   └── ui/
│       ├── app.ts
│       └── template.html
├── scripts/
│   ├── build.mjs
│   ├── install.ps1
│   └── install.sh
└── dist/
    ├── server.cjs
    └── app.html
```
