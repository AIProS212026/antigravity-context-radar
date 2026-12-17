// src/metrics.mjs
import fs3 from "node:fs";
import os3 from "node:os";
import path3 from "node:path";

// src/projects.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
function normalizeFsPath(input) {
  if (!input || typeof input !== "string") return "";
  let raw = input.trim();
  if (!raw) return "";
  if (/^file:\/\//i.test(raw)) {
    try {
      raw = fileURLToPath(raw);
    } catch {
      raw = raw.replace(/^file:\/\//i, "");
      try {
        raw = decodeURIComponent(raw);
      } catch {
      }
      if (/^\/[a-zA-Z]:/.test(raw)) {
        raw = raw.slice(1);
      }
    }
  } else {
    try {
      raw = path.resolve(raw);
    } catch {
    }
  }
  let normalized = raw.replace(/\\/g, "/").replace(/\/+$/, "");
  if (process.platform === "win32" || /^[a-zA-Z]:\//.test(normalized)) {
    normalized = normalized.toLowerCase();
  }
  return normalized;
}
function getProjectsDir() {
  return process.env.ANTIGRAVITY_PROJECTS_DIR || path.join(os.homedir(), ".gemini", "config", "projects");
}
function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const text = fs.readFileSync(filePath, "utf8");
    if (!text.trim()) return fallback;
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}
function loadProjectCatalog() {
  const dir = getProjectsDir();
  const byId = /* @__PURE__ */ new Map();
  const list = [];
  if (fs.existsSync(dir)) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
      const filePath = path.join(dir, ent.name);
      const obj = readJsonSafe(filePath, null);
      if (!obj || typeof obj !== "object") continue;
      const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : null;
      if (!id) continue;
      const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : id;
      const rawResources = Array.isArray(obj.projectResources?.resources) ? obj.projectResources.resources : [];
      const folderPaths = rawResources.map((r) => normalizeFsPath(r?.folderUri || r?.uri || r?.path || "")).filter(Boolean);
      const isSidecar = Boolean(obj.sidecar);
      const def = {
        id,
        name,
        folderPaths,
        folderPath: folderPaths[0] || null,
        isSidecar
      };
      byId.set(id, def);
      list.push(def);
    }
  }
  if (!byId.has("outside-of-project")) {
    const fallbackDef = {
      id: "outside-of-project",
      name: "Outside of Project",
      folderPaths: [],
      folderPath: null,
      isSidecar: false
    };
    byId.set(fallbackDef.id, fallbackDef);
    list.push(fallbackDef);
  }
  return { byId, list };
}
function matchPathToProjectId(candidatePath, catalog) {
  const normCandidate = normalizeFsPath(candidatePath);
  if (!normCandidate || !catalog?.list?.length) return null;
  let bestId = null;
  let bestLen = -1;
  for (const proj of catalog.list) {
    if (!Array.isArray(proj.folderPaths) || !proj.folderPaths.length) continue;
    for (const folder of proj.folderPaths) {
      if (!folder) continue;
      if (normCandidate === folder || normCandidate.startsWith(`${folder}/`)) {
        if (folder.length > bestLen) {
          bestLen = folder.length;
          bestId = proj.id;
        }
      }
    }
  }
  return bestId;
}
function loadActiveContext(dataDir) {
  if (!dataDir) return null;
  const ctx = readJsonSafe(path.join(dataDir, "active_context.json"), null);
  return ctx && typeof ctx === "object" ? ctx : null;
}
function loadConvProjectsCache(dataDir) {
  if (!dataDir) return { lastSyncMs: 0, byConv: {} };
  const raw = readJsonSafe(path.join(dataDir, "conv_projects.json"), null);
  if (!raw || typeof raw !== "object") {
    return { lastSyncMs: 0, byConv: {} };
  }
  return {
    lastSyncMs: typeof raw.lastSyncMs === "number" ? raw.lastSyncMs : 0,
    byConv: raw.byConv && typeof raw.byConv === "object" ? raw.byConv : {}
  };
}
function extractWorkspacePathsFromSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) return [];
  const paths = [];
  const seen = /* @__PURE__ */ new Set();
  const limit = Math.min(steps.length, 6);
  const addPath = (raw) => {
    const trimmed = String(raw || "").trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    paths.push(trimmed);
  };
  for (let i = 0; i < limit; i++) {
    const step = steps[i];
    if (step?.type !== "SYSTEM_MESSAGE" && step?.type !== "USER_INPUT") continue;
    const text = typeof step.content === "string" ? step.content : "";
    if (!text) continue;
    const wsBlock = text.match(/Active Workspaces:\s*\r?\n((?:\s*-\s*[^\r\n]+\r?\n?)+)/i);
    if (wsBlock && wsBlock[1]) {
      for (const line of wsBlock[1].split(/\r?\n/)) {
        const item = line.match(/^\s*-\s*(.+?)\s*$/);
        if (item && item[1] && !/^none$/i.test(item[1])) {
          addPath(item[1]);
        }
      }
    }
    const cwdMatch = text.match(/Command Working Directory:\s*([^\r\n]+)/i);
    if (cwdMatch && cwdMatch[1]) {
      addPath(cwdMatch[1]);
    }
  }
  return paths;
}

// src/settings.mjs
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";
var DEFAULT_API_RATES = [
  { pattern: "gemini-4-neon", inputPer1M: 2.5, cacheReadPer1M: 0.25, outputPer1M: 15 },
  { pattern: "gemini-4-hydrogen", inputPer1M: 1.25, cacheReadPer1M: 0.125, outputPer1M: 10 },
  { pattern: "gemini-3.8-flash", inputPer1M: 0.3, cacheReadPer1M: 0.03, outputPer1M: 2.5 },
  { pattern: "gemini-2.5-pro", inputPer1M: 1.25, cacheReadPer1M: 0.125, outputPer1M: 10 },
  { pattern: "gemini-2.5-flash", inputPer1M: 0.3, cacheReadPer1M: 0.03, outputPer1M: 2.5 },
  { pattern: "claude-opus", inputPer1M: 15, cacheReadPer1M: 1.5, outputPer1M: 75 },
  { pattern: "claude-sonnet", inputPer1M: 3, cacheReadPer1M: 0.3, outputPer1M: 15 },
  { pattern: "gpt-4o", inputPer1M: 2.5, cacheReadPer1M: 1.25, outputPer1M: 10 }
];
var DEFAULT_SETTINGS = {
  theme: "auto",
  projectScope: "active",
  autoFollowProject: true,
  autoRefreshEnabled: false,
  autoRefreshSeconds: 5,
  defaultTimeframeDays: 7,
  compactMode: false,
  showSubagentsInConversations: false,
  contextWarningPct: 70,
  contextDangerPct: 85,
  floatingAlwaysOnTop: true,
  floatingMode: "pill",
  floatingOpacity: 0.94,
  floatingScope: "conversation",
  guardrails: {
    enabled: true,
    minTokensPerSec: 25,
    maxCacheResetsPerConv: 5,
    maxRequestsPerConv: 100
  },
  apiEstimator: {
    enabled: false,
    currencySymbol: "$",
    rates: DEFAULT_API_RATES.map((r) => ({ ...r }))
  },
  sounds: {
    enabled: true,
    volume: 0.6,
    onTurnComplete: true,
    onError: true,
    onContextThreshold: true,
    onCacheReset: true,
    onSubagentComplete: true,
    onGuardrailAlert: true
  }
};
var VALID_THEMES = /* @__PURE__ */ new Set(["auto", "light", "dark"]);
var VALID_PROJECT_SCOPES = /* @__PURE__ */ new Set(["active", "all"]);
var VALID_REFRESH_SECS = /* @__PURE__ */ new Set([3, 5, 10, 30]);
var VALID_TIMEFRAMES = /* @__PURE__ */ new Set([1, 7, 30, 0]);
var VALID_FLOATING_MODES = /* @__PURE__ */ new Set(["pill", "card"]);
var VALID_FLOATING_SCOPES = /* @__PURE__ */ new Set(["conversation", "project", "global"]);
function resolveDataDir(dataDir = null) {
  return dataDir || process.env.PLUGIN_DATA || path2.join(os2.homedir(), ".gemini", "antigravity", "plugin_data", "context-radar");
}
function clamp(n, min, max, fallback) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}
function round4Rate(n) {
  return Math.round(n * 1e4) / 1e4;
}
function normalizeApiRates(rawRates) {
  if (!Array.isArray(rawRates)) {
    return DEFAULT_API_RATES.map((r) => ({ ...r }));
  }
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const entry of rawRates) {
    if (out.length >= 40) break;
    if (!entry || typeof entry !== "object") continue;
    const rawPat = typeof entry.pattern === "string" ? entry.pattern.trim() : "";
    if (!rawPat) continue;
    const pattern = rawPat.slice(0, 80);
    const key = pattern.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      pattern,
      inputPer1M: round4Rate(clamp(entry.inputPer1M, 0, 1e3, 0)),
      cacheReadPer1M: round4Rate(clamp(entry.cacheReadPer1M, 0, 1e3, 0)),
      outputPer1M: round4Rate(clamp(entry.outputPer1M, 0, 1e3, 0))
    });
  }
  return out;
}
function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawSounds = src.sounds && typeof src.sounds === "object" ? src.sounds : {};
  const rawGuard = src.guardrails && typeof src.guardrails === "object" ? src.guardrails : {};
  const rawEst = src.apiEstimator && typeof src.apiEstimator === "object" ? src.apiEstimator : {};
  const theme = VALID_THEMES.has(src.theme) ? src.theme : DEFAULT_SETTINGS.theme;
  const projectScope = VALID_PROJECT_SCOPES.has(src.projectScope) ? src.projectScope : DEFAULT_SETTINGS.projectScope;
  const autoFollowProject = typeof src.autoFollowProject === "boolean" ? src.autoFollowProject : DEFAULT_SETTINGS.autoFollowProject;
  const autoRefreshSeconds = VALID_REFRESH_SECS.has(Number(src.autoRefreshSeconds)) ? Number(src.autoRefreshSeconds) : DEFAULT_SETTINGS.autoRefreshSeconds;
  const defaultTimeframeDays = VALID_TIMEFRAMES.has(Number(src.defaultTimeframeDays)) ? Number(src.defaultTimeframeDays) : DEFAULT_SETTINGS.defaultTimeframeDays;
  const contextWarningPct = Math.round(
    clamp(src.contextWarningPct, 10, 95, DEFAULT_SETTINGS.contextWarningPct)
  );
  const minDanger = Math.min(100, contextWarningPct + 5);
  const contextDangerPct = Math.round(
    clamp(src.contextDangerPct, minDanger, 100, Math.max(minDanger, DEFAULT_SETTINGS.contextDangerPct))
  );
  const floatingMode = VALID_FLOATING_MODES.has(src.floatingMode) ? src.floatingMode : DEFAULT_SETTINGS.floatingMode;
  const floatingScope = VALID_FLOATING_SCOPES.has(src.floatingScope) ? src.floatingScope : DEFAULT_SETTINGS.floatingScope;
  const floatingOpacity = Math.round(clamp(src.floatingOpacity, 0.35, 1, DEFAULT_SETTINGS.floatingOpacity) * 100) / 100;
  const vol = clamp(rawSounds.volume, 0, 1, DEFAULT_SETTINGS.sounds.volume);
  const rawCurr = typeof rawEst.currencySymbol === "string" ? rawEst.currencySymbol.trim() : "";
  const currencySymbol = rawCurr ? rawCurr.slice(0, 4) : DEFAULT_SETTINGS.apiEstimator.currencySymbol;
  return {
    theme,
    projectScope,
    autoFollowProject,
    autoRefreshEnabled: typeof src.autoRefreshEnabled === "boolean" ? src.autoRefreshEnabled : DEFAULT_SETTINGS.autoRefreshEnabled,
    autoRefreshSeconds,
    defaultTimeframeDays,
    compactMode: typeof src.compactMode === "boolean" ? src.compactMode : DEFAULT_SETTINGS.compactMode,
    showSubagentsInConversations: typeof src.showSubagentsInConversations === "boolean" ? src.showSubagentsInConversations : DEFAULT_SETTINGS.showSubagentsInConversations,
    contextWarningPct,
    contextDangerPct,
    floatingAlwaysOnTop: typeof src.floatingAlwaysOnTop === "boolean" ? src.floatingAlwaysOnTop : DEFAULT_SETTINGS.floatingAlwaysOnTop,
    floatingMode,
    floatingOpacity,
    floatingScope,
    guardrails: {
      enabled: typeof rawGuard.enabled === "boolean" ? rawGuard.enabled : DEFAULT_SETTINGS.guardrails.enabled,
      minTokensPerSec: Math.round(
        clamp(rawGuard.minTokensPerSec, 0, 500, DEFAULT_SETTINGS.guardrails.minTokensPerSec)
      ),
      maxCacheResetsPerConv: Math.round(
        clamp(
          rawGuard.maxCacheResetsPerConv,
          0,
          200,
          DEFAULT_SETTINGS.guardrails.maxCacheResetsPerConv
        )
      ),
      maxRequestsPerConv: Math.round(
        clamp(rawGuard.maxRequestsPerConv, 0, 5e3, DEFAULT_SETTINGS.guardrails.maxRequestsPerConv)
      )
    },
    apiEstimator: {
      enabled: typeof rawEst.enabled === "boolean" ? rawEst.enabled : DEFAULT_SETTINGS.apiEstimator.enabled,
      currencySymbol,
      rates: normalizeApiRates(rawEst.rates)
    },
    sounds: {
      enabled: typeof rawSounds.enabled === "boolean" ? rawSounds.enabled : DEFAULT_SETTINGS.sounds.enabled,
      volume: Math.round(vol * 100) / 100,
      onTurnComplete: typeof rawSounds.onTurnComplete === "boolean" ? rawSounds.onTurnComplete : DEFAULT_SETTINGS.sounds.onTurnComplete,
      onError: typeof rawSounds.onError === "boolean" ? rawSounds.onError : DEFAULT_SETTINGS.sounds.onError,
      onContextThreshold: typeof rawSounds.onContextThreshold === "boolean" ? rawSounds.onContextThreshold : DEFAULT_SETTINGS.sounds.onContextThreshold,
      onCacheReset: typeof rawSounds.onCacheReset === "boolean" ? rawSounds.onCacheReset : DEFAULT_SETTINGS.sounds.onCacheReset,
      onSubagentComplete: typeof rawSounds.onSubagentComplete === "boolean" ? rawSounds.onSubagentComplete : DEFAULT_SETTINGS.sounds.onSubagentComplete,
      onGuardrailAlert: typeof rawSounds.onGuardrailAlert === "boolean" ? rawSounds.onGuardrailAlert : DEFAULT_SETTINGS.sounds.onGuardrailAlert
    }
  };
}
function loadSettings(dataDir = null) {
  const dir = resolveDataDir(dataDir);
  const file = path2.join(dir, "settings.json");
  if (!fs2.existsSync(file)) {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
  try {
    const raw = JSON.parse(fs2.readFileSync(file, "utf8"));
    return normalizeSettings(raw);
  } catch {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
}

// src/metrics.mjs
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
    return envDir.split(path3.delimiter).map((s) => s.trim()).filter(Boolean).map((brainDir) => ({
      brainDir,
      annotationsDir: path3.join(path3.dirname(brainDir), "annotations")
    }));
  }
  const geminiDir = path3.join(os3.homedir(), ".gemini");
  return ["antigravity", "antigravity-cli", "antigravity-ide"].map((prod) => ({
    brainDir: path3.join(geminiDir, prod, "brain"),
    annotationsDir: path3.join(geminiDir, prod, "annotations")
  })).filter((entry) => fs3.existsSync(entry.brainDir));
}
function parseAnnotationContent(content) {
  const m = content.match(/title:\s*"((?:[^"\\]|\\.)*)"/);
  const title = m && m[1] ? m[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim() : null;
  let lastViewedAtMs = null;
  const viewMatch = content.match(
    /last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?\s*\}/
  );
  if (viewMatch && viewMatch[1]) {
    const sec = Number(viewMatch[1]);
    const nanos = viewMatch[2] ? Number(viewMatch[2]) : 0;
    if (Number.isFinite(sec) && sec > 0) {
      lastViewedAtMs = sec * 1e3 + Math.floor((Number.isFinite(nanos) ? nanos : 0) / 1e6);
    }
  }
  return { title, lastViewedAtMs };
}
function readAnnotationInfo(annotationsDirs, convId) {
  for (const dir of annotationsDirs) {
    const file = path3.join(dir, `${convId}.pbtxt`);
    if (!fs3.existsSync(file)) continue;
    try {
      const content = fs3.readFileSync(file, "utf8");
      const { title, lastViewedAtMs } = parseAnnotationContent(content);
      return { exists: true, title, lastViewedAtMs };
    } catch {
      return { exists: true, title: null, lastViewedAtMs: null };
    }
  }
  return { exists: false, title: null, lastViewedAtMs: null };
}
function scanAllAnnotationsForActiveView(annotationsDirs) {
  const byConv = /* @__PURE__ */ new Map();
  for (const dir of annotationsDirs) {
    if (!fs3.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs3.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith(".pbtxt")) continue;
      const convId = ent.name.slice(0, -".pbtxt".length);
      try {
        const content = fs3.readFileSync(path3.join(dir, ent.name), "utf8");
        const { title, lastViewedAtMs } = parseAnnotationContent(content);
        if (lastViewedAtMs === null) continue;
        const prev = byConv.get(convId);
        if (!prev || lastViewedAtMs > prev.lastViewedAtMs) {
          byConv.set(convId, { convId, title, lastViewedAtMs });
        }
      } catch {
      }
    }
  }
  return Array.from(byConv.values()).sort((a, b) => b.lastViewedAtMs - a.lastViewedAtMs);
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
function parseArgString(val) {
  if (val === null || val === void 0) return null;
  if (typeof val !== "string") return String(val);
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      return typeof parsed === "string" ? parsed.trim() : String(parsed);
    } catch {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed || null;
}
function extractSubagentLinks(allTranscripts) {
  const links = /* @__PURE__ */ new Map();
  const uuidRegex = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i;
  for (const { convId, transcriptPath } of allTranscripts.values()) {
    let raw = "";
    try {
      raw = fs3.readFileSync(transcriptPath, "utf8");
    } catch {
      continue;
    }
    if (!raw.includes("invoke_subagent")) continue;
    const steps = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        steps.push(JSON.parse(line));
      } catch {
      }
    }
    let pendingCalls = [];
    let matchIdx = 0;
    let launchedAt = null;
    for (const step of steps) {
      if (step?.type === "USER_INPUT") {
        pendingCalls = [];
        matchIdx = 0;
        continue;
      }
      if (step?.type === "PLANNER_RESPONSE") {
        const subCalls = Array.isArray(step.tool_calls) ? step.tool_calls.filter((tc) => tc?.name === "invoke_subagent") : [];
        if (subCalls.length) {
          pendingCalls = subCalls.map((tc) => ({
            role: parseArgString(tc.args?.Role),
            typeName: parseArgString(tc.args?.TypeName),
            requestedModel: parseArgString(tc.args?.Model)
          }));
          matchIdx = 0;
          launchedAt = step.created_at || null;
        } else {
          pendingCalls = [];
          matchIdx = 0;
        }
        continue;
      }
      if (step?.type === "GENERIC" && pendingCalls.length > 0 && typeof step.content === "string") {
        if (!step.content.includes("Created the following subagent:")) continue;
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
            launchedAt
          });
        }
      }
    }
  }
  return links;
}
function resolveRootId(convId, subagentLinks) {
  let cur = convId;
  const visited = /* @__PURE__ */ new Set([cur]);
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
  if (dataDir) candidates.push(path3.join(dataDir, "timings.jsonl"));
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA !== dataDir) {
    candidates.push(path3.join(process.env.PLUGIN_DATA, "timings.jsonl"));
  }
  const defaultDataTimings = path3.join(
    os3.homedir(),
    ".gemini",
    "antigravity",
    "plugin_data",
    "context-radar",
    "timings.jsonl"
  );
  const legacyDataTimings = path3.join(
    os3.homedir(),
    ".gemini",
    "antigravity",
    "plugin_data",
    "usage-monitor",
    "timings.jsonl"
  );
  if (!candidates.includes(defaultDataTimings)) candidates.push(defaultDataTimings);
  if (!candidates.includes(legacyDataTimings)) candidates.push(legacyDataTimings);
  const byConv = /* @__PURE__ */ new Map();
  let totalEntries = 0;
  for (const file of candidates) {
    if (!fs3.existsSync(file)) continue;
    let text = "";
    try {
      text = fs3.readFileSync(file, "utf8");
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
  const raw = fs3.readFileSync(filePath, "utf8");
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
function clipStr(str, maxLen = 55) {
  const clean = String(str || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 3)}...` : clean;
}
function normalizeToolName(tc) {
  const rawName = String(tc?.name || "unknown").trim() || "unknown";
  if (rawName === "call_mcp_tool") {
    const tool = parseArgString(tc?.args?.ToolName);
    return tool ? `mcp:${tool}` : "call_mcp_tool";
  }
  return rawName;
}
function extractToolTargetLabel(toolName, args) {
  if (!args || typeof args !== "object") return "";
  const summary = parseArgString(args.toolSummary);
  if (summary) return clipStr(summary, 55);
  if (toolName === "run_command" && args.CommandLine) {
    const firstLine = String(args.CommandLine).split(/\r?\n/).find((l) => l.trim()) || "";
    if (firstLine) return clipStr(firstLine, 55);
  }
  if (args.Path) {
    const p = parseArgString(args.Path);
    if (p) return clipStr(path3.basename(p) || p, 55);
  }
  if (args.ToolName) {
    const srv = parseArgString(args.ServerName);
    const tn = parseArgString(args.ToolName);
    const combined = [srv, tn].filter(Boolean).join("/");
    if (combined) return clipStr(combined, 55);
  }
  if (args.Role) {
    const r = parseArgString(args.Role);
    if (r) return clipStr(r, 55);
  }
  if (args.query) {
    const q = parseArgString(args.query);
    if (q) return clipStr(q, 55);
  }
  return "";
}
function estimateArgsBytes(args) {
  if (!args || typeof args !== "object") return 0;
  try {
    return JSON.stringify(args).length;
  } catch {
    return 0;
  }
}
function parseGenericDuration(content) {
  if (typeof content !== "string" || !content) {
    return { createdMs: null, completedMs: null, durationSec: null };
  }
  const m = content.match(/Created At:\s*([^\r\n]+)\r?\nCompleted At:\s*([^\r\n]+)/);
  if (!m) return { createdMs: null, completedMs: null, durationSec: null };
  const createdMs = Date.parse(m[1].trim());
  const completedMs = Date.parse(m[2].trim());
  if (!Number.isFinite(createdMs) || !Number.isFinite(completedMs) || completedMs < createdMs) {
    return { createdMs: null, completedMs: null, durationSec: null };
  }
  const durationSec = Math.min(600, Math.max(0, (completedMs - createdMs) / 1e3));
  return { createdMs, completedMs, durationSec };
}
function detectToolError(toolName, genericStep) {
  if (!genericStep) return false;
  if (genericStep.status === "ERROR") return true;
  const content = typeof genericStep.content === "string" ? genericStep.content : "";
  if (!content) return false;
  if (toolName === "run_command") {
    return /Command exited with code [1-9]\d*/.test(content);
  }
  if (toolName === "read_file") {
    const head2 = content.split(/Showing lines /i)[0];
    return /\b(Error reading file|File does not exist|ENOENT|Permission denied|EACCES)\b/i.test(head2);
  }
  const head = content.slice(0, 600);
  return /^(?:Error:|Tool execution failed|Failed to |Exception:)/im.test(head);
}
function buildTimeSplit(llmSec, toolSec, subagentSec) {
  const llm = round1(Math.max(0, llmSec || 0));
  const tool = round1(Math.max(0, toolSec || 0));
  const sub = round1(Math.max(0, subagentSec || 0));
  const totalSec = round1(llm + tool + sub);
  if (totalSec <= 0) {
    return {
      llmSec: 0,
      toolSec: 0,
      subagentSec: 0,
      totalSec: 0,
      llmPct: 0,
      toolPct: 0,
      subagentPct: 0
    };
  }
  const llmPct = round1(llm / totalSec * 100);
  const toolPct = round1(tool / totalSec * 100);
  const subagentPct = Math.max(0, round1(100 - llmPct - toolPct));
  return {
    llmSec: llm,
    toolSec: tool,
    subagentSec: sub,
    totalSec,
    llmPct,
    toolPct,
    subagentPct
  };
}
function mergeToolMaps(targetMap, sourceMap) {
  if (!sourceMap) return;
  for (const [name, src] of sourceMap.entries()) {
    let dst = targetMap.get(name);
    if (!dst) {
      dst = {
        name,
        calls: 0,
        errors: 0,
        totalDurationSec: 0,
        durationSamples: 0,
        maxDurationSec: 0,
        totalArgsBytes: 0
      };
      targetMap.set(name, dst);
    }
    dst.calls += src.calls;
    dst.errors += src.errors;
    dst.totalDurationSec += src.totalDurationSec;
    dst.durationSamples += src.durationSamples;
    if (src.maxDurationSec > dst.maxDurationSec) dst.maxDurationSec = src.maxDurationSec;
    dst.totalArgsBytes += src.totalArgsBytes;
  }
}
function buildToolsPayload(toolMap, slowList, timeSplit) {
  let totalCalls = 0;
  let errorCalls = 0;
  let totalToolTimeSec = 0;
  let timedCalls = 0;
  const byToolAll = [];
  for (const t of toolMap.values()) {
    totalCalls += t.calls;
    errorCalls += t.errors;
    totalToolTimeSec += t.totalDurationSec;
    timedCalls += t.durationSamples;
    byToolAll.push({
      name: t.name,
      calls: t.calls,
      errors: t.errors,
      errorRate: t.calls > 0 ? round4(t.errors / t.calls) : 0,
      totalDurationSec: round1(t.totalDurationSec),
      avgDurationSec: t.durationSamples > 0 ? round1(t.totalDurationSec / t.durationSamples) : null,
      maxDurationSec: t.durationSamples > 0 ? round1(t.maxDurationSec) : null,
      totalArgsBytes: t.totalArgsBytes
    });
  }
  byToolAll.sort((a, b) => {
    if (b.calls !== a.calls) return b.calls - a.calls;
    return b.totalDurationSec - a.totalDurationSec;
  });
  const slowest = [...slowList].sort((a, b) => {
    const da = typeof a.durationSec === "number" ? a.durationSec : -1;
    const db = typeof b.durationSec === "number" ? b.durationSec : -1;
    if (db !== da) return db - da;
    return (b.isError ? 1 : 0) - (a.isError ? 1 : 0);
  }).slice(0, 15);
  return {
    summary: {
      totalCalls,
      uniqueTools: byToolAll.length,
      errorCalls,
      errorRate: totalCalls > 0 ? round4(errorCalls / totalCalls) : 0,
      totalToolTimeSec: round1(totalToolTimeSec),
      avgToolDurationSec: timedCalls > 0 ? round1(totalToolTimeSec / timedCalls) : null
    },
    byTool: byToolAll.slice(0, 30),
    slowest,
    timeSplit
  };
}
function matchModelRate(modelName, rates) {
  if (!modelName || !Array.isArray(rates)) return null;
  const m = String(modelName).trim().toLowerCase();
  if (!m || m === "unknown") return null;
  let best = null;
  let bestLen = -1;
  for (const r of rates) {
    if (!r || typeof r.pattern !== "string") continue;
    const pat = r.pattern.trim().toLowerCase();
    if (!pat) continue;
    if (m.includes(pat) && pat.length > bestLen) {
      bestLen = pat.length;
      best = r;
    }
  }
  return best;
}
function computeCacheSavingsFromByModel(byModelList, resetEvents, apiEstimator) {
  const estEnabled = Boolean(apiEstimator?.enabled);
  const rates = Array.isArray(apiEstimator?.rates) ? apiEstimator.rates : [];
  const currencySymbol = typeof apiEstimator?.currencySymbol === "string" && apiEstimator.currencySymbol.trim() ? apiEstimator.currencySymbol.trim() : "$";
  let tokensSaved = 0;
  let promptTokensTotal = 0;
  let matchedCacheTokens = 0;
  let unmatchedCacheTokens = 0;
  let savedVal = 0;
  let totalVal = 0;
  let resetOverheadVal = 0;
  const unmatchedModels = /* @__PURE__ */ new Set();
  for (const m of byModelList || []) {
    const uncached = Number(m.uncachedInputTokens || 0);
    const cached = Number(m.cacheReadTokens || 0);
    const output = Number(m.outputTokens || 0);
    tokensSaved += cached;
    promptTokensTotal += uncached + cached;
    const rate = matchModelRate(m.model, rates);
    if (rate) {
      matchedCacheTokens += cached;
      savedVal += cached / 1e6 * Math.max(0, Number(rate.inputPer1M || 0) - Number(rate.cacheReadPer1M || 0));
      totalVal += uncached / 1e6 * Number(rate.inputPer1M || 0) + cached / 1e6 * Number(rate.cacheReadPer1M || 0) + output / 1e6 * Number(rate.outputPer1M || 0);
    } else {
      unmatchedCacheTokens += cached;
      if (m.model && m.model !== "unknown") {
        unmatchedModels.add(m.model);
      }
    }
  }
  for (const ev of resetEvents || []) {
    const overhead = Number(ev.overheadTokens || 0);
    if (overhead <= 0) continue;
    const rate = matchModelRate(ev.model, rates);
    if (rate) {
      resetOverheadVal += overhead / 1e6 * Math.max(0, Number(rate.inputPer1M || 0) - Number(rate.cacheReadPer1M || 0));
    }
  }
  return {
    tokensSaved,
    promptTokensTotal,
    savedShare: promptTokensTotal > 0 ? round4(tokensSaved / promptTokensTotal) : 0,
    estimatorEnabled: estEnabled,
    currencySymbol,
    estimatedValueSaved: estEnabled ? round4(savedVal) : null,
    estimatedTotalApiEquiv: estEnabled ? round4(totalVal) : null,
    estimatedResetOverheadValue: estEnabled ? round4(resetOverheadVal) : null,
    matchedCacheTokens,
    unmatchedCacheTokens,
    unmatchedModels: Array.from(unmatchedModels).sort(),
    isOfflineEstimate: true
  };
}
function buildCacheDiagnostics(resetEvents, apiEstimator) {
  const estEnabled = Boolean(apiEstimator?.enabled);
  const rates = Array.isArray(apiEstimator?.rates) ? apiEstimator.rates : [];
  const events = Array.isArray(resetEvents) ? resetEvents : [];
  const totalResets = events.length;
  let totalOverheadTokens = 0;
  let gapSum = 0;
  let gapCount = 0;
  let maxIdleGapSec = null;
  const byReasonMap = /* @__PURE__ */ new Map();
  for (const ev of events) {
    const overhead = Number(ev.overheadTokens || 0);
    totalOverheadTokens += overhead;
    if (typeof ev.idleGapSec === "number" && Number.isFinite(ev.idleGapSec)) {
      gapSum += ev.idleGapSec;
      gapCount += 1;
      if (maxIdleGapSec === null || ev.idleGapSec > maxIdleGapSec) {
        maxIdleGapSec = ev.idleGapSec;
      }
    }
    const rKey = ev.reason || "ttl_or_prefix_change";
    let b = byReasonMap.get(rKey);
    if (!b) {
      b = {
        reason: rKey,
        count: 0,
        overheadTokens: 0,
        gapSum: 0,
        gapCount: 0,
        maxIdleGapSec: null,
        estimatedOverheadValue: 0
      };
      byReasonMap.set(rKey, b);
    }
    b.count += 1;
    b.overheadTokens += overhead;
    if (typeof ev.idleGapSec === "number" && Number.isFinite(ev.idleGapSec)) {
      b.gapSum += ev.idleGapSec;
      b.gapCount += 1;
      if (b.maxIdleGapSec === null || ev.idleGapSec > b.maxIdleGapSec) {
        b.maxIdleGapSec = ev.idleGapSec;
      }
    }
    if (estEnabled && overhead > 0) {
      const rate = matchModelRate(ev.model, rates);
      if (rate) {
        b.estimatedOverheadValue += overhead / 1e6 * Math.max(0, Number(rate.inputPer1M || 0) - Number(rate.cacheReadPer1M || 0));
      }
    }
  }
  const byReason = Array.from(byReasonMap.values()).map((b) => ({
    reason: b.reason,
    count: b.count,
    share: totalResets > 0 ? round4(b.count / totalResets) : 0,
    overheadTokens: b.overheadTokens,
    avgOverheadTokens: b.count > 0 ? Math.round(b.overheadTokens / b.count) : 0,
    avgIdleGapSec: b.gapCount > 0 ? Math.round(b.gapSum / b.gapCount) : null,
    maxIdleGapSec: b.maxIdleGapSec,
    estimatedOverheadValue: estEnabled ? round4(b.estimatedOverheadValue) : null
  })).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.overheadTokens - a.overheadTokens;
  });
  const recentResets = [...events].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)).slice(0, 20).map(({ createdAtMs, ...rest }) => {
    let estimatedOverheadValue = null;
    if (estEnabled && rest.overheadTokens > 0) {
      const rate = matchModelRate(rest.model, rates);
      if (rate) {
        estimatedOverheadValue = round4(
          rest.overheadTokens / 1e6 * Math.max(0, Number(rate.inputPer1M || 0) - Number(rate.cacheReadPer1M || 0))
        );
      }
    }
    return {
      ...rest,
      estimatedOverheadValue
    };
  });
  return {
    totalResets,
    totalOverheadTokens,
    avgOverheadTokens: totalResets > 0 ? Math.round(totalOverheadTokens / totalResets) : 0,
    avgIdleGapSec: gapCount > 0 ? Math.round(gapSum / gapCount) : null,
    maxIdleGapSec,
    byReason,
    recentResets
  };
}
function ensureTierBucket(map, tierKey) {
  let b = map.get(tierKey);
  if (!b) {
    b = {
      tier: tierKey,
      requests: 0,
      uncachedInputTokens: 0,
      cacheReadTokens: 0,
      warmUncachedInputTokens: 0,
      warmCacheReadTokens: 0,
      outputTokens: 0,
      cacheResets: 0,
      _speedSamples: [],
      _models: /* @__PURE__ */ new Map()
    };
    map.set(tierKey, b);
  }
  return b;
}
function mergeTierMaps(dst, src) {
  if (!src) return;
  for (const [tierKey, sb] of src.entries()) {
    const db = ensureTierBucket(dst, tierKey);
    db.requests += sb.requests;
    db.uncachedInputTokens += sb.uncachedInputTokens;
    db.cacheReadTokens += sb.cacheReadTokens;
    db.warmUncachedInputTokens += sb.warmUncachedInputTokens;
    db.warmCacheReadTokens += sb.warmCacheReadTokens;
    db.outputTokens += sb.outputTokens;
    db.cacheResets += sb.cacheResets;
    db._speedSamples.push(...sb._speedSamples);
    for (const [mName, cnt] of sb._models.entries()) {
      db._models.set(mName, (db._models.get(mName) || 0) + cnt);
    }
  }
}
function buildModelTiersPayload(tierMap, { planToExecSwitches = 0, execToPlanSwitches = 0, modelSwitches = 0, multiModelTurns = 0 } = {}) {
  let totalReq = 0;
  let totalOut = 0;
  for (const b of tierMap.values()) {
    totalReq += b.requests;
    totalOut += b.outputTokens;
  }
  const order = ["plan", "execution", "standard"];
  const tiers = [];
  for (const key of order) {
    const b = tierMap.get(key);
    if (!b || b.requests <= 0) continue;
    const promptTotal = b.uncachedInputTokens + b.cacheReadTokens;
    const warmTotal = b.warmUncachedInputTokens + b.warmCacheReadTokens;
    const speedStats = computeSpeedStats(b._speedSamples);
    const models = Array.from(b._models.entries()).sort((a, c) => c[1] - a[1]).map(([name, count]) => ({ model: name, requests: count }));
    tiers.push({
      tier: b.tier,
      requests: b.requests,
      requestShare: totalReq > 0 ? round4(b.requests / totalReq) : 0,
      uncachedInputTokens: b.uncachedInputTokens,
      cacheReadTokens: b.cacheReadTokens,
      totalPromptTokens: promptTotal,
      outputTokens: b.outputTokens,
      outputShare: totalOut > 0 ? round4(b.outputTokens / totalOut) : 0,
      cacheHitRate: promptTotal > 0 ? round4(b.cacheReadTokens / promptTotal) : 0,
      warmCacheHitRate: warmTotal > 0 ? round4(b.warmCacheReadTokens / warmTotal) : 0,
      cacheResets: b.cacheResets,
      models,
      ...speedStats
    });
  }
  const hasPlan = tiers.some((t) => t.tier === "plan");
  const hasExecution = tiers.some((t) => t.tier === "execution");
  return {
    hasPlanExecute: Boolean(hasPlan || hasExecution),
    planToExecSwitches,
    execToPlanSwitches,
    modelSwitches,
    multiModelTurns,
    tiers
  };
}
function computeContextBurn(timeline, currentContextTokens, currentContextWindow, warnPct = 70, dangerPct = 85) {
  if (!timeline.length) {
    return {
      avgTokensPerRequest: null,
      avgTokensPerTurn: null,
      requestsToWarning: null,
      requestsToDanger: null,
      turnsToWarning: null,
      turnsToDanger: null,
      warnPct,
      dangerPct
    };
  }
  let startIdx = 0;
  for (let i = timeline.length - 1; i >= 0; i--) {
    if (timeline[i].flags?.includes("compaction")) {
      startIdx = i;
      break;
    }
  }
  const seg = timeline.slice(startIdx);
  const tail = seg.slice(-12);
  const posDeltas = [];
  for (let i = 1; i < tail.length; i++) {
    const delta = tail[i].contextTokens - tail[i - 1].contextTokens;
    if (delta > 0) posDeltas.push(delta);
  }
  let avgTokensPerRequest = null;
  if (posDeltas.length > 0) {
    avgTokensPerRequest = Math.round(posDeltas.reduce((a, b) => a + b, 0) / posDeltas.length);
  } else if (seg.length >= 2) {
    avgTokensPerRequest = Math.max(
      0,
      Math.round((seg[seg.length - 1].contextTokens - seg[0].contextTokens) / (seg.length - 1))
    );
  }
  const distinctTurns = new Set(seg.map((r) => r.turnIndex)).size;
  let avgTokensPerTurn = null;
  if (distinctTurns >= 2) {
    const netPerTurn = Math.round(
      (seg[seg.length - 1].contextTokens - seg[0].contextTokens) / (distinctTurns - 1)
    );
    if (netPerTurn > 0) {
      avgTokensPerTurn = netPerTurn;
    } else if (avgTokensPerRequest !== null && avgTokensPerRequest > 0) {
      avgTokensPerTurn = Math.round(avgTokensPerRequest * (seg.length / distinctTurns));
    } else {
      avgTokensPerTurn = 0;
    }
  } else if (avgTokensPerRequest !== null && avgTokensPerRequest > 0) {
    avgTokensPerTurn = Math.round(avgTokensPerRequest * seg.length);
  }
  const warnTarget = Math.round(currentContextWindow * (warnPct / 100));
  const dangerTarget = Math.round(currentContextWindow * (dangerPct / 100));
  const estSteps = (target, rate) => {
    if (currentContextTokens >= target) return 0;
    if (!rate || rate <= 0) return null;
    return Math.ceil((target - currentContextTokens) / rate);
  };
  return {
    avgTokensPerRequest,
    avgTokensPerTurn,
    requestsToWarning: estSteps(warnTarget, avgTokensPerRequest),
    requestsToDanger: estSteps(dangerTarget, avgTokensPerRequest),
    turnsToWarning: estSteps(warnTarget, avgTokensPerTurn),
    turnsToDanger: estSteps(dangerTarget, avgTokensPerTurn),
    warnPct,
    dangerPct
  };
}
function analyzeConversation(convId, filePath, mtimeMs, annotationsDirs, timingsBucket, subagentLinks, { contextWarningPct = 70, contextDangerPct = 85, apiEstimator = null } = {}) {
  const steps = parseTranscriptSteps(filePath);
  if (!steps.length) return null;
  const annInfo = readAnnotationInfo(annotationsDirs, convId);
  const firstStepType = steps[0]?.type || null;
  const link = subagentLinks.get(convId) || null;
  const preEvents = timingsBucket?.pre || [];
  const stopEvents = timingsBucket?.stop || [];
  const usedPreIndices = /* @__PURE__ */ new Set();
  let scanTurn = 0;
  const turnMeta = /* @__PURE__ */ new Map();
  const planModels = /* @__PURE__ */ new Set();
  const execModels = /* @__PURE__ */ new Set();
  let expectExecNext = false;
  const ensureTurnMeta = (tIdx) => {
    let tm = turnMeta.get(tIdx);
    if (!tm) {
      tm = { hasPlanTool: false, distinctModels: /* @__PURE__ */ new Set(), hasPlanReview: false };
      turnMeta.set(tIdx, tm);
    }
    return tm;
  };
  for (const s of steps) {
    if (!s) continue;
    if (s.type === "USER_INPUT") {
      scanTurn += 1;
      expectExecNext = false;
      ensureTurnMeta(scanTurn);
      continue;
    }
    if (s.type === "SYSTEM_MESSAGE") {
      if (typeof s.content === "string" && s.content.includes("[plan review]")) {
        const tm2 = ensureTurnMeta(scanTurn);
        tm2.hasPlanTool = true;
        tm2.hasPlanReview = true;
        expectExecNext = false;
      }
      continue;
    }
    if (s.type !== "PLANNER_RESPONSE") continue;
    const tm = ensureTurnMeta(scanTurn);
    const m = s.model || "unknown";
    if (m !== "unknown") tm.distinctModels.add(m);
    const tcs = Array.isArray(s.tool_calls) ? s.tool_calls : [];
    const hasExit = tcs.some((tc) => tc?.name === "exit_plan_mode");
    const hasEnter = tcs.some((tc) => tc?.name === "enter_plan_mode");
    if (hasExit) {
      tm.hasPlanTool = true;
      if (m !== "unknown") planModels.add(m);
      expectExecNext = true;
    } else if (hasEnter) {
      tm.hasPlanTool = true;
      if (m !== "unknown") execModels.add(m);
      expectExecNext = false;
    } else if (expectExecNext) {
      if (m !== "unknown") execModels.add(m);
    }
  }
  let multiModelTurns = 0;
  for (const tm of turnMeta.values()) {
    if (tm.distinctModels.size > 1) multiModelTurns += 1;
  }
  let userTurns = 0;
  let compactionRequests = 0;
  let toolCallsTotal = 0;
  let uncachedInputTotal = 0;
  let cacheReadTotal = 0;
  let outputTotal = 0;
  let warmUncachedInput = 0;
  let warmCacheRead = 0;
  let cacheResets = 0;
  let cacheResetOverheadTotal = 0;
  let lastCacheResetAt = null;
  let lastCacheResetAtMs = null;
  let lastCacheResetReason = null;
  let lastCacheResetReqIndex = null;
  let lastCacheResetOverheadTokens = null;
  let lastCacheResetIdleGapSec = null;
  let peakContextTokens = 0;
  let peakContextWindow = 1e6;
  let peakContextPct = 0;
  let currentContextTokens = 0;
  let currentContextWindow = 1e6;
  let currentContextPct = 0;
  let lastTimestampMs = mtimeMs;
  let prevReqTsMs = NaN;
  let hadCompactionSincePrev = false;
  let prevReq = null;
  let llmWallSec = 0;
  let toolWallSec = 0;
  let subagentWaitFallbackSec = 0;
  let turnPhase = "standard";
  let planToExecSwitches = 0;
  let execToPlanSwitches = 0;
  let modelSwitches = 0;
  const modelsSet = /* @__PURE__ */ new Set();
  const modelBuckets = /* @__PURE__ */ new Map();
  const tierAcc = /* @__PURE__ */ new Map();
  const resetEvents = [];
  const timeline = [];
  const speedSamples = [];
  const toolMap = /* @__PURE__ */ new Map();
  const slowTools = [];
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
      turnPhase = turnMeta.get(userTurns)?.hasPlanTool ? "plan" : "standard";
      continue;
    }
    if (step?.type === "SYSTEM_MESSAGE") {
      if (typeof step.content === "string" && step.content.includes("[plan review]")) {
        turnPhase = "plan";
      }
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
    const plannerCalls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    const toolCalls = plannerCalls.length;
    const contextPct = contextWindow > 0 ? round1(contextTokens / contextWindow * 100) : 0;
    const cacheHitRate = contextTokens > 0 ? round4(cacheRead / contextTokens) : 0;
    uncachedInputTotal += uncachedInput;
    cacheReadTotal += cacheRead;
    outputTotal += outputTokens;
    toolCallsTotal += toolCalls;
    let mb = modelBuckets.get(model);
    if (!mb) {
      mb = { model, uncachedInputTokens: 0, cacheReadTokens: 0, outputTokens: 0 };
      modelBuckets.set(model, mb);
    }
    mb.uncachedInputTokens += uncachedInput;
    mb.cacheReadTokens += cacheRead;
    mb.outputTokens += outputTokens;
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
    const idleGapSec = prevReq && Number.isFinite(stepTs) && Number.isFinite(prevReqTsMs) && stepTs >= prevReqTsMs ? Math.round((stepTs - prevReqTsMs) / 1e3) : null;
    const calledExitPlan = plannerCalls.some((tc) => tc?.name === "exit_plan_mode");
    const calledEnterPlan = plannerCalls.some((tc) => tc?.name === "enter_plan_mode");
    let tier = "standard";
    if (calledExitPlan) {
      tier = "plan";
    } else if (calledEnterPlan) {
      tier = "execution";
    } else if (turnMeta.get(userTurns)?.hasPlanTool) {
      tier = turnPhase === "execution" ? "execution" : "plan";
    } else if (planModels.size > 0 && planModels.has(model) && !execModels.has(model)) {
      tier = "plan";
    }
    const flags = [];
    let cacheResetReason = null;
    let cacheResetOverheadTokens = null;
    if (hadCompactionSincePrev) {
      flags.push("compaction");
    }
    if (prevReq && prevReq.model !== model) {
      flags.push("model_switch");
      modelSwitches += 1;
    }
    if (calledExitPlan) {
      turnPhase = "execution";
      planToExecSwitches += 1;
      flags.push("exit_plan");
    } else if (calledEnterPlan) {
      turnPhase = "plan";
      execToPlanSwitches += 1;
      flags.push("enter_plan");
    }
    if (prevReq && prevReq.contextTokens > 5e3 && (cacheRead === 0 || cacheRead < prevReq.cacheReadTokens * 0.5)) {
      cacheResets += 1;
      flags.push("cache_reset");
      if (prevReq.model !== model) cacheResetReason = "model_switch";
      else if (hadCompactionSincePrev) cacheResetReason = "compaction";
      else if (idleGapSec !== null && idleGapSec >= 900) cacheResetReason = "idle_ttl_15m";
      else if (idleGapSec !== null && idleGapSec >= 300) cacheResetReason = "idle_ttl_5m";
      else if (idleGapSec !== null) cacheResetReason = "prefix_change";
      else cacheResetReason = "ttl_or_prefix_change";
      const expectedNewTokens = Math.max(0, contextTokens - prevReq.contextTokens);
      cacheResetOverheadTokens = Math.max(0, uncachedInput - expectedNewTokens);
      cacheResetOverheadTotal += cacheResetOverheadTokens;
      const resetTsMs = Number.isFinite(stepTs) ? stepTs : lastTimestampMs;
      lastCacheResetAt = step.created_at || new Date(resetTsMs).toISOString();
      lastCacheResetAtMs = resetTsMs;
      lastCacheResetReason = cacheResetReason;
      lastCacheResetReqIndex = reqIndex + 1;
      lastCacheResetOverheadTokens = cacheResetOverheadTokens;
      lastCacheResetIdleGapSec = idleGapSec;
      resetEvents.push({
        convId,
        convTitle: null,
        reqIndex: reqIndex + 1,
        createdAt: lastCacheResetAt,
        createdAtMs: resetTsMs,
        reason: cacheResetReason,
        idleGapSec,
        prevModel: prevReq.model,
        model,
        uncachedInputTokens: uncachedInput,
        cacheReadTokens: cacheRead,
        prevCacheReadTokens: prevReq.cacheReadTokens,
        overheadTokens: cacheResetOverheadTokens
      });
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
    if (durationSec !== null && Number.isFinite(durationSec) && durationSec >= 0 && durationSec <= 300) {
      llmWallSec += durationSec;
    }
    if (plannerCalls.length > 0) {
      const genericResults = [];
      for (let j = i + 1; j < steps.length; j++) {
        const st = steps[j];
        if (!st) continue;
        if (st.type === "PLANNER_RESPONSE" || st.type === "USER_INPUT" || st.type === "CHECKPOINT") {
          break;
        }
        if (st.type === "GENERIC") genericResults.push(st);
      }
      let nonSubMinMs = Infinity;
      let nonSubMaxMs = -1;
      let subOnlyMinMs = Infinity;
      let subOnlyMaxMs = -1;
      let hasNonSubagent = false;
      let hasInvokeSubagent = false;
      for (let k = 0; k < plannerCalls.length; k++) {
        const tc = plannerCalls[k];
        if (!tc) continue;
        const toolName = normalizeToolName(tc);
        const targetLabel = extractToolTargetLabel(toolName, tc.args);
        const argsBytes = estimateArgsBytes(tc.args);
        const gen = k < genericResults.length ? genericResults[k] : null;
        const parsedDur = parseGenericDuration(gen?.content);
        const isErr = detectToolError(toolName, gen);
        let tEntry = toolMap.get(toolName);
        if (!tEntry) {
          tEntry = {
            name: toolName,
            calls: 0,
            errors: 0,
            totalDurationSec: 0,
            durationSamples: 0,
            maxDurationSec: 0,
            totalArgsBytes: 0
          };
          toolMap.set(toolName, tEntry);
        }
        tEntry.calls += 1;
        if (isErr) tEntry.errors += 1;
        tEntry.totalArgsBytes += argsBytes;
        if (parsedDur.durationSec !== null) {
          tEntry.totalDurationSec += parsedDur.durationSec;
          tEntry.durationSamples += 1;
          if (parsedDur.durationSec > tEntry.maxDurationSec) {
            tEntry.maxDurationSec = parsedDur.durationSec;
          }
        }
        if (isErr || parsedDur.durationSec !== null && parsedDur.durationSec >= 0.5) {
          slowTools.push({
            name: toolName,
            label: targetLabel,
            durationSec: parsedDur.durationSec !== null ? round1(parsedDur.durationSec) : null,
            isError: isErr,
            createdAt: step.created_at || null,
            convId,
            convTitle: null
          });
        }
        if (toolName === "invoke_subagent") {
          hasInvokeSubagent = true;
          if (parsedDur.createdMs !== null && parsedDur.completedMs !== null) {
            if (parsedDur.createdMs < subOnlyMinMs) subOnlyMinMs = parsedDur.createdMs;
            if (parsedDur.completedMs > subOnlyMaxMs) subOnlyMaxMs = parsedDur.completedMs;
          }
        } else {
          hasNonSubagent = true;
          if (parsedDur.createdMs !== null && parsedDur.completedMs !== null) {
            if (parsedDur.createdMs < nonSubMinMs) nonSubMinMs = parsedDur.createdMs;
            if (parsedDur.completedMs > nonSubMaxMs) nonSubMaxMs = parsedDur.completedMs;
          }
        }
      }
      if (hasNonSubagent && nonSubMaxMs >= nonSubMinMs && nonSubMinMs < Infinity) {
        toolWallSec += Math.min(600, Math.max(0, (nonSubMaxMs - nonSubMinMs) / 1e3));
      } else if (!hasNonSubagent && hasInvokeSubagent && subOnlyMaxMs >= subOnlyMinMs && subOnlyMinMs < Infinity) {
        subagentWaitFallbackSec += Math.min(600, Math.max(0, (subOnlyMaxMs - subOnlyMinMs) / 1e3));
      }
    }
    const tb = ensureTierBucket(tierAcc, tier);
    tb.requests += 1;
    tb.uncachedInputTokens += uncachedInput;
    tb.cacheReadTokens += cacheRead;
    if (reqIndex > 0) {
      tb.warmUncachedInputTokens += uncachedInput;
      tb.warmCacheReadTokens += cacheRead;
    }
    tb.outputTokens += outputTokens;
    if (flags.includes("cache_reset")) tb.cacheResets += 1;
    if (tokensPerSec !== null) tb._speedSamples.push(tokensPerSec);
    tb._models.set(model, (tb._models.get(model) || 0) + 1);
    const reqRecord = {
      index: reqIndex + 1,
      turnIndex: userTurns,
      stepIndex: step.step_index ?? i,
      createdAt: step.created_at || null,
      model,
      tier,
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
      idleGapSec,
      cacheResetOverheadTokens
    };
    timeline.push(reqRecord);
    prevReq = reqRecord;
    if (Number.isFinite(stepTs)) prevReqTsMs = stepTs;
    hadCompactionSincePrev = false;
  }
  if (!timeline.length && !compactionRequests) return null;
  const isSubagent = Boolean(link) || !annInfo.exists && userTurns === 0 && firstStepType === "SYSTEM_MESSAGE";
  const parentConversationId = link?.parentId || null;
  const rootConversationId = isSubagent ? resolveRootId(convId, subagentLinks) : convId;
  const subagentRole = link?.role || null;
  const subagentType = link?.typeName || (isSubagent ? "subagent" : null);
  let title = annInfo.title;
  if (!title) {
    if (isSubagent) {
      title = subagentRole ? `${subagentRole} (${subagentType || "subagent"})` : `Subagent (${convId.slice(0, 8)})`;
    } else {
      title = extractFallbackTitle(steps, convId);
    }
  }
  const totalPromptTokens = uncachedInputTotal + cacheReadTotal;
  const warmTotal = warmUncachedInput + warmCacheRead;
  const speedStats = computeSpeedStats(speedSamples);
  const contextBurn = computeContextBurn(
    timeline,
    currentContextTokens,
    currentContextWindow,
    contextWarningPct,
    contextDangerPct
  );
  const requestsSinceLastCacheReset = lastCacheResetReqIndex !== null ? timeline.length - lastCacheResetReqIndex : null;
  for (const st of slowTools) {
    st.convTitle = title;
  }
  for (const ev of resetEvents) {
    ev.convTitle = title;
  }
  const convCacheSavings = computeCacheSavingsFromByModel(
    Array.from(modelBuckets.values()),
    resetEvents,
    apiEstimator
  );
  const activeTier = timeline.length ? timeline[timeline.length - 1].tier : null;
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
    cacheResetOverheadTokens: cacheResetOverheadTotal,
    lastCacheResetAt,
    lastCacheResetReason,
    lastCacheResetReqIndex,
    requestsSinceLastCacheReset,
    lastCacheResetOverheadTokens,
    lastCacheResetIdleGapSec,
    cacheSavings: convCacheSavings,
    activeTier,
    currentContextTokens,
    currentContextWindow,
    currentContextPct,
    peakContextTokens,
    peakContextWindow,
    peakContextPct,
    contextBurn,
    models: Array.from(modelsSet),
    ...speedStats,
    hookSpeedSampleCount: hookSpeedCount,
    transcriptSpeedSampleCount: transcriptSpeedCount,
    _lastCacheResetAtMs: lastCacheResetAtMs,
    _resetEvents: resetEvents,
    _tierMap: tierAcc,
    _planToExecSwitches: planToExecSwitches,
    _execToPlanSwitches: execToPlanSwitches,
    _modelSwitches: modelSwitches,
    _multiModelTurns: multiModelTurns,
    _llmWallSec: round1(llmWallSec),
    _toolWallSec: round1(toolWallSec),
    _subagentWaitFallbackSec: round1(subagentWaitFallbackSec),
    _toolMap: toolMap,
    _slowTools: slowTools,
    _speedSamples: speedSamples,
    _timeline: timeline,
    _childSubagents: [],
    _workspaceHints: extractWorkspacePathsFromSteps(steps)
  };
}
function stripPrivate(c) {
  const {
    _speedSamples,
    _timeline,
    _childSubagents,
    _workspaceHints,
    _lastCacheResetAtMs,
    _resetEvents,
    _tierMap,
    _planToExecSwitches,
    _execToPlanSwitches,
    _modelSwitches,
    _multiModelTurns,
    _llmWallSec,
    _toolWallSec,
    _subagentWaitFallbackSec,
    _toolMap,
    _slowTools,
    warmUncachedInputTokens,
    warmCacheReadTokens,
    updatedAtMs,
    lastViewedAtMs,
    ...rest
  } = c;
  return rest;
}
function getProjectName(projectId, catalog) {
  if (!projectId) return "Outside of Project";
  const def = catalog.byId.get(projectId);
  if (def?.name) return def.name;
  if (projectId === "outside-of-project") return "Outside of Project";
  return projectId.slice(0, 8);
}
function collectUsageData({
  days = 7,
  conversationId = null,
  projectId = "all",
  dataDir = null,
  maxConversations = 100,
  contextWarningPct = null,
  contextDangerPct = null,
  apiEstimator = null,
  guardrails = null
} = {}) {
  const resolvedDataDir = resolveDataDir(dataDir);
  const settings = loadSettings(resolvedDataDir);
  const warnPct = typeof contextWarningPct === "number" && Number.isFinite(contextWarningPct) ? contextWarningPct : settings.contextWarningPct;
  const dangerPct = typeof contextDangerPct === "number" && Number.isFinite(contextDangerPct) ? contextDangerPct : settings.contextDangerPct;
  const resolvedEstimator = apiEstimator && typeof apiEstimator === "object" ? apiEstimator : settings.apiEstimator;
  const resolvedGuardrails = guardrails && typeof guardrails === "object" ? guardrails : settings.guardrails;
  const roots = getBrainAndAnnotationDirs();
  const annotationsDirs = roots.map((r) => r.annotationsDir);
  const { byConv: timingsByConv, timingHookActive } = loadTimingsMap(resolvedDataDir);
  const catalog = loadProjectCatalog();
  const convProjCache = loadConvProjectsCache(resolvedDataDir);
  const activeCtx = loadActiveContext(resolvedDataDir);
  const allAnnotationViews = scanAllAnnotationsForActiveView(annotationsDirs);
  const normalizedDays = days === null || days === void 0 || days === "" ? 7 : Number(days);
  const cutoffMs = Number.isFinite(normalizedDays) && normalizedDays > 0 ? Date.now() - normalizedDays * 24 * 60 * 60 * 1e3 : 0;
  const allTranscriptByConv = /* @__PURE__ */ new Map();
  for (const { brainDir } of roots) {
    let entries;
    try {
      entries = fs3.readdirSync(brainDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const convId = ent.name;
      const transcriptPath = path3.join(brainDir, convId, ".system_generated", "logs", "transcript.jsonl");
      if (!fs3.existsSync(transcriptPath)) continue;
      let stat;
      try {
        stat = fs3.statSync(transcriptPath);
      } catch {
        continue;
      }
      const existing = allTranscriptByConv.get(convId);
      if (!existing || stat.mtimeMs > existing.mtimeMs) {
        allTranscriptByConv.set(convId, { convId, transcriptPath, mtimeMs: stat.mtimeMs });
      }
    }
  }
  const subagentLinks = extractSubagentLinks(allTranscriptByConv);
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
        { contextWarningPct: warnPct, contextDangerPct: dangerPct, apiEstimator: resolvedEstimator }
      );
      if (!conv) continue;
      if (cutoffMs > 0 && conv.updatedAtMs < cutoffMs && conv.id !== conversationId) continue;
      parsed.push(conv);
    } catch {
    }
  }
  parsed.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const convById = new Map(parsed.map((c) => [c.id, c]));
  const subsByRoot = /* @__PURE__ */ new Map();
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
  const resolveProjectIdForConv = (convId, convObj = null, visited = /* @__PURE__ */ new Set()) => {
    if (!convId || visited.has(convId)) return "outside-of-project";
    visited.add(convId);
    if (convObj?.isSubagent && convObj.rootConversationId && convObj.rootConversationId !== convId) {
      const rootObj = convById.get(convObj.rootConversationId) || null;
      const rootPid = resolveProjectIdForConv(convObj.rootConversationId, rootObj, visited);
      if (rootPid && rootPid !== "outside-of-project") return rootPid;
    }
    const cached = convProjCache.byConv?.[convId];
    if (cached?.projectId && typeof cached.projectId === "string") {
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
        if (ev.projectId && typeof ev.projectId === "string") return ev.projectId;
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
      }
    }
    return "outside-of-project";
  };
  for (const conv of parsed) {
    const pid = resolveProjectIdForConv(conv.id, conv);
    conv.projectId = pid;
    conv.projectName = getProjectName(pid, catalog);
  }
  const envConvId = process.env.ANTIGRAVITY_CONVERSATION_ID || null;
  const envProjId = process.env.ANTIGRAVITY_PROJECT_ID || null;
  const mainAnnotationViews = allAnnotationViews.filter(
    (v) => !subagentLinks.has(v.convId) && !convById.get(v.convId)?.isSubagent
  );
  const latestView = mainAnnotationViews[0] || null;
  const hookTs = typeof activeCtx?.ts_ms === "number" ? activeCtx.ts_ms : 0;
  const viewTs = typeof latestView?.lastViewedAtMs === "number" ? latestView.lastViewedAtMs : 0;
  let activeConversationId = null;
  let activeProjectId = null;
  if (hookTs > viewTs && hookTs > 0) {
    activeConversationId = activeCtx.conversationId || latestView?.convId || envConvId || parsed.find((c) => !c.isSubagent)?.id || null;
    if (activeCtx.projectId && typeof activeCtx.projectId === "string") {
      activeProjectId = activeCtx.projectId;
    } else if (activeCtx.conversationId) {
      const pid = resolveProjectIdForConv(
        activeCtx.conversationId,
        convById.get(activeCtx.conversationId) || null
      );
      if (pid && pid !== "outside-of-project") activeProjectId = pid;
    }
    if (!activeProjectId) {
      const paths = [
        ...Array.isArray(activeCtx.workspacePaths) ? activeCtx.workspacePaths : [],
        ...activeCtx.cwd ? [activeCtx.cwd] : []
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
      activeProjectId = activeConvObj?.projectId || resolveProjectIdForConv(activeConversationId, null);
    } else {
      activeProjectId = "outside-of-project";
    }
  }
  const activeProjectName = getProjectName(activeProjectId, catalog);
  const projStatsMap = /* @__PURE__ */ new Map();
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
        mainRequests: 0,
        subagentRequests: 0,
        outputTokens: 0,
        uncachedInputTokens: 0,
        cacheReadTokens: 0,
        warmUncachedInputTokens: 0,
        warmCacheReadTokens: 0,
        cacheResets: 0,
        cacheResetOverheadTokens: 0,
        toolCalls: 0,
        userTurns: 0,
        peakContextTokens: 0,
        peakContextPct: 0,
        _speedSamples: [],
        _lastActiveMs: 0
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
    const bucket = ensureProjBucket(conv.projectId || "outside-of-project");
    if (conv.isSubagent) {
      bucket.subagentRuns += 1;
      bucket.subagentRequests += conv.requests;
    } else {
      bucket.mainConversations += 1;
      bucket.mainRequests += conv.requests;
    }
    bucket.requests += conv.requests;
    bucket.outputTokens += conv.outputTokens;
    bucket.uncachedInputTokens += conv.uncachedInputTokens;
    bucket.cacheReadTokens += conv.cacheReadTokens;
    bucket.warmUncachedInputTokens += conv.warmUncachedInputTokens;
    bucket.warmCacheReadTokens += conv.warmCacheReadTokens;
    bucket.cacheResets += conv.cacheResets;
    bucket.cacheResetOverheadTokens += conv.cacheResetOverheadTokens || 0;
    bucket.toolCalls += conv.toolCalls;
    bucket.userTurns += conv.userTurns;
    if (conv.peakContextTokens >= bucket.peakContextTokens) {
      bucket.peakContextTokens = conv.peakContextTokens;
      bucket.peakContextPct = conv.peakContextPct;
    }
    if (Array.isArray(conv._speedSamples) && conv._speedSamples.length) {
      bucket._speedSamples.push(...conv._speedSamples);
    }
    if (conv.updatedAtMs > bucket._lastActiveMs) {
      bucket._lastActiveMs = conv.updatedAtMs;
    }
  }
  const projects = Array.from(projStatsMap.values()).map(({ _lastActiveMs, _speedSamples, warmUncachedInputTokens, warmCacheReadTokens, ...rest }) => {
    const promptTotal = rest.uncachedInputTokens + rest.cacheReadTokens;
    const warmTotal2 = warmUncachedInputTokens + warmCacheReadTokens;
    const spdStats = computeSpeedStats(_speedSamples);
    return {
      ...rest,
      subagentRequestShare: rest.requests > 0 ? round4(rest.subagentRequests / rest.requests) : 0,
      totalPromptTokens: promptTotal,
      cacheHitRate: promptTotal > 0 ? round4(rest.cacheReadTokens / promptTotal) : 0,
      warmCacheHitRate: warmTotal2 > 0 ? round4(warmCacheReadTokens / warmTotal2) : 0,
      ...spdStats,
      lastActiveAt: _lastActiveMs > 0 ? new Date(_lastActiveMs).toISOString() : null,
      _lastActiveMs,
      isActive: rest.id === activeProjectId
    };
  }).sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (a._lastActiveMs !== b._lastActiveMs) return b._lastActiveMs - a._lastActiveMs;
    return a.name.localeCompare(b.name);
  }).map(({ _lastActiveMs, ...rest }) => rest);
  const rawProjFilter = typeof projectId === "string" ? projectId.trim() : "";
  let effectiveProjectId = null;
  let projectFilterMode = "all";
  if (rawProjFilter === "active") {
    effectiveProjectId = activeProjectId;
    projectFilterMode = "active";
  } else if (!rawProjFilter || rawProjFilter === "all") {
    effectiveProjectId = null;
    projectFilterMode = "all";
  } else {
    projectFilterMode = "specific";
    if (catalog.byId.has(rawProjFilter) || projStatsMap.has(rawProjFilter)) {
      effectiveProjectId = rawProjFilter;
    } else {
      const lower = rawProjFilter.toLowerCase();
      const matched = projects.find(
        (p) => p.id.toLowerCase() === lower || p.name.toLowerCase() === lower
      );
      effectiveProjectId = matched ? matched.id : rawProjFilter;
    }
  }
  const scopedParsed = effectiveProjectId ? parsed.filter((c) => c.projectId === effectiveProjectId) : parsed;
  const mainConvs = scopedParsed.filter((c) => !c.isSubagent);
  const subConvs = scopedParsed.filter((c) => c.isSubagent);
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
  const scopedToolMap = /* @__PURE__ */ new Map();
  const scopedSlowTools = [];
  const scopedResetEvents = [];
  const scopedTierMap = /* @__PURE__ */ new Map();
  let planToExecSwitches = 0;
  let execToPlanSwitches = 0;
  let modelSwitches = 0;
  let multiModelTurns = 0;
  let lastResetAt = null;
  let lastResetAtMs = -1;
  let lastResetReason = null;
  let lastResetRequestsSince = null;
  let lastResetOverheadTokens = null;
  let lastResetIdleGapSec = null;
  let mainLlmSec = 0;
  let mainToolSec = 0;
  let subagentWallSec = 0;
  let fallbackSubWaitSec = 0;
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
  let subPeakWin = 1e6;
  let subPeakPct = 0;
  const subSpeedSamples = [];
  const subTypeMap = /* @__PURE__ */ new Map();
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
    if (typeof conv._lastCacheResetAtMs === "number" && conv._lastCacheResetAtMs > lastResetAtMs) {
      lastResetAtMs = conv._lastCacheResetAtMs;
      lastResetAt = conv.lastCacheResetAt;
      lastResetReason = conv.lastCacheResetReason;
      lastResetRequestsSince = conv.requestsSinceLastCacheReset;
      lastResetOverheadTokens = conv.lastCacheResetOverheadTokens;
      lastResetIdleGapSec = conv.lastCacheResetIdleGapSec;
    }
    if (Array.isArray(conv._resetEvents) && conv._resetEvents.length) {
      scopedResetEvents.push(...conv._resetEvents);
    }
    mergeTierMaps(scopedTierMap, conv._tierMap);
    planToExecSwitches += conv._planToExecSwitches || 0;
    execToPlanSwitches += conv._execToPlanSwitches || 0;
    modelSwitches += conv._modelSwitches || 0;
    multiModelTurns += conv._multiModelTurns || 0;
    mergeToolMaps(scopedToolMap, conv._toolMap);
    if (Array.isArray(conv._slowTools) && conv._slowTools.length) {
      scopedSlowTools.push(...conv._slowTools);
    }
    if (conv.isSubagent) {
      subagentWallSec += (conv._llmWallSec || 0) + (conv._toolWallSec || 0);
    } else {
      mainLlmSec += conv._llmWallSec || 0;
      mainToolSec += conv._toolWallSec || 0;
      fallbackSubWaitSec += conv._subagentWaitFallbackSec || 0;
    }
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
      const tKey = conv.subagentType || "subagent";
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
          _speedSamples: []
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
    const rate = matchModelRate(m.model, resolvedEstimator.rates);
    const estimatedValueSaved = resolvedEstimator.enabled && rate ? round4(
      m.cacheReadTokens / 1e6 * Math.max(0, Number(rate.inputPer1M || 0) - Number(rate.cacheReadPer1M || 0))
    ) : null;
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
      matchedRatePattern: rate ? rate.pattern : null,
      estimatedValueSaved,
      ...stats
    };
  }).sort((a, b) => b.requests - a.requests);
  const cacheDiagnostics = buildCacheDiagnostics(scopedResetEvents, resolvedEstimator);
  const modelTiers = buildModelTiersPayload(scopedTierMap, {
    planToExecSwitches,
    execToPlanSwitches,
    modelSwitches,
    multiModelTurns
  });
  const summaryCacheSavings = computeCacheSavingsFromByModel(
    byModel,
    scopedResetEvents,
    resolvedEstimator
  );
  const subByType = Array.from(subTypeMap.values()).map((st) => {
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
      peakContextPct: st.contextWindow > 0 ? round1(st.peakContextTokens / st.contextWindow * 100) : 0,
      ...stats
    };
  }).sort((a, b) => b.requests - a.requests);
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
  const targetConv = conversationId && scopedParsed.find((c) => c.id === conversationId || c.id.startsWith(conversationId)) || activeConversationId && scopedParsed.find((c) => c.id === activeConversationId) || envConvId && scopedParsed.find((c) => c.id === envConvId) || mainConvs[0] || scopedParsed[0] || null;
  const conversations = scopedParsed.slice(0, maxConversations).map(stripPrivate);
  const subagentRunsList = subConvs.slice(0, maxConversations).map(stripPrivate);
  const scopedTimeSplit = mainConvs.length > 0 ? buildTimeSplit(
    mainLlmSec,
    mainToolSec,
    subConvs.length > 0 ? subagentWallSec : fallbackSubWaitSec
  ) : buildTimeSplit(
    scopedParsed.reduce((acc, c) => acc + (c._llmWallSec || 0), 0),
    scopedParsed.reduce((acc, c) => acc + (c._toolWallSec || 0), 0),
    0
  );
  const tools = buildToolsPayload(scopedToolMap, scopedSlowTools, scopedTimeSplit);
  let selectedConversation = null;
  if (targetConv) {
    const fullTimeline = targetConv._timeline;
    const timelineLimit = 200;
    const truncated = fullTimeline.length > timelineLimit;
    const timeline = truncated ? fullTimeline.slice(-timelineLimit) : fullTimeline;
    const selToolMap = /* @__PURE__ */ new Map();
    mergeToolMaps(selToolMap, targetConv._toolMap);
    const selSlowList = Array.isArray(targetConv._slowTools) ? [...targetConv._slowTools] : [];
    let childSubSec = 0;
    for (const ch of targetConv._childSubagents) {
      mergeToolMaps(selToolMap, ch._toolMap);
      if (Array.isArray(ch._slowTools) && ch._slowTools.length) {
        selSlowList.push(...ch._slowTools);
      }
      childSubSec += (ch._llmWallSec || 0) + (ch._toolWallSec || 0);
    }
    if (!targetConv._childSubagents.length) {
      childSubSec = targetConv._subagentWaitFallbackSec || 0;
    }
    const selTimeSplit = buildTimeSplit(
      targetConv._llmWallSec || 0,
      targetConv._toolWallSec || 0,
      targetConv.isSubagent ? 0 : childSubSec
    );
    selectedConversation = {
      ...stripPrivate(targetConv),
      childSubagents: targetConv._childSubagents.map(stripPrivate),
      tools: buildToolsPayload(selToolMap, selSlowList, selTimeSplit),
      cacheDiagnostics: buildCacheDiagnostics(targetConv._resetEvents, resolvedEstimator),
      modelTiers: buildModelTiersPayload(targetConv._tierMap, {
        planToExecSwitches: targetConv._planToExecSwitches || 0,
        execToPlanSwitches: targetConv._execToPlanSwitches || 0,
        modelSwitches: targetConv._modelSwitches || 0,
        multiModelTurns: targetConv._multiModelTurns || 0
      }),
      guardrails: evaluateGuardrails(targetConv, [targetConv], resolvedGuardrails),
      timelineTotal: fullTimeline.length,
      timelineTruncated: truncated,
      timeline
    };
  }
  const nowMs = Date.now();
  const dailyTrends = buildDailyTrends(scopedParsed, nowMs);
  const guardrailsEval = evaluateGuardrails(targetConv, scopedParsed, resolvedGuardrails);
  const hookTsMs = typeof activeCtx?.ts_ms === "number" ? activeCtx.ts_ms : 0;
  const hookRunning = activeCtx?.runState === "running" && hookTsMs > 0 && nowMs - hookTsMs < 5 * 60 * 1e3;
  const cachedActiveConv = activeConversationId ? convProjCache.byConv?.[activeConversationId] : null;
  const lsRunning = Boolean(
    cachedActiveConv?.runState === "RUN_STATE_RUNNING" && typeof cachedActiveConv?.updatedAtMs === "number" && nowMs - cachedActiveConv.updatedAtMs < 90 * 1e3
  );
  const liveStatus = hookRunning || lsRunning ? "running" : "idle";
  const turnStartedAtMs = hookRunning ? activeCtx.turnStartedAtMs || hookTsMs : null;
  const liveElapsedSec = liveStatus === "running" && typeof turnStartedAtMs === "number" ? Math.max(0, Math.round((nowMs - turnStartedAtMs) / 1e3)) : null;
  const liveModel = activeCtx?.conversationId === activeConversationId && activeCtx?.modelName || targetConv?._timeline?.[targetConv._timeline.length - 1]?.model || targetConv?.models?.[targetConv.models.length - 1] || null;
  const liveState = {
    status: liveStatus,
    elapsedSec: liveElapsedSec,
    turnStartedAtMs,
    lastTurnDurationSec: activeCtx?.conversationId === activeConversationId ? activeCtx?.lastTurnDurationSec ?? null : null,
    activeModel: liveModel,
    activeTier: targetConv?._timeline?.[targetConv._timeline.length - 1]?.tier || null,
    conversationId: activeConversationId
  };
  return {
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    timeframeDays: Number.isFinite(normalizedDays) && normalizedDays > 0 ? normalizedDays : 0,
    timingHookActive,
    liveState,
    activeProjectId,
    activeProjectName,
    activeConversationId,
    selectedProjectId: effectiveProjectId || "all",
    selectedProjectName: effectiveProjectId ? getProjectName(effectiveProjectId, catalog) : "All Projects",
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
      cacheResetOverheadTokens: cacheDiagnostics.totalOverheadTokens,
      lastCacheResetAt: lastResetAt,
      lastCacheResetReason: lastResetReason,
      requestsSinceLastCacheReset: lastResetRequestsSince,
      lastCacheResetOverheadTokens: lastResetOverheadTokens,
      lastCacheResetIdleGapSec: lastResetIdleGapSec,
      cacheSavings: summaryCacheSavings,
      peakContextTokens,
      peakContextWindow,
      peakContextPct,
      contextBurn: targetConv?.contextBurn || null,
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
      subagentPeakContextTokens: subPeakCtx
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
        shareOfOutputTokens: subShareOut
      },
      byType: subByType,
      runs: subagentRunsList
    },
    tools,
    cacheDiagnostics,
    modelTiers,
    dailyTrends,
    guardrails: guardrailsEval,
    byModel,
    conversations,
    selectedConversation
  };
}
function toLocalDateKey(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function shortDateLabel(dateKey) {
  const parts = String(dateKey || "").split("-");
  if (parts.length !== 3) return dateKey;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mo = months[Number(parts[1]) - 1] || parts[1];
  return `${mo} ${Number(parts[2])}`;
}
function buildDailyTrends(scopedParsed, nowMs = Date.now()) {
  const dayMs = 24 * 60 * 60 * 1e3;
  const bucketMap = /* @__PURE__ */ new Map();
  const days30 = [];
  const anchor = new Date(nowMs);
  anchor.setHours(12, 0, 0, 0);
  for (let offset = 29; offset >= 0; offset--) {
    const key = toLocalDateKey(anchor.getTime() - offset * dayMs);
    const bucket = {
      date: key,
      label: shortDateLabel(key),
      requests: 0,
      mainRequests: 0,
      subagentRequests: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      uncachedInputTokens: 0,
      cacheResets: 0,
      _convIds: /* @__PURE__ */ new Set()
    };
    bucketMap.set(key, bucket);
    days30.push(bucket);
  }
  for (const conv of scopedParsed || []) {
    for (const req of conv._timeline || []) {
      const tsMs = req.createdAt ? Date.parse(req.createdAt) : conv.updatedAtMs;
      if (!Number.isFinite(tsMs)) continue;
      const key = toLocalDateKey(tsMs);
      const b = bucketMap.get(key);
      if (!b) continue;
      b.requests += 1;
      if (conv.isSubagent) b.subagentRequests += 1;
      else b.mainRequests += 1;
      b.outputTokens += req.outputTokens || 0;
      b.cacheReadTokens += req.cacheReadTokens || 0;
      b.uncachedInputTokens += req.uncachedInputTokens || 0;
      if (Array.isArray(req.flags) && req.flags.includes("cache_reset")) {
        b.cacheResets += 1;
      }
      b._convIds.add(conv.id);
    }
  }
  const normalized30 = days30.map(({ _convIds, ...rest }) => ({
    ...rest,
    conversations: _convIds.size
  }));
  const normalized7 = normalized30.slice(-7);
  return {
    days7: normalized7,
    days30: normalized30,
    total7dRequests: normalized7.reduce((acc, d) => acc + d.requests, 0),
    total7dOutputTokens: normalized7.reduce((acc, d) => acc + d.outputTokens, 0),
    total30dRequests: normalized30.reduce((acc, d) => acc + d.requests, 0),
    total30dOutputTokens: normalized30.reduce((acc, d) => acc + d.outputTokens, 0)
  };
}
function evaluateConversationGuardrails(conv, guardrailsCfg) {
  if (!conv || !guardrailsCfg?.enabled) return [];
  const alerts = [];
  const minTps = Number(guardrailsCfg.minTokensPerSec || 0);
  const maxResets = Number(guardrailsCfg.maxCacheResetsPerConv || 0);
  const maxReqs = Number(guardrailsCfg.maxRequestsPerConv || 0);
  if (minTps > 0 && Number(conv.speedSampleCount || 0) >= 3 && conv.avgTokensPerSec !== null && conv.avgTokensPerSec !== void 0 && conv.avgTokensPerSec < minTps) {
    alerts.push({
      rule: "low_speed",
      severity: conv.avgTokensPerSec < minTps * 0.6 ? "danger" : "warn",
      convId: conv.id,
      convTitle: conv.title,
      metricValue: conv.avgTokensPerSec,
      threshold: minTps,
      message: `Avg speed ${conv.avgTokensPerSec} tok/s is below ${minTps} tok/s floor (${conv.title})`
    });
  }
  if (maxResets > 0 && Number(conv.cacheResets || 0) > maxResets) {
    alerts.push({
      rule: "cache_resets",
      severity: conv.cacheResets >= maxResets * 2 ? "danger" : "warn",
      convId: conv.id,
      convTitle: conv.title,
      metricValue: conv.cacheResets,
      threshold: maxResets,
      message: `${conv.cacheResets} cache resets exceeded limit of ${maxResets} (${conv.title})`
    });
  }
  if (maxReqs > 0 && Number(conv.requests || 0) > maxReqs) {
    alerts.push({
      rule: "request_budget",
      severity: conv.requests >= maxReqs * 1.5 ? "danger" : "warn",
      convId: conv.id,
      convTitle: conv.title,
      metricValue: conv.requests,
      threshold: maxReqs,
      message: `${conv.requests} requests exceeded budget of ${maxReqs} (${conv.title})`
    });
  }
  return alerts;
}
function evaluateGuardrails(targetConv, scopedParsed, guardrailsCfg) {
  const cfg = {
    enabled: Boolean(guardrailsCfg?.enabled),
    minTokensPerSec: Number(guardrailsCfg?.minTokensPerSec ?? 25),
    maxCacheResetsPerConv: Number(guardrailsCfg?.maxCacheResetsPerConv ?? 5),
    maxRequestsPerConv: Number(guardrailsCfg?.maxRequestsPerConv ?? 100)
  };
  if (!cfg.enabled) {
    return {
      enabled: false,
      config: cfg,
      alerts: [],
      breachedCount: 0,
      breachingConversations: 0
    };
  }
  let breachingConversations = 0;
  for (const c of scopedParsed || []) {
    if (evaluateConversationGuardrails(c, cfg).length > 0) {
      breachingConversations += 1;
    }
  }
  const targetAlerts = targetConv ? evaluateConversationGuardrails(targetConv, cfg) : [];
  if (!targetAlerts.length && (scopedParsed || []).length > 0 && cfg.minTokensPerSec > 0) {
    const samples = [];
    for (const c of scopedParsed || []) {
      if (Array.isArray(c._speedSamples)) samples.push(...c._speedSamples);
    }
    const spd = computeSpeedStats(samples);
    if (spd.speedSampleCount >= 3 && spd.avgTokensPerSec !== null && spd.avgTokensPerSec < cfg.minTokensPerSec) {
      targetAlerts.push({
        rule: "low_speed",
        severity: spd.avgTokensPerSec < cfg.minTokensPerSec * 0.6 ? "danger" : "warn",
        convId: null,
        convTitle: "Scope Aggregate",
        metricValue: spd.avgTokensPerSec,
        threshold: cfg.minTokensPerSec,
        message: `Scope avg speed ${spd.avgTokensPerSec} tok/s is below ${cfg.minTokensPerSec} tok/s floor`
      });
    }
  }
  return {
    enabled: true,
    config: cfg,
    alerts: targetAlerts,
    breachedCount: targetAlerts.length,
    breachingConversations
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
function fmtEstMoney(val, sym = "$") {
  if (val === null || val === void 0 || !Number.isFinite(val)) return null;
  return val > 0 && val < 0.01 ? `${sym}${val.toFixed(4)}` : `${sym}${val.toFixed(2)}`;
}
function formatMarkdownReport(data2) {
  const s = data2.summary;
  const sub = data2.subagents;
  const tfLabel = data2.timeframeDays > 0 ? `Last ${data2.timeframeDays} days` : "All time";
  const lines = [];
  lines.push(`# Context Radar (${tfLabel})`);
  lines.push("");
  lines.push(
    `- **Project Scope**: ${data2.selectedProjectName || "All Projects"}${data2.activeProjectName ? ` (Active: ${data2.activeProjectName})` : ""}`
  );
  lines.push(
    `- **Requests**: ${fmtNum(s.requests)} model calls across ${fmtNum(s.mainConversations)} main conversations + ${fmtNum(s.subagentRuns)} subagent runs (${fmtNum(s.userTurns)} user turns, ${fmtNum(s.toolCalls)} tool calls, ${fmtNum(s.compactionRequests)} compactions)`
  );
  lines.push(
    `- **Subagents**: ${fmtNum(sub.summary.runs)} runs, ${fmtNum(sub.summary.requests)} requests (${fmtPct(sub.summary.shareOfRequests)} of total), ${fmtTok(sub.summary.outputTokens)} output, ${fmtPct(sub.summary.warmCacheHitRate)} warm cache, ${sub.summary.avgTokensPerSec ?? "N/A"} tok/s avg`
  );
  lines.push(
    `- **Token Speed**: ${s.avgTokensPerSec ?? "N/A"} tok/s avg | ${s.medianTokensPerSec ?? "N/A"} tok/s median | ${s.peakTokensPerSec ?? "N/A"} tok/s peak (${s.hookSpeedSampleCount} hook, ${s.transcriptSpeedSampleCount} transcript samples)`
  );
  const sav = s.cacheSavings;
  const estStr = sav?.estimatorEnabled && sav.estimatedValueSaved !== null ? ` (~${fmtEstMoney(sav.estimatedValueSaved, sav.currencySymbol)} offline API est.)` : "";
  const overheadStr = data2.cacheDiagnostics?.totalOverheadTokens > 0 ? `, ${fmtTok(data2.cacheDiagnostics.totalOverheadTokens)} reset overhead` : "";
  lines.push(
    `- **Prompt Cache**: ${fmtPct(s.warmCacheHitRate)} warm hit rate (${fmtPct(s.overallCacheHitRate)} overall) \u2014 ${fmtTok(s.cacheReadTokens)} saved by cache${estStr} / ${fmtTok(s.uncachedInputTokens)} fresh input, ${fmtNum(s.cacheResets)} cache resets${overheadStr}${s.lastCacheResetAt ? ` (last: ${s.lastCacheResetAt}${s.lastCacheResetReason ? ` \xB7 ${s.lastCacheResetReason}` : ""})` : ""}`
  );
  lines.push(
    `- **Peak Context**: ${fmtTok(s.peakContextTokens)} / ${fmtTok(s.peakContextWindow)} (${s.peakContextPct}%) | **Total Output**: ${fmtTok(s.outputTokens)} tokens`
  );
  if (data2.tools?.timeSplit?.totalSec > 0) {
    const ts = data2.tools.timeSplit;
    lines.push(
      `- **Turn Time Split**: LLM ${ts.llmPct}% (${ts.llmSec}s) | Tools ${ts.toolPct}% (${ts.toolSec}s) | Subagents ${ts.subagentPct}% (${ts.subagentSec}s)`
    );
  }
  if (data2.guardrails?.breachedCount > 0) {
    lines.push(
      `- **Guardrail Alerts**: ${data2.guardrails.alerts.map((a) => a.message).join(" | ")}`
    );
  }
  lines.push("");
  if (data2.selectedProjectId === "all" && (data2.projects?.length || 0) > 1) {
    lines.push("## Projects Comparison");
    lines.push("");
    lines.push("| Project | Convs | Subagent Share | Requests | Output | Warm Cache | Resets | Avg tok/s |");
    lines.push("| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const p of data2.projects) {
      if (!p.requests && !p.mainConversations) continue;
      lines.push(
        `| ${p.name.replace(/\|/g, "/")} | ${fmtNum(p.mainConversations)} | ${fmtPct(p.subagentRequestShare)} | ${fmtNum(p.requests)} | ${fmtTok(p.outputTokens)} | ${fmtPct(p.warmCacheHitRate)} | ${fmtNum(p.cacheResets)} | ${p.avgTokensPerSec ?? "\u2014"} |`
      );
    }
    lines.push("");
  }
  if (data2.cacheDiagnostics?.totalResets > 0 && data2.cacheDiagnostics.byReason?.length) {
    lines.push("## Cache Reset Diagnostics");
    lines.push("");
    lines.push("| Cause | Resets | Share | Uncached Overhead | Avg Overhead | Avg Gap |");
    lines.push("| :--- | ---: | ---: | ---: | ---: | ---: |");
    for (const r of data2.cacheDiagnostics.byReason) {
      const gapTxt = r.avgIdleGapSec !== null ? `${r.avgIdleGapSec}s` : "\u2014";
      lines.push(
        `| \`${r.reason}\` | ${fmtNum(r.count)} | ${fmtPct(r.share)} | ${fmtTok(r.overheadTokens)} | ${fmtTok(r.avgOverheadTokens)} | ${gapTxt} |`
      );
    }
    lines.push("");
  }
  if (data2.modelTiers?.hasPlanExecute || (data2.modelTiers?.tiers?.length || 0) > 1) {
    lines.push("## Model Tiers (Plan vs. Execution)");
    lines.push("");
    lines.push("| Tier | Req | Output (Share) | Warm Cache | Resets | Avg tok/s | Models |");
    lines.push("| :--- | ---: | ---: | ---: | ---: | ---: | :--- |");
    for (const t of data2.modelTiers.tiers) {
      const modelList = t.models.map((m) => `\`${m.model}\` (${m.requests})`).join(", ");
      lines.push(
        `| ${t.tier} | ${fmtNum(t.requests)} (${fmtPct(t.requestShare)}) | ${fmtTok(t.outputTokens)} (${fmtPct(t.outputShare)}) | ${fmtPct(t.warmCacheHitRate)} | ${fmtNum(t.cacheResets)} | ${t.avgTokensPerSec ?? "\u2014"} | ${modelList} |`
      );
    }
    lines.push("");
  }
  if (data2.tools?.byTool?.length) {
    lines.push("## Top Tools");
    lines.push("");
    lines.push("| Tool | Calls | Errors | Avg | Max | Total |");
    lines.push("| :--- | ---: | ---: | ---: | ---: | ---: |");
    for (const t of data2.tools.byTool.slice(0, 5)) {
      lines.push(
        `| \`${t.name}\` | ${fmtNum(t.calls)} | ${fmtNum(t.errors)} | ${t.avgDurationSec !== null ? `${t.avgDurationSec}s` : "\u2014"} | ${t.maxDurationSec !== null ? `${t.maxDurationSec}s` : "\u2014"} | ${t.totalDurationSec}s |`
      );
    }
    lines.push("");
  }
  if (sub.byType.length) {
    lines.push("## Subagent Breakdown by Type");
    lines.push("");
    lines.push("| Type | Runs | Requests | Output | Cache Hit | Peak Context | Avg tok/s |");
    lines.push("| :--- | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const t of sub.byType) {
      lines.push(
        `| \`${t.type}\` | ${fmtNum(t.runs)} | ${fmtNum(t.requests)} | ${fmtTok(t.outputTokens)} | ${fmtPct(t.cacheHitRate)} | ${fmtTok(t.peakContextTokens)} (${t.peakContextPct}%) | ${t.avgTokensPerSec ?? "\u2014"} |`
      );
    }
    lines.push("");
  }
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
    const roleTag = c.isSubagent ? ` [Subagent: ${c.subagentType || "subagent"}]` : "";
    lines.push(`## Selected Conversation: ${c.title}${roleTag} (\`${c.id.slice(0, 8)}\`)`);
    lines.push("");
    lines.push(
      `- **Requests**: ${fmtNum(c.requests)} (${fmtNum(c.userTurns)} turns, ${fmtNum(c.toolCalls)} tool calls)`
    );
    if (c.isSubagent && c.parentConversationId) {
      lines.push(
        `- **Parent Conversation**: ${c.parentTitle || c.parentConversationId.slice(0, 8)} (\`${c.parentConversationId.slice(0, 8)}\`)`
      );
    } else if (c.subagentCount > 0) {
      lines.push(
        `- **Spawned Subagents**: ${fmtNum(c.subagentCount)} runs (+${fmtNum(c.subagentRequests)} requests, +${fmtTok(c.subagentOutputTokens)} output \u2192 ${fmtNum(c.totalRequestsWithSubagents)} combined requests)`
      );
    }
    const burnNote = c.contextBurn?.avgTokensPerTurn !== null && c.contextBurn?.avgTokensPerTurn !== void 0 ? ` (+${fmtTok(c.contextBurn.avgTokensPerTurn)}/turn${c.contextBurn.turnsToDanger !== null ? `, ~${c.contextBurn.turnsToDanger} turns to ${c.contextBurn.dangerPct}%` : ""})` : "";
    lines.push(
      `- **Context**: ${fmtTok(c.currentContextTokens)} current / ${fmtTok(c.peakContextTokens)} peak (${c.peakContextPct}% of ${fmtTok(c.peakContextWindow)})${burnNote}`
    );
    lines.push(
      `- **Cache**: ${fmtPct(c.warmCacheHitRate)} warm (${fmtPct(c.cacheHitRate)} overall), ${fmtNum(c.cacheResets)} resets${c.lastCacheResetAt ? ` (last: ${c.lastCacheResetAt}${c.lastCacheResetReason ? ` \xB7 ${c.lastCacheResetReason}` : ""})` : ""}`
    );
    lines.push(
      `- **Speed**: ${c.avgTokensPerSec ?? "N/A"} tok/s avg (${c.medianTokensPerSec ?? "N/A"} median, ${c.peakTokensPerSec ?? "N/A"} peak)`
    );
    lines.push("");
  }
  const mainRecent = data2.conversations.filter((c) => !c.isSubagent);
  const recentList = (mainRecent.length ? mainRecent : data2.conversations).slice(0, 10);
  if (recentList.length) {
    lines.push("## Recent Conversations (Top 10)");
    lines.push("");
    lines.push("| Conversation | Req | Subagents | Context Peak | Warm Cache | Avg tok/s |");
    lines.push("| :--- | ---: | ---: | ---: | ---: | ---: |");
    for (const c of recentList) {
      const title = c.title.replace(/\|/g, "/");
      const subCol = c.subagentCount > 0 ? `${c.subagentCount} / +${fmtNum(c.subagentRequests)}` : "\u2014";
      lines.push(
        `| ${title} (\`${c.id.slice(0, 8)}\`) | ${fmtNum(c.requests)} | ${subCol} | ${fmtTok(c.peakContextTokens)} (${c.peakContextPct}%) | ${fmtPct(c.warmCacheHitRate)} | ${c.avgTokensPerSec ?? "\u2014"} |`
      );
    }
  }
  return lines.join("\n");
}
function csvCell(val) {
  if (val === null || val === void 0) return "";
  const s = String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
function formatCsvReport(data2, { scope = "global" } = {}) {
  const rows = [];
  if (scope === "conversation" && data2?.selectedConversation?.timeline?.length) {
    rows.push([
      "req_index",
      "turn_index",
      "created_at",
      "model",
      "tier",
      "context_tokens",
      "context_window",
      "context_pct",
      "cache_read_tokens",
      "uncached_input_tokens",
      "output_tokens",
      "cache_hit_rate",
      "duration_sec",
      "tokens_per_sec",
      "speed_source",
      "tool_calls",
      "idle_gap_sec",
      "cache_reset_reason",
      "cache_reset_overhead_tokens",
      "flags"
    ]);
    for (const r of data2.selectedConversation.timeline) {
      rows.push([
        r.index,
        r.turnIndex ?? "",
        r.createdAt || "",
        r.model || "",
        r.tier || "",
        r.contextTokens,
        r.contextWindow,
        r.contextPct,
        r.cacheReadTokens,
        r.uncachedInputTokens,
        r.outputTokens,
        r.cacheHitRate,
        r.durationSec ?? "",
        r.tokensPerSec ?? "",
        r.speedSource || "",
        r.toolCalls,
        r.idleGapSec ?? "",
        r.cacheResetReason || "",
        r.cacheResetOverheadTokens ?? "",
        Array.isArray(r.flags) ? r.flags.join(";") : ""
      ]);
    }
  } else {
    rows.push([
      "conversation_id",
      "title",
      "project_name",
      "is_subagent",
      "subagent_type",
      "updated_at",
      "requests",
      "user_turns",
      "tool_calls",
      "compactions",
      "uncached_input_tokens",
      "cache_read_tokens",
      "output_tokens",
      "warm_cache_hit_rate",
      "cache_resets",
      "cache_reset_overhead_tokens",
      "peak_context_tokens",
      "peak_context_pct",
      "avg_tokens_per_sec",
      "median_tokens_per_sec",
      "peak_tokens_per_sec",
      "models"
    ]);
    for (const c of data2?.conversations || []) {
      rows.push([
        c.id,
        c.title,
        c.projectName || "",
        c.isSubagent ? "true" : "false",
        c.subagentType || "",
        c.updatedAt || "",
        c.requests,
        c.userTurns,
        c.toolCalls,
        c.compactionRequests,
        c.uncachedInputTokens,
        c.cacheReadTokens,
        c.outputTokens,
        c.warmCacheHitRate,
        c.cacheResets,
        c.cacheResetOverheadTokens ?? 0,
        c.peakContextTokens,
        c.peakContextPct,
        c.avgTokensPerSec ?? "",
        c.medianTokensPerSec ?? "",
        c.peakTokensPerSec ?? "",
        Array.isArray(c.models) ? c.models.join(";") : ""
      ]);
    }
  }
  return rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

// src/cli.mjs
function parseArgs(argv) {
  const opts2 = { days: 7, conversationId: null, projectId: "all", dataDir: null, json: false, csv: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--days" && argv[i + 1] !== void 0) {
      opts2.days = Number(argv[++i]);
    } else if (a === "--all") {
      opts2.days = 0;
    } else if ((a === "--conversation" || a === "-c") && argv[i + 1]) {
      opts2.conversationId = argv[++i];
    } else if ((a === "--project" || a === "-p") && argv[i + 1]) {
      opts2.projectId = argv[++i];
    } else if (a === "--active-project") {
      opts2.projectId = "active";
    } else if (a === "--data-dir" && argv[i + 1]) {
      opts2.dataDir = argv[++i];
    } else if (a === "--json") {
      opts2.json = true;
    } else if (a === "--csv") {
      opts2.csv = true;
    }
  }
  return opts2;
}
var opts = parseArgs(process.argv.slice(2));
var data = collectUsageData({
  days: opts.days,
  conversationId: opts.conversationId,
  projectId: opts.projectId,
  dataDir: opts.dataDir
});
if (opts.json) {
  process.stdout.write(JSON.stringify(data, null, 2) + "\n");
} else if (opts.csv) {
  process.stdout.write(
    formatCsvReport(data, { scope: opts.conversationId ? "conversation" : "global" })
  );
} else {
  process.stdout.write(formatMarkdownReport(data) + "\n");
}
