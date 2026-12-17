import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { buildExportArtifact, collectUsageData } from './metrics.mjs';
import { syncConvProjectsFromLS } from './projects.mjs';
import { loadSettings, resolveDataDir, saveSettings } from './settings.mjs';
import { playSystemSound } from './sound_wav.mjs';

let activeFloatingServer = null;
let activeWidgetProc = null;
let activeWindowPort = null;

function encodePowerShell(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function findBrowserExecutable() {
  if (process.platform === 'win32') {
    const candidates = [
      path.join(
        process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
        'Microsoft',
        'Edge',
        'Application',
        'msedge.exe',
      ),
      path.join(
        process.env.ProgramFiles || 'C:\\Program Files',
        'Microsoft',
        'Edge',
        'Application',
        'msedge.exe',
      ),
      path.join(
        process.env.ProgramFiles || 'C:\\Program Files',
        'Google',
        'Chrome',
        'Application',
        'chrome.exe',
      ),
      path.join(
        process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
        'Google',
        'Chrome',
        'Application',
        'chrome.exe',
      ),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }
  if (process.platform === 'darwin') {
    const candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }
  for (const bin of ['microsoft-edge', 'google-chrome', 'chromium', 'chromium-browser']) {
    for (const dir of (process.env.PATH || '').split(':')) {
      const full = path.join(dir, bin);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

function findPythonWithTk() {
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    return null;
  }
  for (const bin of ['python3', 'python']) {
    try {
      const res = spawnSync(bin, ['-c', 'import tkinter'], { stdio: 'ignore', timeout: 3000 });
      if (res.status === 0) return bin;
    } catch {
      // Try next binary name.
    }
  }
  return null;
}

export function setWindowAlwaysOnTop(
  pinned,
  { retry = false, profileDir = null, dataDir = null } = {},
) {
  if (process.platform !== 'win32') return false;
  const flag = pinned ? '-1' : '-2'; // HWND_TOPMOST = -1, HWND_NOTOPMOST = -2
  const attempts = retry ? 12 : 1;
  const escapedProfile = profileDir ? profileDir.replace(/'/g, "''") : '';
  const escapedDataDir = dataDir ? dataDir.replace(/'/g, "''") : '';

  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class CrWin32Top {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  public static List<IntPtr> FindTargets(uint[] browserPids, uint[] hudPids) {
    var browserSet = new HashSet<uint>(browserPids ?? new uint[0]);
    var hudSet = new HashSet<uint>(hudPids ?? new uint[0]);
    var list = new List<IntPtr>();
    if (browserSet.Count == 0 && hudSet.Count == 0) return list;
    EnumWindows((hwnd, lp) => {
      if (!IsWindowVisible(hwnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hwnd, out pid);
      if (browserSet.Contains(pid)) {
        var sb = new StringBuilder(256);
        GetWindowText(hwnd, sb, sb.Capacity);
        if (sb.Length > 0) list.Add(hwnd);
        return true;
      }
      if (hudSet.Contains(pid)) {
        var sb = new StringBuilder(256);
        GetWindowText(hwnd, sb, sb.Capacity);
        if (sb.ToString() == "Context Radar HUD") {
          list.Add(hwnd);
        }
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
for ($i = 0; $i -lt ${attempts}; $i++) {
  $browserPids = @()
  if ('${escapedProfile}' -ne '') {
    $browserPids = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
      Where-Object { ($_.Name -eq 'msedge.exe' -or $_.Name -eq 'chrome.exe') -and $_.CommandLine -like '*${escapedProfile}*' } |
      ForEach-Object { [uint32]$_.ProcessId })
  }
  $hudPids = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*floating_widget.ps1*' -and ('${escapedDataDir}' -eq '' -or $_.CommandLine -like '*${escapedDataDir}*') } |
    ForEach-Object { [uint32]$_.ProcessId })
  $hwnds = [CrWin32Top]::FindTargets([uint32[]]$browserPids, [uint32[]]$hudPids)
  if ($hwnds.Count -gt 0) {
    foreach ($h in $hwnds) {
      [CrWin32Top]::SetWindowPos($h, [IntPtr](${flag}), 0, 0, 0, 0, 0x0013) | Out-Null
    }
    break
  }
  if (${attempts} -gt 1) { Start-Sleep -Milliseconds 350 }
}
`.trim();

  try {
    spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(psScript)],
      { stdio: 'ignore', windowsHide: true },
    );
    return true;
  } catch {
    return false;
  }
}

function focusExistingBrowserWindow(profileDir, pinned) {
  if (process.platform !== 'win32' || !profileDir) return false;
  const flag = pinned ? '-1' : '-2';
  const escapedProfile = profileDir.replace(/'/g, "''");

  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class CrFocusWin {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  public static List<IntPtr> FindByPids(uint[] pids) {
    var pidSet = new HashSet<uint>(pids ?? new uint[0]);
    var list = new List<IntPtr>();
    EnumWindows((hwnd, lp) => {
      if (!IsWindowVisible(hwnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hwnd, out pid);
      if (!pidSet.Contains(pid)) return true;
      var sb = new StringBuilder(256);
      GetWindowText(hwnd, sb, sb.Capacity);
      if (sb.Length > 0) list.Add(hwnd);
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
$pids = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { ($_.Name -eq 'msedge.exe' -or $_.Name -eq 'chrome.exe') -and $_.CommandLine -like '*${escapedProfile}*' } |
  ForEach-Object { [uint32]$_.ProcessId })
if ($pids.Count -gt 0) {
  $wins = [CrFocusWin]::FindByPids([uint32[]]$pids)
  if ($wins.Count -gt 0) {
    foreach ($h in $wins) {
      [CrFocusWin]::ShowWindow($h, 9) | Out-Null
      [CrFocusWin]::SetForegroundWindow($h) | Out-Null
      [CrFocusWin]::SetWindowPos($h, [IntPtr](${flag}), 0, 0, 0, 0, 0x0013) | Out-Null
    }
    Write-Output "FOCUSED"
  }
}
`.trim();

  try {
    const res = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(psScript)],
      { encoding: 'utf8', windowsHide: true },
    );
    return String(res.stdout || '').includes('FOCUSED');
  } catch {
    return false;
  }
}

function closeStaleBrowserWindows(profileDir) {
  if (process.platform !== 'win32' || !profileDir) return;
  const escapedProfile = profileDir.replace(/'/g, "''");
  const psScript = `
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object { ($_.Name -eq 'msedge.exe' -or $_.Name -eq 'chrome.exe') -and $_.CommandLine -like '*${escapedProfile}*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
`.trim();
  try {
    spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(psScript)],
      { windowsHide: true, stdio: 'ignore' },
    );
  } catch {
    // Ignore cleanup errors.
  }
}

function readJsonBody(req, limitBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (c) => {
      total += c.length;
      if (total > limitBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function buildHudPayload(dataDir) {
  const settings = loadSettings(dataDir);
  await syncConvProjectsFromLS(dataDir, { throttleMs: 45000, timeoutMs: 3500 });
  const projectId = settings.floatingScope === 'global' ? 'all' : 'active';
  const data = collectUsageData({
    days: settings.defaultTimeframeDays,
    projectId,
    dataDir,
    contextWarningPct: settings.contextWarningPct,
    contextDangerPct: settings.contextDangerPct,
  });
  const sel = data.selectedConversation;
  const projectName = data.selectedProjectName || data.activeProjectName || 'Active Project';
  const live = data.liveState || {
    status: 'idle',
    elapsedSec: null,
    lastTurnDurationSec: null,
    activeModel: null,
    activeTier: null,
  };

  if (settings.floatingScope === 'conversation' && sel) {
    const gEval = sel.guardrails || data.guardrails;
    return {
      settings,
      scope: 'conversation',
      projectId: data.selectedProjectId,
      projectName,
      activeTitle: sel.title,
      requests: sel.totalRequestsWithSubagents,
      mainRequests: sel.requests,
      subagentRuns: sel.subagentCount,
      subagentRequests: sel.subagentRequests,
      avgTokensPerSec: sel.avgTokensPerSec,
      contextTokens: sel.currentContextTokens,
      contextWindow: sel.currentContextWindow,
      contextPct: sel.currentContextPct,
      warmCacheHitRate: sel.warmCacheHitRate,
      cacheReadTokens: sel.cacheReadTokens,
      cacheSavings: sel.cacheSavings || null,
      cacheResets: sel.cacheResets,
      lastCacheResetAt: sel.lastCacheResetAt,
      lastCacheResetReason: sel.lastCacheResetReason,
      requestsSinceLastCacheReset: sel.requestsSinceLastCacheReset,
      lastCacheResetOverheadTokens: sel.lastCacheResetOverheadTokens,
      lastCacheResetIdleGapSec: sel.lastCacheResetIdleGapSec,
      contextBurn: sel.contextBurn,
      guardrailAlerts: gEval?.alerts || [],
      guardrailCount: gEval?.breachedCount || 0,
      runState: live.status,
      turnElapsedSec: live.elapsedSec,
      lastTurnDurationSec: live.lastTurnDurationSec,
      activeModel: live.activeModel,
      activeTier: live.activeTier || null,
      timingHookActive: data.timingHookActive,
      updatedAt: data.generatedAt,
    };
  }

  const isGlobal = settings.floatingScope === 'global';
  const summary = data.summary;
  return {
    settings,
    scope: isGlobal ? 'global' : 'project',
    projectId: data.selectedProjectId,
    projectName: isGlobal ? 'All Projects' : projectName,
    activeTitle: isGlobal
      ? `All Projects (${data.totalConversationsScanned})`
      : `${projectName} (${data.totalConversationsScanned})`,
    requests: summary.requests,
    mainRequests: summary.requests,
    subagentRuns: summary.subagentRuns,
    subagentRequests: summary.subagentRequests,
    avgTokensPerSec: summary.avgTokensPerSec,
    contextTokens: summary.peakContextTokens,
    contextWindow: summary.peakContextWindow,
    contextPct: summary.peakContextPct,
    warmCacheHitRate: summary.warmCacheHitRate,
    cacheReadTokens: summary.cacheReadTokens,
    cacheSavings: summary.cacheSavings || null,
    cacheResets: summary.cacheResets,
    lastCacheResetAt: summary.lastCacheResetAt,
    lastCacheResetReason: summary.lastCacheResetReason,
    requestsSinceLastCacheReset: summary.requestsSinceLastCacheReset,
    lastCacheResetOverheadTokens: summary.lastCacheResetOverheadTokens,
    lastCacheResetIdleGapSec: summary.lastCacheResetIdleGapSec,
    contextBurn: summary.contextBurn,
    guardrailAlerts: data.guardrails?.alerts || [],
    guardrailCount: data.guardrails?.breachedCount || 0,
    runState: live.status,
    turnElapsedSec: live.elapsedSec,
    lastTurnDurationSec: live.lastTurnDurationSec,
    activeModel: live.activeModel,
    activeTier: live.activeTier || null,
    timingHookActive: data.timingHookActive,
    updatedAt: data.generatedAt,
  };
}

export function closeFloatingWidget(dataDir = null) {
  const dir = resolveDataDir(dataDir);
  const pidFile = path.join(dir, 'floating_widget.pid');
  let closed = false;

  if (activeWidgetProc) {
    try {
      if (activeWidgetProc.exitCode === null) {
        activeWidgetProc.kill();
        closed = true;
      }
    } catch {
      // Ignore kill errors.
    }
    activeWidgetProc = null;
  }

  if (fs.existsSync(pidFile)) {
    try {
      const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      if (Number.isInteger(pid) && pid > 0) {
        try {
          process.kill(pid);
          closed = true;
        } catch {
          // Ignore ESRCH.
        }
      }
    } catch {
      // Ignore unreadable pid file.
    }
    try {
      fs.unlinkSync(pidFile);
    } catch {
      // Ignore unlink failure.
    }
  }

  if (process.platform === 'win32') {
    const escapedDir = dir.replace(/'/g, "''");
    const sweep = `
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*floating_widget.ps1*' -and $_.CommandLine -like '*${escapedDir}*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
`.trim();
    try {
      spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(sweep)],
        { windowsHide: true, stdio: 'ignore' },
      );
    } catch {
      // Ignore sweep failures.
    }
  }

  return { closed };
}

export async function ensureFloatingServer({ dataDir = null, readAppHtml }) {
  if (activeFloatingServer) return activeFloatingServer;

  const dir = resolveDataDir(dataDir);
  const profileDir = path.join(dir, 'float-profile');
  const token = crypto.randomBytes(24).toString('hex');

  const srv = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && pathname === '/') {
        if (reqUrl.searchParams.get('token') !== token) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden: invalid token');
          return;
        }
        const settings = loadSettings(dir);
        const bootstrap = `<script>window.__CR_STANDALONE__ = ${JSON.stringify({
          token,
          alwaysOnTop: settings.floatingAlwaysOnTop,
        })};</script>`;
        const html = readAppHtml().replace('<!-- __STANDALONE_BOOTSTRAP__ -->', () => bootstrap);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (req.headers['x-cr-token'] !== token) {
        sendJson(res, 403, { error: 'Forbidden: missing or invalid x-cr-token' });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/hud') {
        sendJson(res, 200, await buildHudPayload(dir));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/usage') {
        const settings = loadSettings(dir);
        await syncConvProjectsFromLS(dir, { throttleMs: 45000, timeoutMs: 3500 });
        const daysParam = reqUrl.searchParams.get('days');
        const days =
          daysParam !== null && daysParam !== '' ? Number(daysParam) : settings.defaultTimeframeDays;
        const convId = reqUrl.searchParams.get('conversationId') || null;
        const projectId = reqUrl.searchParams.get('projectId') || settings.projectScope;
        const data = collectUsageData({
          days: Number.isFinite(days) ? days : settings.defaultTimeframeDays,
          conversationId: convId,
          projectId,
          dataDir: dir,
          contextWarningPct: settings.contextWarningPct,
          contextDangerPct: settings.contextDangerPct,
        });
        sendJson(res, 200, { ...data, settings });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const patch = body && typeof body.settings === 'object' ? body.settings : body;
        const settings = saveSettings(dir, patch);
        if (
          patch &&
          typeof patch === 'object' &&
          Object.prototype.hasOwnProperty.call(patch, 'floatingAlwaysOnTop')
        ) {
          setWindowAlwaysOnTop(settings.floatingAlwaysOnTop, {
            retry: false,
            profileDir,
            dataDir: dir,
          });
        }
        sendJson(res, 200, { settings });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/sound') {
        const body = await readJsonBody(req);
        const settings = loadSettings(dir);
        const vol = body.volume !== undefined ? Number(body.volume) : settings.sounds.volume;
        const result = playSystemSound(body.kind || 'turn_complete', { dataDir: dir, volume: vol });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/pin') {
        const body = await readJsonBody(req);
        const pinned = Boolean(body.alwaysOnTop);
        const settings = saveSettings(dir, { floatingAlwaysOnTop: pinned });
        const applied = setWindowAlwaysOnTop(pinned, { retry: false, profileDir, dataDir: dir });
        sendJson(res, 200, { ok: true, alwaysOnTop: settings.floatingAlwaysOnTop, applied });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/export') {
        const body = await readJsonBody(req);
        const settings = loadSettings(dir);
        await syncConvProjectsFromLS(dir, { throttleMs: 45000, timeoutMs: 3500 });
        const days = body.days !== undefined ? Number(body.days) : settings.defaultTimeframeDays;
        const convId =
          typeof body.conversationId === 'string' && body.conversationId.trim()
            ? body.conversationId.trim()
            : null;
        const projectId =
          typeof body.projectId === 'string' && body.projectId.trim()
            ? body.projectId.trim()
            : settings.projectScope;
        const expScope = body.scope === 'conversation' ? 'conversation' : 'global';
        const data = collectUsageData({
          days: Number.isFinite(days) ? days : settings.defaultTimeframeDays,
          conversationId: convId,
          projectId,
          dataDir: dir,
          contextWarningPct: settings.contextWarningPct,
          contextDangerPct: settings.contextDangerPct,
        });
        const artifact = buildExportArtifact(data, {
          format: typeof body.format === 'string' ? body.format : 'markdown',
          scope: expScope,
        });
        const exportDir = path.join(dir, 'exports');
        fs.mkdirSync(exportDir, { recursive: true });
        const filePath = path.join(exportDir, artifact.filename);
        fs.writeFileSync(filePath, artifact.content, 'utf8');
        sendJson(res, 200, {
          ok: true,
          filename: artifact.filename,
          filePath,
          format: artifact.format,
          mimeType: artifact.mimeType,
          bytes: Buffer.byteLength(artifact.content, 'utf8'),
          content: artifact.content,
        });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  await new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      srv.removeListener('error', reject);
      resolve();
    });
  });

  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}/?token=${token}`;

  activeFloatingServer = {
    port,
    token,
    url,
    apiBase: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        srv.close(() => {
          if (activeFloatingServer?.port === port) activeFloatingServer = null;
          resolve();
        });
      }),
  };

  return activeFloatingServer;
}

export async function launchFloatingWindow({
  dataDir = null,
  readAppHtml,
  pluginRoot = null,
  mode = 'widget',
}) {
  const dir = resolveDataDir(dataDir);
  const settings = loadSettings(dir);
  const srv = await ensureFloatingServer({ dataDir: dir, readAppHtml });

  const rootDir = pluginRoot || path.resolve(__dirname, '..');
  const widgetScript = path.join(rootDir, 'widgets', 'floating_widget.ps1');

  if (process.platform === 'win32' && mode !== 'window' && fs.existsSync(widgetScript)) {
    closeFloatingWidget(dir);
    fs.mkdirSync(dir, { recursive: true });

    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        widgetScript,
        '-ApiBase',
        srv.apiBase,
        '-Token',
        srv.token,
        '-DataDir',
        dir,
      ],
      { stdio: 'ignore', windowsHide: true },
    );

    activeWidgetProc = child;
    child.once('exit', () => {
      if (activeWidgetProc === child) activeWidgetProc = null;
    });

    await new Promise((r) => setTimeout(r, 250));
    const alive = child.exitCode === null;
    if (!alive) {
      throw new Error(`Floating HUD process exited immediately with code ${child.exitCode}`);
    }

    return {
      launched: true,
      mode: 'widget',
      widgetType: 'wpf-floating-hud',
      pid: child.pid,
      url: srv.url,
      alwaysOnTop: settings.floatingAlwaysOnTop,
    };
  }

  const pyScript = path.join(rootDir, 'widgets', 'floating_hud.py');
  if (
    (process.platform === 'darwin' || process.platform === 'linux') &&
    mode !== 'window' &&
    fs.existsSync(pyScript)
  ) {
    const pyBin = findPythonWithTk();
    if (pyBin) {
      closeFloatingWidget(dir);
      fs.mkdirSync(dir, { recursive: true });
      const child = spawn(
        pyBin,
        [pyScript, '--api-base', srv.apiBase, '--token', srv.token, '--data-dir', dir],
        { stdio: 'ignore', detached: false },
      );

      activeWidgetProc = child;
      child.once('exit', () => {
        if (activeWidgetProc === child) activeWidgetProc = null;
      });

      await new Promise((r) => setTimeout(r, 250));
      if (child.exitCode === null) {
        return {
          launched: true,
          mode: 'widget',
          widgetType: 'tk-floating-hud',
          pid: child.pid,
          url: srv.url,
          alwaysOnTop: settings.floatingAlwaysOnTop,
        };
      }
    }
  }

  const profileDir = path.join(dir, 'float-profile');

  // Full browser window mode: reuse existing window on the live port, or close stale windows from older server ports.
  if (
    activeWindowPort === srv.port &&
    focusExistingBrowserWindow(profileDir, settings.floatingAlwaysOnTop)
  ) {
    return {
      launched: true,
      mode: 'window',
      reused: true,
      url: srv.url,
      browser: 'existing-window',
      alwaysOnTop: settings.floatingAlwaysOnTop,
    };
  }

  if (activeWindowPort !== srv.port) {
    closeStaleBrowserWindows(profileDir);
  }

  const browser = findBrowserExecutable();
  if (browser) {
    fs.mkdirSync(profileDir, { recursive: true });
    const child = spawn(
      browser,
      [
        `--app=${srv.url}`,
        `--user-data-dir=${profileDir}`,
        '--window-size=480,740',
        '--no-first-run',
        '--no-default-browser-check',
      ],
      { detached: true, stdio: 'ignore', windowsHide: false },
    );
    child.unref();
    activeWindowPort = srv.port;
  } else if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', srv.url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    activeWindowPort = srv.port;
  } else if (process.platform === 'darwin') {
    const child = spawn('open', [srv.url], { detached: true, stdio: 'ignore' });
    child.unref();
    activeWindowPort = srv.port;
  } else {
    const child = spawn('xdg-open', [srv.url], { detached: true, stdio: 'ignore' });
    child.unref();
    activeWindowPort = srv.port;
  }

  if (process.platform === 'win32') {
    setWindowAlwaysOnTop(settings.floatingAlwaysOnTop, {
      retry: settings.floatingAlwaysOnTop,
      profileDir,
      dataDir: dir,
    });
  }

  return {
    launched: true,
    mode: 'window',
    reused: false,
    url: srv.url,
    browser: browser ? path.basename(browser) : 'default-browser',
    alwaysOnTop: settings.floatingAlwaysOnTop,
  };
}
