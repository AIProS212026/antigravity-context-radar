# Antigravity Context Radar — Roadmap & TODO

This file tracks shipped capabilities (`v1.0.0`) and planned local telemetry features for upcoming releases. Every planned item relies strictly on local Antigravity telemetry (`transcript.jsonl`, `hooks.json`, `annotations/*.pbtxt`, and workspace metadata).

---

## v1.0.0 — Initial Public Release (Shipped)

- [x] Core analytics engine parsing `transcript.jsonl` + `timings.jsonl` (context fill %, token generation speed `tok/s`, warm vs. overall cache hit rate, cache reset reasons, request/turn/tool-call/compaction counts)
- [x] Subagent parent-child attribution (`invoke_subagent` rollups on parent conversations, per-type breakdown, and Subagents dashboard tab)
- [x] Active project & active conversation detection (`~/.gemini/config/projects/*.json`, hook `workspacePaths`/`cwd`, `ConversationService/ListConversations`, and `annotations/*.pbtxt` `last_user_view_time`)
- [x] Silent background auto-follow polling & project selector (`Active Project`, `All Projects`, specific project, `Follow Active` unpin button)
- [x] Dual-mode MCP App dashboard (`aux_pane` + `global` left sidebar) and standalone Full Window fallback
- [x] Frameless single-instance Windows WPF Floating HUD (`Pill` & `Card` styles, adjustable opacity `35%–100%`, drag position memory, HUD-only Always on Top)
- [x] Dedicated Settings page (`Auto` / `Light` / `Dark` theme, warning/danger thresholds, compact HUD mode, synthesized Web Audio + background `Stop`-hook WAV sound cues)
- [x] Renamed from early prototype `usage-monitor` to `context-radar` (**Context Radar**) with MIT license and publication docs

---

## v1.1.0 — Tool Profiler & Live Turn Telemetry (Shipped)

- [x] **Tool Call Profiler & Time Split (Model vs. Tools)**
  - Parse `tool_calls` names, arguments size, and step timestamps across turns
  - Show top tools called (`run_command`, `read_file`, `edit_file`, `invoke_subagent`, MCP tools), error/retry rates, and slowest commands
  - Render a **Turn Time Split** bar (% wall-clock time spent waiting on LLM generation vs. tool execution vs. subagents)
- [x] **Context Burn Rate & Compaction Runway**
  - Compute average context tokens added per user turn and per tool loop
  - Estimate turns remaining before reaching Warning (`70%`), Danger (`85%`), or likely compaction
- [x] **Live Run-State Indicator on Floating HUD**
  - Surface live `Running` / `Idle` status, active turn elapsed timer, and active model name from `PreInvocation` / `Stop` hook state
- [x] **Last Cache Reset Telemetry on Floating HUD & Cache KPI Card**
  - Expose `lastCacheResetAt`, `lastCacheResetReason` (`compaction`, `model_switch`, `ttl_or_prefix_change`), and `requestsSinceLastCacheReset` in analytics and `/api/hud`
  - Show relative reset age (`Last reset: Xm ago · compaction` or `N req ago`) directly on the Floating HUD Card and Dashboard Cache Efficiency card without opening transcripts

---

## v1.2.0 — Cache & Model Tier Intelligence (Shipped)

- [x] **Cache Savings & Optional API-Equivalent Estimator**
  - Track cumulative prompt tokens served from cache (`cache_read_tokens`) as **Tokens Saved by Cache**
  - Add optional editable per-model token rate table in Settings to show estimated API-equivalent value saved (explicitly labeled as an offline API-rate estimate, not account billing)
- [x] **Cache Reset Root-Cause & Idle-Gap Diagnostics**
  - Measure inter-request idle gaps (e.g., `>5m` / `>15m` idle before TTL expiry) vs. `model_switch` vs. `compaction`
  - Show uncached token overhead caused by each cache reset
- [x] **Plan vs. Execution Model Tier Breakdown**
  - Track planning vs. execution model switches (`enter_plan_mode` / `exit_plan_mode` & multi-model turns) and compare `tok/s`, warm cache hit rate, and output share by tier

---

## v1.3.0 — Cross-Project Trends, Guardrails & Export (Shipped)

- [x] **Projects Comparison Tab & Daily Activity Trends**
  - Side-by-side comparison table across all workspace projects (conversations, subagent share, warm cache %, avg `tok/s`, output tokens)
  - 7d / 30d daily request & output token SVG bar/sparkline charts
- [x] **Local Personal Guardrails**
  - Configurable soft alerts (badge + optional sound cue) when `tok/s` drops below a threshold, cache resets exceed `N` in one session, or a single conversation crosses a request budget
- [x] **One-Click Report Export**
  - Export active project, selected conversation, or timeframe telemetry directly to **Markdown**, **JSON**, or **CSV**

---

## Platform & Publishing Polish (Shipped)

- [x] Automated unit & integration test suite via `node --test` + GitHub Actions CI workflow (Windows + Ubuntu runners)
- [x] macOS & Linux lightweight floating HUD option (Webview/Electron or borderless Tauri/Python/GTK helper)
- [x] Screenshots / GIF walkthrough in `docs/` for README and Antigravity Marketplace submission
