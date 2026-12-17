// src/hook_timing.mjs
import fs4 from "node:fs";
import path4 from "node:path";

// src/projects.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
var inMemoryLastSyncByDir = /* @__PURE__ */ new Map();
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
function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const content = JSON.stringify(obj, null, 2) + "\n";
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
    }
    fs.writeFileSync(filePath, content, "utf8");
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
function saveActiveContext(dataDir, ctx) {
  if (!dataDir || !ctx || typeof ctx !== "object") return;
  try {
    writeJsonAtomic(path.join(dataDir, "active_context.json"), ctx);
  } catch {
  }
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
function upsertConvProject(dataDir, convId, entry) {
  if (!dataDir || !convId || !entry || typeof entry !== "object") return;
  try {
    const cache = loadConvProjectsCache(dataDir);
    const prev = cache.byConv[convId] || {};
    cache.byConv[convId] = {
      ...prev,
      ...entry
    };
    writeJsonAtomic(path.join(dataDir, "conv_projects.json"), cache);
  } catch {
  }
}
async function syncConvProjectsFromLS(dataDir, { throttleMs = 45e3, timeoutMs = 3500 } = {}) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddr || !csrf || !dataDir) return false;
  const now = Date.now();
  const prevMemSync = inMemoryLastSyncByDir.get(dataDir) || 0;
  if (prevMemSync > 0 && now - prevMemSync < throttleMs) {
    return false;
  }
  const cache = loadConvProjectsCache(dataDir);
  if (cache.lastSyncMs > 0 && now - cache.lastSyncMs < throttleMs) {
    inMemoryLastSyncByDir.set(dataDir, cache.lastSyncMs);
    return false;
  }
  let baseUrl = /^https?:\/\//i.test(lsAddr) ? lsAddr.replace(/\/+$/, "") : `http://${lsAddr}`;
  baseUrl = baseUrl.replace(/^http:\/\/localhost(?=:|$)/i, "http://127.0.0.1");
  const endpoint = `${baseUrl}/product.v1.ConversationService/ListConversations`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrf
      },
      body: "{}",
      signal: controller.signal
    });
    if (!resp.ok) return false;
    const json = await resp.json();
    const list = Array.isArray(json?.conversations) ? json.conversations : Array.isArray(json?.items) ? json.items : [];
    for (const item of list) {
      const id = item?.id;
      const projectId = item?.metadata?.projectId;
      if (!id || !projectId) continue;
      const prev = cache.byConv[id] || {};
      const parsedUpdateMs = item?.state?.updateTime ? Date.parse(item.state.updateTime) : NaN;
      cache.byConv[id] = {
        ...prev,
        projectId,
        title: item?.annotations?.title || prev.title || null,
        runState: item?.state?.runState || prev.runState || null,
        updateTimeMs: Number.isFinite(parsedUpdateMs) ? parsedUpdateMs : prev.updateTimeMs || null,
        source: "ls",
        updatedAtMs: now
      };
    }
    cache.lastSyncMs = now;
    inMemoryLastSyncByDir.set(dataDir, now);
    writeJsonAtomic(path.join(dataDir, "conv_projects.json"), cache);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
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

// src/sound_wav.mjs
import { spawn } from "node:child_process";
import fs3 from "node:fs";
import path3 from "node:path";
var SOUND_KINDS = [
  "turn_complete",
  "error_alert",
  "context_threshold",
  "cache_reset",
  "subagent_complete",
  "guardrail_alert"
];
var CUE_RECIPES = {
  turn_complete: [
    { freq: 523.25, durMs: 85, gapMs: 18 },
    { freq: 659.25, durMs: 85, gapMs: 18 },
    { freq: 783.99, durMs: 150, gapMs: 0 }
  ],
  error_alert: [
    { freq: 329.63, durMs: 120, gapMs: 30 },
    { freq: 261.63, durMs: 210, gapMs: 0 }
  ],
  context_threshold: [
    { freq: 880, durMs: 75, gapMs: 65 },
    { freq: 880, durMs: 95, gapMs: 0 }
  ],
  cache_reset: [
    { freq: 587.33, durMs: 65, gapMs: 25 },
    { freq: 493.88, durMs: 95, gapMs: 0 }
  ],
  subagent_complete: [
    { freq: 783.99, durMs: 75, gapMs: 22 },
    { freq: 987.77, durMs: 135, gapMs: 0 }
  ],
  guardrail_alert: [
    { freq: 698.46, durMs: 85, gapMs: 45 },
    { freq: 523.25, durMs: 130, gapMs: 0 }
  ]
};
function synthesizeWavBuffer(kind, volume = 0.6) {
  const sampleRate = 22050;
  const notes = CUE_RECIPES[kind] || CUE_RECIPES.turn_complete;
  const vol = Math.min(1, Math.max(0, Number(volume) || 0));
  const totalSamples = notes.reduce(
    (sum, n) => sum + Math.round((n.durMs + n.gapMs) / 1e3 * sampleRate),
    0
  );
  const dataByteLen = totalSamples * 2;
  const buf = Buffer.alloc(44 + dataByteLen);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataByteLen, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataByteLen, 40);
  let offset = 44;
  for (const note of notes) {
    const noteSamples = Math.round(note.durMs / 1e3 * sampleRate);
    const gapSamples = Math.round(note.gapMs / 1e3 * sampleRate);
    const fadeSamples = Math.max(1, Math.min(Math.round(0.012 * sampleRate), Math.floor(noteSamples / 3)));
    for (let i = 0; i < noteSamples; i++) {
      const t = i / sampleRate;
      let env = 1;
      if (i < fadeSamples) env = i / fadeSamples;
      else if (i > noteSamples - fadeSamples) env = (noteSamples - i) / fadeSamples;
      const wave = 0.82 * Math.sin(2 * Math.PI * note.freq * t) + 0.18 * Math.sin(2 * Math.PI * note.freq * 2 * t);
      const sample = Math.max(-1, Math.min(1, wave * env * vol * 0.48));
      buf.writeInt16LE(Math.round(sample * 32767), offset);
      offset += 2;
    }
    for (let g = 0; g < gapSamples; g++) {
      buf.writeInt16LE(0, offset);
      offset += 2;
    }
  }
  return buf;
}
function ensureSoundWav(kind, { dataDir = null, volume = 0.6 } = {}) {
  const safeKind = SOUND_KINDS.includes(kind) ? kind : "turn_complete";
  const dir = resolveDataDir(dataDir);
  const soundsDir = path3.join(dir, "sounds");
  fs3.mkdirSync(soundsDir, { recursive: true });
  const volPct = Math.round(Math.min(1, Math.max(0, Number(volume) || 0)) * 100);
  const filePath = path3.join(soundsDir, `${safeKind}_v${volPct}.wav`);
  if (!fs3.existsSync(filePath)) {
    const wav = synthesizeWavBuffer(safeKind, volPct / 100);
    fs3.writeFileSync(filePath, wav);
  }
  return filePath;
}
function playSystemSound(kind, { dataDir = null, volume = 0.6 } = {}) {
  const vol = Math.min(1, Math.max(0, Number(volume) || 0));
  if (vol <= 0) return { ok: true, skipped: true, reason: "volume_zero" };
  const wavPath = ensureSoundWav(kind, { dataDir, volume: vol });
  const platform = process.platform;
  try {
    if (platform === "win32") {
      const escaped = wavPath.replace(/'/g, "''");
      const psCmd = `(New-Object System.Media.SoundPlayer '${escaped}').PlaySync()`;
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", psCmd],
        { stdio: "ignore", windowsHide: true }
      );
      child.unref();
    } else if (platform === "darwin") {
      const child = spawn("afplay", [wavPath], { detached: true, stdio: "ignore" });
      child.unref();
    } else {
      const child = spawn("sh", ["-c", `paplay "$1" || aplay "$1"`, "_", wavPath], {
        detached: true,
        stdio: "ignore"
      });
      child.unref();
    }
    return { ok: true, kind, path: wavPath };
  } catch (err) {
    return { ok: false, kind, error: err instanceof Error ? err.message : String(err) };
  }
}

// src/hook_timing.mjs
function extractWorkspacePaths(payload) {
  const raw = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : Array.isArray(payload.workspaces) ? payload.workspaces : [];
  return raw.map((item) => {
    if (typeof item === "string") return item.trim();
    if (item && typeof item === "object") {
      return String(item.path || item.uri || item.folderUri || "").trim();
    }
    return "";
  }).filter(Boolean);
}
async function main() {
  let eventName = "PreInvocation";
  try {
    const raw = fs4.readFileSync(0, "utf8");
    const payload = raw.trim() ? JSON.parse(raw) : {};
    eventName = payload.hookEventName || eventName;
    const isStop = eventName === "Stop";
    const now = Date.now();
    const dataDir = resolveDataDir();
    fs4.mkdirSync(dataDir, { recursive: true });
    const prev = loadActiveContext(dataDir);
    const workspacePaths = extractWorkspacePaths(payload);
    const cwd = typeof payload.cwd === "string" && payload.cwd.trim() ? payload.cwd.trim() : process.cwd();
    const envProjectId = typeof payload.projectId === "string" && payload.projectId.trim() || typeof process.env.ANTIGRAVITY_PROJECT_ID === "string" && process.env.ANTIGRAVITY_PROJECT_ID.trim() || null;
    let projectId = envProjectId;
    if (!projectId) {
      const catalog = loadProjectCatalog();
      for (const wp of [...workspacePaths, cwd]) {
        const matched = matchPathToProjectId(wp, catalog);
        if (matched) {
          projectId = matched;
          break;
        }
      }
    }
    const primaryWorkspace = workspacePaths[0] || cwd || null;
    const convId = payload.conversationId ?? null;
    const sameConv = Boolean(convId && prev?.conversationId === convId);
    const modelName = typeof payload.modelName === "string" && payload.modelName.trim() || (sameConv && typeof prev?.modelName === "string" ? prev.modelName : null) || null;
    const record = {
      ts_ms: now,
      event: isStop ? "stop" : "pre_invocation",
      conversationId: convId,
      invocationNum: payload.invocationNum ?? null,
      initialNumSteps: payload.initialNumSteps ?? null,
      executionNum: payload.executionNum ?? null,
      terminationReason: payload.terminationReason ?? null,
      modelName,
      projectId,
      workspacePath: primaryWorkspace
    };
    fs4.appendFileSync(path4.join(dataDir, "timings.jsonl"), JSON.stringify(record) + "\n", "utf8");
    let runState = "running";
    let turnStartedAtMs = now;
    let lastTurnDurationSec = sameConv && typeof prev?.lastTurnDurationSec === "number" ? prev.lastTurnDurationSec : null;
    let lastStopReason = sameConv && typeof prev?.lastStopReason === "string" ? prev.lastStopReason : null;
    if (isStop) {
      runState = "idle";
      if (sameConv && typeof prev?.turnStartedAtMs === "number") {
        lastTurnDurationSec = Math.max(0, Math.round((now - prev.turnStartedAtMs) / 1e3 * 10) / 10);
      }
      turnStartedAtMs = null;
      lastStopReason = typeof payload.terminationReason === "string" && payload.terminationReason.trim() ? payload.terminationReason.trim() : null;
    } else if (sameConv && prev?.runState === "running" && typeof prev?.turnStartedAtMs === "number" && typeof prev?.ts_ms === "number" && now - prev.ts_ms < 10 * 60 * 1e3) {
      turnStartedAtMs = prev.turnStartedAtMs;
    }
    saveActiveContext(dataDir, {
      conversationId: convId,
      projectId,
      workspacePaths,
      cwd,
      ts_ms: now,
      runState,
      turnStartedAtMs,
      lastTurnDurationSec,
      lastStopReason,
      modelName
    });
    if (convId && projectId) {
      upsertConvProject(dataDir, convId, {
        projectId,
        workspacePath: primaryWorkspace,
        source: "hook",
        updatedAtMs: now
      });
    }
    await syncConvProjectsFromLS(dataDir, { throttleMs: 3e4, timeoutMs: 600 });
    if (isStop) {
      const settings = loadSettings(dataDir);
      if (settings.sounds.enabled && settings.sounds.volume > 0) {
        const cooldownFile = path4.join(dataDir, "last_sound.txt");
        let lastTs = 0;
        try {
          lastTs = Number(fs4.readFileSync(cooldownFile, "utf8").trim()) || 0;
        } catch {
          lastTs = 0;
        }
        if (now - lastTs > 1500) {
          const reason = String(payload.terminationReason || "");
          let kind = null;
          if ((reason === "ERROR" || reason === "MAX_TOKEN_BUDGET_EXCEEDED") && settings.sounds.onError) {
            kind = "error_alert";
          } else if (reason === "NO_TOOL_CALL" && settings.sounds.onTurnComplete) {
            kind = "turn_complete";
          }
          if (kind) {
            fs4.writeFileSync(cooldownFile, String(now), "utf8");
            playSystemSound(kind, { dataDir, volume: settings.sounds.volume });
          }
        }
      }
    }
  } catch {
  }
  if (eventName === "Stop") {
    process.stdout.write('{"decision":"allow"}\n');
  } else {
    process.stdout.write("{}\n");
  }
}
void main();
