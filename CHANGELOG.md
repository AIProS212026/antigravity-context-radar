# Changelog

All notable changes to **Antigravity Context Radar** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.0] - 2026-12-17

### Added
- **Projects Comparison Tab & Daily Activity Trends (`Projects` tab)** (`src/metrics.mjs`, `src/ui/app.ts`):
  - Enriches `projects` entries with `subagentRequestShare`, `warmCacheHitRate`, `cacheResets`, and speed stats (`avgTokensPerSec`) for side-by-side cross-project comparison; clicking any row switches Project Scope and opens `Overview`.
  - Adds `dailyTrends` (`7d` / `30d` window toggle) with dual SVG charts for **Requests per Day** (Main vs. Subagents stacked) and **Output Tokens per Day** (bar + trend polyline).
- **Local Personal Guardrails** (`src/settings.mjs`, `src/metrics.mjs`, `src/sound_wav.mjs`, `src/ui/sound.ts`, `src/ui/app.ts`, `widgets/floating_widget.ps1`):
  - Evaluates configurable soft thresholds (`minTokensPerSec`, `maxCacheResetsPerConv`, `maxRequestsPerConv`) per conversation and scope, surfacing header/banner alerts in the dashboard, `!N` alert badges on Floating HUDs, and optional `guardrail_alert` sound cues.
- **One-Click Report Export (MD / JSON / CSV)** (`src/metrics.mjs`, `src/server.mjs`, `src/floating.mjs`, `src/cli.mjs`, `src/ui/app.ts`):
  - Adds `formatCsvReport` (RFC-4180 compliant) and `buildExportArtifact`, header `MD | JSON | CSV` export buttons, MCP `export_radar_report` + standalone `POST /api/export` file-saving routes, and `--csv` support in `radar_report.mjs`.
- **Cross-Platform macOS & Linux Floating HUD** (`widgets/floating_hud.py`, `src/floating.mjs`, `scripts/install.sh`):
  - Adds a zero-dependency Python 3 Tkinter borderless floating overlay (`Pill` / `Card`, drag coordinates, Dark/Light theme, Always on Top, Opacity, live turn timer, Tier/Model, Context Burn, Cache Reset age, and Guardrail `!N` badge) on macOS/Linux with automatic browser window fallback.
- **Automated Test Suite, CI & Documentation Media** (`test/*.test.mjs`, `.github/workflows/ci.yml`, `docs/screenshots/`):
  - Adds unit + integration tests runnable via `npm test` (`node --test`), cross-platform CI matrix (Ubuntu + Windows, Node 20/22), and sanitized walkthrough GIF + screenshots in `docs/screenshots/`.

## [1.2.0] - 2026-12-16

### Added
- **Cache Savings & Optional API-Equivalent Estimator** (`src/settings.mjs`, `src/metrics.mjs`, `src/ui/app.ts`, `widgets/floating_widget.ps1`):
  - Tracks cumulative `cache_read_tokens` served from prompt cache as **Tokens Saved by Cache** and share of prompt tokens across Overview, the new `Cache` tab, `/api/hud`, and Markdown/CLI reports.
  - Adds an optional, configurable **API-Equivalent Savings Estimator** in **Settings** (`apiEstimator`) with editable per-1M model pattern rates and an explicit disclaimer that values are local offline API-rate estimates, not Antigravity subscription billing or server quotas.
- **Cache Reset Root-Cause & Idle-Gap Diagnostics (`Cache` tab)** (`src/metrics.mjs`, `src/ui/app.ts`, `widgets/floating_widget.ps1`):
  - Splits cache resets into `model_switch`, `compaction`, `idle_ttl_15m` (`≥15m` idle gap), `idle_ttl_5m` (`5–15m` idle gap), and `prefix_change` (`<5m` active gap), measuring exact inter-request idle gaps and uncached re-prefill overhead tokens (`cacheResetOverheadTokens`).
  - Adds a dedicated **Cache** dashboard tab with reset root-cause distribution, overhead totals, and clickable latest-20 reset events jumping to the conversation Timeline.
- **Plan vs. Execution Model Tier Breakdown (`Overview` & `Timeline` tabs)** (`src/metrics.mjs`, `src/ui/app.ts`, `widgets/floating_widget.ps1`):
  - Parses `exit_plan_mode`, `enter_plan_mode`, `[plan review]`, and per-turn model switches via a two-pass state machine (`plan`, `execution`, `standard`) without misclassifying standard turns in multi-mode sessions.
  - Compares `requests`, `outputShare`, `warmCacheHitRate`, `cacheResets`, and `avg tok/s` by tier on **Overview** (`renderModelTiersPanel`), marks Timeline requests & switches (`exit_plan` / `enter_plan`), and surfaces active tier (`[PLAN]` / `[EXEC]`) in the dashboard header and Floating HUD.

## [1.1.0] - 2026-12-07

### Added
- **Tool Call Profiler & Turn Time Split (`Overview` & `Tools` tabs)** (`src/metrics.mjs`, `src/ui/app.ts`):
  - Aggregates tool call counts, argument payload bytes, error rates (with safe `read_file` vs. `run_command` exit-code handling), avg/max durations, and the top 15 slowest/failed calls.
  - Computes a non-double-counted wall-clock **Turn Time Split** bar across **LLM generation**, **tool execution** (batch envelope), and **subagents**.
- **Context Burn Rate & Compaction Runway** (`src/metrics.mjs`, `src/ui/app.ts`, `widgets/floating_widget.ps1`):
  - Computes active post-compaction `avgTokensPerRequest` / `avgTokensPerTurn` and estimates turns remaining before crossing Warning/Danger thresholds (`contextBurn`).
- **Live Run-State Indicator & Last Cache Reset HUD Telemetry** (`src/hook_timing.mjs`, `src/floating.mjs`, `widgets/floating_widget.ps1`, `src/ui/app.ts`):
  - Tracks live `Running` / `Idle` status, turn elapsed seconds, and active model from `PreInvocation` / `Stop` hooks and surfaces them in the dashboard header and Floating HUD (`Pill` & `Card`).
  - Exposes `lastCacheResetAt`, `lastCacheResetReason`, and `requestsSinceLastCacheReset` in analytics and `/api/hud`, displaying relative reset age directly on the Floating HUD Card and Dashboard Cache Efficiency card.

## [1.0.0] - 2026-11-29

Renamed from early prototype `usage-monitor` (`v1.0.0`–`v1.4.1`) to **Antigravity Context Radar** (`context-radar`) for initial public release.

### Added
- **Context, Cache & Speed Analytics Engine** (`src/metrics.mjs`):
  - Per-request context fill (`input_tokens + cache_read_tokens` vs. model window), warm vs. overall prompt cache hit rates, and cache reset detection (`model_switch`, `compaction`, `ttl_or_prefix_change`).
  - Dual-source generation throughput (`tok/s` avg/median/peak) using exact `PreInvocation` + `Stop` hook timing (`timings.jsonl`) with turn-local transcript fallback.
- **Subagent Rollups & Breakdown** (`src/metrics.mjs`, `src/ui/app.ts`):
  - Links `invoke_subagent` runs (`browser`, `research`, `image-generator`, `self`) to parent conversations and reports per-type stats.
- **Active Project & Chat Auto-Follow** (`src/projects.mjs`, `src/hook_timing.mjs`):
  - Maps workspaces and conversations via `~/.gemini/config/projects/*.json`, `ConversationService/ListConversations`, hook context (`active_context.json`), and `annotations/*.pbtxt` `last_user_view_time`.
  - Project Scope bar (`Active Project`, `All Projects`, project picker) plus non-intrusive background polling.
- **Interactive Dashboard & Dedicated Settings Tab** (`src/ui/app.ts`, `src/ui/template.html`):
  - Antigravity `aux_pane` and `global` sidebar entrypoints, SVG Context/Cache and Speed charts, searchable Conversations/Subagents/Timeline tabs, and **Auto / Light / Dark** themes.
- **Frameless Floating HUD & Task Sound Cues** (`widgets/floating_widget.ps1`, `src/floating.mjs`, `src/sound_wav.mjs`, `src/ui/sound.ts`):
  - Single-instance draggable Windows WPF overlay (`Pill` / `Card`, configurable opacity & scope `Active Conv` / `Active Project` / `Global`, strict HUD/floating-window-only Always on Top) + standalone browser window fallback.
  - Synthesized Web Audio and OS WAV audio cues for turn completion, errors, context thresholds, cache resets, and subagent completions.
- **MCP Server & Standalone CLI** (`src/server.mjs`, `src/cli.mjs`):
  - Exposes `open_context_radar`, `open_floating_radar`, `close_floating_radar`, `get_telemetry_report`, and app-only state tools alongside `radar_report.mjs`.
