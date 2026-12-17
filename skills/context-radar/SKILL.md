---
name: context-radar
description: >-
  Monitor Antigravity context window fill, token generation speed (tok/s),
  prompt cache hit rate & resets, request counts, and subagent runs across your
  active project and historical conversations. Supports Light/Dark/Auto themes,
  task sound effects, and a frameless floating HUD. Use when the user asks for
  context telemetry, token throughput/speed, context window fill, cache
  efficiency/resets, request counts, model/subagent breakdowns, or wants to
  open the side-pane or floating Context Radar dashboard.
---

# Context Radar

Track real-time Antigravity **context window fill**, **token speed (`tok/s`)**,
**prompt cache efficiency & resets**, **request counts**, and **subagent runs**
scoped automatically to your active project or across all projects.

> **Scope note:** Context Radar analyzes **local Antigravity telemetry**
> (`transcript.jsonl`, hooks `timings.jsonl`, `annotations/*.pbtxt`, and
> workspace/project metadata). Server-side account quota ceilings and plan
> reset timers are not exposed locally and are intentionally not guessed.

## When to Use Which Interface

1. **Frameless Floating HUD Object (`open_floating_radar` / `close_floating_radar`)**:
   - Call `open_floating_radar` when the user asks for a **floating object /
     floating HUD / overlay** over their desktop or Antigravity window.
   - On Windows, launches a borderless WPF overlay (`widgets/floating_widget.ps1`); on macOS & Linux, launches a lightweight Python Tkinter overlay (`widgets/floating_hud.py`, falling back to a standalone browser window if Tk is unavailable), with `Pill` or `Card` style, configurable opacity, scope (`Active Conv` / `Active Project` / `Global`), guardrail `!N` badges, and HUD-only Always on Top backed by `127.0.0.1` `/api/hud`.
   - Call `close_floating_radar` to dismiss the floating HUD, or manage it from
     the **Settings** tab / header **Float** button.

2. **Side-Pane & Left-Sidebar Dashboard (`open_context_radar`)**:
   - Call `open_context_radar` (accepts optional `days`, `conversationId`, and
     `projectId` — defaults to saved `projectScope`, `'active'`) to render the
     interactive MCP App dashboard in Antigravity's top-right side pane (`+`
     menu → **Context Radar**) or left sidebar (**Context Radar**).
   - Automatically detects and follows the active project
     (`~/.gemini/config/projects/*.json`, hook workspace context, and
     `annotations/*.pbtxt` `last_user_view_time`), or lets you switch to any
     project / **All Projects**.
   - Includes a **Turn Time Split** bar (`Overview`), **Plan vs. Execution** tier comparison, **Projects** comparison & 7d/30d daily trends tab, **Cache** savings & idle-gap reset diagnostics tab, **Tools** profiler tab, local personal guardrails, one-click **MD / JSON / CSV** report export, context burn/runway estimates, live `Running`/`Idle` state, last cache reset age, and a dedicated **Settings** page (`Overview` | `Projects` | `Cache` | `Tools` | `Subagents` | `Conversations` | `Timeline` | `Settings`).
   - After calling `open_context_radar`, keep your chat summary concise — avoid
     repeating huge raw tables that the dashboard already shows.

3. **Text / Markdown Summary in Chat (Quick metrics or CLI)**:
   - Call `get_telemetry_report` (optional `days`, `conversationId`, `projectId`)
     when the user wants a concise markdown report directly in chat without
     opening a UI.
   - If the MCP server is unavailable, run the standalone CLI helper with
     `agy-node`:
     ```powershell
     agy-node ./scripts/radar_report.mjs --days 7
     agy-node ./scripts/radar_report.mjs --active-project --days 7
     agy-node ./scripts/radar_report.mjs --conversation <conversation-id>
     agy-node ./scripts/radar_report.mjs --days 7 --json
     agy-node ./scripts/radar_report.mjs --days 7 --csv
     ```

## Customization, Themes & Sound Effects

Preferences persist in `${PLUGIN_DATA}/settings.json` across the side-pane UI,
floating HUD, and background hooks:

- **Project Tracking**: Default Project Scope (`Active Project` / `All Projects`)
  and `Auto-follow active project & chat` toggle.
- **Theme**: `Auto` (follows Antigravity host theme), `Light`, or `Dark`.
- **Sound Effects**:
  - **Background (`Stop` hook)**: Plays synthesized WAV chimes for **Turn
    Complete** (`NO_TOOL_CALL`) and **Error / Budget Alert** (`ERROR` /
    `MAX_TOKEN_BUDGET_EXCEEDED`), with a `1500ms` cooldown.
  - **Live Dashboard**: Plays Web Audio cues when **Context Threshold**
    (warning/danger %), **Cache Reset**, or **Subagent Completed** triggers
    fire, with master mute, volume slider, and per-cue **Test** buttons.

## Metric Definitions

- **Context Tokens (`contextTokens`)**: `input_tokens + cache_read_tokens` for
  a single `PLANNER_RESPONSE` request, representing the total prompt context
  sent to the model. Displayed against the estimated model context window
  (`1M` for `gemini-*`, `200k` for `claude-*`, `gpt-*`, `o1`/`o3`/`o4`).
- **Cache Hit Rate**:
  - **Overall Cache Hit Rate**: `sum(cache_read_tokens) / sum(contextTokens)`.
  - **Warm Cache Hit Rate**: Same ratio computed over requests after request `#1`
    in each conversation, excluding cold-start misses so you can see true
    steady-state caching efficiency.
  - **Cache Savings & Offline API-Rate Estimator**: Tracks cumulative `cache_read_tokens` served from cache as tokens saved, with optional user-editable local reference rates (explicitly an offline API-rate estimate, not Antigravity billing or quotas).
  - **Cache Reset Diagnostics**: Flags requests after index `0` where prior
    context exceeded `5,000` tokens and `cache_read_tokens` dropped to `0` or
    below `50%` of the previous request's cached tokens — classified as
    `model_switch`, `compaction`, `idle_ttl_15m` (`>=15m`), `idle_ttl_5m`
    (`5-15m`), or `prefix_change` (`<5m`), along with inter-request idle gap and
    uncached re-prefill overhead tokens.
  - **Plan vs. Execution Model Tiers**: Separates `plan`, `execution`, and `standard` model calls using `exit_plan_mode`, `enter_plan_mode`, `[plan review]`, and per-turn model transitions to compare output share, warm cache %, and `tok/s`.
- **Token Speed (`tok/s`)**:
  - **`hook` (Exact)**: Measured from the plugin's lightweight `PreInvocation`
    and `Stop` hooks (`timings.jsonl`), or `PreInvocation` to the following step
    timestamp on tool-calling turns.
  - **`transcript` (Estimated)**: For historical turns without hook logs,
    measured from `PLANNER_RESPONSE.created_at` to the next step's `created_at`
    within the same user turn (excludes user idle time).
  - Samples with `output_tokens <= 0` or duration outside `[0.1s, 300s]` are
    excluded from speed averages so instant/empty steps or stalled runs do not
    skew `tok/s`.
- **Request Counts & Subagent Rollups**:
  - Counts every `PLANNER_RESPONSE` model invocation separately from
    `CHECKPOINT` compaction requests (`compactionRequests`), user turns
    (`USER_INPUT`), and emitted `tool_calls`.
  - Automatically links `invoke_subagent` runs (`browser`, `research`,
    `image-generator`, `self`) to their parent conversation using their `Role`
    and `TypeName`, surfacing subagent rollups on parent conversations, per-type
    breakdowns (`subagents.byType`), and the **Subagents** dashboard tab.
