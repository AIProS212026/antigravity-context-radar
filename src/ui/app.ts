import {
  App,
  PostMessageTransport,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

type RequestRecord = {
  index: number;
  stepIndex: number;
  createdAt: string | null;
  model: string;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  contextTokens: number;
  contextWindow: number;
  contextPct: number;
  outputTokens: number;
  cacheHitRate: number;
  durationSec: number | null;
  tokensPerSec: number | null;
  speedSource: 'hook' | 'transcript' | null;
  toolCalls: number;
  flags: string[];
  cacheResetReason: string | null;
};

type ConversationSummary = {
  id: string;
  title: string;
  isSubagent: boolean;
  parentConversationId: string | null;
  parentTitle: string | null;
  rootConversationId: string;
  subagentRole: string | null;
  subagentType: string | null;
  subagentCount: number;
  subagentRequests: number;
  subagentOutputTokens: number;
  subagentCacheReadTokens: number;
  subagentUncachedInputTokens: number;
  subagentToolCalls: number;
  totalRequestsWithSubagents: number;
  totalOutputTokensWithSubagents: number;
  updatedAt: string;
  requests: number;
  compactionRequests: number;
  userTurns: number;
  toolCalls: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  totalPromptTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  warmCacheHitRate: number;
  cacheResets: number;
  currentContextTokens: number;
  currentContextWindow: number;
  currentContextPct: number;
  peakContextTokens: number;
  peakContextWindow: number;
  peakContextPct: number;
  models: string[];
  avgTokensPerSec: number | null;
  medianTokensPerSec: number | null;
  peakTokensPerSec: number | null;
  speedSampleCount: number;
  hookSpeedSampleCount: number;
  transcriptSpeedSampleCount: number;
};

type ModelBreakdown = {
  model: string;
  requests: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  totalPromptTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  peakContextTokens: number;
  contextWindow: number;
  peakContextPct: number;
  avgTokensPerSec: number | null;
  medianTokensPerSec: number | null;
  peakTokensPerSec: number | null;
};

type SubagentTypeBreakdown = {
  type: string;
  runs: number;
  requests: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  totalPromptTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  peakContextTokens: number;
  contextWindow: number;
  peakContextPct: number;
  avgTokensPerSec: number | null;
  medianTokensPerSec: number | null;
  peakTokensPerSec: number | null;
};

type UsagePayload = {
  generatedAt: string;
  timeframeDays: number;
  timingHookActive: boolean;
  totalConversationsScanned: number;
  summary: {
    requests: number;
    compactionRequests: number;
    userTurns: number;
    toolCalls: number;
    uncachedInputTokens: number;
    cacheReadTokens: number;
    totalPromptTokens: number;
    outputTokens: number;
    overallCacheHitRate: number;
    warmCacheHitRate: number;
    cacheResets: number;
    peakContextTokens: number;
    peakContextWindow: number;
    peakContextPct: number;
    avgTokensPerSec: number | null;
    medianTokensPerSec: number | null;
    peakTokensPerSec: number | null;
    speedSampleCount: number;
    hookSpeedSampleCount: number;
    transcriptSpeedSampleCount: number;
    mainConversations: number;
    subagentRuns: number;
    mainRequests: number;
    subagentRequests: number;
    subagentRequestShare: number;
    mainOutputTokens: number;
    subagentOutputTokens: number;
    subagentToolCalls: number;
    subagentCacheHitRate: number;
    subagentWarmCacheHitRate: number;
    subagentAvgTokensPerSec: number | null;
    subagentPeakContextTokens: number;
  };
  subagents: {
    summary: {
      runs: number;
      requests: number;
      compactionRequests: number;
      toolCalls: number;
      uncachedInputTokens: number;
      cacheReadTokens: number;
      totalPromptTokens: number;
      outputTokens: number;
      cacheHitRate: number;
      warmCacheHitRate: number;
      cacheResets: number;
      peakContextTokens: number;
      peakContextWindow: number;
      peakContextPct: number;
      avgTokensPerSec: number | null;
      medianTokensPerSec: number | null;
      peakTokensPerSec: number | null;
      shareOfRequests: number;
      shareOfOutputTokens: number;
    };
    byType: SubagentTypeBreakdown[];
    runs: ConversationSummary[];
  };
  byModel: ModelBreakdown[];
  conversations: ConversationSummary[];
  selectedConversation:
    | (ConversationSummary & {
        childSubagents: ConversationSummary[];
        timelineTotal: number;
        timelineTruncated: boolean;
        timeline: RequestRecord[];
      })
    | null;
};

const app = new App({ name: 'Usage Monitor', version: '1.1.0' }, {});

let data: UsagePayload | null = null;
let scope: 'global' | 'conversation' = 'global';
let activeTab: 'overview' | 'subagents' | 'conversations' | 'timeline' = 'overview';
let selectedDays = 7;
let selectedConvId: string | null = null;
let searchQuery = '';
let subagentSearchQuery = '';
let includeSubagentsInConvTab = false;
let autoRefresh = false;
let autoTimer: number | null = null;
let inFlight = false;
let lastError: string | null = null;
let bootStage = 'Connecting to Antigravity host...';
const sdkErrors: string[] = [];
const seenMessages: string[] = [];

window.addEventListener('message', (ev: MessageEvent) => {
  if (seenMessages.length >= 10) return;
  const d = ev.data;
  if (d && typeof d === 'object') {
    const rec = d as Record<string, unknown>;
    seenMessages.push(
      `rpc=${String(rec.jsonrpc ?? '-')} method=${String(rec.method ?? '-')} id=${String(rec.id ?? '-')} sameSrc=${ev.source === window.parent}`,
    );
  } else {
    seenMessages.push(`non-object(${typeof d}) sameSrc=${ev.source === window.parent}`);
  }
});

app.onerror = (err) => {
  if (sdkErrors.length < 10) {
    sdkErrors.push(err instanceof Error ? err.message : String(err));
  }
  if (!data && !lastError) {
    render();
  }
};

function esc(str: string | number | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n: number | null | undefined): string {
  return Number(n || 0).toLocaleString('en-US');
}

function fmtTok(n: number | null | undefined): string {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function fmtPct(r: number | null | undefined): string {
  return `${(Number(r || 0) * 100).toFixed(1)}%`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function applyContextTheme(ctx: ReturnType<App['getHostContext']>) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute('data-theme', ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

async function refreshData(days = selectedDays, convId = selectedConvId) {
  if (inFlight) return;
  inFlight = true;
  lastError = null;
  render();
  try {
    const res = await app.callServerTool({
      name: 'refresh_usage_data',
      arguments: {
        days,
        ...(convId ? { conversationId: convId } : {}),
      },
    });
    if (res?.structuredContent) {
      data = res.structuredContent as UsagePayload;
      selectedDays = data.timeframeDays;
      if (data.selectedConversation) {
        selectedConvId = data.selectedConversation.id;
      }
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
  } finally {
    inFlight = false;
    render();
  }
}

function selectConversation(id: string, tab: 'overview' | 'timeline' = 'timeline') {
  selectedConvId = id;
  scope = 'conversation';
  activeTab = tab;
  void refreshData(selectedDays, id);
}

function toggleAutoRefresh() {
  autoRefresh = !autoRefresh;
  if (autoTimer !== null) {
    window.clearInterval(autoTimer);
    autoTimer = null;
  }
  if (autoRefresh) {
    autoTimer = window.setInterval(() => {
      void refreshData(selectedDays, selectedConvId);
    }, 5000);
  }
  render();
}

function renderContextChart(timeline: RequestRecord[]): string {
  if (!timeline.length) {
    return '<div class="empty">No request timeline available.</div>';
  }
  const w = 440;
  const h = 155;
  const padL = 38;
  const padR = 10;
  const padT = 10;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxCtx = Math.max(...timeline.map((r) => r.contextTokens), 1);
  const barW = Math.max(2, plotW / timeline.length - 1.5);

  const bars = timeline
    .map((r, i) => {
      const x = padL + (i * plotW) / timeline.length;
      const totalH = (r.contextTokens / maxCtx) * plotH;
      const cacheH = (r.cacheReadTokens / maxCtx) * plotH;
      const freshH = Math.max(0, totalH - cacheH);
      const yCache = padT + plotH - cacheH;
      const yFresh = yCache - freshH;
      const isReset = r.flags.includes('cache_reset');
      const tip = `#${r.index} (${r.model}): ${fmtTok(r.contextTokens)} total (${fmtTok(r.cacheReadTokens)} cached, ${fmtTok(r.uncachedInputTokens)} fresh)`;
      return `<g>
        <title>${esc(tip)}</title>
        <rect x="${x.toFixed(1)}" y="${yCache.toFixed(1)}" width="${barW.toFixed(1)}" height="${cacheH.toFixed(1)}" fill="#10b981" rx="1"/>
        <rect x="${x.toFixed(1)}" y="${yFresh.toFixed(1)}" width="${barW.toFixed(1)}" height="${freshH.toFixed(1)}" fill="${isReset ? '#f59e0b' : '#38bdf8'}" rx="1"/>
      </g>`;
    })
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="Context and cache breakdown per request">
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.2"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.2"/>
    <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">${esc(fmtTok(maxCtx))}</text>
    <text x="${padL - 4}" y="${padT + plotH}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">0</text>
    <text x="${padL}" y="${h - 5}" font-size="10" fill="currentColor" opacity="0.65">Req #${timeline[0].index}</text>
    <text x="${w - padR}" y="${h - 5}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">Req #${timeline[timeline.length - 1].index}</text>
    ${bars}
  </svg>`;
}

function renderSpeedChart(timeline: RequestRecord[]): string {
  const valid = timeline.filter((r) => r.tokensPerSec !== null);
  if (!valid.length) {
    return '<div class="empty">No speed samples in this conversation yet.</div>';
  }
  const w = 440;
  const h = 155;
  const padL = 38;
  const padR = 10;
  const padT = 10;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxSpd = Math.max(...valid.map((r) => r.tokensPerSec || 0), 10);

  const pts = valid.map((r, i) => {
    const x = valid.length === 1 ? padL + plotW / 2 : padL + (i * plotW) / (valid.length - 1);
    const y = padT + plotH - ((r.tokensPerSec || 0) / maxSpd) * plotH;
    return { x, y, r };
  });

  const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const dots = pts
    .map(
      (p) =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="${p.r.speedSource === 'hook' ? '#10b981' : '#38bdf8'}"><title>#${p.r.index}: ${p.r.tokensPerSec} tok/s (${p.r.speedSource})</title></circle>`,
    )
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="Token speed per request">
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.2"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.2"/>
    <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">${Math.round(maxSpd)}</text>
    <text x="${padL - 4}" y="${padT + plotH}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">0</text>
    <text x="${padL}" y="${h - 5}" font-size="10" fill="currentColor" opacity="0.65">${valid.length} samples</text>
    <text x="${w - padR}" y="${h - 5}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">tok/s</text>
    ${valid.length > 1 ? `<polyline fill="none" stroke="#38bdf8" stroke-width="2" points="${polyline}"/>` : ''}
    ${dots}
  </svg>`;
}

function renderSubagentCard(sel: UsagePayload['selectedConversation']): string {
  if (!data) return '';
  if (scope === 'conversation' && sel) {
    if (sel.isSubagent) {
      return `
        <div class="card">
          <div class="card-label"><span>Subagent</span><span class="badge ok">${esc(sel.subagentType || 'subagent')}</span></div>
          <div class="card-value" style="font-size:15px;line-height:1.25">${esc(sel.subagentRole || sel.title)}</div>
          <div class="card-sub">
            ${
              sel.parentConversationId
                ? `<button type="button" class="btn-outline" data-parent-id="${esc(sel.parentConversationId)}">&larr; Parent: ${esc(sel.parentTitle || sel.parentConversationId.slice(0, 8))}</button>`
                : 'Parent conversation unknown'
            }
          </div>
        </div>
      `;
    }
    return `
      <div class="card">
        <div class="card-label"><span>Subagents</span><span class="badge">${fmtNum(sel.subagentCount)} runs</span></div>
        <div class="card-value">+${fmtNum(sel.subagentRequests)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary)">req</span></div>
        <div class="card-sub">Combined: ${fmtNum(sel.totalRequestsWithSubagents)} req &middot; +${fmtTok(sel.subagentOutputTokens)} out</div>
      </div>
    `;
  }

  const subSum = data.subagents?.summary || {
    runs: data.summary.subagentRuns,
    requests: data.summary.subagentRequests,
    shareOfRequests: data.summary.subagentRequestShare,
    outputTokens: data.summary.subagentOutputTokens,
    avgTokensPerSec: data.summary.subagentAvgTokensPerSec,
  };

  return `
    <div class="card">
      <div class="card-label"><span>Subagents</span><span class="badge">${fmtPct(subSum.shareOfRequests)} of req</span></div>
      <div class="card-value">${fmtNum(subSum.runs)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary)">runs</span></div>
      <div class="card-sub">${fmtNum(subSum.requests)} req &middot; ${fmtTok(subSum.outputTokens)} out &middot; ${subSum.avgTokensPerSec ?? '—'} tok/s</div>
    </div>
  `;
}

function render() {
  const root = document.getElementById('root');
  if (!root) return;

  if (!data) {
    const diagLines: string[] = [];
    if (sdkErrors.length) diagLines.push(`SDK errors: ${sdkErrors.join(' | ')}`);
    if (seenMessages.length) diagLines.push(`Messages: ${seenMessages.join(' ; ')}`);
    root.innerHTML = `<div class="empty">
      <div style="font-weight:600;margin-bottom:6px">${lastError ? `Error: ${esc(lastError)}` : esc(bootStage)}</div>
      ${lastError ? `<div style="margin-top:8px"><button type="button" id="btn-retry" class="btn-outline">Retry Connection</button></div>` : ''}
      ${(lastError || sdkErrors.length) && diagLines.length ? `<div class="mono" style="margin-top:10px;font-size:11px;text-align:left;white-space:pre-wrap;word-break:break-word;opacity:0.85">${esc(diagLines.join('\n'))}</div>` : ''}
    </div>`;
    document.getElementById('btn-retry')?.addEventListener('click', () => {
      lastError = null;
      bootStage = 'Connecting to Antigravity host...';
      void init();
    });
    return;
  }
  root.dataset.umRendered = '1';

  const sel = data.selectedConversation;
  const activeMetrics = scope === 'conversation' && sel ? sel : data.summary;
  const ctxUsed =
    scope === 'conversation' && sel ? sel.currentContextTokens : data.summary.peakContextTokens;
  const ctxWin =
    scope === 'conversation' && sel ? sel.currentContextWindow : data.summary.peakContextWindow;
  const ctxPct =
    scope === 'conversation' && sel ? sel.currentContextPct : data.summary.peakContextPct;
  const ctxBarColor =
    ctxPct >= 80 ? 'var(--danger)' : ctxPct >= 60 ? 'var(--warning)' : 'var(--accent-text)';
  const cacheOverall =
    scope === 'conversation' && sel ? sel.cacheHitRate : data.summary.overallCacheHitRate;
  const speedBadge =
    activeMetrics.hookSpeedSampleCount > 0
      ? `<span class="badge ok">hook (${activeMetrics.hookSpeedSampleCount})</span>`
      : `<span class="badge">est (${activeMetrics.transcriptSpeedSampleCount})</span>`;

  const baseConvs = includeSubagentsInConvTab
    ? data.conversations
    : data.conversations.filter((c) => !c.isSubagent);
  const filteredConvs = baseConvs.filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      c.title.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q) ||
      (c.subagentType || '').toLowerCase().includes(q) ||
      c.models.some((m) => m.toLowerCase().includes(q))
    );
  });

  const subRuns = data.subagents?.runs || [];
  const subByType = data.subagents?.byType || [];
  const filteredSubs = subRuns.filter((s) => {
    if (!subagentSearchQuery.trim()) return true;
    const q = subagentSearchQuery.toLowerCase();
    return (
      s.title.toLowerCase().includes(q) ||
      (s.subagentRole || '').toLowerCase().includes(q) ||
      (s.subagentType || '').toLowerCase().includes(q) ||
      (s.parentTitle || '').toLowerCase().includes(q) ||
      s.id.toLowerCase().includes(q) ||
      s.models.some((m) => m.toLowerCase().includes(q))
    );
  });

  const timeline = sel?.timeline || [];
  const mainConvCount = data.summary.mainConversations ?? data.conversations.filter((c) => !c.isSubagent).length;

  root.innerHTML = `
    <div class="header">
      <div class="title-wrap">
        <span class="title">Usage Monitor</span>
        <span class="badge ${data.timingHookActive ? 'ok' : ''}">${data.timingHookActive ? 'Hooks Active' : 'Transcript Mode'}</span>
        ${inFlight ? '<span class="badge">Refreshing...</span>' : ''}
      </div>
      <div class="controls">
        <div class="pill-group" role="group" aria-label="Timeframe">
          ${[
            [1, '24h'],
            [7, '7d'],
            [30, '30d'],
            [0, 'All'],
          ]
            .map(
              ([d, lbl]) =>
                `<button type="button" data-days="${d}" class="${selectedDays === d ? 'active' : ''}">${lbl}</button>`,
            )
            .join('')}
        </div>
        <button type="button" id="btn-refresh" class="btn-outline">Refresh</button>
        <button type="button" id="btn-auto" class="btn-outline ${autoRefresh ? 'active' : ''}">Auto 5s</button>
      </div>
    </div>

    ${lastError ? `<div class="badge danger">${esc(lastError)}</div>` : ''}

    <div class="scope-bar">
      <div class="pill-group" role="group" aria-label="Scope">
        <button type="button" data-scope="global" class="${scope === 'global' ? 'active' : ''}">All (${data.totalConversationsScanned})</button>
        <button type="button" data-scope="conversation" class="${scope === 'conversation' ? 'active' : ''}" ${!sel ? 'disabled' : ''}>Conversation</button>
      </div>
      <select id="conv-select" aria-label="Select conversation">
        ${data.conversations
          .map(
            (c) =>
              `<option value="${esc(c.id)}" ${sel && c.id === sel.id ? 'selected' : ''}>${c.isSubagent ? '[Subagent] ' : ''}${esc(c.title)} (${c.requests} req)</option>`,
          )
          .join('')}
      </select>
    </div>

    ${
      scope === 'conversation' && sel?.isSubagent && sel.parentConversationId
        ? `<div class="scope-bar">
            <span class="badge ok">Subagent: ${esc(sel.subagentType || 'subagent')}</span>
            <button type="button" class="btn-outline" data-parent-id="${esc(sel.parentConversationId)}">&larr; Back to Parent: ${esc(sel.parentTitle || sel.parentConversationId.slice(0, 8))}</button>
          </div>`
        : ''
    }

    <div class="kpi-grid">
      <div class="card">
        <div class="card-label"><span>Token Speed</span>${speedBadge}</div>
        <div class="card-value">${activeMetrics.avgTokensPerSec ?? '—'} <span style="font-size:13px;font-weight:500;color:var(--text-secondary)">tok/s</span></div>
        <div class="card-sub">Median: ${activeMetrics.medianTokensPerSec ?? '—'} &middot; Peak: ${activeMetrics.peakTokensPerSec ?? '—'} tok/s</div>
      </div>

      <div class="card">
        <div class="card-label"><span>${scope === 'conversation' ? 'Current Context' : 'Peak Context'}</span><span class="badge ${ctxPct >= 80 ? 'danger' : ctxPct >= 60 ? 'warn' : ''}">${ctxPct}%</span></div>
        <div class="card-value">${fmtTok(ctxUsed)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary)">/ ${fmtTok(ctxWin)}</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, ctxPct)}%;background:${ctxBarColor}"></div></div>
        <div class="card-sub">${scope === 'conversation' && sel ? `Peak: ${fmtTok(sel.peakContextTokens)} (${sel.peakContextPct}%)` : `Output total: ${fmtTok(activeMetrics.outputTokens)} tok`}</div>
      </div>

      <div class="card">
        <div class="card-label"><span>Cache Efficiency</span><span class="badge ${activeMetrics.cacheResets > 0 ? 'warn' : 'ok'}">${activeMetrics.cacheResets} resets</span></div>
        <div class="card-value">${fmtPct(activeMetrics.warmCacheHitRate)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary)">warm</span></div>
        <div class="card-sub">Overall: ${fmtPct(cacheOverall)} &middot; ${fmtTok(activeMetrics.cacheReadTokens)} cached / ${fmtTok(activeMetrics.uncachedInputTokens)} fresh</div>
      </div>

      <div class="card">
        <div class="card-label"><span>Requests</span><span class="badge">${fmtNum(activeMetrics.userTurns)} turns</span></div>
        <div class="card-value">${fmtNum(activeMetrics.requests)}</div>
        <div class="card-sub">${fmtNum(activeMetrics.toolCalls)} tool calls &middot; ${fmtNum(activeMetrics.compactionRequests)} compactions</div>
      </div>

      ${renderSubagentCard(sel)}
    </div>

    <div class="tabs">
      <button type="button" data-tab="overview" class="${activeTab === 'overview' ? 'active' : ''}">Overview</button>
      <button type="button" data-tab="subagents" class="${activeTab === 'subagents' ? 'active' : ''}">Subagents (${data.summary.subagentRuns ?? subRuns.length})</button>
      <button type="button" data-tab="conversations" class="${activeTab === 'conversations' ? 'active' : ''}">Conversations (${includeSubagentsInConvTab ? data.conversations.length : mainConvCount})</button>
      <button type="button" data-tab="timeline" class="${activeTab === 'timeline' ? 'active' : ''}">Timeline (${sel ? sel.timelineTotal : 0})</button>
    </div>

    ${
      activeTab === 'overview'
        ? `
      <div class="chart-grid">
        <div class="panel">
          <div class="panel-title">
            <span>Context &amp; Cache (${sel ? esc(sel.title) : 'None'})</span>
            <div class="legend">
              <span><span class="dot" style="background:#10b981"></span>Cached</span>
              <span><span class="dot" style="background:#38bdf8"></span>Fresh</span>
              <span><span class="dot" style="background:#f59e0b"></span>Reset</span>
            </div>
          </div>
          ${renderContextChart(timeline)}
        </div>
        <div class="panel">
          <div class="panel-title">
            <span>Generation Speed (tok/s)</span>
            <div class="legend">
              <span><span class="dot" style="background:#10b981"></span>Hook</span>
              <span><span class="dot" style="background:#38bdf8"></span>Transcript</span>
            </div>
          </div>
          ${renderSpeedChart(timeline)}
        </div>
      </div>

      ${
        sel && sel.childSubagents?.length
          ? `
        <div class="panel">
          <div class="panel-title">
            <span>Spawned Subagents (${sel.childSubagents.length})</span>
            <span class="badge">+${fmtNum(sel.subagentRequests)} req &middot; +${fmtTok(sel.subagentOutputTokens)} out</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Role / Type</th>
                  <th class="num">Req</th>
                  <th class="num">Tools</th>
                  <th class="num">Peak Ctx</th>
                  <th class="num">Warm Cache</th>
                  <th class="num">Avg tok/s</th>
                  <th class="num">Output</th>
                </tr>
              </thead>
              <tbody>
                ${sel.childSubagents
                  .map(
                    (ch) => `<tr class="clickable" data-conv-id="${esc(ch.id)}">
                      <td><div>${esc(ch.subagentRole || ch.title)}</div><div class="mono" style="font-size:10.5px;color:var(--text-tertiary)">${esc(ch.subagentType || 'subagent')} &middot; ${esc(ch.id.slice(0, 8))} &middot; ${esc(ch.models.join(', '))}</div></td>
                      <td class="num">${fmtNum(ch.requests)}</td>
                      <td class="num">${fmtNum(ch.toolCalls)}</td>
                      <td class="num">${fmtTok(ch.peakContextTokens)} (${ch.peakContextPct}%)</td>
                      <td class="num">${fmtPct(ch.warmCacheHitRate)}</td>
                      <td class="num">${ch.avgTokensPerSec ?? '—'}</td>
                      <td class="num">${fmtTok(ch.outputTokens)}</td>
                    </tr>`,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      `
          : ''
      }

      <div class="panel">
        <div class="panel-title"><span>Model Breakdown</span></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Model</th>
                <th class="num">Req</th>
                <th class="num">Cached</th>
                <th class="num">Fresh</th>
                <th class="num">Output</th>
                <th class="num">Cache Hit</th>
                <th class="num">Peak Ctx</th>
                <th class="num">Avg tok/s</th>
              </tr>
            </thead>
            <tbody>
              ${
                data.byModel.length
                  ? data.byModel
                      .map(
                        (m) => `<tr>
                    <td class="mono">${esc(m.model)}</td>
                    <td class="num">${fmtNum(m.requests)}</td>
                    <td class="num">${fmtTok(m.cacheReadTokens)}</td>
                    <td class="num">${fmtTok(m.uncachedInputTokens)}</td>
                    <td class="num">${fmtTok(m.outputTokens)}</td>
                    <td class="num">${fmtPct(m.cacheHitRate)}</td>
                    <td class="num">${fmtTok(m.peakContextTokens)} (${m.peakContextPct}%)</td>
                    <td class="num">${m.avgTokensPerSec ?? '—'}</td>
                  </tr>`,
                      )
                      .join('')
                  : '<tr><td colspan="8" class="empty">No model calls recorded in this window.</td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>
    `
        : ''
    }

    ${
      activeTab === 'subagents'
        ? `
      <div class="panel">
        <div class="panel-title"><span>Subagent Breakdown by Type</span></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th class="num">Runs</th>
                <th class="num">Req</th>
                <th class="num">Output</th>
                <th class="num">Cache Hit</th>
                <th class="num">Peak Ctx</th>
                <th class="num">Avg tok/s</th>
              </tr>
            </thead>
            <tbody>
              ${
                subByType.length
                  ? subByType
                      .map(
                        (t) => `<tr>
                    <td class="mono">${esc(t.type)}</td>
                    <td class="num">${fmtNum(t.runs)}</td>
                    <td class="num">${fmtNum(t.requests)}</td>
                    <td class="num">${fmtTok(t.outputTokens)}</td>
                    <td class="num">${fmtPct(t.cacheHitRate)}</td>
                    <td class="num">${fmtTok(t.peakContextTokens)} (${t.peakContextPct}%)</td>
                    <td class="num">${t.avgTokensPerSec ?? '—'}</td>
                  </tr>`,
                      )
                      .join('')
                  : '<tr><td colspan="7" class="empty">No subagent runs recorded in this window.</td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-title">
          <span>Subagent Runs (${filteredSubs.length})</span>
          <input type="search" id="sub-search" placeholder="Filter by role, type, parent, or model..." value="${esc(subagentSearchQuery)}" />
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Role / Type</th>
                <th>Parent</th>
                <th class="num">Req</th>
                <th class="num">Tools</th>
                <th class="num">Peak Ctx</th>
                <th class="num">Warm Cache</th>
                <th class="num">Avg tok/s</th>
                <th class="num">Output</th>
              </tr>
            </thead>
            <tbody>
              ${
                filteredSubs.length
                  ? filteredSubs
                      .map(
                        (s) => `<tr class="clickable ${sel && s.id === sel.id ? 'selected-row' : ''}" data-conv-id="${esc(s.id)}">
                    <td>
                      <div>${esc(s.subagentRole || s.title)} <span class="badge">${esc(s.subagentType || 'subagent')}</span></div>
                      <div class="mono" style="font-size:10.5px;color:var(--text-tertiary)">${esc(s.id.slice(0, 8))} &middot; ${esc(s.models.join(', '))}</div>
                    </td>
                    <td>${
                      s.parentConversationId
                        ? `<button type="button" class="btn-outline" data-parent-id="${esc(s.parentConversationId)}">${esc(s.parentTitle || s.parentConversationId.slice(0, 8))}</button>`
                        : '—'
                    }</td>
                    <td class="num">${fmtNum(s.requests)}</td>
                    <td class="num">${fmtNum(s.toolCalls)}</td>
                    <td class="num">${fmtTok(s.peakContextTokens)} (${s.peakContextPct}%)</td>
                    <td class="num">${fmtPct(s.warmCacheHitRate)}</td>
                    <td class="num">${s.avgTokensPerSec ?? '—'}</td>
                    <td class="num">${fmtTok(s.outputTokens)}</td>
                  </tr>`,
                      )
                      .join('')
                  : '<tr><td colspan="8" class="empty">No matching subagent runs.</td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>
    `
        : ''
    }

    ${
      activeTab === 'conversations'
        ? `
      <div class="panel">
        <div class="panel-title">
          <span>Conversations</span>
          <div class="controls">
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:500;color:var(--text-secondary);cursor:pointer">
              <input type="checkbox" id="chk-include-subagents" ${includeSubagentsInConvTab ? 'checked' : ''} />
              Include subagents
            </label>
            <input type="search" id="conv-search" placeholder="Filter by title, ID, or model..." value="${esc(searchQuery)}" />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th class="num">Req</th>
                <th class="num">Turns</th>
                <th class="num">Peak Ctx</th>
                <th class="num">Warm Cache</th>
                <th class="num">Resets</th>
                <th class="num">Avg tok/s</th>
                <th class="num">Output</th>
              </tr>
            </thead>
            <tbody>
              ${
                filteredConvs.length
                  ? filteredConvs
                      .map(
                        (c) => `<tr class="clickable ${sel && c.id === sel.id ? 'selected-row' : ''}" data-conv-id="${esc(c.id)}">
                    <td>
                      <div>
                        ${esc(c.title)}
                        ${c.isSubagent ? `<span class="badge ok">SUBAGENT: ${esc(c.subagentType || 'subagent')}</span>` : ''}
                        ${!c.isSubagent && c.subagentCount > 0 ? `<span class="badge">+${c.subagentCount} sub (+${fmtNum(c.subagentRequests)} req)</span>` : ''}
                      </div>
                      <div class="mono" style="font-size:10.5px;color:var(--text-tertiary)">${esc(c.id.slice(0, 8))} &middot; ${esc(c.models.join(', '))}</div>
                    </td>
                    <td class="num">${fmtNum(c.requests)}</td>
                    <td class="num">${fmtNum(c.userTurns)}</td>
                    <td class="num">${fmtTok(c.peakContextTokens)} (${c.peakContextPct}%)</td>
                    <td class="num">${fmtPct(c.warmCacheHitRate)}</td>
                    <td class="num">${c.cacheResets}</td>
                    <td class="num">${c.avgTokensPerSec ?? '—'}</td>
                    <td class="num">${fmtTok(c.outputTokens)}</td>
                  </tr>`,
                      )
                      .join('')
                  : '<tr><td colspan="8" class="empty">No matching conversations.</td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>
    `
        : ''
    }

    ${
      activeTab === 'timeline'
        ? `
      <div class="panel">
        <div class="panel-title">
          <span>Request Timeline: ${sel ? esc(sel.title) : 'None'}</span>
          ${sel?.timelineTruncated ? `<span class="badge">Showing latest ${timeline.length} of ${sel.timelineTotal}</span>` : ''}
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="num">#</th>
                <th>Time</th>
                <th>Model</th>
                <th class="num">Context</th>
                <th class="num">Cached</th>
                <th class="num">Fresh</th>
                <th class="num">Out</th>
                <th class="num">tok/s</th>
                <th>Flags</th>
              </tr>
            </thead>
            <tbody>
              ${
                timeline.length
                  ? [...timeline]
                      .reverse()
                      .map(
                        (r) => `<tr>
                    <td class="num">${r.index}</td>
                    <td>${fmtTime(r.createdAt)}</td>
                    <td class="mono">${esc(r.model)}</td>
                    <td class="num">${fmtTok(r.contextTokens)} (${r.contextPct}%)</td>
                    <td class="num">${fmtTok(r.cacheReadTokens)}</td>
                    <td class="num">${fmtTok(r.uncachedInputTokens)}</td>
                    <td class="num">${fmtNum(r.outputTokens)}</td>
                    <td class="num">${r.tokensPerSec ?? '—'} ${r.speedSource ? `<span class="badge ${r.speedSource === 'hook' ? 'ok' : ''}">${r.speedSource === 'hook' ? 'hook' : 'est'}</span>` : ''}</td>
                    <td>${r.flags.map((f) => `<span class="badge ${f === 'cache_reset' ? 'warn' : ''}">${esc(f)}${f === 'cache_reset' && r.cacheResetReason ? `: ${esc(r.cacheResetReason)}` : ''}</span>`).join(' ')}</td>
                  </tr>`,
                      )
                      .join('')
                  : '<tr><td colspan="9" class="empty">No requests recorded in this conversation.</td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>
    `
        : ''
    }

    <div class="footer-meta">
      <span>Updated: ${fmtTime(data.generatedAt)}</span>
      <span>Speed samples: ${data.summary.hookSpeedSampleCount} hook, ${data.summary.transcriptSpeedSampleCount} transcript</span>
    </div>
  `;

  root.querySelectorAll<HTMLButtonElement>('button[data-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const d = Number(btn.dataset.days || 7);
      selectedDays = d;
      void refreshData(d, selectedConvId);
    });
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      scope = btn.dataset.scope === 'conversation' ? 'conversation' : 'global';
      render();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.tab;
      if (t === 'overview' || t === 'subagents' || t === 'conversations' || t === 'timeline') {
        activeTab = t;
        render();
      }
    });
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    void refreshData(selectedDays, selectedConvId);
  });

  document.getElementById('btn-auto')?.addEventListener('click', () => {
    toggleAutoRefresh();
  });

  document.getElementById('conv-select')?.addEventListener('change', (ev) => {
    const val = (ev.target as HTMLSelectElement).value;
    selectConversation(val, activeTab === 'timeline' ? 'timeline' : 'overview');
  });

  document.getElementById('chk-include-subagents')?.addEventListener('change', (ev) => {
    includeSubagentsInConvTab = (ev.target as HTMLInputElement).checked;
    render();
  });

  const searchInput = document.getElementById('conv-search') as HTMLInputElement | null;
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      const pos = searchInput.selectionStart ?? searchQuery.length;
      render();
      const restored = document.getElementById('conv-search') as HTMLInputElement | null;
      if (restored) {
        restored.focus();
        restored.setSelectionRange(pos, pos);
      }
    });
  }

  const subSearchInput = document.getElementById('sub-search') as HTMLInputElement | null;
  if (subSearchInput) {
    subSearchInput.addEventListener('input', () => {
      subagentSearchQuery = subSearchInput.value;
      const pos = subSearchInput.selectionStart ?? subagentSearchQuery.length;
      render();
      const restored = document.getElementById('sub-search') as HTMLInputElement | null;
      if (restored) {
        restored.focus();
        restored.setSelectionRange(pos, pos);
      }
    });
  }

  root.querySelectorAll<HTMLButtonElement>('button[data-parent-id]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const pid = btn.dataset.parentId;
      if (!pid) return;
      selectConversation(pid, 'overview');
    });
  });

  root.querySelectorAll<HTMLTableRowElement>('tr[data-conv-id]').forEach((row) => {
    row.addEventListener('click', () => {
      const id = row.dataset.convId || null;
      if (!id) return;
      selectConversation(id, 'timeline');
    });
  });
}

app.ontoolinput = () => {
  if (!data) render();
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    data = result.structuredContent as UsagePayload;
    selectedDays = data.timeframeDays;
    if (data.selectedConversation) {
      selectedConvId = data.selectedConversation.id;
    }
  }
  render();
};

app.onhostcontextchanged = (ctx) => {
  applyContextTheme(ctx);
};

async function init() {
  render();
  let timeoutId: number | null = null;
  try {
    try {
      await app.close();
    } catch {
      // Ignore if not previously connected.
    }
    const transport = new PostMessageTransport(window.parent);
    await Promise.race([
      app.connect(transport),
      new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(() => {
          reject(new Error('Handshake timeout (5000ms) waiting for ui/initialize response'));
        }, 5000);
      }),
    ]);
    if (timeoutId !== null) window.clearTimeout(timeoutId);
    bootStage = 'Connected — loading usage telemetry...';
    applyContextTheme(app.getHostContext());
    render();
    window.setTimeout(() => {
      if (!data && !inFlight) {
        void refreshData(selectedDays, selectedConvId);
      }
    }, 400);
  } catch (err) {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
    try {
      await app.close();
    } catch {
      // Ignore close cleanup errors.
    }
    lastError = err instanceof Error ? err.message : String(err);
    render();
  }
}

void init();
