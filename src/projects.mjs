import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const inMemoryLastSyncByDir = new Map();

/**
 * Normalize a file:// URI or filesystem path into a consistent lowercase (on Windows)
 * forward-slash path without trailing slashes for prefix/exact comparisons.
 */
export function normalizeFsPath(input) {
  if (!input || typeof input !== 'string') return '';
  let raw = input.trim();
  if (!raw) return '';

  if (/^file:\/\//i.test(raw)) {
    try {
      raw = fileURLToPath(raw);
    } catch {
      raw = raw.replace(/^file:\/\//i, '');
      try {
        raw = decodeURIComponent(raw);
      } catch {
        // Keep raw if malformed percent-encoding.
      }
      if (/^\/[a-zA-Z]:/.test(raw)) {
        raw = raw.slice(1);
      }
    }
  } else {
    try {
      raw = path.resolve(raw);
    } catch {
      // Keep original string if resolve fails.
    }
  }

  let normalized = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  if (process.platform === 'win32' || /^[a-zA-Z]:\//.test(normalized)) {
    normalized = normalized.toLowerCase();
  }
  return normalized;
}

export function getProjectsDir() {
  return (
    process.env.ANTIGRAVITY_PROJECTS_DIR ||
    path.join(os.homedir(), '.gemini', 'config', 'projects')
  );
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const text = fs.readFileSync(filePath, 'utf8');
    if (!text.trim()) return fallback;
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const content = JSON.stringify(obj, null, 2) + '\n';
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore temp cleanup errors.
    }
    fs.writeFileSync(filePath, content, 'utf8');
  }
}

/**
 * Load Antigravity project definitions from ~/.gemini/config/projects/*.json.
 */
export function loadProjectCatalog() {
  const dir = getProjectsDir();
  const byId = new Map();
  const list = [];

  if (fs.existsSync(dir)) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      entries = [];
    }

    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
      const filePath = path.join(dir, ent.name);
      const obj = readJsonSafe(filePath, null);
      if (!obj || typeof obj !== 'object') continue;
      const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : null;
      if (!id) continue;

      const name =
        typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : id;
      const rawResources = Array.isArray(obj.projectResources?.resources)
        ? obj.projectResources.resources
        : [];
      const folderPaths = rawResources
        .map((r) => normalizeFsPath(r?.folderUri || r?.uri || r?.path || ''))
        .filter(Boolean);
      const isSidecar = Boolean(obj.sidecar);

      const def = {
        id,
        name,
        folderPaths,
        folderPath: folderPaths[0] || null,
        isSidecar,
      };
      byId.set(id, def);
      list.push(def);
    }
  }

  if (!byId.has('outside-of-project')) {
    const fallbackDef = {
      id: 'outside-of-project',
      name: 'Outside of Project',
      folderPaths: [],
      folderPath: null,
      isSidecar: false,
    };
    byId.set(fallbackDef.id, fallbackDef);
    list.push(fallbackDef);
  }

  return { byId, list };
}

/**
 * Match a workspace/cwd path to the most specific project in the catalog.
 */
export function matchPathToProjectId(candidatePath, catalog) {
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

export function loadActiveContext(dataDir) {
  if (!dataDir) return null;
  const ctx = readJsonSafe(path.join(dataDir, 'active_context.json'), null);
  return ctx && typeof ctx === 'object' ? ctx : null;
}

export function saveActiveContext(dataDir, ctx) {
  if (!dataDir || !ctx || typeof ctx !== 'object') return;
  try {
    writeJsonAtomic(path.join(dataDir, 'active_context.json'), ctx);
  } catch {
    // Non-fatal cache write failure.
  }
}

export function loadConvProjectsCache(dataDir) {
  if (!dataDir) return { lastSyncMs: 0, byConv: {} };
  const raw = readJsonSafe(path.join(dataDir, 'conv_projects.json'), null);
  if (!raw || typeof raw !== 'object') {
    return { lastSyncMs: 0, byConv: {} };
  }
  return {
    lastSyncMs: typeof raw.lastSyncMs === 'number' ? raw.lastSyncMs : 0,
    byConv: raw.byConv && typeof raw.byConv === 'object' ? raw.byConv : {},
  };
}

export function upsertConvProject(dataDir, convId, entry) {
  if (!dataDir || !convId || !entry || typeof entry !== 'object') return;
  try {
    const cache = loadConvProjectsCache(dataDir);
    const prev = cache.byConv[convId] || {};
    cache.byConv[convId] = {
      ...prev,
      ...entry,
    };
    writeJsonAtomic(path.join(dataDir, 'conv_projects.json'), cache);
  } catch {
    // Non-fatal cache write failure.
  }
}

/**
 * Opportunistically query ConversationService/ListConversations when
 * ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN are exposed in env.
 */
export async function syncConvProjectsFromLS(
  dataDir,
  { throttleMs = 45000, timeoutMs = 3500 } = {},
) {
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

  let baseUrl = /^https?:\/\//i.test(lsAddr) ? lsAddr.replace(/\/+$/, '') : `http://${lsAddr}`;
  // Avoid Node/Windows IPv6 ::1 lookup delays when the language server binds to 127.0.0.1.
  baseUrl = baseUrl.replace(/^http:\/\/localhost(?=:|$)/i, 'http://127.0.0.1');
  const endpoint = `${baseUrl}/product.v1.ConversationService/ListConversations`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: '{}',
      signal: controller.signal,
    });
    if (!resp.ok) return false;

    const json = await resp.json();
    const list = Array.isArray(json?.conversations)
      ? json.conversations
      : Array.isArray(json?.items)
        ? json.items
        : [];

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
        updateTimeMs: Number.isFinite(parsedUpdateMs)
          ? parsedUpdateMs
          : prev.updateTimeMs || null,
        source: 'ls',
        updatedAtMs: now,
      };
    }

    cache.lastSyncMs = now;
    inMemoryLastSyncByDir.set(dataDir, now);
    writeJsonAtomic(path.join(dataDir, 'conv_projects.json'), cache);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fallback: extract Active Workspaces / Command Working Directory lines from early transcript steps.
 */
export function extractWorkspacePathsFromSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) return [];
  const paths = [];
  const seen = new Set();
  const limit = Math.min(steps.length, 6);

  const addPath = (raw) => {
    const trimmed = String(raw || '').trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    paths.push(trimmed);
  };

  for (let i = 0; i < limit; i++) {
    const step = steps[i];
    if (step?.type !== 'SYSTEM_MESSAGE' && step?.type !== 'USER_INPUT') continue;
    const text = typeof step.content === 'string' ? step.content : '';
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
