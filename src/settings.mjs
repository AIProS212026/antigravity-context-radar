import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_API_RATES = [
  { pattern: 'gemini-4-neon', inputPer1M: 2.5, cacheReadPer1M: 0.25, outputPer1M: 15.0 },
  { pattern: 'gemini-4-hydrogen', inputPer1M: 1.25, cacheReadPer1M: 0.125, outputPer1M: 10.0 },
  { pattern: 'gemini-3.8-flash', inputPer1M: 0.3, cacheReadPer1M: 0.03, outputPer1M: 2.5 },
  { pattern: 'gemini-2.5-pro', inputPer1M: 1.25, cacheReadPer1M: 0.125, outputPer1M: 10.0 },
  { pattern: 'gemini-2.5-flash', inputPer1M: 0.3, cacheReadPer1M: 0.03, outputPer1M: 2.5 },
  { pattern: 'claude-opus', inputPer1M: 15.0, cacheReadPer1M: 1.5, outputPer1M: 75.0 },
  { pattern: 'claude-sonnet', inputPer1M: 3.0, cacheReadPer1M: 0.3, outputPer1M: 15.0 },
  { pattern: 'gpt-4o', inputPer1M: 2.5, cacheReadPer1M: 1.25, outputPer1M: 10.0 },
];

export const DEFAULT_SETTINGS = {
  theme: 'auto',
  projectScope: 'active',
  autoFollowProject: true,
  autoRefreshEnabled: false,
  autoRefreshSeconds: 5,
  defaultTimeframeDays: 7,
  compactMode: false,
  showSubagentsInConversations: false,
  contextWarningPct: 70,
  contextDangerPct: 85,
  floatingAlwaysOnTop: true,
  floatingMode: 'pill',
  floatingOpacity: 0.94,
  floatingScope: 'conversation',
  guardrails: {
    enabled: true,
    minTokensPerSec: 25,
    maxCacheResetsPerConv: 5,
    maxRequestsPerConv: 100,
  },
  apiEstimator: {
    enabled: false,
    currencySymbol: '$',
    rates: DEFAULT_API_RATES.map((r) => ({ ...r })),
  },
  sounds: {
    enabled: true,
    volume: 0.6,
    onTurnComplete: true,
    onError: true,
    onContextThreshold: true,
    onCacheReset: true,
    onSubagentComplete: true,
    onGuardrailAlert: true,
  },
};

const VALID_THEMES = new Set(['auto', 'light', 'dark']);
const VALID_PROJECT_SCOPES = new Set(['active', 'all']);
const VALID_REFRESH_SECS = new Set([3, 5, 10, 30]);
const VALID_TIMEFRAMES = new Set([1, 7, 30, 0]);
const VALID_FLOATING_MODES = new Set(['pill', 'card']);
const VALID_FLOATING_SCOPES = new Set(['conversation', 'project', 'global']);

export function resolveDataDir(dataDir = null) {
  return (
    dataDir ||
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'context-radar')
  );
}

function clamp(n, min, max, fallback) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function round4Rate(n) {
  return Math.round(n * 10000) / 10000;
}

export function normalizeApiRates(rawRates) {
  if (!Array.isArray(rawRates)) {
    return DEFAULT_API_RATES.map((r) => ({ ...r }));
  }
  const out = [];
  const seen = new Set();
  for (const entry of rawRates) {
    if (out.length >= 40) break;
    if (!entry || typeof entry !== 'object') continue;
    const rawPat = typeof entry.pattern === 'string' ? entry.pattern.trim() : '';
    if (!rawPat) continue;
    const pattern = rawPat.slice(0, 80);
    const key = pattern.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      pattern,
      inputPer1M: round4Rate(clamp(entry.inputPer1M, 0, 1000, 0)),
      cacheReadPer1M: round4Rate(clamp(entry.cacheReadPer1M, 0, 1000, 0)),
      outputPer1M: round4Rate(clamp(entry.outputPer1M, 0, 1000, 0)),
    });
  }
  return out;
}

export function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawSounds = src.sounds && typeof src.sounds === 'object' ? src.sounds : {};
  const rawGuard = src.guardrails && typeof src.guardrails === 'object' ? src.guardrails : {};
  const rawEst = src.apiEstimator && typeof src.apiEstimator === 'object' ? src.apiEstimator : {};

  const theme = VALID_THEMES.has(src.theme) ? src.theme : DEFAULT_SETTINGS.theme;
  const projectScope = VALID_PROJECT_SCOPES.has(src.projectScope)
    ? src.projectScope
    : DEFAULT_SETTINGS.projectScope;
  const autoFollowProject =
    typeof src.autoFollowProject === 'boolean'
      ? src.autoFollowProject
      : DEFAULT_SETTINGS.autoFollowProject;
  const autoRefreshSeconds = VALID_REFRESH_SECS.has(Number(src.autoRefreshSeconds))
    ? Number(src.autoRefreshSeconds)
    : DEFAULT_SETTINGS.autoRefreshSeconds;
  const defaultTimeframeDays = VALID_TIMEFRAMES.has(Number(src.defaultTimeframeDays))
    ? Number(src.defaultTimeframeDays)
    : DEFAULT_SETTINGS.defaultTimeframeDays;

  const contextWarningPct = Math.round(
    clamp(src.contextWarningPct, 10, 95, DEFAULT_SETTINGS.contextWarningPct),
  );
  const minDanger = Math.min(100, contextWarningPct + 5);
  const contextDangerPct = Math.round(
    clamp(src.contextDangerPct, minDanger, 100, Math.max(minDanger, DEFAULT_SETTINGS.contextDangerPct)),
  );

  const floatingMode = VALID_FLOATING_MODES.has(src.floatingMode)
    ? src.floatingMode
    : DEFAULT_SETTINGS.floatingMode;
  const floatingScope = VALID_FLOATING_SCOPES.has(src.floatingScope)
    ? src.floatingScope
    : DEFAULT_SETTINGS.floatingScope;
  const floatingOpacity =
    Math.round(clamp(src.floatingOpacity, 0.35, 1.0, DEFAULT_SETTINGS.floatingOpacity) * 100) / 100;

  const vol = clamp(rawSounds.volume, 0, 1, DEFAULT_SETTINGS.sounds.volume);
  const rawCurr = typeof rawEst.currencySymbol === 'string' ? rawEst.currencySymbol.trim() : '';
  const currencySymbol = rawCurr ? rawCurr.slice(0, 4) : DEFAULT_SETTINGS.apiEstimator.currencySymbol;

  return {
    theme,
    projectScope,
    autoFollowProject,
    autoRefreshEnabled:
      typeof src.autoRefreshEnabled === 'boolean'
        ? src.autoRefreshEnabled
        : DEFAULT_SETTINGS.autoRefreshEnabled,
    autoRefreshSeconds,
    defaultTimeframeDays,
    compactMode:
      typeof src.compactMode === 'boolean' ? src.compactMode : DEFAULT_SETTINGS.compactMode,
    showSubagentsInConversations:
      typeof src.showSubagentsInConversations === 'boolean'
        ? src.showSubagentsInConversations
        : DEFAULT_SETTINGS.showSubagentsInConversations,
    contextWarningPct,
    contextDangerPct,
    floatingAlwaysOnTop:
      typeof src.floatingAlwaysOnTop === 'boolean'
        ? src.floatingAlwaysOnTop
        : DEFAULT_SETTINGS.floatingAlwaysOnTop,
    floatingMode,
    floatingOpacity,
    floatingScope,
    guardrails: {
      enabled:
        typeof rawGuard.enabled === 'boolean'
          ? rawGuard.enabled
          : DEFAULT_SETTINGS.guardrails.enabled,
      minTokensPerSec: Math.round(
        clamp(rawGuard.minTokensPerSec, 0, 500, DEFAULT_SETTINGS.guardrails.minTokensPerSec),
      ),
      maxCacheResetsPerConv: Math.round(
        clamp(
          rawGuard.maxCacheResetsPerConv,
          0,
          200,
          DEFAULT_SETTINGS.guardrails.maxCacheResetsPerConv,
        ),
      ),
      maxRequestsPerConv: Math.round(
        clamp(rawGuard.maxRequestsPerConv, 0, 5000, DEFAULT_SETTINGS.guardrails.maxRequestsPerConv),
      ),
    },
    apiEstimator: {
      enabled:
        typeof rawEst.enabled === 'boolean'
          ? rawEst.enabled
          : DEFAULT_SETTINGS.apiEstimator.enabled,
      currencySymbol,
      rates: normalizeApiRates(rawEst.rates),
    },
    sounds: {
      enabled:
        typeof rawSounds.enabled === 'boolean'
          ? rawSounds.enabled
          : DEFAULT_SETTINGS.sounds.enabled,
      volume: Math.round(vol * 100) / 100,
      onTurnComplete:
        typeof rawSounds.onTurnComplete === 'boolean'
          ? rawSounds.onTurnComplete
          : DEFAULT_SETTINGS.sounds.onTurnComplete,
      onError:
        typeof rawSounds.onError === 'boolean'
          ? rawSounds.onError
          : DEFAULT_SETTINGS.sounds.onError,
      onContextThreshold:
        typeof rawSounds.onContextThreshold === 'boolean'
          ? rawSounds.onContextThreshold
          : DEFAULT_SETTINGS.sounds.onContextThreshold,
      onCacheReset:
        typeof rawSounds.onCacheReset === 'boolean'
          ? rawSounds.onCacheReset
          : DEFAULT_SETTINGS.sounds.onCacheReset,
      onSubagentComplete:
        typeof rawSounds.onSubagentComplete === 'boolean'
          ? rawSounds.onSubagentComplete
          : DEFAULT_SETTINGS.sounds.onSubagentComplete,
      onGuardrailAlert:
        typeof rawSounds.onGuardrailAlert === 'boolean'
          ? rawSounds.onGuardrailAlert
          : DEFAULT_SETTINGS.sounds.onGuardrailAlert,
    },
  };
}

export function loadSettings(dataDir = null) {
  const dir = resolveDataDir(dataDir);
  const file = path.join(dir, 'settings.json');
  if (!fs.existsSync(file)) {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return normalizeSettings(raw);
  } catch {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
}

export function saveSettings(dataDir = null, patch = {}) {
  const dir = resolveDataDir(dataDir);
  fs.mkdirSync(dir, { recursive: true });
  const current = loadSettings(dir);
  const p = patch && typeof patch === 'object' ? patch : {};
  const merged = normalizeSettings({
    ...current,
    ...p,
    guardrails: {
      ...current.guardrails,
      ...(p.guardrails && typeof p.guardrails === 'object' ? p.guardrails : {}),
    },
    apiEstimator: {
      ...current.apiEstimator,
      ...(p.apiEstimator && typeof p.apiEstimator === 'object' ? p.apiEstimator : {}),
    },
    sounds: {
      ...current.sounds,
      ...(p.sounds && typeof p.sounds === 'object' ? p.sounds : {}),
    },
  });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(merged, null, 2) + '\n', 'utf8');
  return merged;
}
