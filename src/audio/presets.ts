/** Preset definitions. Plain TS — voices are built from native WebAudio nodes
 * only; nothing is allocated in any audio callback path (there are none). */

export interface SharedAssets {
  noise: AudioBuffer;
  bitcrush9: Float32Array;
}

export interface Voice {
  /** Begin the release stage. Returns seconds until fully silent. */
  release(): number;
  /** Fast, click-free stop (voice stealing / panic). */
  kill(): void;
}

export interface Preset {
  id: string;
  name: string;
  /** default reverb wet 0..1 (global control offsets this, R-4.5) */
  reverb: number;
  /** default master lowpass cutoff in Hz (global tone offsets this) */
  tone: number;
  /** chorus depth 0..1 */
  chorus: number;
  /** wow/flutter depth multiplier */
  wow: number;
  /** level trim */
  gain: number;
  createVoice(
    ctx: BaseAudioContext,
    out: AudioNode,
    freq: number,
    velocity: number,
    shared: SharedAssets,
  ): Voice;
}

const MIN_RELEASE = 0.005; // R-4.4: never below 5 ms

/** Standard voice wrapper: amplitude envelope + source lifecycle. */
export function buildVoice(
  ctx: BaseAudioContext,
  out: AudioNode,
  sources: AudioScheduledSourceNode[],
  env: GainNode,
  opts: { attack: number; release: number; peak: number; decay?: number; sustain?: number },
): Voice {
  const now = ctx.currentTime;
  const attack = Math.max(MIN_RELEASE, opts.attack);
  const releaseTime = Math.max(MIN_RELEASE, opts.release);
  env.gain.setValueAtTime(0.0001, now);
  env.gain.linearRampToValueAtTime(opts.peak, now + attack);
  if (opts.decay !== undefined && opts.sustain !== undefined) {
    env.gain.setTargetAtTime(opts.peak * opts.sustain, now + attack, opts.decay / 3);
  }
  env.connect(out);
  for (const s of sources) s.start(now);
  let dead = false;
  const stopAll = (at: number) => {
    for (const s of sources) {
      try {
        s.stop(at);
      } catch {
        /* already stopped */
      }
    }
    // Disconnect once everything is silent so the graph doesn't grow.
    const ms = Math.max(0, (at - ctx.currentTime) * 1000) + 60;
    setTimeout(() => env.disconnect(), ms);
  };
  return {
    release(): number {
      if (dead) return 0;
      dead = true;
      const t = ctx.currentTime;
      env.gain.cancelScheduledValues(t);
      env.gain.setValueAtTime(env.gain.value, t);
      env.gain.setTargetAtTime(0, t, releaseTime / 4);
      stopAll(t + releaseTime * 1.5 + 0.05);
      return releaseTime * 1.5;
    },
    kill(): void {
      if (dead) return;
      dead = true;
      const t = ctx.currentTime;
      env.gain.cancelScheduledValues(t);
      env.gain.setValueAtTime(env.gain.value, t);
      env.gain.setTargetAtTime(0, t, 0.008); // ~8 ms anti-click fade
      stopAll(t + 0.06);
    },
  };
}

/** M1 placeholder patch — replaced by the twelve real presets in M5. */
const rawSaw: Preset = {
  id: 'raw-saw',
  name: 'RAW SAW',
  reverb: 0.7,
  tone: 8000,
  chorus: 0.3,
  wow: 1,
  gain: 0.4,
  createVoice(ctx, out, freq, velocity) {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = freq;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 3000;
    const env = ctx.createGain();
    osc.connect(filter).connect(env);
    return buildVoice(ctx, out, [osc], env, {
      attack: 0.02,
      release: 0.4,
      peak: this.gain * (velocity / 127),
    });
  },
};

export const PRESETS: Preset[] = [rawSaw];
