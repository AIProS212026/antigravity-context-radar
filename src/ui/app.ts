import {
  App,
  PostMessageTransport,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { playWebAudioCue, type SoundKind } from './sound';

type RequestRecord = {
  index: number;
  stepIndex: number;
  createdAt: string | null;
  model: string;
  tier?: 'plan' | 'execution' | 'standard';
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
  idleGapSec?: number | null;
  cacheResetOverheadTokens?: number | null;
};

type ApiRateRule = {
  pattern: string;
  inputPer1M: number;
  cacheReadPer1M: number;
  outputPer1M: number;
};

type ApiEstimatorSettings = {
  enabled: boolean;
  currencySymbol: string;
  rates: ApiRateRule[];
};

type CacheSavings = {
  tokensSaved: number;
  promptTokensTotal: number;
  savedShare: number;
  estimatorEnabled: boolean;
  currencySymbol: string;
  estimatedValueSaved: number | null;
  estimatedTotalApiEquiv: number | null;
  estimatedResetOverheadValue: number | null;
  matchedCacheTokens: number;
  unmatchedCacheTokens: number;
  unmatchedModels: string[];
  isOfflineEstimate: boolean;
};

type CacheResetReasonStat = {
  reason: string;
  count: number;
  share: number;
  overheadTokens: number;
  avgOverheadTokens: number;
  avgIdleGapSec: number | null;
  maxIdleGapSec: number | null;
  estimatedOverheadValue: number | null;
};

type CacheResetEvent = {
  convId: string;
  convTitle: string | null;
  reqIndex: number;
  createdAt: string | null;
  reason: string;
  idleGapSec: number | null;
  prevModel: string;
  model: string;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  prevCacheReadTokens: number;
  overheadTokens: number;
  estimatedOverheadValue: number | null;
};

type CacheDiagnostics = {
  totalResets: number;
  totalOverheadTokens: number;
  avgOverheadTokens: number;
  avgIdleGapSec: number | null;
  maxIdleGapSec: number | null;
  byReason: CacheResetReasonStat[];
  recentResets: CacheResetEvent[];
};

type ModelTierStat = {
  tier: 'plan' | 'execution' | 'standard';
  requests: number;
  requestShare: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  totalPromptTokens: number;
  outputTokens: number;
  outputShare: number;
  cacheHitRate: number;
  warmCacheHitRate: number;
  cacheResets: number;
  models: Array<{ model: string; requests: number }>;
  avgTokensPerSec: number | null;
  medianTokensPerSec: number | null;
  peakTokensPerSec: number | null;
  speedSampleCount: number;
};

type ModelTiersTelemetry = {
  hasPlanExecute: boolean;
  planToExecSwitches: number;
  execToPlanSwitches: number;
  modelSwitches: number;
  multiModelTurns: number;
  tiers: ModelTierStat[];
};

type ContextBurn = {
  avgTokensPerRequest: number | null;
  avgTokensPerTurn: number | null;
  requestsToWarning: number | null;
  requestsToDanger: number | null;
  turnsToWarning: number | null;
  turnsToDanger: number | null;
  warnPct: number;
  dangerPct: number;
};

type ToolStat = {
  name: string;
  calls: number;
  errors: number;
  errorRate: number;
  totalDurationSec: number;
  avgDurationSec: number | null;
  maxDurationSec: number | null;
  totalArgsBytes: number;
};

type SlowToolCall = {
  name: string;
  label: string;
  durationSec: number | null;
  isError: boolean;
  createdAt: string | null;
  convId: string;
  convTitle: string | null;
};

type TimeSplit = {
  llmSec: number;
  toolSec: number;
  subagentSec: number;
  totalSec: number;
  llmPct: number;
  toolPct: number;
  subagentPct: number;
};

type ToolsTelemetry = {
  summary: {
    totalCalls: number;
    uniqueTools: number;
    errorCalls: number;
    errorRate: number;
    totalToolTimeSec: number;
    avgToolDurationSec: number | null;
  };
  byTool: ToolStat[];
  slowest: SlowToolCall[];
  timeSplit: TimeSplit;
};

type LiveState = {
  status: 'running' | 'idle';
  elapsedSec: number | null;
  turnStartedAtMs: number | null;
  lastTurnDurationSec: number | null;
  activeModel: string | null;
  activeTier?: 'plan' | 'execution' | 'standard' | null;
  conversationId: string | null;
};

type ConversationSummary = {
  id: string;
  title: string;
  projectId: string | null;
  projectName: string | null;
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
  cacheResetOverheadTokens?: number;
  lastCacheResetAt: string | null;
  lastCacheResetReason: string | null;
  lastCacheResetReqIndex: number | null;
  requestsSinceLastCacheReset: number | null;
  lastCacheResetOverheadTokens?: number | null;
  lastCacheResetIdleGapSec?: number | null;
  cacheSavings?: CacheSavings;
  activeTier?: string | null;
  currentContextTokens: number;
  currentContextWindow: number;
  currentContextPct: number;
  peakContextTokens: number;
  peakContextWindow: number;
  peakContextPct: number;
  contextBurn?: ContextBurn;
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
  matchedRatePattern?: string | null;
  estimatedValueSaved?: number | null;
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

export type ProjectSummary = {
  id: string;
  name: string;
  folderPath: string | null;
  mainConversations: number;
  subagentRuns: number;
  requests: number;
  mainRequests?: number;
  subagentRequests?: number;
  subagentRequestShare?: number;
  outputTokens: number;
  uncachedInputTokens?: number;
  cacheReadTokens?: number;
  totalPromptTokens?: number;
  cacheHitRate?: number;
  warmCacheHitRate?: number;
  cacheResets?: number;
  cacheResetOverheadTokens?: number;
  toolCalls?: number;
  userTurns?: number;
  peakContextTokens?: number;
  peakContextPct?: number;
  avgTokensPerSec?: number | null;
  medianTokensPerSec?: number | null;
  peakTokensPerSec?: number | null;
  speedSampleCount?: number;
  lastActiveAt: string | null;
  isActive: boolean;
};

type DailyTrendBucket = {
  date: string;
  label: string;
  requests: number;
  mainRequests: number;
  subagentRequests: number;
  outputTokens: number;
  cacheReadTokens: number;
  uncachedInputTokens: number;
  cacheResets: number;
  conversations: number;
};

type DailyTrends = {
  days7: DailyTrendBucket[];
  days30: DailyTrendBucket[];
  total7dRequests: number;
  total7dOutputTokens: number;
  total30dRequests: number;
  total30dOutputTokens: number;
};

type GuardrailAlert = {
  rule: 'low_speed' | 'cache_resets' | 'request_budget';
  severity: 'warn' | 'danger';
  convId: string | null;
  convTitle: string;
  metricValue: number;
  threshold: number;
  message: string;
};

type GuardrailSettings = {
  enabled: boolean;
  minTokensPerSec: number;
  maxCacheResetsPerConv: number;
  maxRequestsPerConv: number;
};

type GuardrailEvaluation = {
  enabled: boolean;
  config: GuardrailSettings;
  alerts: GuardrailAlert[];
  breachedCount: number;
  breachingConversations: number;
};

export type UserSettings = {
  theme: 'auto' | 'light' | 'dark';
  projectScope: 'active' | 'all';
  autoFollowProject: boolean;
  autoRefreshEnabled: boolean;
  autoRefreshSeconds: number;
  defaultTimeframeDays: number;
  compactMode: boolean;
  showSubagentsInConversations: boolean;
  contextWarningPct: number;
  contextDangerPct: number;
  floatingAlwaysOnTop: boolean;
  floatingMode: 'pill' | 'card';
  floatingOpacity: number;
  floatingScope: 'conversation' | 'project' | 'global';
  guardrails: GuardrailSettings;
  apiEstimator: ApiEstimatorSettings;
  sounds: {
    enabled: boolean;
    volume: number;
    onTurnComplete: boolean;
    onError: boolean;
    onContextThreshold: boolean;
    onCacheReset: boolean;
    onSubagentComplete: boolean;
    onGuardrailAlert: boolean;
  };
};

type UsagePayload = {
  generatedAt: string;
  timeframeDays: number;
  timingHookActive: boolean;
  liveState?: LiveState;
  activeProjectId: string | null;
  activeProjectName: string | null;
  activeConversationId: string | null;
  selectedProjectId: string;
  selectedProjectName: string;
  projectFilterMode: 'active' | 'specific' | 'all';
  projects: ProjectSummary[];
  totalConversationsScanned: number;
  totalAllProjectConversations?: number;
  settings?: UserSettings;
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
    cacheResetOverheadTokens?: number;
    lastCacheResetAt: string | null;
    lastCacheResetReason: string | null;
    requestsSinceLastCacheReset: number | null;
    lastCacheResetOverheadTokens?: number | null;
    lastCacheResetIdleGapSec?: number | null;
    cacheSavings?: CacheSavings;
    peakContextTokens: number;
    peakContextWindow: number;
    peakContextPct: number;
    contextBurn?: ContextBurn | null;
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
  tools?: ToolsTelemetry;
  cacheDiagnostics?: CacheDiagnostics;
  modelTiers?: ModelTiersTelemetry;
  dailyTrends?: DailyTrends;
  guardrails?: GuardrailEvaluation;
  byModel: ModelBreakdown[];
  conversations: ConversationSummary[];
  selectedConversation:
    | (ConversationSummary & {
        childSubagents: ConversationSummary[];
        tools?: ToolsTelemetry;
        cacheDiagnostics?: CacheDiagnostics;
        modelTiers?: ModelTiersTelemetry;
        guardrails?: GuardrailEvaluation;
        timelineTotal: number;
        timelineTruncated: boolean;
        timeline: RequestRecord[];
      })
    | null;
};

type StandaloneConfig = {
  token: string;
  alwaysOnTop?: boolean;
};

const DEFAULT_API_RATES: ApiRateRule[] = [
  { pattern: 'gemini-4-neon', inputPer1M: 2.5, cacheReadPer1M: 0.25, outputPer1M: 15.0 },
  { pattern: 'gemini-4-hydrogen', inputPer1M: 1.25, cacheReadPer1M: 0.125, outputPer1M: 10.0 },
  { pattern: 'gemini-3.8-flash', inputPer1M: 0.3, cacheReadPer1M: 0.03, outputPer1M: 2.5 },
  { pattern: 'gemini-2.5-pro', inputPer1M: 1.25, cacheReadPer1M: 0.125, outputPer1M: 10.0 },
  { pattern: 'gemini-2.5-flash', inputPer1M: 0.3, cacheReadPer1M: 0.03, outputPer1M: 2.5 },
  { pattern: 'claude-opus', inputPer1M: 15.0, cacheReadPer1M: 1.5, outputPer1M: 75.0 },
  { pattern: 'claude-sonnet', inputPer1M: 3.0, cacheReadPer1M: 0.3, outputPer1M: 15.0 },
  { pattern: 'gpt-4o', inputPer1M: 2.5, cacheReadPer1M: 1.25, outputPer1M: 10.0 },
];

const DEFAULT_SETTINGS: UserSettings = {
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

const standaloneCfg: StandaloneConfig | null =
  ((window as unknown as { __CR_STANDALONE__?: StandaloneConfig }).__CR_STANDALONE__) || null;

const app = standaloneCfg ? null : new App({ name: 'Context Radar', version: '1.3.0' }, {});

let data: UsagePayload | null = null;
let settings: UserSettings = structuredClone(DEFAULT_SETTINGS);
let draftRates: ApiRateRule[] | null = null;
let ratesDirty = false;
let settingsInitialized = false;
let hostContextCache: ReturnType<App['getHostContext']> | undefined;

let scope: 'global' | 'conversation' = 'global';
let activeTab:
  | 'overview'
  | 'projects'
  | 'cache'
  | 'tools'
  | 'subagents'
  | 'conversations'
  | 'timeline'
  | 'settings' = 'overview';
let trendWindow: 7 | 30 = 7;
let lastExportResult: { filename: string; filePath: string; content: string; format: string } | null =
  null;
let selectedDays = 7;
let selectedConvId: string | null = null;
let projectFilter: string = 'active';
let projectFilterInitialized = false;
let userPinnedConv = false;
let lastFetchAtMs = 0;
let lastTrackedProjectId: string | null = null;
let searchQuery = '';
let subagentSearchQuery = '';
let toolSearchQuery = '';
let includeSubagentsInConvTab = false;
let autoRefresh = false;
let autoTimer: number | null = null;
let inFlight = false;
let lastError: string | null = null;
let statusNotice: string | null = null;
let bootStage = 'Connecting to Antigravity host...';
const sdkErrors: string[] = [];
const seenMessages: string[] = [];

let prevSnapshot: {
  cacheResets: number;
  subagentRuns: number;
  contextPct: number;
  guardrailAlertKeys: string;
} | null = null;

if (!standaloneCfg) {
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

  if (app) {
    app.onerror = (err) => {
      if (sdkErrors.length < 10) {
        sdkErrors.push(err instanceof Error ? err.message : String(err));
      }
      if (!data && !lastError) {
        render();
      }
    };
  }
}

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

function fmtRelativeAge(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '—';
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (sec < 60) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function fmtResetReason(reason: string | null | undefined): string {
  if (reason === 'compaction') return 'compact';
  if (reason === 'model_switch') return 'model switch';
  if (reason === 'idle_ttl_15m') return 'idle ≥15m';
  if (reason === 'idle_ttl_5m') return 'idle 5–15m';
  if (reason === 'prefix_change') return 'prefix change';
  if (reason === 'ttl_or_prefix_change') return 'TTL/prefix';
  return reason || '';
}

function fmtCurrency(val: number | null | undefined, sym = '$'): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const s = sym || '$';
  if (val > 0 && val < 0.01) return `${s}${val.toFixed(4)}`;
  return `${s}${val.toFixed(2)}`;
}

function fmtGap(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) {
    const remS = Math.round(sec % 60);
    return remS >= 10 ? `${m}m ${remS}s` : `${m}m`;
  }
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h}h ${remM}m`;
}

function renderTierBadge(tier: string | null | undefined): string {
  if (tier === 'plan') return '<span class="badge plan">Plan</span>';
  if (tier === 'execution') return '<span class="badge exec">Exec</span>';
  return '<span class="badge">Standard</span>';
}

function renderModelTiersPanel(tiersData: ModelTiersTelemetry | undefined): string {
  if (!tiersData || !tiersData.tiers?.length) return '';
  if (!tiersData.hasPlanExecute && tiersData.tiers.length <= 1) return '';
  const tierColors: Record<string, string> = {
    plan: '#a78bfa',
    execution: '#38bdf8',
    standard: '#64748b',
  };
  const tierLabels: Record<string, string> = {
    plan: 'Plan Mode',
    execution: 'Execution Mode',
    standard: 'Standard Turns',
  };

  return `
    <div class="panel">
      <div class="panel-title">
        <span>Model Tiers (Plan vs. Execution)</span>
        <div class="controls">
          ${tiersData.planToExecSwitches > 0 ? `<span class="badge plan">${fmtNum(tiersData.planToExecSwitches)} plan&rarr;exec</span>` : ''}
          ${tiersData.execToPlanSwitches > 0 ? `<span class="badge exec">${fmtNum(tiersData.execToPlanSwitches)} exec&rarr;plan</span>` : ''}
          ${tiersData.multiModelTurns > 0 ? `<span class="badge">${fmtNum(tiersData.multiModelTurns)} multi-model turns</span>` : ''}
        </div>
      </div>
      <div class="split-bar" style="margin-bottom:8px" role="img" aria-label="Output share across Plan, Execution, and Standard tiers">
        ${tiersData.tiers
          .filter((t) => t.outputShare > 0)
          .map(
            (t) =>
              `<div class="split-seg" style="width:${(t.outputShare * 100).toFixed(1)}%;background:${tierColors[t.tier] || '#64748b'}" title="${tierLabels[t.tier] || t.tier}: ${fmtPct(t.outputShare)} output"></div>`,
          )
          .join('')}
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Tier</th>
              <th class="num">Req</th>
              <th class="num">Output (Share)</th>
              <th class="num">Warm Cache</th>
              <th class="num">Resets</th>
              <th class="num">Avg tok/s</th>
              <th>Models</th>
            </tr>
          </thead>
          <tbody>
            ${tiersData.tiers
              .map((t) => {
                const modelsHtml = t.models
                  .map((m) => `<span class="mono">${esc(m.model)}</span> (${fmtNum(m.requests)})`)
                  .join(', ');
                return `<tr>
                  <td>${renderTierBadge(t.tier)}</td>
                  <td class="num">${fmtNum(t.requests)} (${fmtPct(t.requestShare)})</td>
                  <td class="num">${fmtTok(t.outputTokens)} (${fmtPct(t.outputShare)})</td>
                  <td class="num">${fmtPct(t.warmCacheHitRate)}</td>
                  <td class="num">${fmtNum(t.cacheResets)}</td>
                  <td class="num">${t.avgTokensPerSec ?? '—'}</td>
                  <td>${modelsHtml || '—'}</td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderCacheTab(
  savings: CacheSavings | undefined,
  diagnostics: CacheDiagnostics | undefined,
): string {
  const sav: CacheSavings = savings || {
    tokensSaved: 0,
    promptTokensTotal: 0,
    savedShare: 0,
    estimatorEnabled: settings.apiEstimator.enabled,
    currencySymbol: settings.apiEstimator.currencySymbol || '$',
    estimatedValueSaved: null,
    estimatedTotalApiEquiv: null,
    estimatedResetOverheadValue: null,
    matchedCacheTokens: 0,
    unmatchedCacheTokens: 0,
    unmatchedModels: [],
    isOfflineEstimate: true,
  };
  const diag: CacheDiagnostics = diagnostics || {
    totalResets: 0,
    totalOverheadTokens: 0,
    avgOverheadTokens: 0,
    avgIdleGapSec: null,
    maxIdleGapSec: null,
    byReason: [],
    recentResets: [],
  };

  const reasonColors: Record<string, string> = {
    idle_ttl_15m: '#f59e0b',
    idle_ttl_5m: '#fbbf24',
    model_switch: '#a78bfa',
    compaction: '#38bdf8',
    prefix_change: '#ef4444',
    ttl_or_prefix_change: '#94a3b8',
  };

  return `
    <div class="panel">
      <div class="panel-title">
        <span>Cache Savings &amp; Offline API-Equivalent Estimator</span>
        <div class="controls">
          <span class="badge ok">${fmtTok(sav.tokensSaved)} cached (${fmtPct(sav.savedShare)})</span>
          ${
            !sav.estimatorEnabled
              ? `<button type="button" data-open-settings-est="1" class="btn-outline btn-sm">Enable API Estimator in Settings</button>`
              : `<span class="badge accent">Est. Saved*: ~${esc(fmtCurrency(sav.estimatedValueSaved, sav.currencySymbol))}</span>`
          }
        </div>
      </div>
      <div class="kpi-grid">
        <div class="card">
          <div class="card-label"><span>Tokens Saved by Cache</span><span class="badge ok">${fmtPct(sav.savedShare)}</span></div>
          <div class="card-value">${fmtTok(sav.tokensSaved)}</div>
          <div class="card-sub">Out of ${fmtTok(sav.promptTokensTotal)} total prompt tokens</div>
        </div>
        <div class="card">
          <div class="card-label"><span>Reset Uncached Overhead</span><span class="badge ${diag.totalResets > 0 ? 'warn' : 'ok'}">${fmtNum(diag.totalResets)} resets</span></div>
          <div class="card-value">${fmtTok(diag.totalOverheadTokens)}</div>
          <div class="card-sub">Avg ${fmtTok(diag.avgOverheadTokens)}/reset${diag.avgIdleGapSec !== null ? ` &middot; Avg gap ${fmtGap(diag.avgIdleGapSec)}` : ''}</div>
        </div>
        <div class="card">
          <div class="card-label"><span>API-Equivalent Value*</span><span class="badge">${sav.estimatorEnabled ? 'Offline Est.' : 'Disabled'}</span></div>
          <div class="card-value">${sav.estimatorEnabled ? `~${esc(fmtCurrency(sav.estimatedValueSaved, sav.currencySymbol))}` : '—'}</div>
          <div class="card-sub">${
            sav.estimatorEnabled
              ? `Total est: ~${esc(fmtCurrency(sav.estimatedTotalApiEquiv, sav.currencySymbol))} &middot; Reset cost: ~${esc(fmtCurrency(sav.estimatedResetOverheadValue, sav.currencySymbol))}`
              : 'Optional per-model rate estimator in Settings'
          }</div>
        </div>
      </div>
      ${
        sav.estimatorEnabled
          ? `<div class="disclaimer-note" style="margin-top:8px">* <strong>Offline API-rate estimate:</strong> Computed locally from your configurable per-1M token rate rules in Settings, not Antigravity subscription billing.${
              sav.unmatchedModels.length
                ? ` Unmatched models (not included in currency total): <span class="mono">${esc(sav.unmatchedModels.join(', '))}</span>.`
                : ''
            }</div>`
          : ''
      }
    </div>

    <div class="panel">
      <div class="panel-title">
        <span>Cache Reset Root-Cause &amp; Idle-Gap Breakdown</span>
        ${diag.maxIdleGapSec !== null ? `<span class="badge">Max idle gap: ${fmtGap(diag.maxIdleGapSec)}</span>` : ''}
      </div>
      ${
        diag.byReason.length
          ? `
        <div class="split-bar" style="margin-bottom:8px" role="img" aria-label="Cache reset breakdown by root cause">
          ${diag.byReason
            .filter((r) => r.share > 0)
            .map(
              (r) =>
                `<div class="split-seg" style="width:${(r.share * 100).toFixed(1)}%;background:${reasonColors[r.reason] || '#94a3b8'}" title="${fmtResetReason(r.reason)}: ${r.count} resets (${fmtPct(r.share)})"></div>`,
            )
            .join('')}
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Cause</th>
                <th class="num">Resets</th>
                <th class="num">Share</th>
                <th class="num">Uncached Overhead</th>
                <th class="num">Avg Overhead</th>
                <th class="num">Avg Gap</th>
                <th class="num">Max Gap</th>
                ${sav.estimatorEnabled ? '<th class="num">Est. Overhead*</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${diag.byReason
                .map(
                  (r) => `<tr>
                <td><span class="dot" style="background:${reasonColors[r.reason] || '#94a3b8'}"></span>${esc(fmtResetReason(r.reason))} <span class="mono" style="font-size:10.5px;color:var(--text-tertiary)">(${esc(r.reason)})</span></td>
                <td class="num">${fmtNum(r.count)}</td>
                <td class="num">${fmtPct(r.share)}</td>
                <td class="num">${fmtTok(r.overheadTokens)}</td>
                <td class="num">${fmtTok(r.avgOverheadTokens)}</td>
                <td class="num">${fmtGap(r.avgIdleGapSec)}</td>
                <td class="num">${fmtGap(r.maxIdleGapSec)}</td>
                ${sav.estimatorEnabled ? `<td class="num">${esc(fmtCurrency(r.estimatedOverheadValue, sav.currencySymbol))}</td>` : ''}
              </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `
          : '<div class="empty">No cache resets recorded in this scope.</div>'
      }
    </div>

    <div class="panel">
      <div class="panel-title"><span>Recent Cache Resets (Latest 20)</span></div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Conversation</th>
              <th class="num">Req #</th>
              <th>Cause</th>
              <th class="num">Idle Gap</th>
              <th>Model</th>
              <th class="num">Prev Cached</th>
              <th class="num">Fresh / Overhead</th>
              ${sav.estimatorEnabled ? '<th class="num">Est. Cost*</th>' : ''}
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            ${
              diag.recentResets.length
                ? diag.recentResets
                    .map(
                      (ev) => `<tr class="clickable" data-conv-id="${esc(ev.convId)}">
                  <td style="max-width:220px;overflow:hidden;text-overflow:ellipsis">${esc(ev.convTitle || ev.convId.slice(0, 8))}</td>
                  <td class="num">#${ev.reqIndex}</td>
                  <td><span class="badge warn">${esc(fmtResetReason(ev.reason))}</span></td>
                  <td class="num">${fmtGap(ev.idleGapSec)}</td>
                  <td class="mono">${ev.prevModel !== ev.model ? `${esc(ev.prevModel)} &rarr; ${esc(ev.model)}` : esc(ev.model)}</td>
                  <td class="num">${fmtTok(ev.prevCacheReadTokens)}</td>
                  <td class="num">${fmtTok(ev.uncachedInputTokens)} (+${fmtTok(ev.overheadTokens)})</td>
                  ${sav.estimatorEnabled ? `<td class="num">${esc(fmtCurrency(ev.estimatedOverheadValue, sav.currencySymbol))}</td>` : ''}
                  <td>${fmtTime(ev.createdAt)}</td>
                </tr>`,
                    )
                    .join('')
                : `<tr><td colspan="${sav.estimatorEnabled ? 9 : 8}" class="empty">No cache resets recorded in this scope.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function fmtSec(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  if (sec < 60) return `${sec.toFixed(1).replace(/\.0$/, '')}s`;
  const m = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${m}m ${rem}s`;
}

function renderTimeSplitPanel(split: TimeSplit | undefined, compactHeading = false): string {
  if (!split || split.totalSec <= 0) {
    return compactHeading
      ? ''
      : '<div class="panel"><div class="panel-title"><span>Turn Time Split</span></div><div class="empty">No turn timing samples recorded in this scope yet.</div></div>';
  }
  return `
    <div class="panel">
      <div class="panel-title">
        <span>Turn Time Split (${fmtSec(split.totalSec)} total)</span>
        <div class="legend">
          <span><span class="dot" style="background:#38bdf8"></span>LLM ${split.llmPct}% (${fmtSec(split.llmSec)})</span>
          <span><span class="dot" style="background:#f59e0b"></span>Tools ${split.toolPct}% (${fmtSec(split.toolSec)})</span>
          ${split.subagentSec > 0 ? `<span><span class="dot" style="background:#10b981"></span>Subagents ${split.subagentPct}% (${fmtSec(split.subagentSec)})</span>` : ''}
        </div>
      </div>
      <div class="split-bar" role="img" aria-label="Wall-clock time split between LLM generation, tools, and subagents">
        ${split.llmPct > 0 ? `<div class="split-seg" style="width:${split.llmPct}%;background:#38bdf8" title="LLM Generation: ${split.llmPct}% (${fmtSec(split.llmSec)})"></div>` : ''}
        ${split.toolPct > 0 ? `<div class="split-seg" style="width:${split.toolPct}%;background:#f59e0b" title="Tool Execution: ${split.toolPct}% (${fmtSec(split.toolSec)})"></div>` : ''}
        ${split.subagentPct > 0 ? `<div class="split-seg" style="width:${split.subagentPct}%;background:#10b981" title="Subagents: ${split.subagentPct}% (${fmtSec(split.subagentSec)})"></div>` : ''}
      </div>
    </div>
  `;
}

function applyUserTheme() {
  const rootEl = document.documentElement;
  if (settings.theme === 'light' || settings.theme === 'dark') {
    rootEl.setAttribute('data-theme-mode', 'override');
    rootEl.setAttribute('data-theme', settings.theme);
    rootEl.style.colorScheme = settings.theme;
  } else {
    rootEl.setAttribute('data-theme-mode', 'auto');
    if (hostContextCache) {
      if (hostContextCache.theme) {
        applyDocumentTheme(hostContextCache.theme);
        rootEl.setAttribute('data-theme', hostContextCache.theme);
      }
      if (hostContextCache.styles?.variables) {
        applyHostStyleVariables(hostContextCache.styles.variables);
      }
    } else {
      const prefersLight =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-color-scheme: light)').matches;
      const fallback = prefersLight ? 'light' : 'dark';
      rootEl.setAttribute('data-theme', fallback);
      rootEl.style.colorScheme = fallback;
    }
  }
  rootEl.setAttribute('data-compact', settings.compactMode ? 'true' : 'false');
}

function applyContextTheme(ctx: ReturnType<App['getHostContext']>) {
  hostContextCache = ctx;
  applyUserTheme();
}

function notifyNotice(msg: string) {
  statusNotice = msg;
  render();
  window.setTimeout(() => {
    if (statusNotice === msg) {
      statusNotice = null;
      render();
    }
  }, 3500);
}

function configureAutoRefreshTimer(enabled: boolean) {
  autoRefresh = enabled;
  if (autoTimer !== null) {
    window.clearInterval(autoTimer);
    autoTimer = null;
  }
  const shouldPoll = autoRefresh || settings.autoFollowProject;
  if (shouldPoll) {
    const ms = autoRefresh
      ? Math.max(3, Number(settings.autoRefreshSeconds || 5)) * 1000
      : 4000;
    autoTimer = window.setInterval(() => {
      void refreshData(selectedDays, userPinnedConv ? selectedConvId : null, { silent: true });
    }, ms);
  }
}

async function apiFetchUsage(
  days: number,
  convId: string | null,
  projFilter: string = projectFilter,
): Promise<UsagePayload | null> {
  if (standaloneCfg) {
    const qs = new URLSearchParams({ days: String(days), projectId: projFilter });
    if (convId) qs.set('conversationId', convId);
    let resp: Response;
    try {
      resp = await fetch(`/api/usage?${qs.toString()}`, {
        headers: { 'x-cr-token': standaloneCfg.token },
      });
    } catch {
      throw new Error(
        'Disconnected from Context Radar server — reopen Full Window from Antigravity.',
      );
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching telemetry`);
    return (await resp.json()) as UsagePayload;
  }
  if (!app) return null;
  const res = await app.callServerTool({
    name: 'refresh_radar_data',
    arguments: {
      days,
      projectId: projFilter,
      ...(convId ? { conversationId: convId } : {}),
    },
  });
  return (res?.structuredContent as UsagePayload) || null;
}

async function apiSaveSettings(
  patch: Partial<UserSettings> & {
    sounds?: Partial<UserSettings['sounds']>;
    apiEstimator?: Partial<UserSettings['apiEstimator']>;
    guardrails?: Partial<UserSettings['guardrails']>;
  },
) {
  settings = {
    ...settings,
    ...patch,
    guardrails: {
      ...settings.guardrails,
      ...(patch.guardrails || {}),
    },
    apiEstimator: {
      ...settings.apiEstimator,
      ...(patch.apiEstimator || {}),
    },
    sounds: {
      ...settings.sounds,
      ...(patch.sounds || {}),
    },
  };
  applyUserTheme();
  render();

  try {
    if (standaloneCfg) {
      const resp = await fetch('/api/settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cr-token': standaloneCfg.token,
        },
        body: JSON.stringify({ settings: patch }),
      });
      if (resp.ok) {
        const out = (await resp.json()) as { settings?: UserSettings };
        if (out.settings) settings = out.settings;
      }
    } else if (app) {
      const res = await app.callServerTool({
        name: 'save_radar_settings',
        arguments: { settings: patch },
      });
      const out = res?.structuredContent as { settings?: UserSettings } | undefined;
      if (out?.settings) settings = out.settings;
    }
    if (patch.apiEstimator && patch.apiEstimator.rates) {
      draftRates = structuredClone(settings.apiEstimator.rates);
      ratesDirty = false;
    }
    applyUserTheme();
    render();
    if (patch.apiEstimator || patch.guardrails) {
      void refreshData(selectedDays, userPinnedConv ? selectedConvId : null, { silent: true });
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    render();
  }
}

async function apiExportReport(format: 'markdown' | 'json' | 'csv') {
  try {
    let out: {
      ok?: boolean;
      filename?: string;
      filePath?: string;
      format?: string;
      mimeType?: string;
      content?: string;
    } | null = null;
    if (standaloneCfg) {
      const resp = await fetch('/api/export', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cr-token': standaloneCfg.token,
        },
        body: JSON.stringify({
          format,
          scope,
          days: selectedDays,
          conversationId: userPinnedConv ? selectedConvId : null,
          projectId: projectFilter,
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status} exporting report`);
      out = (await resp.json()) as typeof out;
    } else if (app) {
      const res = await app.callServerTool({
        name: 'export_radar_report',
        arguments: {
          format,
          scope,
          days: selectedDays,
          projectId: projectFilter,
          ...(userPinnedConv && selectedConvId ? { conversationId: selectedConvId } : {}),
        },
      });
      out = (res?.structuredContent as typeof out) || null;
    }

    if (out?.content && out?.filename) {
      try {
        const blob = new Blob([out.content], {
          type: out.mimeType || 'text/plain;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = out.filename;
        a.style.display = 'none';
        document.body?.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        // Sandboxed iframe may block client downloads; server export filePath is saved cleanly.
      }
      lastExportResult = {
        filename: out.filename,
        filePath: out.filePath || out.filename,
        content: out.content,
        format: out.format || format,
      };
      notifyNotice(`Exported ${out.filename}`);
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    render();
  }
}

async function apiPlaySound(kind: SoundKind, volume = settings.sounds.volume) {
  const playedWeb = playWebAudioCue(kind, volume);
  if (playedWeb) return;
  try {
    if (standaloneCfg) {
      await fetch('/api/sound', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cr-token': standaloneCfg.token,
        },
        body: JSON.stringify({ kind, volume }),
      });
    } else if (app) {
      await app.callServerTool({
        name: 'play_radar_sound',
        arguments: { kind, volume },
      });
    }
  } catch {
    // Ignore audio errors.
  }
}

async function apiOpenFloating(mode: 'widget' | 'window' = 'widget') {
  if (!app) return;
  try {
    const res = await app.callServerTool({
      name: 'open_floating_radar',
      arguments: { mode },
    });
    const out = res?.structuredContent as { mode?: string; browser?: string } | undefined;
    notifyNotice(
      out?.mode === 'widget'
        ? 'Floating HUD object launched'
        : `Floating window opened (${out?.browser || 'browser'})`,
    );
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    render();
  }
}

async function apiCloseFloating() {
  if (!app) return;
  try {
    const res = await app.callServerTool({
      name: 'close_floating_radar',
      arguments: {},
    });
    const out = res?.structuredContent as { closed?: boolean } | undefined;
    notifyNotice(out?.closed ? 'Floating HUD closed' : 'Floating HUD was not running');
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    render();
  }
}

async function apiTogglePin() {
  if (!standaloneCfg) return;
  const next = !settings.floatingAlwaysOnTop;
  settings = { ...settings, floatingAlwaysOnTop: next };
  render();
  try {
    const resp = await fetch('/api/pin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-cr-token': standaloneCfg.token,
      },
      body: JSON.stringify({ alwaysOnTop: next }),
    });
    if (resp.ok) {
      const out = (await resp.json()) as { alwaysOnTop?: boolean };
      if (typeof out.alwaysOnTop === 'boolean') {
        settings.floatingAlwaysOnTop = out.alwaysOnTop;
      }
      notifyNotice(settings.floatingAlwaysOnTop ? 'Pinned on top' : 'Unpinned');
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    render();
  }
}

function handlePayloadUpdate(next: UsagePayload) {
  if (next.settings && !settingsInitialized) {
    settings = next.settings;
    settingsInitialized = true;
    if (!ratesDirty) {
      draftRates = structuredClone(settings.apiEstimator?.rates || DEFAULT_API_RATES);
    }
    includeSubagentsInConvTab = settings.showSubagentsInConversations;
    if (!projectFilterInitialized) {
      projectFilter =
        next.projectFilterMode === 'all'
          ? 'all'
          : next.projectFilterMode === 'specific'
            ? next.selectedProjectId
            : 'active';
      projectFilterInitialized = true;
    }
    applyUserTheme();
    configureAutoRefreshTimer(standaloneCfg ? true : settings.autoRefreshEnabled);
  } else if (next.settings && !ratesDirty) {
    draftRates = structuredClone(next.settings.apiEstimator?.rates || DEFAULT_API_RATES);
  }

  const nextProjKey = next.selectedProjectId || next.activeProjectId || null;
  if (lastTrackedProjectId && nextProjKey && lastTrackedProjectId !== nextProjKey) {
    prevSnapshot = null;
  }
  lastTrackedProjectId = nextProjKey;

  const nextCtxPct = next.selectedConversation?.currentContextPct ?? next.summary.peakContextPct;
  const nextGuardKeys = (next.guardrails?.alerts || [])
    .map((a) => `${a.rule}:${a.convId || 'scope'}`)
    .sort()
    .join(',');

  if (prevSnapshot && settings.sounds.enabled && settings.sounds.volume > 0) {
    if (
      settings.sounds.onContextThreshold &&
      ((prevSnapshot.contextPct < settings.contextDangerPct &&
        nextCtxPct >= settings.contextDangerPct) ||
        (prevSnapshot.contextPct < settings.contextWarningPct &&
          nextCtxPct >= settings.contextWarningPct))
    ) {
      void apiPlaySound('context_threshold', settings.sounds.volume);
    } else if (
      settings.sounds.onCacheReset &&
      next.summary.cacheResets > prevSnapshot.cacheResets
    ) {
      void apiPlaySound('cache_reset', settings.sounds.volume);
    } else if (
      settings.sounds.onSubagentComplete &&
      next.summary.subagentRuns > prevSnapshot.subagentRuns
    ) {
      void apiPlaySound('subagent_complete', settings.sounds.volume);
    } else if (
      settings.sounds.onGuardrailAlert &&
      nextGuardKeys &&
      nextGuardKeys !== prevSnapshot.guardrailAlertKeys
    ) {
      void apiPlaySound('guardrail_alert', settings.sounds.volume);
    }
  }

  prevSnapshot = {
    cacheResets: next.summary.cacheResets,
    subagentRuns: next.summary.subagentRuns,
    contextPct: nextCtxPct,
    guardrailAlertKeys: nextGuardKeys,
  };

  data = next;
  selectedDays = next.timeframeDays;
  selectedConvId = next.selectedConversation ? next.selectedConversation.id : null;
}

async function refreshData(
  days = selectedDays,
  convId = userPinnedConv ? selectedConvId : null,
  opts: { silent?: boolean; projFilter?: string } = {},
) {
  if (inFlight) return;
  inFlight = true;
  lastFetchAtMs = Date.now();
  const projFilter = opts.projFilter ?? projectFilter;
  if (!opts.silent) {
    lastError = null;
    render();
  }
  try {
    const next = await apiFetchUsage(days, convId, projFilter);
    if (next) {
      lastError = null;
      handlePayloadUpdate(next);
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
  } finally {
    inFlight = false;
    render();
  }
}

function selectConversation(id: string, tab: 'overview' | 'timeline' = 'timeline') {
  userPinnedConv = true;
  selectedConvId = id;
  scope = 'conversation';
  activeTab = tab;
  void refreshData(selectedDays, id);
}

function selectProjectFilter(nextFilter: string) {
  projectFilter = nextFilter;
  projectFilterInitialized = true;
  userPinnedConv = false;
  selectedConvId = null;
  prevSnapshot = null;
  void refreshData(selectedDays, null, { projFilter: nextFilter });
}

function toggleAutoRefresh() {
  configureAutoRefreshTimer(!autoRefresh);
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

function renderDailyRequestsChart(buckets: DailyTrendBucket[]): string {
  if (!buckets.length) return '<div class="empty">No daily request activity recorded.</div>';
  const w = 440;
  const h = 155;
  const padL = 38;
  const padR = 10;
  const padT = 10;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxReq = Math.max(...buckets.map((b) => b.requests), 1);
  const slotW = plotW / buckets.length;
  const barW = Math.max(2, slotW - (buckets.length > 14 ? 2 : 5));

  const bars = buckets
    .map((b, i) => {
      const x = padL + i * slotW + (slotW - barW) / 2;
      const totalH = (b.requests / maxReq) * plotH;
      const mainH = (b.mainRequests / maxReq) * plotH;
      const subH = Math.max(0, totalH - mainH);
      const yMain = padT + plotH - mainH;
      const ySub = yMain - subH;
      const tip = `${b.date}: ${b.requests} req (${b.mainRequests} main, ${b.subagentRequests} subagents) · ${b.conversations} conv`;
      return `<g>
        <title>${esc(tip)}</title>
        <rect x="${x.toFixed(1)}" y="${yMain.toFixed(1)}" width="${barW.toFixed(1)}" height="${mainH.toFixed(1)}" fill="#38bdf8" rx="1"/>
        ${subH > 0 ? `<rect x="${x.toFixed(1)}" y="${ySub.toFixed(1)}" width="${barW.toFixed(1)}" height="${subH.toFixed(1)}" fill="#10b981" rx="1"/>` : ''}
      </g>`;
    })
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="Daily request volume">
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.2"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.2"/>
    <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">${fmtNum(maxReq)}</text>
    <text x="${padL - 4}" y="${padT + plotH}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">0</text>
    <text x="${padL}" y="${h - 5}" font-size="10" fill="currentColor" opacity="0.65">${esc(buckets[0].label)}</text>
    <text x="${w - padR}" y="${h - 5}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">${esc(buckets[buckets.length - 1].label)}</text>
    ${bars}
  </svg>`;
}

function renderDailyOutputChart(buckets: DailyTrendBucket[]): string {
  if (!buckets.length) return '<div class="empty">No daily output recorded.</div>';
  const w = 440;
  const h = 155;
  const padL = 38;
  const padR = 10;
  const padT = 10;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxOut = Math.max(...buckets.map((b) => b.outputTokens), 1);
  const slotW = plotW / buckets.length;
  const barW = Math.max(2, slotW - (buckets.length > 14 ? 2 : 5));

  const bars = buckets
    .map((b, i) => {
      const x = padL + i * slotW + (slotW - barW) / 2;
      const barH = (b.outputTokens / maxOut) * plotH;
      const y = padT + plotH - barH;
      const tip = `${b.date}: ${fmtTok(b.outputTokens)} output · ${fmtTok(b.cacheReadTokens)} cached · ${b.cacheResets} resets`;
      return `<g>
        <title>${esc(tip)}</title>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" fill="#a78bfa" fill-opacity="0.55" rx="1"/>
      </g>`;
    })
    .join('');

  const pts = buckets
    .map((b, i) => {
      const cx = padL + i * slotW + slotW / 2;
      const cy = padT + plotH - (b.outputTokens / maxOut) * plotH;
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    })
    .join(' ');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="Daily output tokens">
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.2"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.2"/>
    <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">${esc(fmtTok(maxOut))}</text>
    <text x="${padL - 4}" y="${padT + plotH}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">0</text>
    <text x="${padL}" y="${h - 5}" font-size="10" fill="currentColor" opacity="0.65">${esc(buckets[0].label)}</text>
    <text x="${w - padR}" y="${h - 5}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.65">${esc(buckets[buckets.length - 1].label)}</text>
    ${bars}
    ${buckets.length > 1 ? `<polyline fill="none" stroke="#a78bfa" stroke-width="2" points="${pts}"/>` : ''}
  </svg>`;
}

function renderProjectsTab(projects: ProjectSummary[], trends: DailyTrends | undefined): string {
  const buckets = trendWindow === 30 ? trends?.days30 || [] : trends?.days7 || [];
  const totalReqs =
    trendWindow === 30 ? (trends?.total30dRequests ?? 0) : (trends?.total7dRequests ?? 0);
  const totalOut =
    trendWindow === 30 ? (trends?.total30dOutputTokens ?? 0) : (trends?.total7dOutputTokens ?? 0);

  return `
    <div class="panel">
      <div class="panel-title">
        <span>Daily Activity Trends (${trendWindow}d &middot; ${fmtNum(totalReqs)} req &middot; ${fmtTok(totalOut)} out)</span>
        <div class="pill-group" role="group" aria-label="Trend window">
          <button type="button" data-trend-days="7" class="btn-sm ${trendWindow === 7 ? 'active' : ''}">7d</button>
          <button type="button" data-trend-days="30" class="btn-sm ${trendWindow === 30 ? 'active' : ''}">30d</button>
        </div>
      </div>
      <div class="chart-grid">
        <div>
          <div class="panel-title" style="font-size:11.5px;margin-bottom:4px">
            <span>Requests per Day</span>
            <div class="legend">
              <span><span class="dot" style="background:#38bdf8"></span>Main</span>
              <span><span class="dot" style="background:#10b981"></span>Subagents</span>
            </div>
          </div>
          ${renderDailyRequestsChart(buckets)}
        </div>
        <div>
          <div class="panel-title" style="font-size:11.5px;margin-bottom:4px">
            <span>Output Tokens per Day</span>
            <div class="legend">
              <span><span class="dot" style="background:#a78bfa"></span>Output tok</span>
            </div>
          </div>
          ${renderDailyOutputChart(buckets)}
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">
        <span>Projects Comparison (${projects.length})</span>
        <span class="badge">Click any project to inspect</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Project</th>
              <th class="num">Convs</th>
              <th class="num">Subagent Share</th>
              <th class="num">Requests</th>
              <th class="num">Output</th>
              <th class="num">Warm Cache</th>
              <th class="num">Resets</th>
              <th class="num">Avg tok/s</th>
              <th>Last Active</th>
            </tr>
          </thead>
          <tbody>
            ${
              projects.length
                ? projects
                    .map(
                      (p) => `<tr class="clickable ${p.id === data?.selectedProjectId ? 'selected-row' : ''}" data-select-project="${esc(p.id)}">
                  <td>
                    <div>${esc(p.name)} ${p.isActive ? '<span class="badge ok">Active</span>' : ''}</div>
                    ${p.folderPath ? `<div class="mono" style="font-size:10.5px;color:var(--text-tertiary)">${esc(p.folderPath)}</div>` : ''}
                  </td>
                  <td class="num">${fmtNum(p.mainConversations)}</td>
                  <td class="num">${fmtPct(p.subagentRequestShare ?? 0)}</td>
                  <td class="num">${fmtNum(p.requests)}</td>
                  <td class="num">${fmtTok(p.outputTokens)}</td>
                  <td class="num">${fmtPct(p.warmCacheHitRate ?? 0)}</td>
                  <td class="num">${fmtNum(p.cacheResets ?? 0)}</td>
                  <td class="num">${p.avgTokensPerSec ?? '—'}</td>
                  <td>${p.lastActiveAt ? esc(fmtRelativeAge(p.lastActiveAt)) : '—'}</td>
                </tr>`,
                    )
                    .join('')
                : '<tr><td colspan="9" class="empty">No workspace projects detected.</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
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
                ? `<button type="button" class="btn-outline btn-sm" data-parent-id="${esc(sel.parentConversationId)}">&larr; Parent: ${esc(sel.parentTitle || sel.parentConversationId.slice(0, 8))}</button>`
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

function renderSettingsPage(): string {
  const snd = settings.sounds;
  const volPct = Math.round(snd.volume * 100);
  const opPct = Math.round(settings.floatingOpacity * 100);
  const soundTriggers: Array<[keyof UserSettings['sounds'], SoundKind, string, string]> = [
    ['onTurnComplete', 'turn_complete', 'Turn Complete', 'Plays via Stop hook when a turn finishes normally'],
    ['onError', 'error_alert', 'Error / Budget Alert', 'Plays via Stop hook on error or token budget limit'],
    ['onContextThreshold', 'context_threshold', 'Context Threshold Crossed', 'Plays when context % crosses Warn or Danger level'],
    ['onCacheReset', 'cache_reset', 'Cache Reset Detected', 'Plays when prompt cache drops during live polling'],
    ['onSubagentComplete', 'subagent_complete', 'Subagent Completed', 'Plays when new subagent runs finish in the window'],
    ['onGuardrailAlert', 'guardrail_alert', 'Guardrail Alert', 'Plays when tok/s, cache resets, or request count crosses your guardrail'],
  ];
  const gr = settings.guardrails || DEFAULT_SETTINGS.guardrails;

  return `
    <div class="settings-page">
      <div class="panel-title" style="margin-bottom:0">
        <span>Context Radar Settings</span>
        <div class="controls">
          <button type="button" id="btn-reset-settings" class="btn-outline btn-sm">Reset Defaults</button>
        </div>
      </div>

      <div class="settings-grid">
        <div class="setting-group">
          <div class="setting-group-title">Appearance &amp; Theme</div>
          <div class="setting-row">
            <span>Theme</span>
            <div class="pill-group">
              ${(['auto', 'light', 'dark'] as const)
                .map(
                  (t) =>
                    `<button type="button" data-set-theme="${t}" class="btn-sm ${settings.theme === t ? 'active' : ''}">${t === 'auto' ? 'Auto (Host)' : t === 'light' ? 'Light' : 'Dark'}</button>`,
                )
                .join('')}
            </div>
          </div>
          <div class="setting-desc">Auto follows Antigravity&rsquo;s theme; Light and Dark override the dashboard and floating HUD palette.</div>
          <div class="setting-row">
            <label><input type="checkbox" id="set-compact" ${settings.compactMode ? 'checked' : ''}/> Compact HUD Mode</label>
          </div>
          <div class="setting-row">
            <label><input type="checkbox" id="set-show-subs" ${settings.showSubagentsInConversations ? 'checked' : ''}/> Show subagents in Conversations tab</label>
          </div>
        </div>

        <div class="setting-group">
          <div class="setting-group-title">Floating HUD Object</div>
          <div class="setting-desc">Borderless, draggable, always-on-top mini overlay floating over your screen (separate from Antigravity&rsquo;s sandboxed sidebar).</div>
          ${
            !standaloneCfg
              ? `<div class="controls">
                  <button type="button" id="btn-launch-widget" class="btn-outline active">Launch Floating Object</button>
                  <button type="button" id="btn-close-widget" class="btn-outline">Close Floating Object</button>
                  <button type="button" id="btn-launch-window" class="btn-outline btn-sm">Full Window</button>
                </div>`
              : `<div class="setting-desc">Currently viewing inside the standalone window.</div>`
          }
          <div class="setting-row">
            <span>Widget Style</span>
            <div class="pill-group">
              ${(['pill', 'card'] as const)
                .map(
                  (m) =>
                    `<button type="button" data-float-mode="${m}" class="btn-sm ${settings.floatingMode === m ? 'active' : ''}">${m === 'pill' ? 'Pill' : 'Card'}</button>`,
                )
                .join('')}
            </div>
          </div>
          <div class="setting-row">
            <span>Widget Scope</span>
            <div class="pill-group">
              ${(['conversation', 'project', 'global'] as const)
                .map(
                  (sc) =>
                    `<button type="button" data-float-scope="${sc}" class="btn-sm ${settings.floatingScope === sc ? 'active' : ''}">${sc === 'conversation' ? 'Active Conv' : sc === 'project' ? 'Active Project' : 'Global'}</button>`,
                )
                .join('')}
            </div>
          </div>
          <div class="setting-row">
            <span>Opacity</span>
            <span style="display:inline-flex;align-items:center;gap:6px">
              <input type="range" id="set-float-opacity" min="35" max="100" step="5" value="${opPct}" style="width:92px" />
              <span id="lbl-float-opacity" class="mono" style="font-size:11px;width:36px;text-align:right">${opPct}%</span>
            </span>
          </div>
          <div class="setting-row">
            <label><input type="checkbox" id="set-pin-default" ${settings.floatingAlwaysOnTop ? 'checked' : ''}/> Always on Top (floating HUD &amp; window only)</label>
          </div>
        </div>

        <div class="setting-group">
          <div class="setting-group-title">Project Tracking &amp; Polling</div>
          <div class="setting-row">
            <span>Default Project Scope</span>
            <div class="pill-group">
              ${(['active', 'all'] as const)
                .map(
                  (ps) =>
                    `<button type="button" data-default-project-scope="${ps}" class="btn-sm ${settings.projectScope === ps ? 'active' : ''}">${ps === 'active' ? 'Active Project' : 'All Projects'}</button>`,
                )
                .join('')}
            </div>
          </div>
          <div class="setting-row">
            <label><input type="checkbox" id="set-autofollow" ${settings.autoFollowProject ? 'checked' : ''}/> Auto-follow active project &amp; chat</label>
          </div>
          <div class="setting-row">
            <span>Default Timeframe</span>
            <select id="set-timeframe" style="min-width:95px;flex:0">
              ${[
                [1, '24h'],
                [7, '7 days'],
                [30, '30 days'],
                [0, 'All time'],
              ]
                .map(
                  ([d, lbl]) =>
                    `<option value="${d}" ${settings.defaultTimeframeDays === d ? 'selected' : ''}>${lbl}</option>`,
                )
                .join('')}
            </select>
          </div>
          <div class="setting-row">
            <label><input type="checkbox" id="set-autorefresh" ${settings.autoRefreshEnabled ? 'checked' : ''}/> Auto-refresh on open</label>
            <select id="set-refresh-sec" style="min-width:75px;flex:0">
              ${[3, 5, 10, 30]
                .map(
                  (s) =>
                    `<option value="${s}" ${settings.autoRefreshSeconds === s ? 'selected' : ''}>${s}s</option>`,
                )
                .join('')}
            </select>
          </div>
          <div class="setting-row">
            <span>Context Warn / Danger %</span>
            <span style="display:inline-flex;gap:4px;align-items:center">
              <input type="number" id="set-ctx-warn" min="10" max="95" value="${settings.contextWarningPct}" style="width:54px;padding:3px 5px" />
              <span>/</span>
              <input type="number" id="set-ctx-danger" min="20" max="100" value="${settings.contextDangerPct}" style="width:54px;padding:3px 5px" />
            </span>
          </div>
        </div>

        <div class="setting-group">
          <div class="setting-group-title">Local Personal Guardrails</div>
          <div class="setting-row">
            <label><input type="checkbox" id="set-guard-enabled" ${gr.enabled ? 'checked' : ''}/> Enable Soft Guardrail Alerts</label>
          </div>
          <div class="setting-desc">Soft local telemetry nudges only (0 disables any individual rule).</div>
          <div class="setting-row">
            <span>Min Speed Floor (tok/s)</span>
            <input type="number" id="set-guard-min-tps" min="0" max="500" value="${gr.minTokensPerSec}" style="width:74px;padding:3px 5px" />
          </div>
          <div class="setting-row">
            <span>Max Cache Resets / Conv</span>
            <input type="number" id="set-guard-max-resets" min="0" max="200" value="${gr.maxCacheResetsPerConv}" style="width:74px;padding:3px 5px" />
          </div>
          <div class="setting-row">
            <span>Max Requests / Conv</span>
            <input type="number" id="set-guard-max-reqs" min="0" max="5000" value="${gr.maxRequestsPerConv}" style="width:74px;padding:3px 5px" />
          </div>
        </div>

        <div class="setting-group">
          <div class="setting-group-title">Task Sound Effects</div>
          <div class="setting-row">
            <label><input type="checkbox" id="set-sound-enabled" ${snd.enabled ? 'checked' : ''}/> Enable Sound Effects</label>
            <span style="display:inline-flex;align-items:center;gap:5px">
              <input type="range" id="set-sound-vol" min="0" max="100" step="5" value="${volPct}" style="width:82px" />
              <span class="mono" style="font-size:11px;width:32px;text-align:right">${volPct}%</span>
            </span>
          </div>
          ${soundTriggers
            .map(
              ([key, kind, label, desc]) => `
            <div style="display:flex;flex-direction:column;gap:2px">
              <div class="setting-row">
                <label><input type="checkbox" data-sound-toggle="${key}" ${snd[key] ? 'checked' : ''}/> ${esc(label)}</label>
                <button type="button" class="btn-outline btn-sm" data-sound-test="${kind}">Test</button>
              </div>
              <div class="setting-desc">${esc(desc)}</div>
            </div>
          `,
            )
            .join('')}
        </div>
      </div>

      <div class="setting-group" style="margin-top:0">
        <div class="setting-group-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
          <span>API-Equivalent Savings Estimator (Optional &middot; Offline)</span>
          <div class="controls">
            <button type="button" id="btn-add-rate" class="btn-outline btn-sm">+ Add Model Rate</button>
            <button type="button" id="btn-save-rates" class="btn-outline btn-sm ${ratesDirty ? 'active' : ''}">Save Rates</button>
            <button type="button" id="btn-reset-rates" class="btn-outline btn-sm">Reset Default Rates</button>
          </div>
        </div>
        <div class="setting-row">
          <label><input type="checkbox" id="set-est-enabled" ${settings.apiEstimator?.enabled ? 'checked' : ''}/> Enable offline API-equivalent value estimate</label>
          <span style="display:inline-flex;align-items:center;gap:6px">
            <span>Currency</span>
            <input type="text" id="set-est-currency" maxlength="4" value="${esc(settings.apiEstimator?.currencySymbol || '$')}" style="width:48px;text-align:center" class="rate-input" />
          </span>
        </div>
        <div class="disclaimer-note">Estimates use your editable per-1M-token reference rates locally. This is an <strong>offline API-rate estimate only</strong> &mdash; not Antigravity subscription billing or server quotas.</div>
        ${
          (() => {
            const activeSavings = data?.summary?.cacheSavings;
            const unmatched = activeSavings?.unmatchedModels || [];
            if (!unmatched.length) return '';
            return `<div class="controls" style="font-size:11px;color:var(--text-secondary)">
              <span>Unmatched models:</span>
              ${unmatched
                .map(
                  (um) =>
                    `<button type="button" class="btn-outline btn-sm" data-quick-rate="${esc(um)}">+ Add ${esc(um)}</button>`,
                )
                .join('')}
            </div>`;
          })()
        }
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Model Pattern</th>
                <th class="num">Input /1M</th>
                <th class="num">Cache Read /1M</th>
                <th class="num">Output /1M</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${(draftRates || settings.apiEstimator?.rates || DEFAULT_API_RATES)
                .map(
                  (r, idx) => `<tr>
                <td><input type="text" class="rate-input mono" data-rate-idx="${idx}" data-rate-field="pattern" value="${esc(r.pattern)}" style="min-width:140px" /></td>
                <td class="num"><input type="number" step="0.01" min="0" max="1000" class="rate-input num" data-rate-idx="${idx}" data-rate-field="inputPer1M" value="${r.inputPer1M}" style="width:74px" /></td>
                <td class="num"><input type="number" step="0.005" min="0" max="1000" class="rate-input num" data-rate-idx="${idx}" data-rate-field="cacheReadPer1M" value="${r.cacheReadPer1M}" style="width:74px" /></td>
                <td class="num"><input type="number" step="0.01" min="0" max="1000" class="rate-input num" data-rate-idx="${idx}" data-rate-field="outputPer1M" value="${r.outputPer1M}" style="width:74px" /></td>
                <td><button type="button" class="btn-outline btn-sm" data-remove-rate="${idx}" title="Remove rate">&times;</button></td>
              </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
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
      bootStage = standaloneCfg ? 'Loading Context Radar...' : 'Connecting to Antigravity host...';
      void init();
    });
    return;
  }
  root.dataset.crRendered = '1';

  const sel = data.selectedConversation;
  const activeMetrics = scope === 'conversation' && sel ? sel : data.summary;
  const ctxUsed =
    scope === 'conversation' && sel ? sel.currentContextTokens : data.summary.peakContextTokens;
  const ctxWin =
    scope === 'conversation' && sel ? sel.currentContextWindow : data.summary.peakContextWindow;
  const ctxPct =
    scope === 'conversation' && sel ? sel.currentContextPct : data.summary.peakContextPct;
  const ctxBarColor =
    ctxPct >= settings.contextDangerPct
      ? 'var(--danger)'
      : ctxPct >= settings.contextWarningPct
        ? 'var(--warning)'
        : 'var(--accent-text)';
  const ctxBadgeCls =
    ctxPct >= settings.contextDangerPct
      ? 'danger'
      : ctxPct >= settings.contextWarningPct
        ? 'warn'
        : '';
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
      (c.projectName || '').toLowerCase().includes(q) ||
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
  const mainConvCount =
    data.summary.mainConversations ?? data.conversations.filter((c) => !c.isSubagent).length;

  const emptyTools: ToolsTelemetry = {
    summary: {
      totalCalls: 0,
      uniqueTools: 0,
      errorCalls: 0,
      errorRate: 0,
      totalToolTimeSec: 0,
      avgToolDurationSec: null,
    },
    byTool: [],
    slowest: [],
    timeSplit: {
      llmSec: 0,
      toolSec: 0,
      subagentSec: 0,
      totalSec: 0,
      llmPct: 0,
      toolPct: 0,
      subagentPct: 0,
    },
  };
  const activeTools = (scope === 'conversation' && sel?.tools) ? sel.tools : (data.tools || emptyTools);
  const filteredTools = activeTools.byTool.filter((t) => {
    if (!toolSearchQuery.trim()) return true;
    return t.name.toLowerCase().includes(toolSearchQuery.toLowerCase());
  });

  const live = data.liveState;
  const activeTierLabel =
    live?.activeTier === 'plan' ? 'Plan' : live?.activeTier === 'execution' ? 'Exec' : '';
  const liveBadgeHtml =
    live?.status === 'running'
      ? `<span class="badge ok"><span class="live-dot"></span>Running${live.elapsedSec !== null ? ` · ${live.elapsedSec}s` : ''}</span>`
      : `<span class="badge">Idle${live?.lastTurnDurationSec !== null && live?.lastTurnDurationSec !== undefined ? ` · ${fmtSec(live.lastTurnDurationSec)}` : ''}</span>`;
  const activeModelHtml = live?.activeModel
    ? `<span class="badge mono">${activeTierLabel ? `[${activeTierLabel}] ` : ''}${esc(live.activeModel)}</span>`
    : '';

  const ctxBurn = (scope === 'conversation' && sel ? sel.contextBurn : data.summary.contextBurn) || null;
  let burnLine = '';
  if (ctxBurn) {
    if (ctxPct >= ctxBurn.dangerPct) {
      burnLine = `Above ${ctxBurn.dangerPct}% danger threshold`;
    } else if (ctxBurn.turnsToDanger !== null) {
      burnLine = `${ctxBurn.avgTokensPerTurn ? `+${fmtTok(ctxBurn.avgTokensPerTurn)}/turn · ` : ''}~${ctxBurn.turnsToDanger} turns to ${ctxBurn.dangerPct}%`;
    } else if (ctxBurn.avgTokensPerTurn !== null && ctxBurn.avgTokensPerTurn > 0) {
      burnLine = `+${fmtTok(ctxBurn.avgTokensPerTurn)}/turn`;
    }
  }

  const lastResetAt = scope === 'conversation' && sel ? sel.lastCacheResetAt : data.summary.lastCacheResetAt;
  const lastResetReason =
    scope === 'conversation' && sel ? sel.lastCacheResetReason : data.summary.lastCacheResetReason;
  const reqsSinceReset =
    scope === 'conversation' && sel
      ? sel.requestsSinceLastCacheReset
      : data.summary.requestsSinceLastCacheReset;
  const lastResetOverhead =
    scope === 'conversation' && sel
      ? sel.lastCacheResetOverheadTokens
      : data.summary.lastCacheResetOverheadTokens;
  const lastResetLine = lastResetAt
    ? `Last reset: ${fmtRelativeAge(lastResetAt)}${lastResetReason ? ` · ${fmtResetReason(lastResetReason)}` : ''}${lastResetOverhead ? ` (+${fmtTok(lastResetOverhead)})` : ''}${reqsSinceReset !== null && reqsSinceReset !== undefined ? ` · ${reqsSinceReset} req ago` : ''}`
    : 'No resets recorded';

  const activeSavings =
    (scope === 'conversation' && sel?.cacheSavings ? sel.cacheSavings : data.summary.cacheSavings) ||
    undefined;
  const activeDiagnostics =
    (scope === 'conversation' && sel?.cacheDiagnostics
      ? sel.cacheDiagnostics
      : data.cacheDiagnostics) || undefined;
  const activeModelTiers =
    (scope === 'conversation' && sel?.modelTiers ? sel.modelTiers : data.modelTiers) || undefined;
  const savedLine = activeSavings
    ? `Saved: ${fmtTok(activeSavings.tokensSaved)} tok (${fmtPct(activeSavings.savedShare)})${
        activeSavings.estimatorEnabled && activeSavings.estimatedValueSaved !== null
          ? ` · ~${fmtCurrency(activeSavings.estimatedValueSaved, activeSavings.currencySymbol)} API est.`
          : ''
      }`
    : `Overall: ${fmtPct(cacheOverall)} · ${fmtTok(activeMetrics.cacheReadTokens)} cached / ${fmtTok(activeMetrics.uncachedInputTokens)} fresh`;
  const estColActive = Boolean(settings.apiEstimator?.enabled);

  const activeGuardrails =
    (scope === 'conversation' && sel?.guardrails ? sel.guardrails : data.guardrails) || undefined;
  const guardrailAlerts = activeGuardrails?.alerts || [];
  const hasDangerGuard = guardrailAlerts.some((a) => a.severity === 'danger');
  const guardrailPillHtml =
    guardrailAlerts.length > 0
      ? `<button type="button" id="btn-guardrail-pill" class="badge ${hasDangerGuard ? 'danger' : 'warn'}" style="cursor:pointer" title="Local guardrail alerts — click to configure">! ${guardrailAlerts.length} Guardrail${guardrailAlerts.length > 1 ? 's' : ''}</button>`
      : '';

  const themeLabel =
    settings.theme === 'auto' ? 'Auto' : settings.theme === 'light' ? 'Light' : 'Dark';

  root.innerHTML = `
    <div class="header">
      <div class="title-wrap">
        <span class="title">Context Radar</span>
        <span class="badge ${data.timingHookActive ? 'ok' : ''}">${data.timingHookActive ? 'Hooks Active' : 'Transcript Mode'}</span>
        ${liveBadgeHtml}
        ${activeModelHtml}
        ${guardrailPillHtml}
        ${standaloneCfg ? '<span class="badge ok">Floating</span>' : ''}
        ${inFlight ? '<span class="badge">Refreshing...</span>' : ''}
        ${statusNotice ? `<span class="badge ok">${esc(statusNotice)}</span>` : ''}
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
        <div class="pill-group" role="group" aria-label="Export report" title="Export telemetry report">
          <button type="button" data-export-fmt="markdown" class="btn-sm">MD</button>
          <button type="button" data-export-fmt="json" class="btn-sm">JSON</button>
          <button type="button" data-export-fmt="csv" class="btn-sm">CSV</button>
        </div>
        <button type="button" id="btn-refresh" class="btn-outline">Refresh</button>
        <button type="button" id="btn-auto" class="btn-outline ${autoRefresh ? 'active' : ''}">Auto ${settings.autoRefreshSeconds}s</button>
        <button type="button" id="btn-theme-cycle" class="btn-outline" title="Cycle theme (Auto / Light / Dark)">Theme: ${themeLabel}</button>
        <button type="button" id="btn-sound-mute" class="btn-outline ${settings.sounds.enabled ? 'active' : ''}">${settings.sounds.enabled ? 'Sound On' : 'Muted'}</button>
        ${
          standaloneCfg
            ? `<button type="button" id="btn-compact-quick" class="btn-outline ${settings.compactMode ? 'active' : ''}">HUD</button>
               <button type="button" id="btn-pin" class="btn-outline ${settings.floatingAlwaysOnTop ? 'active' : ''}">Pin</button>`
            : `<button type="button" id="btn-float" class="btn-outline" title="Launch frameless floating HUD object">Float</button>`
        }
        <button type="button" id="btn-settings" class="btn-outline ${activeTab === 'settings' ? 'active' : ''}">Settings</button>
      </div>
    </div>

    ${lastError ? `<div class="badge danger">${esc(lastError)}</div>` : ''}

    ${
      lastExportResult
        ? `<div class="export-notice">
            <span>Exported <strong>${esc(lastExportResult.filename)}</strong> &rarr; <span class="mono">${esc(lastExportResult.filePath)}</span></span>
            <div class="controls">
              <button type="button" id="btn-copy-export" class="btn-outline btn-sm">Copy</button>
              <button type="button" id="btn-dismiss-export" class="btn-outline btn-sm">Dismiss</button>
            </div>
          </div>`
        : ''
    }

    ${
      guardrailAlerts.length > 0
        ? `<div class="guardrail-banner ${hasDangerGuard ? 'danger' : ''}">
            <div>
              <strong>Guardrail${guardrailAlerts.length > 1 ? 's' : ''}:</strong>
              ${guardrailAlerts.map((a) => `<span class="badge ${a.severity === 'danger' ? 'danger' : 'warn'}">${esc(a.message)}</span>`).join(' ')}
            </div>
            <button type="button" id="btn-config-guardrails" class="btn-outline btn-sm">Thresholds</button>
          </div>`
        : ''
    }

    <div class="scope-bar">
      <div class="pill-group" role="group" aria-label="Project Scope">
        <button type="button" data-project-mode="active" class="${projectFilter === 'active' ? 'active' : ''}" title="Automatically follow your active Antigravity project">Active Project${data.activeProjectName ? `: ${esc(data.activeProjectName)}` : ''}</button>
        <button type="button" data-project-mode="all" class="${projectFilter === 'all' ? 'active' : ''}">All Projects${data.totalAllProjectConversations !== undefined ? ` (${data.totalAllProjectConversations})` : ''}</button>
      </div>
      <select id="project-select" aria-label="Select project">
        <option value="active" ${projectFilter === 'active' ? 'selected' : ''}>[Follow Active] ${esc(data.activeProjectName || 'Active Project')}</option>
        <option value="all" ${projectFilter === 'all' ? 'selected' : ''}>All Projects (${fmtNum(data.totalAllProjectConversations ?? data.totalConversationsScanned)} conv)</option>
        ${(data.projects || [])
          .map(
            (p) =>
              `<option value="${esc(p.id)}" ${projectFilter === p.id ? 'selected' : ''}>${p.isActive ? '[Active] ' : ''}${esc(p.name)} (${fmtNum(p.requests)} req)</option>`,
          )
          .join('')}
      </select>
    </div>

    <div class="scope-bar">
      <div class="pill-group" role="group" aria-label="Scope">
        <button type="button" data-scope="global" class="${scope === 'global' ? 'active' : ''}">${projectFilter === 'all' ? `All (${data.totalConversationsScanned})` : `Project (${data.totalConversationsScanned})`}</button>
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
      ${
        userPinnedConv
          ? `<button type="button" id="btn-follow-active" class="btn-outline btn-sm active" title="Resume following the active conversation">Follow Active</button>`
          : ''
      }
    </div>

    ${
      data.conversations.length === 0
        ? `<div class="panel" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
            <span>No conversations recorded in <strong>${esc(data.selectedProjectName)}</strong> within the ${selectedDays > 0 ? `last ${selectedDays}d` : 'selected'} window.</span>
            <div class="controls">
              ${selectedDays !== 0 ? `<button type="button" id="btn-empty-alltime" class="btn-outline btn-sm">Show All Time</button>` : ''}
              ${projectFilter !== 'all' ? `<button type="button" id="btn-empty-allproj" class="btn-outline btn-sm">Switch to All Projects</button>` : ''}
            </div>
          </div>`
        : ''
    }

    ${
      scope === 'conversation' && sel?.isSubagent && sel.parentConversationId
        ? `<div class="scope-bar">
            <span class="badge ok">Subagent: ${esc(sel.subagentType || 'subagent')}</span>
            <button type="button" class="btn-outline btn-sm" data-parent-id="${esc(sel.parentConversationId)}">&larr; Back to Parent: ${esc(sel.parentTitle || sel.parentConversationId.slice(0, 8))}</button>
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
        <div class="card-label"><span>${scope === 'conversation' ? 'Current Context' : 'Peak Context'}</span><span class="badge ${ctxBadgeCls}">${ctxPct}%</span></div>
        <div class="card-value">${fmtTok(ctxUsed)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary)">/ ${fmtTok(ctxWin)}</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, ctxPct)}%;background:${ctxBarColor}"></div></div>
        <div class="card-sub">${burnLine ? esc(burnLine) : scope === 'conversation' && sel ? `Peak: ${fmtTok(sel.peakContextTokens)} (${sel.peakContextPct}%)` : `Output total: ${fmtTok(activeMetrics.outputTokens)} tok`}</div>
      </div>

      <div class="card">
        <div class="card-label"><span>Cache Efficiency</span><span class="badge ${activeMetrics.cacheResets > 0 ? 'warn' : 'ok'}">${activeMetrics.cacheResets} resets</span></div>
        <div class="card-value">${fmtPct(activeMetrics.warmCacheHitRate)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary)">warm</span></div>
        <div class="card-sub">${esc(savedLine)}</div>
        <div class="card-sub" style="color:var(--text-tertiary)">${esc(lastResetLine)}</div>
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
      <button type="button" data-tab="projects" class="${activeTab === 'projects' ? 'active' : ''}">Projects (${(data.projects || []).length})</button>
      <button type="button" data-tab="cache" class="${activeTab === 'cache' ? 'active' : ''}">Cache (${fmtNum(activeMetrics.cacheResets)})</button>
      <button type="button" data-tab="tools" class="${activeTab === 'tools' ? 'active' : ''}">Tools (${fmtNum(activeTools.summary.totalCalls)})</button>
      <button type="button" data-tab="subagents" class="${activeTab === 'subagents' ? 'active' : ''}">Subagents (${data.summary.subagentRuns ?? subRuns.length})</button>
      <button type="button" data-tab="conversations" class="${activeTab === 'conversations' ? 'active' : ''}">Conversations (${includeSubagentsInConvTab ? data.conversations.length : mainConvCount})</button>
      <button type="button" data-tab="timeline" class="${activeTab === 'timeline' ? 'active' : ''}">Timeline (${sel ? sel.timelineTotal : 0})</button>
      <button type="button" data-tab="settings" class="${activeTab === 'settings' ? 'active' : ''}">Settings</button>
    </div>

    ${activeTab === 'settings' ? renderSettingsPage() : ''}
    ${activeTab === 'projects' ? renderProjectsTab(data.projects || [], data.dailyTrends) : ''}
    ${activeTab === 'cache' ? renderCacheTab(activeSavings, activeDiagnostics) : ''}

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

      ${renderTimeSplitPanel(activeTools.timeSplit, true)}

      ${renderModelTiersPanel(activeModelTiers)}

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
                ${estColActive ? '<th class="num">Est. Saved*</th>' : ''}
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
                    ${estColActive ? `<td class="num">${esc(fmtCurrency(m.estimatedValueSaved, settings.apiEstimator?.currencySymbol || '$'))}</td>` : ''}
                    <td class="num">${fmtTok(m.peakContextTokens)} (${m.peakContextPct}%)</td>
                    <td class="num">${m.avgTokensPerSec ?? '—'}</td>
                  </tr>`,
                      )
                      .join('')
                  : `<tr><td colspan="${estColActive ? 9 : 8}" class="empty">No model calls recorded in this window.</td></tr>`
              }
            </tbody>
          </table>
        </div>
        ${estColActive ? '<div class="setting-desc" style="margin-top:6px">* Offline API-rate estimate using configurable Settings rates, not Antigravity billing.</div>' : ''}
      </div>
    `
        : ''
    }

    ${
      activeTab === 'tools'
        ? `
      ${renderTimeSplitPanel(activeTools.timeSplit, false)}

      <div class="panel">
        <div class="panel-title">
          <span>Tool Call Profiler (${fmtNum(activeTools.summary.totalCalls)} calls across ${activeTools.summary.uniqueTools} tools)</span>
          <div class="controls">
            <span class="badge ${activeTools.summary.errorCalls > 0 ? 'warn' : 'ok'}">${fmtNum(activeTools.summary.errorCalls)} errors (${fmtPct(activeTools.summary.errorRate)})</span>
            <span class="badge">${activeTools.summary.avgToolDurationSec !== null ? `${activeTools.summary.avgToolDurationSec}s avg` : 'no timings'}</span>
            <input type="search" id="tool-search" placeholder="Filter by tool name..." value="${esc(toolSearchQuery)}" />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tool</th>
                <th class="num">Calls</th>
                <th class="num">Errors</th>
                <th class="num">Err %</th>
                <th class="num">Avg</th>
                <th class="num">Max</th>
                <th class="num">Total Time</th>
                <th class="num">Args Size</th>
              </tr>
            </thead>
            <tbody>
              ${
                filteredTools.length
                  ? filteredTools
                      .map(
                        (t) => `<tr>
                    <td class="mono">${esc(t.name)}</td>
                    <td class="num">${fmtNum(t.calls)}</td>
                    <td class="num">${t.errors > 0 ? `<span class="badge warn">${fmtNum(t.errors)}</span>` : '0'}</td>
                    <td class="num">${fmtPct(t.errorRate)}</td>
                    <td class="num">${t.avgDurationSec !== null ? `${t.avgDurationSec}s` : '—'}</td>
                    <td class="num">${t.maxDurationSec !== null ? `${t.maxDurationSec}s` : '—'}</td>
                    <td class="num">${fmtSec(t.totalDurationSec)}</td>
                    <td class="num">${fmtTok(t.totalArgsBytes)} B</td>
                  </tr>`,
                      )
                      .join('')
                  : '<tr><td colspan="8" class="empty">No matching tool calls in this scope.</td></tr>'
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-title"><span>Slowest / Errored Tool Calls (Top 15)</span></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tool</th>
                <th>Target / Command</th>
                <th class="num">Duration</th>
                <th>Status</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              ${
                activeTools.slowest.length
                  ? activeTools.slowest
                      .map(
                        (s) => `<tr class="clickable" data-conv-id="${esc(s.convId)}">
                    <td class="mono">${esc(s.name)}</td>
                    <td style="max-width:340px;overflow:hidden;text-overflow:ellipsis">${esc(s.label || s.convTitle || s.convId.slice(0, 8))}</td>
                    <td class="num">${s.durationSec !== null ? `${s.durationSec}s` : '—'}</td>
                    <td>${s.isError ? '<span class="badge danger">error</span>' : '<span class="badge ok">ok</span>'}</td>
                    <td>${fmtTime(s.createdAt)}</td>
                  </tr>`,
                      )
                      .join('')
                  : '<tr><td colspan="5" class="empty">No slow (&ge;0.5s) or failed tool calls recorded.</td></tr>'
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
                        ? `<button type="button" class="btn-outline btn-sm" data-parent-id="${esc(s.parentConversationId)}">${esc(s.parentTitle || s.parentConversationId.slice(0, 8))}</button>`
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
                        ${projectFilter === 'all' && c.projectName ? `<span class="badge accent">${esc(c.projectName)}</span>` : ''}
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
                    <td class="mono">${esc(r.model)}${sel?.modelTiers?.hasPlanExecute && r.tier ? ` ${renderTierBadge(r.tier)}` : ''}</td>
                    <td class="num">${fmtTok(r.contextTokens)} (${r.contextPct}%)</td>
                    <td class="num">${fmtTok(r.cacheReadTokens)}</td>
                    <td class="num">${fmtTok(r.uncachedInputTokens)}</td>
                    <td class="num">${fmtNum(r.outputTokens)}</td>
                    <td class="num">${r.tokensPerSec ?? '—'} ${r.speedSource ? `<span class="badge ${r.speedSource === 'hook' ? 'ok' : ''}">${r.speedSource === 'hook' ? 'hook' : 'est'}</span>` : ''}</td>
                    <td>${r.flags
                      .map((f) => {
                        if (f === 'cache_reset') {
                          const parts = [fmtResetReason(r.cacheResetReason || 'ttl_or_prefix_change')];
                          if (r.idleGapSec !== null && r.idleGapSec !== undefined) parts.push(fmtGap(r.idleGapSec));
                          if (r.cacheResetOverheadTokens) parts.push(`+${fmtTok(r.cacheResetOverheadTokens)}`);
                          return `<span class="badge warn">reset: ${esc(parts.join(' · '))}</span>`;
                        }
                        if (f === 'exit_plan') return '<span class="badge plan">exit_plan</span>';
                        if (f === 'enter_plan') return '<span class="badge exec">enter_plan</span>';
                        return `<span class="badge">${esc(f)}</span>`;
                      })
                      .join(' ')}</td>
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
      void refreshData(d, userPinnedConv ? selectedConvId : null);
    });
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-project-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.projectMode === 'all' ? 'all' : 'active';
      selectProjectFilter(mode);
    });
  });

  document.getElementById('project-select')?.addEventListener('change', (ev) => {
    const val = (ev.target as HTMLSelectElement).value || 'active';
    selectProjectFilter(val);
  });

  document.getElementById('btn-follow-active')?.addEventListener('click', () => {
    userPinnedConv = false;
    selectedConvId = null;
    void refreshData(selectedDays, null);
  });

  document.getElementById('btn-empty-alltime')?.addEventListener('click', () => {
    selectedDays = 0;
    void refreshData(0, null);
  });

  document.getElementById('btn-empty-allproj')?.addEventListener('click', () => {
    selectProjectFilter('all');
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
      if (
        t === 'overview' ||
        t === 'projects' ||
        t === 'cache' ||
        t === 'tools' ||
        t === 'subagents' ||
        t === 'conversations' ||
        t === 'timeline' ||
        t === 'settings'
      ) {
        activeTab = t;
        render();
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-export-fmt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fmt = btn.dataset.exportFmt as 'markdown' | 'json' | 'csv';
      if (fmt === 'markdown' || fmt === 'json' || fmt === 'csv') {
        void apiExportReport(fmt);
      }
    });
  });

  document.getElementById('btn-copy-export')?.addEventListener('click', () => {
    if (!lastExportResult?.content) return;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(lastExportResult.content).then(() => {
        notifyNotice('Copied report to clipboard');
      });
    } else {
      notifyNotice('Clipboard unavailable — saved on disk');
    }
  });

  document.getElementById('btn-dismiss-export')?.addEventListener('click', () => {
    lastExportResult = null;
    render();
  });

  document.getElementById('btn-guardrail-pill')?.addEventListener('click', () => {
    activeTab = 'settings';
    render();
    document.getElementById('set-guard-enabled')?.focus();
  });

  document.getElementById('btn-config-guardrails')?.addEventListener('click', () => {
    activeTab = 'settings';
    render();
    document.getElementById('set-guard-enabled')?.focus();
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-trend-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const td = Number(btn.dataset.trendDays) === 30 ? 30 : 7;
      trendWindow = td;
      if (td === 30 && selectedDays > 0 && selectedDays < 30) {
        selectedDays = 30;
        void refreshData(30, userPinnedConv ? selectedConvId : null);
      } else {
        render();
      }
    });
  });

  root.querySelectorAll<HTMLTableRowElement>('tr[data-select-project]').forEach((row) => {
    row.addEventListener('click', () => {
      const pid = row.dataset.selectProject;
      if (!pid) return;
      activeTab = 'overview';
      selectProjectFilter(pid);
    });
  });

  document.getElementById('set-guard-enabled')?.addEventListener('change', (ev) => {
    void apiSaveSettings({ guardrails: { enabled: (ev.target as HTMLInputElement).checked } });
  });

  document.getElementById('set-guard-min-tps')?.addEventListener('change', (ev) => {
    void apiSaveSettings({ guardrails: { minTokensPerSec: Number((ev.target as HTMLInputElement).value) } });
  });

  document.getElementById('set-guard-max-resets')?.addEventListener('change', (ev) => {
    void apiSaveSettings({ guardrails: { maxCacheResetsPerConv: Number((ev.target as HTMLInputElement).value) } });
  });

  document.getElementById('set-guard-max-reqs')?.addEventListener('change', (ev) => {
    void apiSaveSettings({ guardrails: { maxRequestsPerConv: Number((ev.target as HTMLInputElement).value) } });
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    void refreshData(selectedDays, userPinnedConv ? selectedConvId : null);
  });

  document.getElementById('btn-auto')?.addEventListener('click', () => {
    toggleAutoRefresh();
  });

  document.getElementById('btn-theme-cycle')?.addEventListener('click', () => {
    const order: Array<UserSettings['theme']> = ['auto', 'light', 'dark'];
    const nextTheme = order[(order.indexOf(settings.theme) + 1) % order.length];
    void apiSaveSettings({ theme: nextTheme });
  });

  document.getElementById('btn-sound-mute')?.addEventListener('click', () => {
    void apiSaveSettings({ sounds: { enabled: !settings.sounds.enabled } });
  });

  document.getElementById('btn-settings')?.addEventListener('click', () => {
    activeTab = activeTab === 'settings' ? 'overview' : 'settings';
    render();
  });

  document.getElementById('btn-reset-settings')?.addEventListener('click', () => {
    draftRates = structuredClone(DEFAULT_API_RATES);
    ratesDirty = false;
    void apiSaveSettings(structuredClone(DEFAULT_SETTINGS));
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-open-settings-est]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = 'settings';
      render();
      document.getElementById('set-est-enabled')?.focus();
    });
  });

  document.getElementById('set-est-enabled')?.addEventListener('change', (ev) => {
    const checked = (ev.target as HTMLInputElement).checked;
    void apiSaveSettings({ apiEstimator: { enabled: checked } });
  });

  document.getElementById('set-est-currency')?.addEventListener('change', (ev) => {
    const val = (ev.target as HTMLInputElement).value.trim() || '$';
    void apiSaveSettings({ apiEstimator: { currencySymbol: val.slice(0, 4) } });
  });

  root.querySelectorAll<HTMLInputElement>('input[data-rate-idx]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.rateIdx);
      const field = inp.dataset.rateField as keyof ApiRateRule;
      if (!Number.isInteger(idx) || !field) return;
      if (!draftRates) {
        draftRates = structuredClone(settings.apiEstimator?.rates || DEFAULT_API_RATES);
      }
      if (!draftRates[idx]) return;
      if (field === 'pattern') {
        draftRates[idx].pattern = inp.value;
      } else {
        const num = Number(inp.value);
        draftRates[idx][field] = Number.isFinite(num) ? num : 0;
      }
      ratesDirty = true;
      document.getElementById('btn-save-rates')?.classList.add('active');
    });
  });

  document.getElementById('btn-add-rate')?.addEventListener('click', () => {
    if (!draftRates) {
      draftRates = structuredClone(settings.apiEstimator?.rates || DEFAULT_API_RATES);
    }
    draftRates.push({ pattern: 'custom-model', inputPer1M: 1.0, cacheReadPer1M: 0.1, outputPer1M: 5.0 });
    ratesDirty = true;
    render();
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-quick-rate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pat = btn.dataset.quickRate;
      if (!pat) return;
      if (!draftRates) {
        draftRates = structuredClone(settings.apiEstimator?.rates || DEFAULT_API_RATES);
      }
      draftRates.push({ pattern: pat, inputPer1M: 1.0, cacheReadPer1M: 0.1, outputPer1M: 5.0 });
      ratesDirty = true;
      render();
    });
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-remove-rate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.removeRate);
      if (!Number.isInteger(idx)) return;
      if (!draftRates) {
        draftRates = structuredClone(settings.apiEstimator?.rates || DEFAULT_API_RATES);
      }
      draftRates.splice(idx, 1);
      ratesDirty = true;
      render();
    });
  });

  document.getElementById('btn-save-rates')?.addEventListener('click', () => {
    const nextRates = (draftRates || settings.apiEstimator?.rates || DEFAULT_API_RATES).map((r) => ({
      ...r,
    }));
    ratesDirty = false;
    void apiSaveSettings({ apiEstimator: { rates: nextRates } });
    notifyNotice('Saved API rate rules');
  });

  document.getElementById('btn-reset-rates')?.addEventListener('click', () => {
    const nextRates = DEFAULT_API_RATES.map((r) => ({ ...r }));
    draftRates = structuredClone(nextRates);
    ratesDirty = false;
    void apiSaveSettings({ apiEstimator: { rates: nextRates } });
    notifyNotice('Reset API rate rules to defaults');
  });

  document.getElementById('btn-float')?.addEventListener('click', () => {
    void apiOpenFloating('widget');
  });

  document.getElementById('btn-launch-widget')?.addEventListener('click', () => {
    void apiOpenFloating('widget');
  });

  document.getElementById('btn-close-widget')?.addEventListener('click', () => {
    void apiCloseFloating();
  });

  document.getElementById('btn-launch-window')?.addEventListener('click', () => {
    void apiOpenFloating('window');
  });

  document.getElementById('btn-compact-quick')?.addEventListener('click', () => {
    void apiSaveSettings({ compactMode: !settings.compactMode });
  });

  document.getElementById('btn-pin')?.addEventListener('click', () => {
    void apiTogglePin();
  });

  // Settings Page bindings
  root.querySelectorAll<HTMLButtonElement>('button[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.setTheme as UserSettings['theme'];
      if (t === 'auto' || t === 'light' || t === 'dark') {
        void apiSaveSettings({ theme: t });
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-float-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.floatMode as UserSettings['floatingMode'];
      if (m === 'pill' || m === 'card') {
        void apiSaveSettings({ floatingMode: m });
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-float-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sc = btn.dataset.floatScope as UserSettings['floatingScope'];
      if (sc === 'conversation' || sc === 'project' || sc === 'global') {
        void apiSaveSettings({ floatingScope: sc });
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-default-project-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ps = btn.dataset.defaultProjectScope as UserSettings['projectScope'];
      if (ps === 'active' || ps === 'all') {
        void apiSaveSettings({ projectScope: ps });
        selectProjectFilter(ps);
      }
    });
  });

  document.getElementById('set-autofollow')?.addEventListener('change', (ev) => {
    const val = (ev.target as HTMLInputElement).checked;
    void apiSaveSettings({ autoFollowProject: val });
    configureAutoRefreshTimer(autoRefresh);
  });

  const opacityInput = document.getElementById('set-float-opacity') as HTMLInputElement | null;
  if (opacityInput) {
    opacityInput.addEventListener('input', () => {
      const lbl = document.getElementById('lbl-float-opacity');
      if (lbl) lbl.textContent = `${opacityInput.value}%`;
    });
    opacityInput.addEventListener('change', () => {
      const val = Number(opacityInput.value) / 100;
      void apiSaveSettings({ floatingOpacity: val });
    });
  }

  document.getElementById('set-compact')?.addEventListener('change', (ev) => {
    void apiSaveSettings({ compactMode: (ev.target as HTMLInputElement).checked });
  });

  document.getElementById('set-show-subs')?.addEventListener('change', (ev) => {
    const val = (ev.target as HTMLInputElement).checked;
    includeSubagentsInConvTab = val;
    void apiSaveSettings({ showSubagentsInConversations: val });
  });

  document.getElementById('set-pin-default')?.addEventListener('change', (ev) => {
    void apiSaveSettings({ floatingAlwaysOnTop: (ev.target as HTMLInputElement).checked });
  });

  document.getElementById('set-timeframe')?.addEventListener('change', (ev) => {
    const d = Number((ev.target as HTMLSelectElement).value);
    selectedDays = d;
    void apiSaveSettings({ defaultTimeframeDays: d });
    void refreshData(d, selectedConvId);
  });

  document.getElementById('set-autorefresh')?.addEventListener('change', (ev) => {
    const checked = (ev.target as HTMLInputElement).checked;
    void apiSaveSettings({ autoRefreshEnabled: checked });
    configureAutoRefreshTimer(checked);
    render();
  });

  document.getElementById('set-refresh-sec')?.addEventListener('change', (ev) => {
    const secs = Number((ev.target as HTMLSelectElement).value);
    void apiSaveSettings({ autoRefreshSeconds: secs });
    if (autoRefresh) configureAutoRefreshTimer(true);
    render();
  });

  document.getElementById('set-ctx-warn')?.addEventListener('change', (ev) => {
    const val = Number((ev.target as HTMLInputElement).value);
    void apiSaveSettings({ contextWarningPct: val });
  });

  document.getElementById('set-ctx-danger')?.addEventListener('change', (ev) => {
    const val = Number((ev.target as HTMLInputElement).value);
    void apiSaveSettings({ contextDangerPct: val });
  });

  document.getElementById('set-sound-enabled')?.addEventListener('change', (ev) => {
    void apiSaveSettings({ sounds: { enabled: (ev.target as HTMLInputElement).checked } });
  });

  document.getElementById('set-sound-vol')?.addEventListener('change', (ev) => {
    const v = Number((ev.target as HTMLInputElement).value) / 100;
    void apiSaveSettings({ sounds: { volume: v } });
  });

  root.querySelectorAll<HTMLInputElement>('input[data-sound-toggle]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const key = chk.dataset.soundToggle as keyof UserSettings['sounds'];
      if (!key) return;
      void apiSaveSettings({ sounds: { [key]: chk.checked } as Partial<UserSettings['sounds']> });
    });
  });

  root.querySelectorAll<HTMLButtonElement>('button[data-sound-test]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.soundTest as SoundKind;
      if (kind) void apiPlaySound(kind, settings.sounds.volume);
    });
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

  const toolSearchInput = document.getElementById('tool-search') as HTMLInputElement | null;
  if (toolSearchInput) {
    toolSearchInput.addEventListener('input', () => {
      toolSearchQuery = toolSearchInput.value;
      const pos = toolSearchInput.selectionStart ?? toolSearchQuery.length;
      render();
      const restored = document.getElementById('tool-search') as HTMLInputElement | null;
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

if (app) {
  app.ontoolinput = () => {
    if (!data) render();
  };

  app.ontoolresult = (result) => {
    if (result?.structuredContent) {
      handlePayloadUpdate(result.structuredContent as UsagePayload);
    }
    render();
  };

  app.onhostcontextchanged = (ctx) => {
    applyContextTheme(ctx);
  };
}

async function init() {
  if (standaloneCfg) {
    bootStage = 'Loading Context Radar...';
    applyUserTheme();
    render();
    await refreshData(selectedDays, selectedConvId);
    return;
  }

  if (!app) return;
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
    bootStage = 'Connected — loading Context Radar telemetry...';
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

const triggerFocusRefresh = () => {
  if (data && settings.autoFollowProject && Date.now() - lastFetchAtMs > 1500) {
    void refreshData(selectedDays, userPinnedConv ? selectedConvId : null, { silent: true });
  }
};

window.addEventListener('focus', triggerFocusRefresh);
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) triggerFocusRefresh();
  });
}

void init();
