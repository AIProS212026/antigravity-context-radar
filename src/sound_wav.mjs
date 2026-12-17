import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from './settings.mjs';

export const SOUND_KINDS = [
  'turn_complete',
  'error_alert',
  'context_threshold',
  'cache_reset',
  'subagent_complete',
  'guardrail_alert',
];

const CUE_RECIPES = {
  turn_complete: [
    { freq: 523.25, durMs: 85, gapMs: 18 },
    { freq: 659.25, durMs: 85, gapMs: 18 },
    { freq: 783.99, durMs: 150, gapMs: 0 },
  ],
  error_alert: [
    { freq: 329.63, durMs: 120, gapMs: 30 },
    { freq: 261.63, durMs: 210, gapMs: 0 },
  ],
  context_threshold: [
    { freq: 880.0, durMs: 75, gapMs: 65 },
    { freq: 880.0, durMs: 95, gapMs: 0 },
  ],
  cache_reset: [
    { freq: 587.33, durMs: 65, gapMs: 25 },
    { freq: 493.88, durMs: 95, gapMs: 0 },
  ],
  subagent_complete: [
    { freq: 783.99, durMs: 75, gapMs: 22 },
    { freq: 987.77, durMs: 135, gapMs: 0 },
  ],
  guardrail_alert: [
    { freq: 698.46, durMs: 85, gapMs: 45 },
    { freq: 523.25, durMs: 130, gapMs: 0 },
  ],
};

function synthesizeWavBuffer(kind, volume = 0.6) {
  const sampleRate = 22050;
  const notes = CUE_RECIPES[kind] || CUE_RECIPES.turn_complete;
  const vol = Math.min(1, Math.max(0, Number(volume) || 0));

  const totalSamples = notes.reduce(
    (sum, n) => sum + Math.round(((n.durMs + n.gapMs) / 1000) * sampleRate),
    0,
  );

  const dataByteLen = totalSamples * 2;
  const buf = Buffer.alloc(44 + dataByteLen);

  // RIFF header
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataByteLen, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  buf.writeUInt16LE(2, 32); // Block align
  buf.writeUInt16LE(16, 34); // Bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(dataByteLen, 40);

  let offset = 44;
  for (const note of notes) {
    const noteSamples = Math.round((note.durMs / 1000) * sampleRate);
    const gapSamples = Math.round((note.gapMs / 1000) * sampleRate);
    const fadeSamples = Math.max(1, Math.min(Math.round(0.012 * sampleRate), Math.floor(noteSamples / 3)));

    for (let i = 0; i < noteSamples; i++) {
      const t = i / sampleRate;
      let env = 1;
      if (i < fadeSamples) env = i / fadeSamples;
      else if (i > noteSamples - fadeSamples) env = (noteSamples - i) / fadeSamples;

      // Soft harmonic sine + gentle octave overtone
      const wave =
        0.82 * Math.sin(2 * Math.PI * note.freq * t) +
        0.18 * Math.sin(2 * Math.PI * note.freq * 2 * t);
      const sample = Math.max(-1, Math.min(1, wave * env * vol * 0.48));
      buf.writeInt16LE(Math.round(sample * 32767), offset);
      offset += 2;
    }

    for (let g = 0; g < gapSamples; g++) {
      buf.writeInt16LE(0, offset);
      offset += 2;
    }
  }

  return buf;
}

export function ensureSoundWav(kind, { dataDir = null, volume = 0.6 } = {}) {
  const safeKind = SOUND_KINDS.includes(kind) ? kind : 'turn_complete';
  const dir = resolveDataDir(dataDir);
  const soundsDir = path.join(dir, 'sounds');
  fs.mkdirSync(soundsDir, { recursive: true });
  const volPct = Math.round(Math.min(1, Math.max(0, Number(volume) || 0)) * 100);
  const filePath = path.join(soundsDir, `${safeKind}_v${volPct}.wav`);
  if (!fs.existsSync(filePath)) {
    const wav = synthesizeWavBuffer(safeKind, volPct / 100);
    fs.writeFileSync(filePath, wav);
  }
  return filePath;
}

export function playSystemSound(kind, { dataDir = null, volume = 0.6 } = {}) {
  const vol = Math.min(1, Math.max(0, Number(volume) || 0));
  if (vol <= 0) return { ok: true, skipped: true, reason: 'volume_zero' };

  const wavPath = ensureSoundWav(kind, { dataDir, volume: vol });
  const platform = process.platform;

  try {
    if (platform === 'win32') {
      const escaped = wavPath.replace(/'/g, "''");
      const psCmd = `(New-Object System.Media.SoundPlayer '${escaped}').PlaySync()`;
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psCmd],
        { stdio: 'ignore', windowsHide: true },
      );
      child.unref();
    } else if (platform === 'darwin') {
      const child = spawn('afplay', [wavPath], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('sh', ['-c', `paplay "$1" || aplay "$1"`, '_', wavPath], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    }
    return { ok: true, kind, path: wavPath };
  } catch (err) {
    return { ok: false, kind, error: err instanceof Error ? err.message : String(err) };
  }
}
