---
name: usage-monitor
description: >-
  Monitor Antigravity token speed (tok/s), context window usage, prompt cache
  hit rate, request counts, and subagent runs across current and historical
  conversations. Supports Light/Dark/Auto themes, task sound effects, and a
  floating desktop panel. Use when the user asks for usage telemetry, token
  throughput/speed, context window fill, cache efficiency/resets, request
  counts, model/subagent breakdowns, or wants to open the side-pane or floating
  Usage Monitor dashboard.
---

# Usage Monitor

Track Antigravity **token speed (`tok/s`)**, **context window usage**, **prompt
cache efficiency**, **request counts**, and **subagent runs** across active and
historical conversations.

## When to Use Which Interface

1. **Frameless Floating HUD Object (`open_floating_monitor` / `close_floating_monitor`)**:
   - Call `open_floating_monitor` when the user asks for a **floating object /
     floating HUD / overlay** over their desktop or Antigravity window.
   - On Windows, launches a borderless, transparent, draggable, always-on-top
     WPF HUD overlay (`Pill` or `Card` style, configurable opacity & scope)
     backed by a local `127.0.0.1` loopback `/api/hud` endpoint (`mode: "window"`
     or non-Windows falls back to a standalone browser window).
   - Call `close_floating_monitor` to dismiss the floating HUD, or manage it
     from the **Settings** tab / header **Float** button.

2. **Side-Pane & Left-Sidebar Dashboard (`open_usage_monitor`)**:
   - Call `open_usage_monitor` (accepts optional `days`, `conversationId`, and `projectId` — defaults to saved `projectScope`, `'active'`) to
     render the interactive MCP App dashboard in Antigravity's top-right side
     pane (`+` menu → **Usage Monitor**) or left sidebar (**Usage Monitor**).
   - Automatically detects and follows the active project (`~/.gemini/config/projects/*.json`, hook context, and `annotations/*.pbtxt` `last_user_view_time`), or lets you switch to any project / **All Projects**.
   - Includes a dedicated **Settings** page (`Overview` | `Subagents` |
     `Conversations` | `Timeline` | `Settings`).
   - After calling `open_usage_monitor`, keep your chat summary concise — avoid
     repeating huge raw tables that the dashboard already shows.

3. **Text / Markdown Summary in Chat (Quick metrics or CLI)**:
   - Call `get_usage_report` (optional `days`, `conversationId`, `projectId`) when the user
     wants a concise markdown report directly in chat without opening a UI.
   - If the MCP server is unavailable, run the standalone CLI helper with
     `agy-node`:
     ```powershell
     agy-node ./scripts/usage_report.mjs --days 7
     agy-node ./scripts/usage_report.mjs --active-project --days 7
     agy-node ./scripts/usage_report.mjs --conversation <conversation-id>
     agy-node ./scripts/usage_report.mjs --days 7 --json
     ```

## Customization, Themes & Sound Effects

Preferences persist in `${PLUGIN_DATA}/settings.json` across the side-pane UI,
floating panel, and background hooks:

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
  - **Cache Reset Detection**: Flags requests after index `0` where prior
    context exceeded `5,000` tokens and `cache_read_tokens` dropped to `0` or
    below `50%` of the previous request's cached tokens (annotated as
    `model_switch`, `compaction`, or `ttl_or_prefix_change`).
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
