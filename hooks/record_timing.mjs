import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let eventName = 'PreInvocation';

try {
  const raw = fs.readFileSync(0, 'utf8');
  const payload = raw.trim() ? JSON.parse(raw) : {};
  eventName = payload.hookEventName || eventName;

  const isStop = eventName === 'Stop';
  const dataDir =
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'usage-monitor');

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
} catch {
  // Never fail or block the agent loop on telemetry errors.
}

if (eventName === 'Stop') {
  process.stdout.write('{"decision":"allow"}\n');
} else {
  process.stdout.write('{}\n');
}
