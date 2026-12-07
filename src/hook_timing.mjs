import fs from 'node:fs';
import path from 'node:path';
import {
  loadActiveContext,
  loadProjectCatalog,
  matchPathToProjectId,
  saveActiveContext,
  syncConvProjectsFromLS,
  upsertConvProject,
} from './projects.mjs';
import { loadSettings, resolveDataDir } from './settings.mjs';
import { playSystemSound } from './sound_wav.mjs';

function extractWorkspacePaths(payload) {
  const raw = Array.isArray(payload.workspacePaths)
    ? payload.workspacePaths
    : Array.isArray(payload.workspaces)
      ? payload.workspaces
      : [];
  return raw
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        return String(item.path || item.uri || item.folderUri || '').trim();
      }
      return '';
    })
    .filter(Boolean);
}

async function main() {
  let eventName = 'PreInvocation';

  try {
    const raw = fs.readFileSync(0, 'utf8');
    const payload = raw.trim() ? JSON.parse(raw) : {};
    eventName = payload.hookEventName || eventName;

    const isStop = eventName === 'Stop';
    const now = Date.now();
    const dataDir = resolveDataDir();
    fs.mkdirSync(dataDir, { recursive: true });

    const prev = loadActiveContext(dataDir);
    const workspacePaths = extractWorkspacePaths(payload);
    const cwd =
      typeof payload.cwd === 'string' && payload.cwd.trim()
        ? payload.cwd.trim()
        : process.cwd();
    const envProjectId =
      (typeof payload.projectId === 'string' && payload.projectId.trim()) ||
      (typeof process.env.ANTIGRAVITY_PROJECT_ID === 'string' &&
        process.env.ANTIGRAVITY_PROJECT_ID.trim()) ||
      null;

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
    const modelName =
      (typeof payload.modelName === 'string' && payload.modelName.trim()) ||
      (sameConv && typeof prev?.modelName === 'string' ? prev.modelName : null) ||
      null;

    const record = {
      ts_ms: now,
      event: isStop ? 'stop' : 'pre_invocation',
      conversationId: convId,
      invocationNum: payload.invocationNum ?? null,
      initialNumSteps: payload.initialNumSteps ?? null,
      executionNum: payload.executionNum ?? null,
      terminationReason: payload.terminationReason ?? null,
      modelName,
      projectId,
      workspacePath: primaryWorkspace,
    };

    fs.appendFileSync(path.join(dataDir, 'timings.jsonl'), JSON.stringify(record) + '\n', 'utf8');

    let runState = 'running';
    let turnStartedAtMs = now;
    let lastTurnDurationSec =
      sameConv && typeof prev?.lastTurnDurationSec === 'number' ? prev.lastTurnDurationSec : null;
    let lastStopReason =
      sameConv && typeof prev?.lastStopReason === 'string' ? prev.lastStopReason : null;

    if (isStop) {
      runState = 'idle';
      if (sameConv && typeof prev?.turnStartedAtMs === 'number') {
        lastTurnDurationSec = Math.max(0, Math.round(((now - prev.turnStartedAtMs) / 1000) * 10) / 10);
      }
      turnStartedAtMs = null;
      lastStopReason =
        typeof payload.terminationReason === 'string' && payload.terminationReason.trim()
          ? payload.terminationReason.trim()
          : null;
    } else if (
      sameConv &&
      prev?.runState === 'running' &&
      typeof prev?.turnStartedAtMs === 'number' &&
      typeof prev?.ts_ms === 'number' &&
      now - prev.ts_ms < 10 * 60 * 1000
    ) {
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
      modelName,
    });

    if (convId && projectId) {
      upsertConvProject(dataDir, convId, {
        projectId,
        workspacePath: primaryWorkspace,
        source: 'hook',
        updatedAtMs: now,
      });
    }

    await syncConvProjectsFromLS(dataDir, { throttleMs: 30000, timeoutMs: 600 });

    if (isStop) {
      const settings = loadSettings(dataDir);
      if (settings.sounds.enabled && settings.sounds.volume > 0) {
        const cooldownFile = path.join(dataDir, 'last_sound.txt');
        let lastTs = 0;
        try {
          lastTs = Number(fs.readFileSync(cooldownFile, 'utf8').trim()) || 0;
        } catch {
          lastTs = 0;
        }
        if (now - lastTs > 1500) {
          const reason = String(payload.terminationReason || '');
          let kind = null;
          if (
            (reason === 'ERROR' || reason === 'MAX_TOKEN_BUDGET_EXCEEDED') &&
            settings.sounds.onError
          ) {
            kind = 'error_alert';
          } else if (reason === 'NO_TOOL_CALL' && settings.sounds.onTurnComplete) {
            kind = 'turn_complete';
          }
          if (kind) {
            fs.writeFileSync(cooldownFile, String(now), 'utf8');
            playSystemSound(kind, { dataDir, volume: settings.sounds.volume });
          }
        }
      }
    }
  } catch {
    // Never fail or block the agent loop on telemetry or audio errors.
  }

  if (eventName === 'Stop') {
    process.stdout.write('{"decision":"allow"}\n');
  } else {
    process.stdout.write('{}\n');
  }
}

void main();
