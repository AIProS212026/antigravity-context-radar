import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { collectUsageData } from './metrics.mjs';
import { loadSettings, resolveDataDir, saveSettings } from './settings.mjs';
import { playSystemSound } from './sound_wav.mjs';

let activeFloatingServer = null;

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

export function setWindowAlwaysOnTop(pinned, { retry = false } = {}) {
  if (process.platform !== 'win32') return false;
  const flag = pinned ? '-1' : '-2'; // HWND_TOPMOST = -1, HWND_NOTOPMOST = -2
  const attempts = retry ? 12 : 1;
  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class UmWin32 {
  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
}
"@
for ($i = 0; $i -lt ${attempts}; $i++) {
  $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*Usage Monitor*" }
  if ($procs) {
    foreach ($p in $procs) {
      [UmWin32]::SetWindowPos($p.MainWindowHandle, [IntPtr](${flag}), 0, 0, 0, 0, 0x0003) | Out-Null
    }
    break
  }
  if (${attempts} -gt 1) { Start-Sleep -Milliseconds 350 }
}
`.trim();

  try {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
      { detached: true, stdio: 'ignore', windowsHide: true },
    );
    child.unref();
    return true;
  } catch {
    return false;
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

function buildHudPayload(dataDir) {
  const settings = loadSettings(dataDir);
  const data = collectUsageData({
    days: settings.defaultTimeframeDays,
    dataDir,
  });
  const sel = data.selectedConversation;
  const useConv = settings.floatingScope === 'conversation' && Boolean(sel);
  const target = useConv ? sel : data.summary;

  return {
    settings,
    scope: useConv ? 'conversation' : 'global',
    activeTitle: useConv && sel ? sel.title : `All (${data.totalConversationsScanned})`,
    requests: useConv && sel ? sel.totalRequestsWithSubagents : data.summary.requests,
    mainRequests: target.requests,
    subagentRuns: useConv && sel ? sel.subagentCount : data.summary.subagentRuns,
    subagentRequests: useConv && sel ? sel.subagentRequests : data.summary.subagentRequests,
    avgTokensPerSec: target.avgTokensPerSec,
    contextTokens: useConv && sel ? sel.currentContextTokens : data.summary.peakContextTokens,
    contextWindow: useConv && sel ? sel.currentContextWindow : data.summary.peakContextWindow,
    contextPct: useConv && sel ? sel.currentContextPct : data.summary.peakContextPct,
    warmCacheHitRate: target.warmCacheHitRate,
    cacheResets: target.cacheResets,
    timingHookActive: data.timingHookActive,
    updatedAt: data.generatedAt,
  };
}

export function closeFloatingWidget(dataDir = null) {
  const dir = resolveDataDir(dataDir);
  const pidFile = path.join(dir, 'floating_widget.pid');
  if (!fs.existsSync(pidFile)) {
    return { closed: false, reason: 'not_running' };
  }
  let closed = false;
  try {
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid);
        closed = true;
      } catch {
        closed = false;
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
  return { closed };
}

export async function ensureFloatingServer({ dataDir = null, readAppHtml }) {
  if (activeFloatingServer) return activeFloatingServer;

  const dir = resolveDataDir(dataDir);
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
        const bootstrap = `<script>window.__UM_STANDALONE__ = ${JSON.stringify({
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

      if (req.headers['x-um-token'] !== token) {
        sendJson(res, 403, { error: 'Forbidden: missing or invalid x-um-token' });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/hud') {
        sendJson(res, 200, buildHudPayload(dir));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/usage') {
        const settings = loadSettings(dir);
        const daysParam = reqUrl.searchParams.get('days');
        const days =
          daysParam !== null && daysParam !== '' ? Number(daysParam) : settings.defaultTimeframeDays;
        const convId = reqUrl.searchParams.get('conversationId') || null;
        const data = collectUsageData({
          days: Number.isFinite(days) ? days : settings.defaultTimeframeDays,
          conversationId: convId,
          dataDir: dir,
        });
        sendJson(res, 200, { ...data, settings });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const patch = body && typeof body.settings === 'object' ? body.settings : body;
        const settings = saveSettings(dir, patch);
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
        const applied = setWindowAlwaysOnTop(pinned, { retry: false });
        sendJson(res, 200, { ok: true, alwaysOnTop: settings.floatingAlwaysOnTop, applied });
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
        '-WindowStyle',
        'Hidden',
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
      { detached: true, stdio: 'ignore', windowsHide: true },
    );
    child.unref();

    return {
      launched: true,
      mode: 'widget',
      widgetType: 'wpf-floating-hud',
      url: srv.url,
      alwaysOnTop: settings.floatingAlwaysOnTop,
    };
  }

  const browser = findBrowserExecutable();
  if (browser) {
    const profileDir = path.join(dir, 'float-profile');
    fs.mkdirSync(profileDir, { recursive: true });
    const child = spawn(
      browser,
      [
        `--app=${srv.url}`,
        `--user-data-dir=${profileDir}`,
        '--window-size=470,740',
        '--new-window',
      ],
      { detached: true, stdio: 'ignore', windowsHide: false },
    );
    child.unref();
  } else if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', srv.url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } else if (process.platform === 'darwin') {
    const child = spawn('open', [srv.url], { detached: true, stdio: 'ignore' });
    child.unref();
  } else {
    const child = spawn('xdg-open', [srv.url], { detached: true, stdio: 'ignore' });
    child.unref();
  }

  if (settings.floatingAlwaysOnTop && process.platform === 'win32') {
    setWindowAlwaysOnTop(true, { retry: true });
  }

  return {
    launched: true,
    mode: 'window',
    url: srv.url,
    browser: browser ? path.basename(browser) : 'default-browser',
    alwaysOnTop: settings.floatingAlwaysOnTop,
  };
}
