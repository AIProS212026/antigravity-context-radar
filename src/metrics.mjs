import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractWorkspacePathsFromSteps,
  loadActiveContext,
  loadConvProjectsCache,
  loadProjectCatalog,
  matchPathToProjectId,
} from './projects.mjs';
import { resolveDataDir } from './settings.mjs';

export function getContextWindow(modelName = '') {
  const m = String(modelName).toLowerCase();
  if (!m || m === 'unknown') return 1_000_000;
  if (m.includes('gemini')) return 1_000_000;
  if (m.includes('claude')) return 200_000;
  if (m.includes('gpt-') || /^o[134](-|$)/.test(m)) return 200_000;
  return 1_000_000;
}

function getBrainAndAnnotationDirs() {
  const envDir = process.env.ANTIGRAVITY_BRAIN_DIR;
  if (envDir) {
    return envDir
      .split(path.delimiter)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((brainDir) => ({
        brainDir,
        annotationsDir: path.join(path.dirname(brainDir), 'annotations'),
      }));
  }

  const geminiDir = path.join(os.homedir(), '.gemini');
  return ['antigravity', 'antigravity-cli', 'antigravity-ide']
    .map((prod) => ({
      brainDir: path.join(geminiDir, prod, 'brain'),
      annotationsDir: path.join(geminiDir, prod, 'annotations'),
    }))
    .filter((entry) => fs.existsSync(entry.brainDir));
}

function parseAnnotationContent(content) {
  const m = content.match(/title:\s*"((?:[^"\\]|\\.)*)"/);
  const title = m && m[1] ? m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim() : null;
  let lastViewedAtMs = null;
  const viewMatch = content.match(
    /last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?\s*\}/,
  );
  if (viewMatch && viewMatch[1]) {
    const sec = Number(viewMatch[1]);
    const nanos = viewMatch[2] ? Number(viewMatch[2]) : 0;
    if (Number.isFinite(sec) && sec > 0) {
      lastViewedAtMs = sec * 1000 + Math.floor((Number.isFinite(nanos) ? nanos : 0) / 1e6);
    }
  }
  return { title, lastViewedAtMs };
}

function readAnnotationInfo(annotationsDirs, convId) {
  for (const dir of annotationsDirs) {
    const file = path.join(dir, `${convId}.pbtxt`);
    if (!fs.existsSync(file)) continue;
    try {
      const content = fs.readFileSync(file, 'utf8');
      const { title, lastViewedAtMs } = parseAnnotationContent(content);
      return { exists: true, title, lastViewedAtMs };
    } catch {
      return { exists: true, title: null, lastViewedAtMs: null };
    }
  }
  return { exists: false, title: null, lastViewedAtMs: null };
}

function scanAllAnnotationsForActiveView(annotationsDirs) {
  const byConv = new Map();
  for (const dir of annotationsDirs) {
    if (!fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.pbtxt')) continue;
      const convId = ent.name.slice(0, -'.pbtxt'.length);
      try {
        const content = fs.readFileSync(path.join(dir, ent.name), 'utf8');
        const { title, lastViewedAtMs } = parseAnnotationContent(content);
        if (lastViewedAtMs === null) continue;
        const prev = byConv.get(convId);
        if (!prev || lastViewedAtMs > prev.lastViewedAtMs) {
          byConv.set(convId, { convId, title, lastViewedAtMs });
        }
      } catch {
        // Ignore unreadable annotation files.
      }
    }
  }
  return Array.from(byConv.values()).sort((a, b) => b.lastViewedAtMs - a.lastViewedAtMs);
}

function extractFallbackTitle(steps, convId) {
  for (const step of steps) {
    if (step?.type === 'USER_INPUT' && typeof step.content === 'string') {
      let text = step.content;
      const reqMatch = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
      if (reqMatch) {
        text = reqMatch[1];
      } else {
        text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '');
        text = text.replace(/<[^>]+>/g, ' ');
      }
      const cleaned = text.replace(/\s+/g, ' ').trim();
      if (cleaned) {
        return cleaned.length > 68 ? `${cleaned.slice(0, 65)}...` : cleaned;
      }
    }
  }
  return convId.slice(0, 8);
}

function parseArgString(val) {
  if (val === null || val === undefined) return null;
  if (typeof val !== 'string') return String(val);
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      return typeof parsed === 'string' ? parsed.trim() : String(parsed);
    } catch {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed || null;
}

function extractSubagentLinks(allTranscripts) {
  const links = new Map();
  const uuidRegex = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i;

  for (const { convId, transcriptPath } of allTranscripts.values()) {
    let raw = '';
    try {
      raw = fs.readFileSync(transcriptPath, 'utf8');
    } catch {
      continue;
    }
    if (!raw.includes('invoke_subagent')) continue;

    const steps = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        steps.push(JSON.parse(line));
      } catch {
        // Ignore partial trailing line.
      }
    }

    let pendingCalls = [];
    let matchIdx = 0;
    let launchedAt = null;

    for (const step of steps) {
      if (step?.type === 'USER_INPUT') {
        pendingCalls = [];
        matchIdx = 0;
        continue;
      }
      if (step?.type === 'PLANNER_RESPONSE') {
        const subCalls = Array.isArray(step.tool_calls)
          ? step.tool_calls.filter((tc) => tc?.name === 'invoke_subagent')
          : [];
        if (subCalls.length) {
          pendingCalls = subCalls.map((tc) => ({
            role: parseArgString(tc.args?.Role),
            typeName: parseArgString(tc.args?.TypeName),
            requestedModel: parseArgString(tc.args?.Model),
          }));
          matchIdx = 0;
          launchedAt = step.created_at || null;
        } else {
          pendingCalls = [];
          matchIdx = 0;
        }
        continue;
      }
      if (step?.type === 'GENERIC' && pendingCalls.length > 0 && typeof step.content === 'string') {
        if (!step.content.includes('Created the following subagent:')) continue;
        const m = step.content.match(uuidRegex);
        if (!m) continue;
        const childId = m[1];
        const meta = pendingCalls[matchIdx] || pendingCalls[pendingCalls.length - 1] || {};
        matchIdx += 1;
        if (!links.has(childId)) {
          links.set(childId, {
            parentId: convId,
            role: meta.role || null,
            typeName: meta.typeName || null,
            requestedModel: meta.requestedModel || null,
            launchedAt,
          });
        }
      }
    }
  }

  return links;
}

function resolveRootId(convId, subagentLinks) {
  let cur = convId;
  const visited = new Set([cur]);
  while (subagentLinks.has(cur)) {
    const parentId = subagentLinks.get(cur)?.parentId;
    if (!parentId || visited.has(parentId)) break;
    visited.add(parentId);
    cur = parentId;
  }
  return cur;
}

function loadTimingsMap(dataDir) {
  const candidates = [];
  if (dataDir) candidates.push(path.join(dataDir, 'timings.jsonl'));
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA !== dataDir) {
    candidates.push(path.join(process.env.PLUGIN_DATA, 'timings.jsonl'));
  }
  const defaultDataTimings = path.join(
    os.homedir(),
    '.gemini',
    'antigravity',
    'plugin_data',
    'context-radar',
    'timings.jsonl',
  );
  const legacyDataTimings = path.join(
    os.homedir(),
    '.gemini',
    'antigravity',
    'plugin_data',
    'usage-monitor',
    'timings.jsonl',
  );
  if (!candidates.includes(defaultDataTimings)) candidates.push(defaultDataTimings);
  if (!candidates.includes(legacyDataTimings)) candidates.push(legacyDataTimings);

  const byConv = new Map();
  let totalEntries = 0;

  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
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
      if (!ev || !ev.conversationId || typeof ev.ts_ms !== 'number') continue;
      totalEntries += 1;
      let bucket = byConv.get(ev.conversationId);
      if (!bucket) {
        bucket = { pre: [], stop: [] };
        byConv.set(ev.conversationId, bucket);
      }
      if (ev.event === 'pre_invocation') bucket.pre.push(ev);
      else if (ev.event === 'stop') bucket.stop.push(ev);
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
      speedSampleCount: 0,
    };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    avgTokensPerSec: round1(sum / sorted.length),
    medianTokensPerSec: round1(median),
    peakTokensPerSec: round1(sorted[sorted.length - 1]),
    speedSampleCount: sorted.length,
  };
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function parseTranscriptSteps(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const steps = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      steps.push(JSON.parse(line));
    } catch {
      // Skip partial trailing line during active writes.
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
    if (diff < -5000 || diff > 3000) continue;
    const stepBonus =
      typeof pre.initialNumSteps === 'number' && pre.initialNumSteps === stepIndex ? -1000 : 0;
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

function analyzeConversation(convId, filePath, mtimeMs, annotationsDirs, timingsBucket, subagentLinks) {
  const steps = parseTranscriptSteps(filePath);
  if (!steps.length) return null;

  const annInfo = readAnnotationInfo(annotationsDirs, convId);
  const firstStepType = steps[0]?.type || null;
  const link = subagentLinks.get(convId) || null;
  const preEvents = timingsBucket?.pre || [];
  const stopEvents = timingsBucket?.stop || [];
  const usedPreIndices = new Set();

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
  let peakContextWindow = 1_000_000;
  let peakContextPct = 0;
  let currentContextTokens = 0;
  let currentContextWindow = 1_000_000;
  let currentContextPct = 0;
  let lastTimestampMs = mtimeMs;
  let hadCompactionSincePrev = false;
  let prevReq = null;

  const modelsSet = new Set();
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

    if (step?.type === 'USER_INPUT') {
      userTurns += 1;
      continue;
    }

    if (step?.type === 'CHECKPOINT') {
      if (
        typeof step.input_tokens === 'number' ||
        typeof step.cache_read_tokens === 'number' ||
        typeof step.output_tokens === 'number'
      ) {
        compactionRequests += 1;
      }
      hadCompactionSincePrev = true;
      continue;
    }

    if (step?.type !== 'PLANNER_RESPONSE') continue;

    const model = step.model || 'unknown';
    modelsSet.add(model);
    const contextWindow = getContextWindow(model);
    const uncachedInput = Number(step.input_tokens || 0);
    const cacheRead = Number(step.cache_read_tokens || 0);
    const contextTokens = uncachedInput + cacheRead;
    const outputTokens = Number(step.output_tokens || 0);
    const toolCalls = Array.isArray(step.tool_calls) ? step.tool_calls.length : 0;
    const contextPct = contextWindow > 0 ? round1((contextTokens / contextWindow) * 100) : 0;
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
      flags.push('compaction');
    }
    if (prevReq && prevReq.model !== model) {
      flags.push('model_switch');
    }
    if (
      prevReq &&
      prevReq.contextTokens > 5000 &&
      (cacheRead === 0 || cacheRead < prevReq.cacheReadTokens * 0.5)
    ) {
      cacheResets += 1;
      flags.push('cache_reset');
      if (prevReq.model !== model) cacheResetReason = 'model_switch';
      else if (hadCompactionSincePrev) cacheResetReason = 'compaction';
      else cacheResetReason = 'ttl_or_prefix_change';
    }

    const nextStep = i + 1 < steps.length ? steps[i + 1] : null;
    const nextSameTurn = nextStep && nextStep.type !== 'USER_INPUT';
    const nextTs = nextSameTurn && nextStep.created_at ? Date.parse(nextStep.created_at) : NaN;

    let nextUserTs = null;
    for (let j = i + 1; j < steps.length; j++) {
      if (steps[j]?.type === 'USER_INPUT' && steps[j]?.created_at) {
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
          durationSec = (stopEv.ts_ms - pre.ts_ms) / 1000;
          speedSource = 'hook';
        }
      } else if (nextSameTurn && Number.isFinite(nextTs)) {
        durationSec = (nextTs - pre.ts_ms) / 1000;
        speedSource = 'hook';
      }
    }

    if (speedSource === null && nextSameTurn && Number.isFinite(nextTs) && Number.isFinite(stepTs)) {
      durationSec = (nextTs - stepTs) / 1000;
      speedSource = 'transcript';
    }

    if (
      outputTokens > 0 &&
      durationSec !== null &&
      Number.isFinite(durationSec) &&
      durationSec >= 0.1 &&
      durationSec <= 300
    ) {
      tokensPerSec = round1(outputTokens / durationSec);
      speedSamples.push(tokensPerSec);
      if (speedSource === 'hook') hookSpeedCount += 1;
      else if (speedSource === 'transcript') transcriptSpeedCount += 1;
    } else {
      speedSource = null;
      durationSec =
        durationSec !== null && Number.isFinite(durationSec) && durationSec >= 0
          ? round1(durationSec)
          : null;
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
      cacheResetReason,
    };

    timeline.push(reqRecord);
    prevReq = reqRecord;
    hadCompactionSincePrev = false;
  }

  if (!timeline.length && !compactionRequests) return null;

  const isSubagent =
    Boolean(link) || (!annInfo.exists && userTurns === 0 && firstStepType === 'SYSTEM_MESSAGE');
  const parentConversationId = link?.parentId || null;
  const rootConversationId = isSubagent ? resolveRootId(convId, subagentLinks) : convId;
  const subagentRole = link?.role || null;
  const subagentType = link?.typeName || (isSubagent ? 'subagent' : null);

  let title = annInfo.title;
  if (!title) {
    if (isSubagent) {
      title = subagentRole
        ? `${subagentRole} (${subagentType || 'subagent'})`
        : `Subagent (${convId.slice(0, 8)})`;
    } else {
      title = extractFallbackTitle(steps, convId);
    }
  }

  const totalPromptTokens = uncachedInputTotal + cacheReadTotal;
  const warmTotal = warmUncachedInput + warmCacheRead;
  const speedStats = computeSpeedStats(speedSamples);

  return {
    id: convId,
    title,
    isSubagent,
    parentConversationId,
    parentTitle: null,
    rootConversationId,
    subagentRole,
    subagentType,
    subagentCount: 0,
    subagentRequests: 0,
    subagentOutputTokens: 0,
    subagentCacheReadTokens: 0,
    subagentUncachedInputTokens: 0,
    subagentToolCalls: 0,
    totalRequestsWithSubagents: timeline.length,
    totalOutputTokensWithSubagents: outputTotal,
    updatedAt: new Date(lastTimestampMs).toISOString(),
    updatedAtMs: lastTimestampMs,
    lastViewedAtMs: annInfo.lastViewedAtMs,
    projectId: null,
    projectName: null,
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
    _timeline: timeline,
    _childSubagents: [],
    _workspaceHints: extractWorkspacePathsFromSteps(steps),
  };
}

function stripPrivate(c) {
  const {
    _speedSamples,
    _timeline,
    _childSubagents,
    _workspaceHints,
    warmUncachedInputTokens,
    warmCacheReadTokens,
    updatedAtMs,
    lastViewedAtMs,
    ...rest
  } = c;
  return rest;
}

function getProjectName(projectId, catalog) {
  if (!projectId) return 'Outside of Project';
  const def = catalog.byId.get(projectId);
  if (def?.name) return def.name;
  if (projectId === 'outside-of-project') return 'Outside of Project';
  return projectId.slice(0, 8);
}

export function collectUsageData({
  days = 7,
  conversationId = null,
  projectId = 'all',
  dataDir = null,
  maxConversations = 100,
} = {}) {
  const resolvedDataDir = resolveDataDir(dataDir);
  const roots = getBrainAndAnnotationDirs();
  const annotationsDirs = roots.map((r) => r.annotationsDir);
  const { byConv: timingsByConv, timingHookActive } = loadTimingsMap(resolvedDataDir);
  const catalog = loadProjectCatalog();
  const convProjCache = loadConvProjectsCache(resolvedDataDir);
  const activeCtx = loadActiveContext(resolvedDataDir);
  const allAnnotationViews = scanAllAnnotationsForActiveView(annotationsDirs);

  const normalizedDays =
    days === null || days === undefined || days === '' ? 7 : Number(days);
  const cutoffMs =
    Number.isFinite(normalizedDays) && normalizedDays > 0
      ? Date.now() - normalizedDays * 24 * 60 * 60 * 1000
      : 0;

  // Discover all transcripts first so parent-child subagent links are complete across timeframes.
  const allTranscriptByConv = new Map();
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
      const transcriptPath = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(transcriptPath)) continue;
      let stat;
      try {
        stat = fs.statSync(transcriptPath);
      } catch {
        continue;
      }
      const existing = allTranscriptByConv.get(convId);
      if (!existing || stat.mtimeMs > existing.mtimeMs) {
        allTranscriptByConv.set(convId, { convId, transcriptPath, mtimeMs: stat.mtimeMs });
      }
    }
  }

  // Pass 1: extract invoke_subagent parent -> child links.
  const subagentLinks = extractSubagentLinks(allTranscriptByConv);

  // Pass 2: parse conversations within timeframe (or explicitly requested).
  const parsed = [];
  for (const { convId, transcriptPath, mtimeMs } of allTranscriptByConv.values()) {
    if (cutoffMs > 0 && mtimeMs < cutoffMs && convId !== conversationId) continue;
    try {
      const conv = analyzeConversation(
        convId,
        transcriptPath,
        mtimeMs,
        annotationsDirs,
        timingsByConv.get(convId),
        subagentLinks,
      );
      if (!conv) continue;
      if (cutoffMs > 0 && conv.updatedAtMs < cutoffMs && conv.id !== conversationId) continue;
      parsed.push(conv);
    } catch {
      // Skip malformed conversation files.
    }
  }

  parsed.sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  // Resolve parent titles and attach descendant subagent rollups onto main conversations.
  const convById = new Map(parsed.map((c) => [c.id, c]));
  const subsByRoot = new Map();

  for (const conv of parsed) {
    if (conv.parentConversationId) {
      const parent = convById.get(conv.parentConversationId);
      if (parent) {
        conv.parentTitle = parent.title;
      } else {
        const pAnn = readAnnotationInfo(annotationsDirs, conv.parentConversationId);
        conv.parentTitle = pAnn.title || conv.parentConversationId.slice(0, 8);
      }
    }
    if (conv.isSubagent && conv.rootConversationId && conv.rootConversationId !== conv.id) {
      let arr = subsByRoot.get(conv.rootConversationId);
      if (!arr) {
        arr = [];
        subsByRoot.set(conv.rootConversationId, arr);
      }
      arr.push(conv);
    }
  }

  for (const conv of parsed) {
    if (conv.isSubagent) continue;
    const children = subsByRoot.get(conv.id) || [];
    if (!children.length) continue;
    conv._childSubagents = children;
    conv.subagentCount = children.length;
    for (const ch of children) {
      conv.subagentRequests += ch.requests;
      conv.subagentOutputTokens += ch.outputTokens;
      conv.subagentCacheReadTokens += ch.cacheReadTokens;
      conv.subagentUncachedInputTokens += ch.uncachedInputTokens;
      conv.subagentToolCalls += ch.toolCalls;
    }
    conv.totalRequestsWithSubagents = conv.requests + conv.subagentRequests;
    conv.totalOutputTokensWithSubagents = conv.outputTokens + conv.subagentOutputTokens;
  }

  // Resolve projectId & projectName for every conversation cleanly.
  const resolveProjectIdForConv = (convId, convObj = null, visited = new Set()) => {
    if (!convId || visited.has(convId)) return 'outside-of-project';
    visited.add(convId);

    if (
      convObj?.isSubagent &&
      convObj.rootConversationId &&
      convObj.rootConversationId !== convId
    ) {
      const rootObj = convById.get(convObj.rootConversationId) || null;
      const rootPid = resolveProjectIdForConv(convObj.rootConversationId, rootObj, visited);
      if (rootPid && rootPid !== 'outside-of-project') return rootPid;
    }

    const cached = convProjCache.byConv?.[convId];
    if (cached?.projectId && typeof cached.projectId === 'string') {
      return cached.projectId;
    }
    if (cached?.workspacePath) {
      const matched = matchPathToProjectId(cached.workspacePath, catalog);
      if (matched) return matched;
    }

    const tBucket = timingsByConv.get(convId);
    if (tBucket) {
      const combined = [...tBucket.pre, ...tBucket.stop].sort((a, b) => b.ts_ms - a.ts_ms);
      for (const ev of combined) {
        if (ev.projectId && typeof ev.projectId === 'string') return ev.projectId;
        if (ev.workspacePath) {
          const matched = matchPathToProjectId(ev.workspacePath, catalog);
          if (matched) return matched;
        }
      }
    }

    const hints = convObj?._workspaceHints;
    if (Array.isArray(hints)) {
      for (const h of hints) {
        const matched = matchPathToProjectId(h, catalog);
        if (matched) return matched;
      }
    }

    if (!convObj && allTranscriptByConv.has(convId)) {
      try {
        const steps = parseTranscriptSteps(allTranscriptByConv.get(convId).transcriptPath);
        const stepHints = extractWorkspacePathsFromSteps(steps);
        for (const h of stepHints) {
          const matched = matchPathToProjectId(h, catalog);
          if (matched) return matched;
        }
      } catch {
        // Ignore unreadable transcript.
      }
    }

    return 'outside-of-project';
  };

  for (const conv of parsed) {
    const pid = resolveProjectIdForConv(conv.id, conv);
    conv.projectId = pid;
    conv.projectName = getProjectName(pid, catalog);
  }

  // Detect active conversation & active project by comparing last_user_view_time vs latest hook context.
  const envConvId = process.env.ANTIGRAVITY_CONVERSATION_ID || null;
  const envProjId = process.env.ANTIGRAVITY_PROJECT_ID || null;

  const mainAnnotationViews = allAnnotationViews.filter(
    (v) => !subagentLinks.has(v.convId) && !convById.get(v.convId)?.isSubagent,
  );
  const latestView = mainAnnotationViews[0] || null;
  const hookTs = typeof activeCtx?.ts_ms === 'number' ? activeCtx.ts_ms : 0;
  const viewTs = typeof latestView?.lastViewedAtMs === 'number' ? latestView.lastViewedAtMs : 0;

  let activeConversationId = null;
  let activeProjectId = null;

  if (hookTs > viewTs && hookTs > 0) {
    activeConversationId =
      activeCtx.conversationId ||
      latestView?.convId ||
      envConvId ||
      parsed.find((c) => !c.isSubagent)?.id ||
      null;
    if (activeCtx.projectId && typeof activeCtx.projectId === 'string') {
      activeProjectId = activeCtx.projectId;
    } else if (activeCtx.conversationId) {
      const pid = resolveProjectIdForConv(
        activeCtx.conversationId,
        convById.get(activeCtx.conversationId) || null,
      );
      if (pid && pid !== 'outside-of-project') activeProjectId = pid;
    }
    if (!activeProjectId) {
      const paths = [
        ...(Array.isArray(activeCtx.workspacePaths) ? activeCtx.workspacePaths : []),
        ...(activeCtx.cwd ? [activeCtx.cwd] : []),
      ];
      for (const p of paths) {
        const matched = matchPathToProjectId(p, catalog);
        if (matched) {
          activeProjectId = matched;
          break;
        }
      }
    }
  } else if (latestView) {
    activeConversationId = latestView.convId;
    const viewedConvObj = convById.get(latestView.convId) || null;
    activeProjectId = viewedConvObj?.projectId || resolveProjectIdForConv(latestView.convId, null);
  }

  if (!activeConversationId) {
    const firstMain = parsed.find((c) => !c.isSubagent) || parsed[0] || null;
    activeConversationId = envConvId || firstMain?.id || null;
  }
  if (!activeProjectId) {
    if (envProjId) {
      activeProjectId = envProjId;
    } else if (activeConversationId) {
      const activeConvObj = convById.get(activeConversationId) || null;
      activeProjectId =
        activeConvObj?.projectId || resolveProjectIdForConv(activeConversationId, null);
    } else {
      activeProjectId = 'outside-of-project';
    }
  }
  const activeProjectName = getProjectName(activeProjectId, catalog);

  // Build project summary list across all conversations in timeframe before project filtering.
  const projStatsMap = new Map();
  const ensureProjBucket = (pid) => {
    let b = projStatsMap.get(pid);
    if (!b) {
      const def = catalog.byId.get(pid);
      b = {
        id: pid,
        name: getProjectName(pid, catalog),
        folderPath: def?.folderPath || null,
        mainConversations: 0,
        subagentRuns: 0,
        requests: 0,
        outputTokens: 0,
        _lastActiveMs: 0,
      };
      projStatsMap.set(pid, b);
    }
    return b;
  };

  for (const def of catalog.list) {
    if (!def.isSidecar || def.folderPaths.length > 0) {
      ensureProjBucket(def.id);
    }
  }
  if (activeProjectId) ensureProjBucket(activeProjectId);

  for (const conv of parsed) {
    const bucket = ensureProjBucket(conv.projectId || 'outside-of-project');
    if (conv.isSubagent) bucket.subagentRuns += 1;
    else bucket.mainConversations += 1;
    bucket.requests += conv.requests;
    bucket.outputTokens += conv.outputTokens;
    if (conv.updatedAtMs > bucket._lastActiveMs) {
      bucket._lastActiveMs = conv.updatedAtMs;
    }
  }

  const projects = Array.from(projStatsMap.values())
    .map(({ _lastActiveMs, ...rest }) => ({
      ...rest,
      lastActiveAt: _lastActiveMs > 0 ? new Date(_lastActiveMs).toISOString() : null,
      _lastActiveMs,
      isActive: rest.id === activeProjectId,
    }))
    .sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      if (a._lastActiveMs !== b._lastActiveMs) return b._lastActiveMs - a._lastActiveMs;
      return a.name.localeCompare(b.name);
    })
    .map(({ _lastActiveMs, ...rest }) => rest);

  // Apply projectId filter.
  const rawProjFilter = typeof projectId === 'string' ? projectId.trim() : '';
  let effectiveProjectId = null;
  let projectFilterMode = 'all';

  if (rawProjFilter === 'active') {
    effectiveProjectId = activeProjectId;
    projectFilterMode = 'active';
  } else if (!rawProjFilter || rawProjFilter === 'all') {
    effectiveProjectId = null;
    projectFilterMode = 'all';
  } else {
    projectFilterMode = 'specific';
    if (catalog.byId.has(rawProjFilter) || projStatsMap.has(rawProjFilter)) {
      effectiveProjectId = rawProjFilter;
    } else {
      const lower = rawProjFilter.toLowerCase();
      const matched = projects.find(
        (p) => p.id.toLowerCase() === lower || p.name.toLowerCase() === lower,
      );
      effectiveProjectId = matched ? matched.id : rawProjFilter;
    }
  }

  const scopedParsed = effectiveProjectId
    ? parsed.filter((c) => c.projectId === effectiveProjectId)
    : parsed;

  const mainConvs = scopedParsed.filter((c) => !c.isSubagent);
  const subConvs = scopedParsed.filter((c) => c.isSubagent);

  // Pass 3: aggregate global, per-model, and subagent metrics.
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
  let peakContextWindow = 1_000_000;
  let peakContextPct = 0;
  let hookSpeedSampleCount = 0;
  let transcriptSpeedSampleCount = 0;
  const allSpeedSamples = [];
  const modelMap = new Map();

  let subRequests = 0;
  let subCompactions = 0;
  let subToolCalls = 0;
  let subUncachedInput = 0;
  let subCacheRead = 0;
  let subWarmUncached = 0;
  let subWarmCacheRead = 0;
  let subOutput = 0;
  let subCacheResets = 0;
  let subPeakCtx = 0;
  let subPeakWin = 1_000_000;
  let subPeakPct = 0;
  const subSpeedSamples = [];
  const subTypeMap = new Map();

  for (const conv of scopedParsed) {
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

    if (conv.isSubagent) {
      subRequests += conv.requests;
      subCompactions += conv.compactionRequests;
      subToolCalls += conv.toolCalls;
      subUncachedInput += conv.uncachedInputTokens;
      subCacheRead += conv.cacheReadTokens;
      subWarmUncached += conv.warmUncachedInputTokens;
      subWarmCacheRead += conv.warmCacheReadTokens;
      subOutput += conv.outputTokens;
      subCacheResets += conv.cacheResets;
      subSpeedSamples.push(...conv._speedSamples);
      if (conv.peakContextTokens >= subPeakCtx) {
        subPeakCtx = conv.peakContextTokens;
        subPeakWin = conv.peakContextWindow;
        subPeakPct = conv.peakContextPct;
      }

      const tKey = conv.subagentType || 'subagent';
      let st = subTypeMap.get(tKey);
      if (!st) {
        st = {
          type: tKey,
          runs: 0,
          requests: 0,
          uncachedInputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          peakContextTokens: 0,
          contextWindow: conv.peakContextWindow,
          _speedSamples: [],
        };
        subTypeMap.set(tKey, st);
      }
      st.runs += 1;
      st.requests += conv.requests;
      st.uncachedInputTokens += conv.uncachedInputTokens;
      st.cacheReadTokens += conv.cacheReadTokens;
      st.outputTokens += conv.outputTokens;
      if (conv.peakContextTokens >= st.peakContextTokens) {
        st.peakContextTokens = conv.peakContextTokens;
        st.contextWindow = conv.peakContextWindow;
      }
      st._speedSamples.push(...conv._speedSamples);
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
          _speedSamples: [],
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

  const byModel = Array.from(modelMap.values())
    .map((m) => {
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
        peakContextPct: m.contextWindow > 0 ? round1((m.peakContextTokens / m.contextWindow) * 100) : 0,
        ...stats,
      };
    })
    .sort((a, b) => b.requests - a.requests);

  const subByType = Array.from(subTypeMap.values())
    .map((st) => {
      const promptTotal = st.uncachedInputTokens + st.cacheReadTokens;
      const stats = computeSpeedStats(st._speedSamples);
      return {
        type: st.type,
        runs: st.runs,
        requests: st.requests,
        uncachedInputTokens: st.uncachedInputTokens,
        cacheReadTokens: st.cacheReadTokens,
        totalPromptTokens: promptTotal,
        outputTokens: st.outputTokens,
        cacheHitRate: promptTotal > 0 ? round4(st.cacheReadTokens / promptTotal) : 0,
        peakContextTokens: st.peakContextTokens,
        contextWindow: st.contextWindow,
        peakContextPct:
          st.contextWindow > 0 ? round1((st.peakContextTokens / st.contextWindow) * 100) : 0,
        ...stats,
      };
    })
    .sort((a, b) => b.requests - a.requests);

  const totalPromptTokens = uncachedInputTokens + cacheReadTokens;
  const warmTotal = warmUncachedInput + warmCacheRead;
  const globalSpeed = computeSpeedStats(allSpeedSamples);

  const subPromptTotal = subUncachedInput + subCacheRead;
  const subWarmTotal = subWarmUncached + subWarmCacheRead;
  const subSpeed = computeSpeedStats(subSpeedSamples);
  const subCacheHitRate = subPromptTotal > 0 ? round4(subCacheRead / subPromptTotal) : 0;
  const subWarmCacheHitRate = subWarmTotal > 0 ? round4(subWarmCacheRead / subWarmTotal) : 0;
  const subShareReq = requests > 0 ? round4(subRequests / requests) : 0;
  const subShareOut = outputTokens > 0 ? round4(subOutput / outputTokens) : 0;

  const targetConv =
    (conversationId &&
      scopedParsed.find((c) => c.id === conversationId || c.id.startsWith(conversationId))) ||
    (activeConversationId && scopedParsed.find((c) => c.id === activeConversationId)) ||
    (envConvId && scopedParsed.find((c) => c.id === envConvId)) ||
    mainConvs[0] ||
    scopedParsed[0] ||
    null;

  // Ensure main conversations + recent subagents fit comfortably inside maxConversations while keeping all subagents in subagents.runs.
  const conversations = scopedParsed.slice(0, maxConversations).map(stripPrivate);
  const subagentRunsList = subConvs.slice(0, maxConversations).map(stripPrivate);

  let selectedConversation = null;
  if (targetConv) {
    const fullTimeline = targetConv._timeline;
    const timelineLimit = 200;
    const truncated = fullTimeline.length > timelineLimit;
    const timeline = truncated ? fullTimeline.slice(-timelineLimit) : fullTimeline;
    selectedConversation = {
      ...stripPrivate(targetConv),
      childSubagents: targetConv._childSubagents.map(stripPrivate),
      timelineTotal: fullTimeline.length,
      timelineTruncated: truncated,
      timeline,
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    timeframeDays: Number.isFinite(normalizedDays) && normalizedDays > 0 ? normalizedDays : 0,
    timingHookActive,
    activeProjectId,
    activeProjectName,
    activeConversationId,
    selectedProjectId: effectiveProjectId || 'all',
    selectedProjectName: effectiveProjectId
      ? getProjectName(effectiveProjectId, catalog)
      : 'All Projects',
    projectFilterMode,
    projects,
    totalConversationsScanned: scopedParsed.length,
    totalAllProjectConversations: parsed.length,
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
      transcriptSpeedSampleCount,
      mainConversations: mainConvs.length,
      subagentRuns: subConvs.length,
      mainRequests: requests - subRequests,
      subagentRequests: subRequests,
      subagentRequestShare: subShareReq,
      mainOutputTokens: outputTokens - subOutput,
      subagentOutputTokens: subOutput,
      subagentToolCalls: subToolCalls,
      subagentCacheReadTokens: subCacheRead,
      subagentUncachedInputTokens: subUncachedInput,
      subagentCacheHitRate: subCacheHitRate,
      subagentWarmCacheHitRate: subWarmCacheHitRate,
      subagentAvgTokensPerSec: subSpeed.avgTokensPerSec,
      subagentPeakContextTokens: subPeakCtx,
    },
    subagents: {
      summary: {
        runs: subConvs.length,
        requests: subRequests,
        compactionRequests: subCompactions,
        toolCalls: subToolCalls,
        uncachedInputTokens: subUncachedInput,
        cacheReadTokens: subCacheRead,
        totalPromptTokens: subPromptTotal,
        outputTokens: subOutput,
        cacheHitRate: subCacheHitRate,
        warmCacheHitRate: subWarmCacheHitRate,
        cacheResets: subCacheResets,
        peakContextTokens: subPeakCtx,
        peakContextWindow: subPeakWin,
        peakContextPct: subPeakPct,
        ...subSpeed,
        shareOfRequests: subShareReq,
        shareOfOutputTokens: subShareOut,
      },
      byType: subByType,
      runs: subagentRunsList,
    },
    byModel,
    conversations,
    selectedConversation,
  };
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function fmtTok(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function fmtPct(ratio) {
  return `${(Number(ratio || 0) * 100).toFixed(1)}%`;
}

export function formatMarkdownReport(data) {
  const s = data.summary;
  const sub = data.subagents;
  const tfLabel = data.timeframeDays > 0 ? `Last ${data.timeframeDays} days` : 'All time';
  const lines = [];

  lines.push(`# Context Radar (${tfLabel})`);
  lines.push('');
  lines.push(
    `- **Project Scope**: ${data.selectedProjectName || 'All Projects'}${data.activeProjectName ? ` (Active: ${data.activeProjectName})` : ''}`,
  );
  lines.push(
    `- **Requests**: ${fmtNum(s.requests)} model calls across ${fmtNum(s.mainConversations)} main conversations + ${fmtNum(s.subagentRuns)} subagent runs (${fmtNum(s.userTurns)} user turns, ${fmtNum(s.toolCalls)} tool calls, ${fmtNum(s.compactionRequests)} compactions)`,
  );
  lines.push(
    `- **Subagents**: ${fmtNum(sub.summary.runs)} runs, ${fmtNum(sub.summary.requests)} requests (${fmtPct(sub.summary.shareOfRequests)} of total), ${fmtTok(sub.summary.outputTokens)} output, ${fmtPct(sub.summary.warmCacheHitRate)} warm cache, ${sub.summary.avgTokensPerSec ?? 'N/A'} tok/s avg`,
  );
  lines.push(
    `- **Token Speed**: ${s.avgTokensPerSec ?? 'N/A'} tok/s avg | ${s.medianTokensPerSec ?? 'N/A'} tok/s median | ${s.peakTokensPerSec ?? 'N/A'} tok/s peak (${s.hookSpeedSampleCount} hook, ${s.transcriptSpeedSampleCount} transcript samples)`,
  );
  lines.push(
    `- **Prompt Cache**: ${fmtPct(s.warmCacheHitRate)} warm hit rate (${fmtPct(s.overallCacheHitRate)} overall) — ${fmtTok(s.cacheReadTokens)} cached / ${fmtTok(s.uncachedInputTokens)} uncached input, ${fmtNum(s.cacheResets)} cache resets`,
  );
  lines.push(
    `- **Peak Context**: ${fmtTok(s.peakContextTokens)} / ${fmtTok(s.peakContextWindow)} (${s.peakContextPct}%) | **Total Output**: ${fmtTok(s.outputTokens)} tokens`,
  );
  lines.push('');

  if (sub.byType.length) {
    lines.push('## Subagent Breakdown by Type');
    lines.push('');
    lines.push('| Type | Runs | Requests | Output | Cache Hit | Peak Context | Avg tok/s |');
    lines.push('| :--- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const t of sub.byType) {
      lines.push(
        `| \`${t.type}\` | ${fmtNum(t.runs)} | ${fmtNum(t.requests)} | ${fmtTok(t.outputTokens)} | ${fmtPct(t.cacheHitRate)} | ${fmtTok(t.peakContextTokens)} (${t.peakContextPct}%) | ${t.avgTokensPerSec ?? '—'} |`,
      );
    }
    lines.push('');
  }

  if (data.byModel.length) {
    lines.push('## Model Breakdown');
    lines.push('');
    lines.push('| Model | Requests | Output | Cache Hit | Peak Context | Avg tok/s |');
    lines.push('| :--- | ---: | ---: | ---: | ---: | ---: |');
    for (const m of data.byModel) {
      lines.push(
        `| \`${m.model}\` | ${fmtNum(m.requests)} | ${fmtTok(m.outputTokens)} | ${fmtPct(m.cacheHitRate)} | ${fmtTok(m.peakContextTokens)} (${m.peakContextPct}%) | ${m.avgTokensPerSec ?? '—'} |`,
      );
    }
    lines.push('');
  }

  if (data.selectedConversation) {
    const c = data.selectedConversation;
    const roleTag = c.isSubagent ? ` [Subagent: ${c.subagentType || 'subagent'}]` : '';
    lines.push(`## Selected Conversation: ${c.title}${roleTag} (\`${c.id.slice(0, 8)}\`)`);
    lines.push('');
    lines.push(
      `- **Requests**: ${fmtNum(c.requests)} (${fmtNum(c.userTurns)} turns, ${fmtNum(c.toolCalls)} tool calls)`,
    );
    if (c.isSubagent && c.parentConversationId) {
      lines.push(
        `- **Parent Conversation**: ${c.parentTitle || c.parentConversationId.slice(0, 8)} (\`${c.parentConversationId.slice(0, 8)}\`)`,
      );
    } else if (c.subagentCount > 0) {
      lines.push(
        `- **Spawned Subagents**: ${fmtNum(c.subagentCount)} runs (+${fmtNum(c.subagentRequests)} requests, +${fmtTok(c.subagentOutputTokens)} output → ${fmtNum(c.totalRequestsWithSubagents)} combined requests)`,
      );
    }
    lines.push(
      `- **Context**: ${fmtTok(c.currentContextTokens)} current / ${fmtTok(c.peakContextTokens)} peak (${c.peakContextPct}% of ${fmtTok(c.peakContextWindow)})`,
    );
    lines.push(
      `- **Cache**: ${fmtPct(c.warmCacheHitRate)} warm (${fmtPct(c.cacheHitRate)} overall), ${fmtNum(c.cacheResets)} resets`,
    );
    lines.push(
      `- **Speed**: ${c.avgTokensPerSec ?? 'N/A'} tok/s avg (${c.medianTokensPerSec ?? 'N/A'} median, ${c.peakTokensPerSec ?? 'N/A'} peak)`,
    );
    lines.push('');
  }

  const mainRecent = data.conversations.filter((c) => !c.isSubagent);
  const recentList = (mainRecent.length ? mainRecent : data.conversations).slice(0, 10);
  if (recentList.length) {
    lines.push('## Recent Conversations (Top 10)');
    lines.push('');
    lines.push('| Conversation | Req | Subagents | Context Peak | Warm Cache | Avg tok/s |');
    lines.push('| :--- | ---: | ---: | ---: | ---: | ---: |');
    for (const c of recentList) {
      const title = c.title.replace(/\|/g, '/');
      const subCol = c.subagentCount > 0 ? `${c.subagentCount} / +${fmtNum(c.subagentRequests)}` : '—';
      lines.push(
        `| ${title} (\`${c.id.slice(0, 8)}\`) | ${fmtNum(c.requests)} | ${subCol} | ${fmtTok(c.peakContextTokens)} (${c.peakContextPct}%) | ${fmtPct(c.warmCacheHitRate)} | ${c.avgTokensPerSec ?? '—'} |`,
      );
    }
  }

  return lines.join('\n');
}
