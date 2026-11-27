// src/hook_timing.mjs
import fs3 from "node:fs";
import path3 from "node:path";

// src/settings.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var DEFAULT_SETTINGS = {
  theme: "auto",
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
  sounds: {
    enabled: true,
    volume: 0.6,
    onTurnComplete: true,
    onError: true,
    onContextThreshold: true,
    onCacheReset: true,
    onSubagentComplete: true
  }
};
var VALID_THEMES = /* @__PURE__ */ new Set(["auto", "light", "dark"]);
var VALID_REFRESH_SECS = /* @__PURE__ */ new Set([3, 5, 10, 30]);
var VALID_TIMEFRAMES = /* @__PURE__ */ new Set([1, 7, 30, 0]);
var VALID_FLOATING_MODES = /* @__PURE__ */ new Set(["pill", "card"]);
var VALID_FLOATING_SCOPES = /* @__PURE__ */ new Set(["conversation", "global"]);
function resolveDataDir(dataDir = null) {
  return dataDir || process.env.PLUGIN_DATA || path.join(os.homedir(), ".gemini", "antigravity", "plugin_data", "usage-monitor");
}
function clamp(n, min, max, fallback) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}
function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawSounds = src.sounds && typeof src.sounds === "object" ? src.sounds : {};
  const theme = VALID_THEMES.has(src.theme) ? src.theme : DEFAULT_SETTINGS.theme;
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
  const floatingOpacity = Math.round(clamp(src.floatingOpacity, 0.55, 1, DEFAULT_SETTINGS.floatingOpacity) * 100) / 100;
  const vol = clamp(rawSounds.volume, 0, 1, DEFAULT_SETTINGS.sounds.volume);
  return {
    theme,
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
    sounds: {
      enabled: typeof rawSounds.enabled === "boolean" ? rawSounds.enabled : DEFAULT_SETTINGS.sounds.enabled,
      volume: Math.round(vol * 100) / 100,
      onTurnComplete: typeof rawSounds.onTurnComplete === "boolean" ? rawSounds.onTurnComplete : DEFAULT_SETTINGS.sounds.onTurnComplete,
      onError: typeof rawSounds.onError === "boolean" ? rawSounds.onError : DEFAULT_SETTINGS.sounds.onError,
      onContextThreshold: typeof rawSounds.onContextThreshold === "boolean" ? rawSounds.onContextThreshold : DEFAULT_SETTINGS.sounds.onContextThreshold,
      onCacheReset: typeof rawSounds.onCacheReset === "boolean" ? rawSounds.onCacheReset : DEFAULT_SETTINGS.sounds.onCacheReset,
      onSubagentComplete: typeof rawSounds.onSubagentComplete === "boolean" ? rawSounds.onSubagentComplete : DEFAULT_SETTINGS.sounds.onSubagentComplete
    }
  };
}
function loadSettings(dataDir = null) {
  const dir = resolveDataDir(dataDir);
  const file = path.join(dir, "settings.json");
  if (!fs.existsSync(file)) {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return normalizeSettings(raw);
  } catch {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
}

// src/sound_wav.mjs
import { spawn } from "node:child_process";
import fs2 from "node:fs";
import path2 from "node:path";
var SOUND_KINDS = [
  "turn_complete",
  "error_alert",
  "context_threshold",
  "cache_reset",
  "subagent_complete"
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
  const soundsDir = path2.join(dir, "sounds");
  fs2.mkdirSync(soundsDir, { recursive: true });
  const volPct = Math.round(Math.min(1, Math.max(0, Number(volume) || 0)) * 100);
  const filePath = path2.join(soundsDir, `${safeKind}_v${volPct}.wav`);
  if (!fs2.existsSync(filePath)) {
    const wav = synthesizeWavBuffer(safeKind, volPct / 100);
    fs2.writeFileSync(filePath, wav);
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
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psCmd],
        { detached: true, stdio: "ignore", windowsHide: true }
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
var eventName = "PreInvocation";
try {
  const raw = fs3.readFileSync(0, "utf8");
  const payload = raw.trim() ? JSON.parse(raw) : {};
  eventName = payload.hookEventName || eventName;
  const isStop = eventName === "Stop";
  const dataDir = resolveDataDir();
  fs3.mkdirSync(dataDir, { recursive: true });
  const record = {
    ts_ms: Date.now(),
    event: isStop ? "stop" : "pre_invocation",
    conversationId: payload.conversationId ?? null,
    invocationNum: payload.invocationNum ?? null,
    initialNumSteps: payload.initialNumSteps ?? null,
    executionNum: payload.executionNum ?? null,
    terminationReason: payload.terminationReason ?? null,
    modelName: payload.modelName ?? null
  };
  fs3.appendFileSync(path3.join(dataDir, "timings.jsonl"), JSON.stringify(record) + "\n", "utf8");
  if (isStop) {
    const settings = loadSettings(dataDir);
    if (settings.sounds.enabled && settings.sounds.volume > 0) {
      const cooldownFile = path3.join(dataDir, "last_sound.txt");
      let lastTs = 0;
      try {
        lastTs = Number(fs3.readFileSync(cooldownFile, "utf8").trim()) || 0;
      } catch {
        lastTs = 0;
      }
      const now = Date.now();
      if (now - lastTs > 1500) {
        const reason = String(payload.terminationReason || "");
        let kind = null;
        if ((reason === "ERROR" || reason === "MAX_TOKEN_BUDGET_EXCEEDED") && settings.sounds.onError) {
          kind = "error_alert";
        } else if (reason === "NO_TOOL_CALL" && settings.sounds.onTurnComplete) {
          kind = "turn_complete";
        }
        if (kind) {
          fs3.writeFileSync(cooldownFile, String(now), "utf8");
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
