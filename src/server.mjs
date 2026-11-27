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
import { collectUsageData, formatMarkdownReport } from './metrics.mjs';

const APP_URI = 'ui://usage-monitor/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

function getDataDirArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir' && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith('--data-dir=')) return argv[i].slice('--data-dir='.length);
  }
  return process.env.PLUGIN_DATA || null;
}

const DATA_DIR = getDataDirArg(process.argv.slice(2));

function readAppHtml() {
  const overridePath = process.env.USAGE_MONITOR_APP_HTML;
  const htmlPath = overridePath || path.join(__dirname, 'app.html');
  return fs.readFileSync(htmlPath, 'utf8');
}

const server = new Server(
  { name: 'usage-monitor', version: '1.1.0' },
  { capabilities: { tools: {}, resources: {} } },
);

const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    days: {
      type: 'number',
      description: 'Lookback window in days (0 for all time, default 7).',
    },
    conversationId: {
      type: 'string',
      description: 'Optional conversation ID (or prefix) to inspect in detail.',
    },
  },
  additionalProperties: false,
};

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'Usage Monitor Dashboard',
      description: 'Interactive Antigravity usage, speed, context, and cache dashboard.',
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
      name: 'open_usage_monitor',
      title: 'Usage Monitor',
      description:
        'Open the interactive Usage Monitor dashboard showing token speed (tok/s), context window usage, prompt cache hit rate, and request counts.',
      inputSchema: INPUT_SCHEMA,
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Usage Monitor' },
            { type: 'global', title: 'Usage Monitor' },
          ],
        },
      },
    },
    {
      name: 'get_usage_report',
      title: 'Get Usage Report',
      description:
        'Return a concise markdown and structured usage telemetry summary (token speed, context usage, cache hit rate, request counts) without opening the UI pane.',
      inputSchema: INPUT_SCHEMA,
    },
    {
      name: 'refresh_usage_data',
      title: 'Refresh Usage Data',
      description: 'App-only tool for live polling and scope switching in the Usage Monitor UI.',
      inputSchema: INPUT_SCHEMA,
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = request.params.arguments || {};

  if (
    name !== 'open_usage_monitor' &&
    name !== 'get_usage_report' &&
    name !== 'refresh_usage_data'
  ) {
    throw new Error(`Unknown tool: ${name}`);
  }

  const days = args.days !== undefined ? Number(args.days) : 7;
  const conversationId = typeof args.conversationId === 'string' && args.conversationId.trim()
    ? args.conversationId.trim()
    : null;

  const data = collectUsageData({
    days: Number.isFinite(days) ? days : 7,
    conversationId,
    dataDir: DATA_DIR,
  });

  if (name === 'refresh_usage_data') {
    return {
      content: [
        {
          type: 'text',
          text: `Refreshed ${data.summary.requests} requests across ${data.totalConversationsScanned} conversations.`,
        },
      ],
      structuredContent: data,
    };
  }

  return {
    content: [{ type: 'text', text: formatMarkdownReport(data) }],
    structuredContent: data,
  };
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`usage-monitor MCP server error: ${err?.stack || err}\n`);
  process.exit(1);
});
