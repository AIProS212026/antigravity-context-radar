import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { ensureFloatingServer } from '../src/floating.mjs';
import { collectUsageData } from '../src/metrics.mjs';
import { saveSettings } from '../src/settings.mjs';
import { SOUND_KINDS, ensureSoundWav } from '../src/sound_wav.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeSandboxFixture() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-int-test-'));
  const brainDir = path.join(tmpRoot, 'brain');
  const annDir = path.join(tmpRoot, 'annotations');
  const projDir = path.join(tmpRoot, 'projects');
  const dataDir = path.join(tmpRoot, 'data');
  const ws = path.join(tmpRoot, 'ws');
  for (const d of [brainDir, annDir, projDir, dataDir, ws]) {
    fs.mkdirSync(d, { recursive: true });
  }

  const convId = 'dddddddd-1111-2222-3333-444444444444';
  fs.writeFileSync(
    path.join(projDir, 'demo.json'),
    JSON.stringify({ id: 'proj-demo', name: 'DemoProj', projectResources: { resources: [{ path: ws }] } }),
  );
  fs.writeFileSync(
    path.join(dataDir, 'active_context.json'),
    JSON.stringify({
      conversationId: convId,
      projectId: 'proj-demo',
      runState: 'idle',
      modelName: 'gemini-4-hydrogen-xhigh',
      ts_ms: Date.now() - 2000,
    }),
  );

  const t0 = Date.now() - 600 * 1000;
  const iso = (s) => new Date(t0 + s * 1000).toISOString();
  const logDir = path.join(brainDir, convId, '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(path.join(annDir, `${convId}.pbtxt`), 'title: "Integration Chat"\n');
  fs.writeFileSync(
    path.join(logDir, 'transcript.jsonl'),
    [
      { type: 'SYSTEM_MESSAGE', created_at: iso(0), content: `Command Working Directory: ${ws}\n` },
      { type: 'USER_INPUT', created_at: iso(0), content: 'Build feature' },
      { type: 'PLANNER_RESPONSE', created_at: iso(2), step_index: 2, model: 'gemini-4-neon-xhigh', input_tokens: 10000, cache_read_tokens: 0, output_tokens: 150, tool_calls: [{ name: 'exit_plan_mode', args: {} }] },
      { type: 'GENERIC', created_at: iso(3), content: `Created At: ${iso(2)}\nCompleted At: ${iso(3)}\n` },
      { type: 'PLANNER_RESPONSE', created_at: iso(10), step_index: 4, model: 'gemini-4-hydrogen-xhigh', input_tokens: 12000, cache_read_tokens: 0, output_tokens: 200, tool_calls: [] },
      { type: 'PLANNER_RESPONSE', created_at: iso(14), step_index: 5, model: 'gemini-4-hydrogen-xhigh', input_tokens: 500, cache_read_tokens: 11800, output_tokens: 100, tool_calls: [] },
    ]
      .map((x) => JSON.stringify(x))
      .join('\n') + '\n',
  );

  return { tmpRoot, brainDir, annDir, projDir, dataDir, convId };
}

test('sound_wav synthesizes valid RIFF/WAVE files for every SOUND_KIND', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-wav-test-'));
  try {
    for (const kind of SOUND_KINDS) {
      const file = ensureSoundWav(kind, { dataDir: tmpDir, volume: 0.5 });
      assert.ok(fs.existsSync(file), `Missing WAV for ${kind}`);
      const buf = fs.readFileSync(file);
      assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF');
      assert.equal(buf.subarray(8, 12).toString('ascii'), 'WAVE');
      assert.ok(buf.length > 44);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('floating HTTP server /api/hud, /api/usage, /api/settings, /api/export & strict-CSP VM render', async () => {
  const fx = makeSandboxFixture();
  const prevBrain = process.env.ANTIGRAVITY_BRAIN_DIR;
  const prevProj = process.env.ANTIGRAVITY_PROJECTS_DIR;
  const prevData = process.env.PLUGIN_DATA;
  process.env.ANTIGRAVITY_BRAIN_DIR = fx.brainDir;
  process.env.ANTIGRAVITY_PROJECTS_DIR = fx.projDir;
  process.env.PLUGIN_DATA = fx.dataDir;

  saveSettings(fx.dataDir, {
    guardrails: { enabled: true, minTokensPerSec: 25, maxCacheResetsPerConv: 0, maxRequestsPerConv: 2 },
    apiEstimator: { enabled: true },
  });

  const appHtml = fs.readFileSync(path.join(ROOT, 'dist', 'app.html'), 'utf8');
  const srv = await ensureFloatingServer({ dataDir: fx.dataDir, readAppHtml: () => appHtml });

  try {
    const unauth = await fetch(`${srv.apiBase}/api/hud`);
    assert.equal(unauth.status, 403);

    const hudRes = await fetch(`${srv.apiBase}/api/hud`, { headers: { 'x-cr-token': srv.token } });
    assert.equal(hudRes.status, 200);
    const hud = await hudRes.json();
    assert.equal(hud.activeTier, 'execution');
    assert.ok(hud.guardrailCount >= 1);

    const expRes = await fetch(`${srv.apiBase}/api/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cr-token': srv.token },
      body: JSON.stringify({ format: 'csv', scope: 'conversation', days: 7 }),
    });
    assert.equal(expRes.status, 200);
    const exp = await expRes.json();
    assert.equal(exp.ok, true);
    assert.ok(fs.existsSync(exp.filePath));
    assert.ok(exp.content.startsWith('req_index,turn_index,'));

    // Strict-CSP Node vm render across all 8 tabs
    const usagePayload = {
      ...collectUsageData({ days: 7, projectId: 'all', dataDir: fx.dataDir }),
      settings: hud.settings,
    };
    const scriptMatch = [...appHtml.matchAll(/<script>\s*([\s\S]*?)\s*<\/script>/g)];
    const bundledJs = scriptMatch[1][1];

    function makeEl(id = '') {
      const listeners = new Map();
      return {
        id,
        dataset: {},
        style: {},
        innerHTML: '',
        textContent: '',
        value: '',
        checked: false,
        classList: { add() {}, remove() {} },
        setAttribute() {},
        getAttribute() { return null; },
        focus() {},
        setSelectionRange() {},
        appendChild() {},
        remove() {},
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        click() {
          for (const fn of listeners.get('click') || []) fn({ target: this, stopPropagation() {} });
        },
        querySelectorAll() { return []; },
      };
    }

    let renderedHtml = '';
    const rootEl = {
      id: 'root',
      dataset: {},
      style: {},
      _tabs: new Map(),
      set innerHTML(val) {
        renderedHtml = String(val);
        this._tabs.clear();
        for (const m of renderedHtml.matchAll(/data-tab="([^"]+)"/g)) {
          const btn = makeEl();
          btn.dataset.tab = m[1];
          this._tabs.set(m[1], btn);
        }
      },
      get innerHTML() { return renderedHtml; },
      addEventListener() {},
      querySelectorAll(sel) {
        if (sel.includes('button[data-tab]')) return Array.from(this._tabs.values());
        return [];
      },
    };

    const sandbox = {
      window: null,
      document: {
        documentElement: { setAttribute() {}, style: {} },
        body: { appendChild() {} },
        hidden: false,
        getElementById: (id) => (id === 'root' ? rootEl : makeEl(id)),
        createElement: (tag) => makeEl(tag),
        addEventListener() {},
      },
      structuredClone,
      Date,
      Math,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Map,
      Set,
      RegExp,
      JSON,
      Promise,
      Error,
      URL,
      URLSearchParams,
      console,
      addEventListener() {},
      removeEventListener() {},
      fetch: async () => ({ ok: true, status: 200, json: async () => usagePayload }),
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      matchMedia: () => ({ matches: false }),
      AudioContext: undefined,
    };
    sandbox.window = sandbox;
    sandbox.window.__CR_STANDALONE__ = { token: 'test', alwaysOnTop: true };

    vm.createContext(sandbox);
    vm.runInContext(bundledJs, sandbox);
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(rootEl.dataset.crRendered, '1');
    for (const tab of ['overview', 'projects', 'cache', 'tools', 'subagents', 'conversations', 'timeline', 'settings']) {
      rootEl._tabs.get(tab).click();
      assert.ok(renderedHtml.length > 500, `Expected non-empty render for tab ${tab}`);
    }
    assert.ok(renderedHtml.includes('Local Personal Guardrails'));
    rootEl._tabs.get('projects').click();
    assert.ok(renderedHtml.includes('Daily Activity Trends'));
    assert.ok(renderedHtml.includes('Projects Comparison'));
  } finally {
    await srv.close();
    process.env.ANTIGRAVITY_BRAIN_DIR = prevBrain;
    process.env.ANTIGRAVITY_PROJECTS_DIR = prevProj;
    process.env.PLUGIN_DATA = prevData;
    fs.rmSync(fx.tmpRoot, { recursive: true, force: true });
  }
});

test('MCP stdio server (dist/server.cjs) and CLI (radar_report.mjs) work end-to-end', async () => {
  const fx = makeSandboxFixture();
  const envVars = {
    ...process.env,
    ANTIGRAVITY_BRAIN_DIR: fx.brainDir,
    ANTIGRAVITY_PROJECTS_DIR: fx.projDir,
    PLUGIN_DATA: fx.dataDir,
  };

  try {
    const child = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.cjs')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: envVars,
    });
    let buf = '';
    const responses = [];
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) responses.push(JSON.parse(line));
      }
    });

    const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n');
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'export_radar_report', arguments: { format: 'markdown', days: 7, projectId: 'all' } },
    });

    const deadline = Date.now() + 8000;
    while (responses.length < 3 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 40));
    }
    child.kill();

    const initRes = responses.find((r) => r.id === 1);
    const listRes = responses.find((r) => r.id === 2);
    const expRes = responses.find((r) => r.id === 3);
    assert.equal(initRes?.result?.serverInfo?.version, '1.3.0');
    assert.ok(listRes?.result?.tools?.some((t) => t.name === 'export_radar_report'));
    assert.equal(expRes?.result?.structuredContent?.ok, true);
    assert.ok(fs.existsSync(expRes.result.structuredContent.filePath));

    const cliCsv = spawnSync(
      process.execPath,
      [path.join(ROOT, 'skills', 'context-radar', 'scripts', 'radar_report.mjs'), '--days', '7', '--csv'],
      { env: envVars, encoding: 'utf8' },
    );
    assert.equal(cliCsv.status, 0);
    assert.ok(cliCsv.stdout.startsWith('conversation_id,title,'));
  } finally {
    fs.rmSync(fx.tmpRoot, { recursive: true, force: true });
  }
});
