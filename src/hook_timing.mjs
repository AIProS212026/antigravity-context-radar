import fs from 'node:fs';
import path from 'node:path';
import { loadSettings, resolveDataDir } from './settings.mjs';
import { playSystemSound } from './sound_wav.mjs';

let eventName = 'PreInvocation';

try {
  const raw = fs.readFileSync(0, 'utf8');
  const payload = raw.trim() ? JSON.parse(raw) : {};
  eventName = payload.hookEventName || eventName;

  const isStop = eventName === 'Stop';
  const dataDir = resolveDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  const record = {
    ts_ms: Date.now(),
    event: isStop ? 'stop' : 'pre_invocation',
    conversationId: payload.conversationId ?? null,
    invocationNum: payload.invocationNum ?? null,
    initialNumSteps: payload.initialNumSteps ?? null,
    executionNum: payload.executionNum ?? null,
    terminationReason: payload.terminationReason ?? null,
    modelName: payload.modelName ?? null,
  };

  fs.appendFileSync(path.join(dataDir, 'timings.jsonl'), JSON.stringify(record) + '\n', 'utf8');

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
      const now = Date.now();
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
