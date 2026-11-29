# Contributing to Antigravity Context Radar

Thanks for your interest in contributing to **Antigravity Context Radar**!

## Prerequisites

- Node.js 20+ (or Antigravity's bundled `agy-node`)
- Windows 10/11 (optional, needed only to test `widgets/floating_widget.ps1` WPF overlay)

## Local Setup & Build

```bash
git clone <your-repo-url>
cd antigravity-context-radar
npm install
npm run build
```

`npm run build` compiles:
- `dist/app.html` (self-contained MCP App + standalone UI)
- `dist/server.cjs` (bundled MCP server)
- `hooks/record_timing.mjs` (zero-dependency `PreInvocation` / `Stop` hook)
- `skills/context-radar/scripts/radar_report.mjs` (standalone CLI)

> Note: Built files under `dist/`, `hooks/record_timing.mjs`, and `skills/context-radar/scripts/radar_report.mjs` are committed so users can install the plugin without running `npm install`.

## Installing Locally for Testing

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

macOS / Linux:

```bash
bash ./scripts/install.sh
```

After editing, rebuild with `npm run build`, reinstall, and refresh Antigravity MCP servers.

## Guidelines

- Keep all metrics grounded in real local Antigravity telemetry (do not estimate or fabricate server-side account quota limits).
- Keep functions small and well-factored, verify PowerShell AST/XAML when editing `widgets/floating_widget.ps1`, and include build output updates when modifying `src/`.
- Check [TODO.md](TODO.md) for prioritized items before starting larger features.
