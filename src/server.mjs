import fs from 'node:fs';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { closeFloatingWidget, launchFloatingWindow, setWindowAlwaysOnTop } from './floating.mjs';
import { buildExportArtifact, collectUsageData, formatMarkdownReport } from './metrics.mjs';
import { syncConvProjectsFromLS } from './projects.mjs';
import { loadSettings, resolveDataDir, saveSettings } from './settings.mjs';
import { SOUND_KINDS, playSystemSound } from './sound_wav.mjs';

const APP_URI = 'ui://context-radar/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

function getDataDirArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir' && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith('--data-dir=')) return argv[i].slice('--data-dir='.length);
  }
  return process.env.PLUGIN_DATA || null;
}

const DATA_DIR = resolveDataDir(getDataDirArg(process.argv.slice(2)));
const PLUGIN_ROOT = path.resolve(__dirname, '..');

function readAppHtml() {
  const overridePath = process.env.CONTEXT_RADAR_APP_HTML;
  const htmlPath = overridePath || path.join(__dirname, 'app.html');
  return fs.readFileSync(htmlPath, 'utf8');
}

const server = new Server(
  { name: 'context-radar', version: '1.3.0' },
  { capabilities: { tools: {}, resources: {} } },
);

const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    days: {
      type: 'number',
      description: 'Lookback window in days (0 for all time, default from saved settings).',
    },
    conversationId: {
      type: 'string',
      description: 'Optional conversation ID (or prefix) to inspect in detail.',
    },
    projectId: {
      type: 'string',
      description:
        "Project scope: 'active' (follow active project), 'all' (all projects), or a specific project ID/name. Defaults to saved projectScope setting.",
    },
  },
  additionalProperties: false,
};

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'Context Radar Dashboard',
      description: 'Interactive Antigravity context fill, token speed, prompt cache, and subagent telemetry dashboard.',
      mimeType: APP_MIME,
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  const html = readAppHtml();
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: html,
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'open_context_radar',
      title: 'Context Radar',
      description:
        'Open the interactive Context Radar dashboard showing context window fill, token speed (tok/s), prompt cache hit rate, request counts, subagents, themes, sound cues, and floating HUD controls.',
      inputSchema: INPUT_SCHEMA,
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Context Radar' },
            { type: 'global', title: 'Context Radar' },
          ],
        },
      },
    },
    {
      name: 'open_floating_radar',
      title: 'Open Floating Context Radar',
      description:
        'Launch the frameless always-on-top Floating Context Radar HUD object (Pill or Card overlay on Windows, or standalone window fallback).',
      inputSchema: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: ['widget', 'window'],
            description: 'widget (default frameless HUD overlay) or window (standalone browser window).',
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'close_floating_radar',
      title: 'Close Floating Context Radar',
      description: 'Close the running frameless Floating Context Radar HUD object.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
    {
      name: 'get_telemetry_report',
      title: 'Get Telemetry Report',
      description:
        'Return a concise markdown and structured telemetry summary (context fill, token speed, prompt cache hit rate, request counts, subagents) without opening the UI pane.',
      inputSchema: INPUT_SCHEMA,
    },
    {
      name: 'refresh_radar_data',
      title: 'Refresh Radar Data',
      description: 'App-only tool for live polling and scope switching in the Context Radar UI.',
      inputSchema: INPUT_SCHEMA,
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'save_radar_settings',
      title: 'Save Radar Settings',
      description: 'App-only tool to persist theme, sound, threshold, and floating HUD preferences.',
      inputSchema: {
        type: 'object',
        properties: {
          settings: { type: 'object' },
        },
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'play_radar_sound',
      title: 'Play Radar Sound',
      description: 'App-only tool to play an OS audio cue via PowerShell/afplay/aplay.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: SOUND_KINDS },
          volume: { type: 'number' },
        },
        required: ['kind'],
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'export_radar_report',
      title: 'Export Telemetry Report',
      description:
        'App-only tool to export active project, conversation, or timeframe telemetry to Markdown, JSON, or CSV.',
      inputSchema: {
        type: 'object',
        properties: {
          format: { type: 'string', enum: ['markdown', 'json', 'csv'] },
          scope: { type: 'string', enum: ['global', 'conversation'] },
          days: { type: 'number' },
          conversationId: { type: 'string' },
          projectId: { type: 'string' },
        },
        required: ['format'],
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = request.params.arguments || {};

  if (name === 'open_floating_radar') {
    const mode = args.mode === 'window' ? 'window' : 'widget';
    const res = await launchFloatingWindow({
      dataDir: DATA_DIR,
      readAppHtml,
      pluginRoot: PLUGIN_ROOT,
      mode,
    });
    const desc =
      res.mode === 'widget'
        ? `Launched frameless Floating Context Radar HUD (${res.widgetType})${res.alwaysOnTop ? ' [Always on Top]' : ''}.`
        : `Launched Floating Context Radar window in ${res.browser} (${res.url})${res.alwaysOnTop ? ' [Always on Top]' : ''}.`;
    return {
      content: [{ type: 'text', text: desc }],
      structuredContent: res,
    };
  }

  if (name === 'close_floating_radar') {
    const res = closeFloatingWidget(DATA_DIR);
    return {
      content: [
        {
          type: 'text',
          text: res.closed
            ? 'Closed Floating Context Radar HUD.'
            : 'Floating Context Radar HUD was not running.',
        },
      ],
      structuredContent: res,
    };
  }

  if (name === 'save_radar_settings') {
    const patch = args.settings && typeof args.settings === 'object' ? args.settings : args;
    const settings = saveSettings(DATA_DIR, patch);
    if (
      patch &&
      typeof patch === 'object' &&
      Object.prototype.hasOwnProperty.call(patch, 'floatingAlwaysOnTop')
    ) {
      setWindowAlwaysOnTop(settings.floatingAlwaysOnTop, {
        retry: false,
        profileDir: path.join(DATA_DIR, 'float-profile'),
        dataDir: DATA_DIR,
      });
    }
    return {
      content: [{ type: 'text', text: 'Saved Context Radar settings.' }],
      structuredContent: { settings },
    };
  }

  if (name === 'play_radar_sound') {
    const settings = loadSettings(DATA_DIR);
    const vol = args.volume !== undefined ? Number(args.volume) : settings.sounds.volume;
    const result = playSystemSound(args.kind || 'turn_complete', { dataDir: DATA_DIR, volume: vol });
    return {
      content: [
        { type: 'text', text: result.ok ? `Played ${args.kind}` : `Sound error: ${result.error}` },
      ],
      structuredContent: result,
    };
  }

  if (name === 'export_radar_report') {
    const settings = loadSettings(DATA_DIR);
    await syncConvProjectsFromLS(DATA_DIR, { throttleMs: 45000, timeoutMs: 3500 });
    const days = args.days !== undefined ? Number(args.days) : settings.defaultTimeframeDays;
    const conversationId =
      typeof args.conversationId === 'string' && args.conversationId.trim()
        ? args.conversationId.trim()
        : null;
    const projectId =
      typeof args.projectId === 'string' && args.projectId.trim()
        ? args.projectId.trim()
        : settings.projectScope;
    const expScope = args.scope === 'conversation' ? 'conversation' : 'global';
    const expData = collectUsageData({
      days: Number.isFinite(days) ? days : settings.defaultTimeframeDays,
      conversationId,
      projectId,
      dataDir: DATA_DIR,
      contextWarningPct: settings.contextWarningPct,
      contextDangerPct: settings.contextDangerPct,
    });
    const artifact = buildExportArtifact(expData, {
      format: typeof args.format === 'string' ? args.format : 'markdown',
      scope: expScope,
    });
    const exportDir = path.join(DATA_DIR, 'exports');
    fs.mkdirSync(exportDir, { recursive: true });
    const filePath = path.join(exportDir, artifact.filename);
    fs.writeFileSync(filePath, artifact.content, 'utf8');
    return {
      content: [{ type: 'text', text: `Exported ${artifact.format.toUpperCase()} report to ${filePath}` }],
      structuredContent: {
        ok: true,
        filename: artifact.filename,
        filePath,
        format: artifact.format,
        mimeType: artifact.mimeType,
        bytes: Buffer.byteLength(artifact.content, 'utf8'),
        content: artifact.content,
      },
    };
  }

  if (
    name !== 'open_context_radar' &&
    name !== 'get_telemetry_report' &&
    name !== 'refresh_radar_data'
  ) {
    throw new Error(`Unknown tool: ${name}`);
  }

  const settings = loadSettings(DATA_DIR);
  await syncConvProjectsFromLS(DATA_DIR, { throttleMs: 45000, timeoutMs: 3500 });

  const days = args.days !== undefined ? Number(args.days) : settings.defaultTimeframeDays;
  const conversationId =
    typeof args.conversationId === 'string' && args.conversationId.trim()
      ? args.conversationId.trim()
      : null;
  const projectId =
    typeof args.projectId === 'string' && args.projectId.trim()
      ? args.projectId.trim()
      : settings.projectScope;

  const data = collectUsageData({
    days: Number.isFinite(days) ? days : settings.defaultTimeframeDays,
    conversationId,
    projectId,
    dataDir: DATA_DIR,
    contextWarningPct: settings.contextWarningPct,
    contextDangerPct: settings.contextDangerPct,
  });

  const payload = { ...data, settings };

  if (name === 'refresh_radar_data') {
    return {
      content: [
        {
          type: 'text',
          text: `Refreshed ${data.summary.requests} requests across ${data.totalConversationsScanned} conversations.`,
        },
      ],
      structuredContent: payload,
    };
  }

  return {
    content: [{ type: 'text', text: formatMarkdownReport(data) }],
    structuredContent: payload,
  };
});

async function main() {
  const cleanup = () => {
    try {
      closeFloatingWidget(DATA_DIR);
    } catch {
      // Ignore cleanup errors on exit.
    }
  };
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
  process.on('exit', cleanup);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`context-radar MCP server error: ${err?.stack || err}\n`);
  process.exit(1);
});
