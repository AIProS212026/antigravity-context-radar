export type SoundKind =
  | 'turn_complete'
  | 'error_alert'
  | 'context_threshold'
  | 'cache_reset'
  | 'subagent_complete'
  | 'guardrail_alert';

type ToneStep = { freq: number; durMs: number; gapMs: number };

const RECIPES: Record<SoundKind, ToneStep[]> = {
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

let sharedCtx: AudioContext | null = null;

export function playWebAudioCue(kind: SoundKind, volume = 0.6): boolean {
  try {
    const vol = Math.min(1, Math.max(0, Number(volume) || 0));
    if (vol <= 0) return true;
    const w = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const Ctor = w.AudioContext || w.webkitAudioContext;
    if (!Ctor) return false;
    if (!sharedCtx) sharedCtx = new Ctor();
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }

    const notes = RECIPES[kind] || RECIPES.turn_complete;
    let t = sharedCtx.currentTime + 0.015;
    const peakGain = vol * 0.22;

    for (const note of notes) {
      const dur = note.durMs / 1000;
      const osc = sharedCtx.createOscillator();
      const osc2 = sharedCtx.createOscillator();
      const gain = sharedCtx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, t);
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(note.freq * 2, t);

      const g2 = sharedCtx.createGain();
      g2.gain.setValueAtTime(0.18, t);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(peakGain, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(gain);
      osc2.connect(g2);
      g2.connect(gain);
      gain.connect(sharedCtx.destination);

      osc.start(t);
      osc2.start(t);
      osc.stop(t + dur + 0.02);
      osc2.stop(t + dur + 0.02);

      t += (note.durMs + note.gapMs) / 1000;
    }
    return true;
  } catch {
    return false;
  }
}
