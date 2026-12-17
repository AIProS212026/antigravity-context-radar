import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildExportArtifact,
  collectUsageData,
  evaluateConversationGuardrails,
  evaluateGuardrails,
  formatCsvReport,
  formatMarkdownReport,
  matchModelRate,
} from '../src/metrics.mjs';
import { DEFAULT_API_RATES, saveSettings } from '../src/settings.mjs';

function makeIsolatedEnv() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-metrics-test-'));
  const brainDir = path.join(tmpRoot, 'brain');
  const annDir = path.join(tmpRoot, 'annotations');
  const projDir = path.join(tmpRoot, 'projects');
  const dataDir = path.join(tmpRoot, 'data');
  const wsA = path.join(tmpRoot, 'ws-alpha');
  const wsB = path.join(tmpRoot, 'ws-beta');
  for (const d of [brainDir, annDir, projDir, dataDir, wsA, wsB]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(
    path.join(projDir, 'alpha.json'),
    JSON.stringify({ id: 'proj-alpha', name: 'Alpha, Inc', projectResources: { resources: [{ path: wsA }] } }),
  );
  fs.writeFileSync(
    path.join(projDir, 'beta.json'),
    JSON.stringify({ id: 'proj-beta', name: 'Beta App', projectResources: { resources: [{ path: wsB }] } }),
  );
  return { tmpRoot, brainDir, annDir, projDir, dataDir, wsA, wsB };
}

test('matchModelRate respects longest-pattern priority and returns null on unknown', () => {
  const rates = [
    { pattern: 'gemini-4-neon', inputPer1M: 2.5, cacheReadPer1M: 0.25, outputPer1M: 15 },
    { pattern: 'gemini-4-neon-xhigh', inputPer1M: 5.0, cacheReadPer1M: 0.5, outputPer1M: 20 },
  ];
  assert.equal(matchModelRate('unknown', rates), null);
  assert.equal(matchModelRate('', rates), null);
  assert.equal(matchModelRate('gemini-4-neon-xhigh', rates)?.pattern, 'gemini-4-neon-xhigh');
  assert.equal(matchModelRate('gemini-4-neon-high', rates)?.pattern, 'gemini-4-neon');
});

test('collectUsageData computes cache savings, reset causes, model tiers, tools, projects, trends, guardrails & exports', () => {
  const env = makeIsolatedEnv();
  const prevBrain = process.env.ANTIGRAVITY_BRAIN_DIR;
  const prevProj = process.env.ANTIGRAVITY_PROJECTS_DIR;
  const prevData = process.env.PLUGIN_DATA;
  process.env.ANTIGRAVITY_BRAIN_DIR = env.brainDir;
  process.env.ANTIGRAVITY_PROJECTS_DIR = env.projDir;
  process.env.PLUGIN_DATA = env.dataDir;

  try {
    saveSettings(env.dataDir, {
      apiEstimator: { enabled: false, currencySymbol: '$', rates: DEFAULT_API_RATES },
      guardrails: { enabled: true, minTokensPerSec: 30, maxCacheResetsPerConv: 2, maxRequestsPerConv: 8 },
    });

    const convA = 'aaaaaaaa-1111-2222-3333-444444444444';
    const subA = 'bbbbbbbb-1111-2222-3333-444444444444';
    const convB = 'cccccccc-1111-2222-3333-444444444444';

    const tAnchor = Date.now() - 2 * 3600 * 1000;
    const iso = (sec) => new Date(tAnchor + sec * 1000).toISOString();

    const writeConv = (id, title, steps) => {
      const logDir = path.join(env.brainDir, id, '.system_generated', 'logs');
      fs.mkdirSync(logDir, { recursive: true });
      const escapedTitle = title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      fs.writeFileSync(path.join(env.annDir, `${id}.pbtxt`), `title: "${escapedTitle}"\n`);
      fs.writeFileSync(path.join(logDir, 'transcript.jsonl'), steps.map((s) => JSON.stringify(s)).join('\n') + '\n');
    };

    writeConv(convA, 'Alpha, "Core" Build', [
      { type: 'SYSTEM_MESSAGE', created_at: iso(0), content: `Command Working Directory: ${env.wsA}\n` },
      { type: 'USER_INPUT', created_at: iso(0), content: 'Quick flash question' },
      { type: 'PLANNER_RESPONSE', created_at: iso(1), step_index: 2, model: 'gemini-3.8-flash-medium', input_tokens: 10000, cache_read_tokens: 0, output_tokens: 100, tool_calls: [] },
      { type: 'GENERIC', created_at: iso(3), content: 'done' },
      { type: 'USER_INPUT', created_at: iso(20), content: 'Now plan and execute' },
      { type: 'PLANNER_RESPONSE', created_at: iso(25), step_index: 5, model: 'gemini-4-neon-xhigh', input_tokens: 12000, cache_read_tokens: 10000, output_tokens: 120, tool_calls: [] },
      {
        type: 'GENERIC',
        created_at: iso(28),
        content: `Created At: ${iso(26)}\nCompleted At: ${iso(28)}\n`,
      },
      {
        type: 'PLANNER_RESPONSE',
        created_at: iso(30),
        step_index: 7,
        model: 'gemini-4-neon-xhigh',
        input_tokens: 1000,
        cache_read_tokens: 21500,
        output_tokens: 200,
        tool_calls: [{ name: 'exit_plan_mode', args: {} }],
      },
      {
        type: 'GENERIC',
        created_at: iso(32),
        content: `Created At: ${iso(31)}\nCompleted At: ${iso(32)}\n`,
      },
      // model_switch reset
      {
        type: 'PLANNER_RESPONSE',
        created_at: iso(40),
        step_index: 9,
        model: 'gemini-4-hydrogen-xhigh',
        input_tokens: 25000,
        cache_read_tokens: 0,
        output_tokens: 180,
        tool_calls: [
          { name: 'read_file', args: { Path: '/tmp/foo.js' } },
          { name: 'invoke_subagent', args: { Role: 'Worker', TypeName: 'research' } },
        ],
      },
      {
        type: 'GENERIC',
        created_at: iso(41),
        content: `Created At: ${iso(40)}\nCompleted At: ${iso(41)}\nShowing lines 1-5 of 5\n1: const err = "error in source";`,
      },
      {
        type: 'GENERIC',
        created_at: iso(44),
        content: `Created At: ${iso(40)}\nCompleted At: ${iso(44)}\nCreated the following subagent: {"conversationId": "${subA}"}`,
      },
      // Re-warm
      { type: 'PLANNER_RESPONSE', created_at: iso(45), step_index: 12, model: 'gemini-4-hydrogen-xhigh', input_tokens: 1000, cache_read_tokens: 24500, output_tokens: 80, tool_calls: [] },
      // prefix_change (gap 40s) + exact overhead 25500
      { type: 'PLANNER_RESPONSE', created_at: iso(85), step_index: 13, model: 'gemini-4-hydrogen-xhigh', input_tokens: 27500, cache_read_tokens: 0, output_tokens: 90, tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }] },
      { type: 'GENERIC', created_at: iso(88), content: `Created At: ${iso(86)}\nCompleted At: ${iso(88)}\nCommand exited with code 1\n` },
      { type: 'PLANNER_RESPONSE', created_at: iso(90), step_index: 15, model: 'gemini-4-hydrogen-xhigh', input_tokens: 500, cache_read_tokens: 27100, output_tokens: 60, tool_calls: [] },
      // idle_ttl_5m (gap 360s)
      { type: 'PLANNER_RESPONSE', created_at: iso(450), step_index: 16, model: 'gemini-4-hydrogen-xhigh', input_tokens: 28000, cache_read_tokens: 0, output_tokens: 60, tool_calls: [] },
      { type: 'PLANNER_RESPONSE', created_at: iso(460), step_index: 17, model: 'gemini-4-hydrogen-xhigh', input_tokens: 500, cache_read_tokens: 27600, output_tokens: 60, tool_calls: [] },
      // idle_ttl_15m (gap 1200s) + enter_plan_mode
      { type: 'PLANNER_RESPONSE', created_at: iso(1660), step_index: 18, model: 'gemini-4-hydrogen-xhigh', input_tokens: 29000, cache_read_tokens: 0, output_tokens: 75, tool_calls: [{ name: 'enter_plan_mode', args: {} }] },
      { type: 'SYSTEM_MESSAGE', created_at: iso(1665), content: 'Hidden [plan review]' },
      { type: 'PLANNER_RESPONSE', created_at: iso(1670), step_index: 20, model: 'gemini-4-neon-xhigh', input_tokens: 15000, cache_read_tokens: 0, output_tokens: 100, tool_calls: [{ name: 'exit_plan_mode', args: {} }] },
      { type: 'PLANNER_RESPONSE', created_at: iso(1675), step_index: 21, model: 'gemini-4-hydrogen-xhigh', input_tokens: 500, cache_read_tokens: 14800, output_tokens: 50, tool_calls: [] },
      { type: 'CHECKPOINT', created_at: iso(1680), input_tokens: 500, cache_read_tokens: 0, output_tokens: 100 },
      { type: 'PLANNER_RESPONSE', created_at: iso(1685), step_index: 23, model: 'gemini-4-hydrogen-xhigh', input_tokens: 8000, cache_read_tokens: 0, output_tokens: 60, tool_calls: [] },
    ]);

    // Subagent without annotation (parent-child attribution)
    const subDir = path.join(env.brainDir, subA, '.system_generated', 'logs');
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(
      path.join(subDir, 'transcript.jsonl'),
      [
        { type: 'SYSTEM_MESSAGE', created_at: iso(41), content: 'Subagent instructions' },
        { type: 'PLANNER_RESPONSE', created_at: iso(42), step_index: 1, model: 'gemini-3.8-flash-medium', input_tokens: 2000, cache_read_tokens: 0, output_tokens: 100, tool_calls: [] },
        { type: 'GENERIC', created_at: iso(44), content: 'Finished' },
      ]
        .map((s) => JSON.stringify(s))
        .join('\n') + '\n',
    );

    writeConv(convB, 'Beta Older Day', [
      { type: 'SYSTEM_MESSAGE', created_at: new Date(Date.now() - 3 * 86400 * 1000).toISOString(), content: `Command Working Directory: ${env.wsB}\n` },
      { type: 'USER_INPUT', created_at: new Date(Date.now() - 3 * 86400 * 1000).toISOString(), content: 'Check beta' },
      { type: 'PLANNER_RESPONSE', created_at: new Date(Date.now() - 3 * 86400 * 1000 + 2000).toISOString(), step_index: 2, model: 'gemini-4-hydrogen-high', input_tokens: 5000, cache_read_tokens: 0, output_tokens: 80, tool_calls: [] },
      { type: 'GENERIC', created_at: new Date(Date.now() - 3 * 86400 * 1000 + 4000).toISOString(), content: 'done' },
    ]);

    const data = collectUsageData({ days: 30, projectId: 'all', conversationId: convA, dataDir: env.dataDir });

    // Cache savings disabled
    assert.equal(data.summary.cacheSavings.estimatorEnabled, false);
    assert.equal(data.summary.cacheSavings.estimatedValueSaved, null);
    assert.ok(data.summary.cacheSavings.tokensSaved > 0);

    // Cache diagnostics & overhead math
    const reasons = Object.fromEntries(data.cacheDiagnostics.byReason.map((r) => [r.reason, r]));
    assert.ok(reasons.model_switch);
    assert.ok(reasons.prefix_change);
    assert.ok(reasons.idle_ttl_5m);
    assert.ok(reasons.idle_ttl_15m);
    assert.ok(reasons.compaction);
    assert.equal(reasons.prefix_change.overheadTokens, 25500);
    assert.equal(reasons.idle_ttl_5m.avgIdleGapSec, 360);
    assert.equal(reasons.idle_ttl_15m.avgIdleGapSec, 1200);

    // Model tiers
    const tiers = Object.fromEntries(data.modelTiers.tiers.map((t) => [t.tier, t]));
    assert.equal(data.modelTiers.hasPlanExecute, true);
    assert.equal(tiers.standard.models[0].model, 'gemini-3.8-flash-medium');
    assert.equal(tiers.plan.requests, 3);
    assert.equal(data.modelTiers.planToExecSwitches, 2);
    assert.equal(data.modelTiers.execToPlanSwitches, 1);

    // Tools safe error detection (read_file with "error" string not flagged; run_command exit 1 IS flagged)
    const toolsByName = Object.fromEntries(data.tools.byTool.map((t) => [t.name, t]));
    assert.equal(toolsByName.read_file.errors, 0);
    assert.equal(toolsByName.run_command.errors, 1);
    assert.ok(data.tools.timeSplit.totalSec > 0);

    // Enriched projects comparison
    const projAlpha = data.projects.find((p) => p.id === 'proj-alpha');
    const projBeta = data.projects.find((p) => p.id === 'proj-beta');
    assert.ok(projAlpha && projBeta);
    assert.equal(projAlpha.mainConversations, 1);
    assert.equal(projAlpha.subagentRuns, 1);
    assert.ok(projAlpha.subagentRequestShare > 0);
    assert.ok(projAlpha.warmCacheHitRate > 0);

    // Daily trends
    assert.equal(data.dailyTrends.days7.length, 7);
    assert.equal(data.dailyTrends.days30.length, 30);
    assert.equal(data.dailyTrends.total30dRequests, data.summary.requests);

    // Guardrails triggered on convA (requests > 8, cacheResets > 2)
    assert.ok(data.guardrails.breachedCount >= 2);
    const rules = new Set(data.guardrails.alerts.map((a) => a.rule));
    assert.ok(rules.has('cache_resets'));
    assert.ok(rules.has('request_budget'));

    // Edge cases for guardrails
    const disabledG = evaluateGuardrails(data.selectedConversation, [], { enabled: false });
    assert.equal(disabledG.enabled, false);
    assert.equal(disabledG.breachedCount, 0);
    const zeroAlerts = evaluateConversationGuardrails(
      { id: 'x', title: 'X', speedSampleCount: 5, avgTokensPerSec: 12, cacheResets: 3, requests: 20 },
      { enabled: true, minTokensPerSec: 20, maxCacheResetsPerConv: 0, maxRequestsPerConv: 0 },
    );
    assert.equal(zeroAlerts.length, 1);
    assert.equal(zeroAlerts[0].rule, 'low_speed');

    // Exports & CSV quoting
    const md = formatMarkdownReport(data);
    assert.ok(md.includes('## Projects Comparison'));
    assert.ok(md.includes('**Guardrail Alerts**'));

    const csvGlobal = formatCsvReport(data, { scope: 'global' });
    assert.ok(csvGlobal.includes('"Alpha, ""Core"" Build"'));
    assert.ok(csvGlobal.includes('"Alpha, Inc"'));

    const csvConv = formatCsvReport(data, { scope: 'conversation' });
    assert.ok(csvConv.startsWith('req_index,turn_index,'));

    const jsonArt = buildExportArtifact(data, { format: 'json', scope: 'global' });
    assert.equal(jsonArt.ext, 'json');
    assert.ok(JSON.parse(jsonArt.content).summary.requests === data.summary.requests);

    const mdArt = buildExportArtifact(data, { format: 'md', scope: 'global' });
    assert.equal(mdArt.ext, 'md');
    assert.ok(mdArt.filename.endsWith('.md'));

    // Enabled API estimator check
    saveSettings(env.dataDir, { apiEstimator: { enabled: true } });
    const dataEst = collectUsageData({ days: 30, projectId: 'all', conversationId: convA, dataDir: env.dataDir });
    assert.equal(dataEst.summary.cacheSavings.estimatorEnabled, true);
    assert.ok(dataEst.summary.cacheSavings.estimatedValueSaved > 0);
  } finally {
    process.env.ANTIGRAVITY_BRAIN_DIR = prevBrain;
    process.env.ANTIGRAVITY_PROJECTS_DIR = prevProj;
    process.env.PLUGIN_DATA = prevData;
    fs.rmSync(env.tmpRoot, { recursive: true, force: true });
  }
});
