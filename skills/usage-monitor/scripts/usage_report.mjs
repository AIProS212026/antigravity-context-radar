// src/metrics.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
function getContextWindow(modelName = "") {
  const m = String(modelName).toLowerCase();
  if (!m || m === "unknown") return 1e6;
  if (m.includes("gemini")) return 1e6;
  if (m.includes("claude")) return 2e5;
  if (m.includes("gpt-") || /^o[134](-|$)/.test(m)) return 2e5;
  return 1e6;
}
function getBrainAndAnnotationDirs() {
  const envDir = process.env.ANTIGRAVITY_BRAIN_DIR;
  if (envDir) {
    return envDir.split(path.delimiter).map((s) => s.trim()).filter(Boolean).map((brainDir) => ({
      brainDir,
      annotationsDir: path.join(path.dirname(brainDir), "annotations")
    }));
  }
  const geminiDir = path.join(os.homedir(), ".gemini");
  return ["antigravity", "antigravity-cli", "antigravity-ide"].map((prod) => ({
    brainDir: path.join(geminiDir, prod, "brain"),
    annotationsDir: path.join(geminiDir, prod, "annotations")
  })).filter((entry) => fs.existsSync(entry.brainDir));
}
function readAnnotationTitle(annotationsDirs, convId) {
  for (const dir of annotationsDirs) {
    const file = path.join(dir, `${convId}.pbtxt`);
    if (!fs.existsSync(file)) continue;
    try {
      const content = fs.readFileSync(file, "utf8");
      const m = content.match(/title:\s*"((?:[^"\\]|\\.)*)"/);
      if (m && m[1]) {
        return m[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
      }
    } catch {
    }
  }
  return null;
}
function extractFallbackTitle(steps, convId) {
  for (const step of steps) {
    if (step?.type === "USER_INPUT" && typeof step.content === "string") {
      let text = step.content;
      const reqMatch = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
      if (reqMatch) {
        text = reqMatch[1];
      } else {
        text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "");
        text = text.replace(/<[^>]+>/g, " ");
      }
      const cleaned = text.replace(/\s+/g, " ").trim();
      if (cleaned) {
        return cleaned.length > 68 ? `${cleaned.slice(0, 65)}...` : cleaned;
      }
    }
  }
  return convId.slice(0, 8);
}
function loadTimingsMap(dataDir) {
  const candidates = [];
  if (dataDir) candidates.push(path.join(dataDir, "timings.jsonl"));
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA !== dataDir) {
    candidates.push(path.join(process.env.PLUGIN_DATA, "timings.jsonl"));
  }
  const fallback = path.join(
    os.homedir(),
    ".gemini",
    "antigravity",
    "plugin_data",
    "usage-monitor",
    "timings.jsonl"
  );
  if (!candidates.includes(fallback)) candidates.push(fallback);
  const byConv = /* @__PURE__ */ new Map();
  let totalEntries = 0;
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        continue;
      }
      if (!ev || !ev.conversationId || typeof ev.ts_ms !== "number") continue;
      totalEntries += 1;
      let bucket = byConv.get(ev.conversationId);
      if (!bucket) {
        bucket = { pre: [], stop: [] };
        byConv.set(ev.conversationId, bucket);
      }
      if (ev.event === "pre_invocation") bucket.pre.push(ev);
      else if (ev.event === "stop") bucket.stop.push(ev);
    }
    if (totalEntries > 0) break;
  }
  for (const bucket of byConv.values()) {
    bucket.pre.sort((a, b) => a.ts_ms - b.ts_ms);
    bucket.stop.sort((a, b) => a.ts_ms - b.ts_ms);
  }
  return { byConv, timingHookActive: totalEntries > 0 };
}
function computeSpeedStats(samples) {
  if (!samples.length) {
    return {
      avgTokensPerSec: null,
      medianTokensPerSec: null,
      peakTokensPerSec: null,
      speedSampleCount: 0
    };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    avgTokensPerSec: round1(sum / sorted.length),
    medianTokensPerSec: round1(median),
    peakTokensPerSec: round1(sorted[sorted.length - 1]),
    speedSampleCount: sorted.length
  };
}
function round1(n) {
  return Math.round(n * 10) / 10;
}
function round4(n) {
  return Math.round(n * 1e4) / 1e4;
}
function parseTranscriptSteps(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const steps = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      steps.push(JSON.parse(line));
    } catch {
    }
  }
  return steps;
}
function matchHookPreEvent(preEvents, usedPreIndices, stepIndex, tsMs) {
  if (!preEvents.length || !Number.isFinite(tsMs)) return -1;
  let bestIdx = -1;
  let bestScore = Infinity;
  for (let i = 0; i < preEvents.length; i++) {
    if (usedPreIndices.has(i)) continue;
    const pre = preEvents[i];
    const diff = pre.ts_ms - tsMs;
    if (diff < -5e3 || diff > 3e3) continue;
    const stepBonus = typeof pre.initialNumSteps === "number" && pre.initialNumSteps === stepIndex ? -1e3 : 0;
    const score = Math.abs(diff) + stepBonus;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}
function findFollowingStopEvent(stopEvents, startMs, maxBoundaryMs) {
  for (const s of stopEvents) {
    if (s.ts_ms >= startMs && (!maxBoundaryMs || s.ts_ms <= maxBoundaryMs)) {
      return s;
    }
  }
  return null;
}
function analyzeConversation(convId, filePath, mtimeMs, annotationsDirs, timingsBucket) {
  const steps = parseTranscriptSteps(filePath);
  if (!steps.length) return null;
  const title = readAnnotationTitle(annotationsDirs, convId) || extractFallbackTitle(steps, convId);
  const preEvents = timingsBucket?.pre || [];
  const stopEvents = timingsBucket?.stop || [];
  const usedPreIndices = /* @__PURE__ */ new Set();
  let userTurns = 0;
  let compactionRequests = 0;
  let toolCallsTotal = 0;
  let uncachedInputTotal = 0;
  let cacheReadTotal = 0;
  let outputTotal = 0;
  let warmUncachedInput = 0;
  let warmCacheRead = 0;
  let cacheResets = 0;
  let peakContextTokens = 0;
  let peakContextWindow = 1e6;
  let peakContextPct = 0;
  let currentContextTokens = 0;
  let currentContextWindow = 1e6;
  let currentContextPct = 0;
  let lastTimestampMs = mtimeMs;
  let hadCompactionSincePrev = false;
  let prevReq = null;
  const modelsSet = /* @__PURE__ */ new Set();
  const timeline = [];
  const speedSamples = [];
  let hookSpeedCount = 0;
  let transcriptSpeedCount = 0;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const stepTs = step?.created_at ? Date.parse(step.created_at) : NaN;
    if (Number.isFinite(stepTs) && stepTs > lastTimestampMs) {
      lastTimestampMs = stepTs;
    }
    if (step?.type === "USER_INPUT") {
      userTurns += 1;
      continue;
    }
    if (step?.type === "CHECKPOINT") {
      if (typeof step.input_tokens === "number" || typeof step.cache_read_tokens === "number" || typeof step.output_tokens === "number") {
        compactionRequests += 1;
      }
      hadCompactionSincePrev = true;
      continue;
    }
    if (step?.type !== "PLANNER_RESPONSE") continue;
    const model = step.model || "unknown";
    modelsSet.add(model);
    const contextWindow = getContextWindow(model);
    const uncachedInput = Number(step.input_tokens || 0);
    const cacheRead = Number(step.cache_read_tokens || 0);
    const contextTokens = uncachedInput + cacheRead;
    const outputTokens = Number(step.output_tokens || 0);
    const toolCalls = Array.isArray(step.tool_calls) ? step.tool_calls.length : 0;
    const contextPct = contextWindow > 0 ? round1(contextTokens / contextWindow * 100) : 0;
    const cacheHitRate = contextTokens > 0 ? round4(cacheRead / contextTokens) : 0;
    uncachedInputTotal += uncachedInput;
    cacheReadTotal += cacheRead;
    outputTotal += outputTokens;
    toolCallsTotal += toolCalls;
    const reqIndex = timeline.length;
    if (reqIndex > 0) {
      warmUncachedInput += uncachedInput;
      warmCacheRead += cacheRead;
    }
    if (contextTokens >= peakContextTokens) {
      peakContextTokens = contextTokens;
      peakContextWindow = contextWindow;
      peakContextPct = contextPct;
    }
    currentContextTokens = contextTokens;
    currentContextWindow = contextWindow;
    currentContextPct = contextPct;
    const flags = [];
    let cacheResetReason = null;
    if (hadCompactionSincePrev) {
      flags.push("compaction");
    }
    if (prevReq && prevReq.model !== model) {
      flags.push("model_switch");
    }
    if (prevReq && prevReq.contextTokens > 5e3 && (cacheRead === 0 || cacheRead < prevReq.cacheReadTokens * 0.5)) {
      cacheResets += 1;
      flags.push("cache_reset");
      if (prevReq.model !== model) cacheResetReason = "model_switch";
      else if (hadCompactionSincePrev) cacheResetReason = "compaction";
      else cacheResetReason = "ttl_or_prefix_change";
    }
    const nextStep = i + 1 < steps.length ? steps[i + 1] : null;
    const nextSameTurn = nextStep && nextStep.type !== "USER_INPUT";
    const nextTs = nextSameTurn && nextStep.created_at ? Date.parse(nextStep.created_at) : NaN;
    let nextUserTs = null;
    for (let j = i + 1; j < steps.length; j++) {
      if (steps[j]?.type === "USER_INPUT" && steps[j]?.created_at) {
        const ut = Date.parse(steps[j].created_at);
        if (Number.isFinite(ut)) {
          nextUserTs = ut;
          break;
        }
      }
    }
    let durationSec = null;
    let tokensPerSec = null;
    let speedSource = null;
    const preIdx = matchHookPreEvent(preEvents, usedPreIndices, step.step_index, stepTs);
    if (preIdx !== -1) {
      usedPreIndices.add(preIdx);
      const pre = preEvents[preIdx];
      if (toolCalls === 0) {
        const stopEv = findFollowingStopEvent(stopEvents, pre.ts_ms, nextUserTs);
        if (stopEv) {
          durationSec = (stopEv.ts_ms - pre.ts_ms) / 1e3;
          speedSource = "hook";
        }
      } else if (nextSameTurn && Number.isFinite(nextTs)) {
        durationSec = (nextTs - pre.ts_ms) / 1e3;
        speedSource = "hook";
      }
    }
    if (speedSource === null && nextSameTurn && Number.isFinite(nextTs) && Number.isFinite(stepTs)) {
      durationSec = (nextTs - stepTs) / 1e3;
      speedSource = "transcript";
    }
    if (outputTokens > 0 && durationSec !== null && Number.isFinite(durationSec) && durationSec >= 0.1 && durationSec <= 300) {
      tokensPerSec = round1(outputTokens / durationSec);
      speedSamples.push(tokensPerSec);
      if (speedSource === "hook") hookSpeedCount += 1;
      else if (speedSource === "transcript") transcriptSpeedCount += 1;
    } else {
      speedSource = null;
      durationSec = durationSec !== null && Number.isFinite(durationSec) && durationSec >= 0 ? round1(durationSec) : null;
    }
    const reqRecord = {
      index: reqIndex + 1,
      stepIndex: step.step_index ?? i,
      createdAt: step.created_at || null,
      model,
      uncachedInputTokens: uncachedInput,
      cacheReadTokens: cacheRead,
      contextTokens,
      contextWindow,
      contextPct,
      outputTokens,
      cacheHitRate,
      durationSec: durationSec !== null ? round1(durationSec) : null,
      tokensPerSec,
      speedSource,
      toolCalls,
      flags,
      cacheResetReason
    };
    timeline.push(reqRecord);
    prevReq = reqRecord;
    hadCompactionSincePrev = false;
  }
  if (!timeline.length && !compactionRequests) return null;
  const totalPromptTokens = uncachedInputTotal + cacheReadTotal;
  const warmTotal = warmUncachedInput + warmCacheRead;
  const speedStats = computeSpeedStats(speedSamples);
  return {
    id: convId,
    title,
    updatedAt: new Date(lastTimestampMs).toISOString(),
    updatedAtMs: lastTimestampMs,
    requests: timeline.length,
    compactionRequests,
    userTurns,
    toolCalls: toolCallsTotal,
    uncachedInputTokens: uncachedInputTotal,
    cacheReadTokens: cacheReadTotal,
    totalPromptTokens,
    outputTokens: outputTotal,
    cacheHitRate: totalPromptTokens > 0 ? round4(cacheReadTotal / totalPromptTokens) : 0,
    warmCacheHitRate: warmTotal > 0 ? round4(warmCacheRead / warmTotal) : 0,
    warmUncachedInputTokens: warmUncachedInput,
    warmCacheReadTokens: warmCacheRead,
    cacheResets,
    currentContextTokens,
    currentContextWindow,
    currentContextPct,
    peakContextTokens,
    peakContextWindow,
    peakContextPct,
    models: Array.from(modelsSet),
    ...speedStats,
    hookSpeedSampleCount: hookSpeedCount,
    transcriptSpeedSampleCount: transcriptSpeedCount,
    _speedSamples: speedSamples,
    _timeline: timeline
  };
}
function collectUsageData({
  days = 7,
  conversationId = null,
  dataDir = null,
  maxConversations = 100
} = {}) {
  const roots = getBrainAndAnnotationDirs();
  const annotationsDirs = roots.map((r) => r.annotationsDir);
  const { byConv: timingsByConv, timingHookActive } = loadTimingsMap(dataDir);
  const normalizedDays = days === null || days === void 0 || days === "" ? 7 : Number(days);
  const cutoffMs = Number.isFinite(normalizedDays) && normalizedDays > 0 ? Date.now() - normalizedDays * 24 * 60 * 60 * 1e3 : 0;
  const transcriptByConv = /* @__PURE__ */ new Map();
  for (const { brainDir } of roots) {
    let entries;
    try {
      entries = fs.readdirSync(brainDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const convId = ent.name;
      const transcriptPath = path.join(brainDir, convId, ".system_generated", "logs", "transcript.jsonl");
      if (!fs.existsSync(transcriptPath)) continue;
      let stat;
      try {
        stat = fs.statSync(transcriptPath);
      } catch {
        continue;
      }
      if (cutoffMs > 0 && stat.mtimeMs < cutoffMs && convId !== conversationId) continue;
      const existing = transcriptByConv.get(convId);
      if (!existing || stat.mtimeMs > existing.mtimeMs) {
        transcriptByConv.set(convId, { convId, transcriptPath, mtimeMs: stat.mtimeMs });
      }
    }
  }
  const parsed = [];
  for (const { convId, transcriptPath, mtimeMs } of transcriptByConv.values()) {
    try {
      const conv = analyzeConversation(
        convId,
        transcriptPath,
        mtimeMs,
        annotationsDirs,
        timingsByConv.get(convId)
      );
      if (!conv) continue;
      if (cutoffMs > 0 && conv.updatedAtMs < cutoffMs && conv.id !== conversationId) continue;
      parsed.push(conv);
    } catch {
    }
  }
  parsed.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  let requests = 0;
  let compactionRequests = 0;
  let userTurns = 0;
  let toolCalls = 0;
  let uncachedInputTokens = 0;
  let cacheReadTokens = 0;
  let warmUncachedInput = 0;
  let warmCacheRead = 0;
  let outputTokens = 0;
  let cacheResets = 0;
  let peakContextTokens = 0;
  let peakContextWindow = 1e6;
  let peakContextPct = 0;
  let hookSpeedSampleCount = 0;
  let transcriptSpeedSampleCount = 0;
  const allSpeedSamples = [];
  const modelMap = /* @__PURE__ */ new Map();
  for (const conv of parsed) {
    requests += conv.requests;
    compactionRequests += conv.compactionRequests;
    userTurns += conv.userTurns;
    toolCalls += conv.toolCalls;
    uncachedInputTokens += conv.uncachedInputTokens;
    cacheReadTokens += conv.cacheReadTokens;
    warmUncachedInput += conv.warmUncachedInputTokens;
    warmCacheRead += conv.warmCacheReadTokens;
    outputTokens += conv.outputTokens;
    cacheResets += conv.cacheResets;
    hookSpeedSampleCount += conv.hookSpeedSampleCount;
    transcriptSpeedSampleCount += conv.transcriptSpeedSampleCount;
    allSpeedSamples.push(...conv._speedSamples);
    if (conv.peakContextTokens >= peakContextTokens) {
      peakContextTokens = conv.peakContextTokens;
      peakContextWindow = conv.peakContextWindow;
      peakContextPct = conv.peakContextPct;
    }
    for (const req of conv._timeline) {
      let m = modelMap.get(req.model);
      if (!m) {
        m = {
          model: req.model,
          requests: 0,
          uncachedInputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          peakContextTokens: 0,
          contextWindow: req.contextWindow,
          _speedSamples: []
        };
        modelMap.set(req.model, m);
      }
      m.requests += 1;
      m.uncachedInputTokens += req.uncachedInputTokens;
      m.cacheReadTokens += req.cacheReadTokens;
      m.outputTokens += req.outputTokens;
      if (req.contextTokens > m.peakContextTokens) {
        m.peakContextTokens = req.contextTokens;
      }
      if (req.tokensPerSec !== null) {
        m._speedSamples.push(req.tokensPerSec);
      }
    }
  }
  const byModel = Array.from(modelMap.values()).map((m) => {
    const promptTotal = m.uncachedInputTokens + m.cacheReadTokens;
    const stats = computeSpeedStats(m._speedSamples);
    return {
      model: m.model,
      requests: m.requests,
      uncachedInputTokens: m.uncachedInputTokens,
      cacheReadTokens: m.cacheReadTokens,
      totalPromptTokens: promptTotal,
      outputTokens: m.outputTokens,
      cacheHitRate: promptTotal > 0 ? round4(m.cacheReadTokens / promptTotal) : 0,
      peakContextTokens: m.peakContextTokens,
      contextWindow: m.contextWindow,
      peakContextPct: m.contextWindow > 0 ? round1(m.peakContextTokens / m.contextWindow * 100) : 0,
      ...stats
    };
  }).sort((a, b) => b.requests - a.requests);
  const totalPromptTokens = uncachedInputTokens + cacheReadTokens;
  const warmTotal = warmUncachedInput + warmCacheRead;
  const globalSpeed = computeSpeedStats(allSpeedSamples);
  const envConvId = process.env.ANTIGRAVITY_CONVERSATION_ID || null;
  const targetConv = conversationId && parsed.find((c) => c.id === conversationId || c.id.startsWith(conversationId)) || envConvId && parsed.find((c) => c.id === envConvId) || parsed[0] || null;
  const conversations = parsed.slice(0, maxConversations).map((c) => {
    const { _speedSamples, _timeline, warmUncachedInputTokens, warmCacheReadTokens, updatedAtMs, ...rest } = c;
    return rest;
  });
  let selectedConversation = null;
  if (targetConv) {
    const fullTimeline = targetConv._timeline;
    const timelineLimit = 200;
    const truncated = fullTimeline.length > timelineLimit;
    const timeline = truncated ? fullTimeline.slice(-timelineLimit) : fullTimeline;
    const { _speedSamples, _timeline, warmUncachedInputTokens, warmCacheReadTokens, updatedAtMs, ...rest } = targetConv;
    selectedConversation = {
      ...rest,
      timelineTotal: fullTimeline.length,
      timelineTruncated: truncated,
      timeline
    };
  }
  return {
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    timeframeDays: Number.isFinite(normalizedDays) && normalizedDays > 0 ? normalizedDays : 0,
    timingHookActive,
    totalConversationsScanned: parsed.length,
    summary: {
      requests,
      compactionRequests,
      userTurns,
      toolCalls,
      uncachedInputTokens,
      cacheReadTokens,
      totalPromptTokens,
      outputTokens,
      overallCacheHitRate: totalPromptTokens > 0 ? round4(cacheReadTokens / totalPromptTokens) : 0,
      warmCacheHitRate: warmTotal > 0 ? round4(warmCacheRead / warmTotal) : 0,
      cacheResets,
      peakContextTokens,
      peakContextWindow,
      peakContextPct,
      ...globalSpeed,
      hookSpeedSampleCount,
      transcriptSpeedSampleCount
    },
    byModel,
    conversations,
    selectedConversation
  };
}
function fmtNum(n) {
  return Number(n || 0).toLocaleString("en-US");
}
function fmtTok(n) {
  const num = Number(n || 0);
  if (num >= 1e6) return `${(num / 1e6).toFixed(2)}M`;
  if (num >= 1e3) return `${(num / 1e3).toFixed(1)}k`;
  return String(num);
}
function fmtPct(ratio) {
  return `${(Number(ratio || 0) * 100).toFixed(1)}%`;
}
function formatMarkdownReport(data2) {
  const s = data2.summary;
  const tfLabel = data2.timeframeDays > 0 ? `Last ${data2.timeframeDays} days` : "All time";
  const lines = [];
  lines.push(`# Antigravity Usage Monitor (${tfLabel})`);
  lines.push("");
  lines.push(
    `- **Requests**: ${fmtNum(s.requests)} model calls across ${fmtNum(data2.totalConversationsScanned)} conversations (${fmtNum(s.userTurns)} user turns, ${fmtNum(s.toolCalls)} tool calls, ${fmtNum(s.compactionRequests)} compactions)`
  );
  lines.push(
    `- **Token Speed**: ${s.avgTokensPerSec ?? "N/A"} tok/s avg | ${s.medianTokensPerSec ?? "N/A"} tok/s median | ${s.peakTokensPerSec ?? "N/A"} tok/s peak (${s.hookSpeedSampleCount} hook, ${s.transcriptSpeedSampleCount} transcript samples)`
  );
  lines.push(
    `- **Prompt Cache**: ${fmtPct(s.warmCacheHitRate)} warm hit rate (${fmtPct(s.overallCacheHitRate)} overall) \u2014 ${fmtTok(s.cacheReadTokens)} cached / ${fmtTok(s.uncachedInputTokens)} uncached input, ${fmtNum(s.cacheResets)} cache resets`
  );
  lines.push(
    `- **Peak Context**: ${fmtTok(s.peakContextTokens)} / ${fmtTok(s.peakContextWindow)} (${s.peakContextPct}%) | **Total Output**: ${fmtTok(s.outputTokens)} tokens`
  );
  lines.push("");
  if (data2.byModel.length) {
    lines.push("## Model Breakdown");
    lines.push("");
    lines.push("| Model | Requests | Output | Cache Hit | Peak Context | Avg tok/s |");
    lines.push("| :--- | ---: | ---: | ---: | ---: | ---: |");
    for (const m of data2.byModel) {
      lines.push(
        `| \`${m.model}\` | ${fmtNum(m.requests)} | ${fmtTok(m.outputTokens)} | ${fmtPct(m.cacheHitRate)} | ${fmtTok(m.peakContextTokens)} (${m.peakContextPct}%) | ${m.avgTokensPerSec ?? "\u2014"} |`
      );
    }
    lines.push("");
  }
  if (data2.selectedConversation) {
    const c = data2.selectedConversation;
    lines.push(`## Selected Conversation: ${c.title} (\`${c.id.slice(0, 8)}\`)`);
    lines.push("");
    lines.push(
      `- **Requests**: ${fmtNum(c.requests)} (${fmtNum(c.userTurns)} turns, ${fmtNum(c.toolCalls)} tool calls)`
    );
    lines.push(
      `- **Context**: ${fmtTok(c.currentContextTokens)} current / ${fmtTok(c.peakContextTokens)} peak (${c.peakContextPct}% of ${fmtTok(c.peakContextWindow)})`
    );
    lines.push(
      `- **Cache**: ${fmtPct(c.warmCacheHitRate)} warm (${fmtPct(c.cacheHitRate)} overall), ${fmtNum(c.cacheResets)} resets`
    );
    lines.push(
      `- **Speed**: ${c.avgTokensPerSec ?? "N/A"} tok/s avg (${c.medianTokensPerSec ?? "N/A"} median, ${c.peakTokensPerSec ?? "N/A"} peak)`
    );
    lines.push("");
  }
  if (data2.conversations.length) {
    lines.push("## Recent Conversations (Top 10)");
    lines.push("");
    lines.push("| Conversation | Req | Context Peak | Warm Cache | Avg tok/s |");
    lines.push("| :--- | ---: | ---: | ---: | ---: |");
    for (const c of data2.conversations.slice(0, 10)) {
      const title = c.title.replace(/\|/g, "/");
      lines.push(
        `| ${title} (\`${c.id.slice(0, 8)}\`) | ${fmtNum(c.requests)} | ${fmtTok(c.peakContextTokens)} (${c.peakContextPct}%) | ${fmtPct(c.warmCacheHitRate)} | ${c.avgTokensPerSec ?? "\u2014"} |`
      );
    }
  }
  return lines.join("\n");
}

// src/cli.mjs
function parseArgs(argv) {
  const opts2 = { days: 7, conversationId: null, dataDir: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--days" && argv[i + 1] !== void 0) {
      opts2.days = Number(argv[++i]);
    } else if (a === "--all") {
      opts2.days = 0;
    } else if ((a === "--conversation" || a === "-c") && argv[i + 1]) {
      opts2.conversationId = argv[++i];
    } else if (a === "--data-dir" && argv[i + 1]) {
      opts2.dataDir = argv[++i];
    } else if (a === "--json") {
      opts2.json = true;
    }
  }
  return opts2;
}
var opts = parseArgs(process.argv.slice(2));
var data = collectUsageData({
  days: opts.days,
  conversationId: opts.conversationId,
  dataDir: opts.dataDir
});
if (opts.json) {
  process.stdout.write(JSON.stringify(data, null, 2) + "\n");
} else {
  process.stdout.write(formatMarkdownReport(data) + "\n");
}
