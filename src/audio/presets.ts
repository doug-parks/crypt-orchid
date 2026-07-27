/** The Twelve Sounds (§7). All synthesis is runtime WebAudio — no samples,
 * no IR files (R-4.3). Every voice has a non-zero attack and release,
 * minimum 5 ms, so transitions are click-free (R-4.4).
 *
 * Plain TS — voices are built from native nodes only; nothing allocates in
 * any audio callback path (T-7). */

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

const MIN_RELEASE = 0.005; // R-4.4

interface EnvOpts {
  attack: number;
  release: number;
  peak: number;
  decay?: number;
  sustain?: number;
}

/** Standard voice wrapper: amplitude envelope + source lifecycle. */
export function buildVoice(
  ctx: BaseAudioContext,
  out: AudioNode,
  sources: AudioScheduledSourceNode[],
  env: GainNode,
  opts: EnvOpts,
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
      env.gain.setTargetAtTime(0, t, 0.008);
      stopAll(t + 0.06);
    },
  };
}

// ── shared builders ────────────────────────────────────────────────────────

const vel = (velocity: number): number => (velocity / 127) ** 1.4;

function osc(
  ctx: BaseAudioContext,
  type: OscillatorType,
  freq: number,
  detuneCents = 0,
): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  o.detune.value = detuneCents;
  return o;
}

function lowpass(ctx: BaseAudioContext, freq: number, q = 0.7): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function bandpass(ctx: BaseAudioContext, freq: number, q: number): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function highpass(ctx: BaseAudioContext, freq: number): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = freq;
  return f;
}

/** LFO → gain(cents) → each oscillator's detune. Optional delayed onset. */
function vibrato(
  ctx: BaseAudioContext,
  targets: OscillatorNode[],
  rate: number,
  cents: number,
  delaySec = 0,
): OscillatorNode {
  const lfo = osc(ctx, 'sine', rate);
  const depth = ctx.createGain();
  if (delaySec > 0) {
    const now = ctx.currentTime;
    depth.gain.setValueAtTime(0, now);
    depth.gain.setValueAtTime(0, now + delaySec);
    depth.gain.linearRampToValueAtTime(cents, now + delaySec + 0.3);
  } else {
    depth.gain.value = cents;
  }
  lfo.connect(depth);
  for (const t of targets) depth.connect(t.detune);
  return lfo;
}

/** Noise burst through a filter with its own quick envelope, into `into`. */
function noiseBurst(
  ctx: BaseAudioContext,
  shared: SharedAssets,
  into: AudioNode,
  opts: { freq: number; q: number; gain: number; decay: number },
): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = shared.noise;
  src.loop = true;
  const filter = bandpass(ctx, opts.freq, opts.q);
  const g = ctx.createGain();
  const now = ctx.currentTime;
  g.gain.setValueAtTime(opts.gain, now);
  g.gain.setTargetAtTime(0, now, opts.decay / 3);
  src.connect(filter).connect(g).connect(into);
  return src;
}

/** FM pair: modulator → index gain (Hz deviation) → carrier.frequency. */
function fmPair(
  ctx: BaseAudioContext,
  freq: number,
  ratio: number,
  indexHz: number,
  indexDecayTau?: number,
): { carrier: OscillatorNode; modulator: OscillatorNode } {
  const carrier = osc(ctx, 'sine', freq);
  const modulator = osc(ctx, 'sine', freq * ratio);
  const index = ctx.createGain();
  index.gain.value = indexHz;
  if (indexDecayTau !== undefined) {
    const now = ctx.currentTime;
    index.gain.setValueAtTime(indexHz, now);
    index.gain.setTargetAtTime(0, now, indexDecayTau);
  }
  modulator.connect(index).connect(carrier.frequency);
  return { carrier, modulator };
}

/** PWM pulse: saw + inverted, delayed saw. Delay time = pulse width; a slow
 * LFO drifts it (the Moss Strings seasickness). */
function pwmPulse(
  ctx: BaseAudioContext,
  freq: number,
  detuneCents: number,
  lfoRate: number,
  into: AudioNode,
): AudioScheduledSourceNode[] {
  const saw = osc(ctx, 'sawtooth', freq, detuneCents);
  const period = 1 / freq;
  const delay = ctx.createDelay(0.1);
  delay.delayTime.value = period * 0.5;
  const lfo = osc(ctx, 'sine', lfoRate);
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = period * 0.35;
  lfo.connect(lfoDepth).connect(delay.delayTime);
  const invert = ctx.createGain();
  invert.gain.value = -1;
  saw.connect(into);
  saw.connect(delay).connect(invert).connect(into);
  return [saw, lfo];
}

/** Karplus-Strong pluck rendered into a buffer at note-on (main thread, not
 * the audio callback). Cached per pitch. */
const ksCache = new Map<string, AudioBuffer>();
function ksBuffer(ctx: BaseAudioContext, freq: number, decaySeconds: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const key = `${sr}:${Math.round(freq * 10)}`;
  const hit = ksCache.get(key);
  if (hit) return hit;
  const period = Math.max(2, Math.round(sr / freq));
  const length = Math.floor(sr * (decaySeconds + 0.3));
  const buffer = ctx.createBuffer(1, length, sr);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < period; i++) data[i] = Math.random() * 2 - 1;
  const g = 0.001 ** (period / (decaySeconds * sr));
  for (let i = period; i < length; i++) {
    data[i] = g * 0.5 * (data[i - period] + data[i - period + 1]);
  }
  ksCache.set(key, buffer);
  return buffer;
}

const driveCurve = (() => {
  const samples = 1024;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(2.8 * x) / Math.tanh(2.8);
  }
  return curve;
})();

// ── the twelve presets ─────────────────────────────────────────────────────

export const PRESETS: Preset[] = [
  {
    // 1 — breathy synthetic choir "aah": 3 detuned saws → formant pair + breath
    id: 'crypt-choir',
    name: 'CRYPT CHOIR',
    reverb: 0.9,
    tone: 8000,
    chorus: 0.8,
    wow: 1,
    gain: 0.55,
    createVoice(ctx, out, freq, velocity, shared) {
      const saws = [-8, 0, 8].map((c) => osc(ctx, 'sawtooth', freq, c));
      const pre = ctx.createGain();
      pre.gain.value = 0.33;
      for (const s of saws) s.connect(pre);
      const f1 = bandpass(ctx, 700, 5);
      const f2 = bandpass(ctx, 1150, 6);
      const sum = ctx.createGain();
      pre.connect(f1).connect(sum);
      pre.connect(f2).connect(sum);
      const env = ctx.createGain();
      sum.connect(env);
      const breath = noiseBurst(ctx, shared, env, { freq: 1400, q: 1.2, gain: 0.05, decay: 1.2 });
      return buildVoice(ctx, out, [...saws, breath], env, {
        attack: 0.8,
        release: 2.5,
        peak: this.gain * vel(velocity),
      });
    },
  },
  {
    // 2 — cheap 80s string machine: 4 PWM pulses, slow independent PW LFOs
    id: 'moss-strings',
    name: 'MOSS STRINGS',
    reverb: 0.7,
    tone: 6000,
    chorus: 0.9,
    wow: 1.3,
    gain: 0.4,
    createVoice(ctx, out, freq, velocity) {
      const mix = ctx.createGain();
      mix.gain.value = 0.22;
      const sources = [
        ...pwmPulse(ctx, freq, -6, 0.11, mix),
        ...pwmPulse(ctx, freq, 5, 0.17, mix),
        ...pwmPulse(ctx, freq, -11, 0.07, mix),
        ...pwmPulse(ctx, freq, 12, 0.23, mix),
      ];
      const filter = lowpass(ctx, 2500, 0.6);
      const env = ctx.createGain();
      mix.connect(filter).connect(env);
      return buildVoice(ctx, out, sources, env, {
        attack: 0.4,
        release: 1.8,
        peak: this.gain * vel(velocity),
      });
    },
  },
  {
    // 3 — subterranean drone: 5 saws ±14 cents + sub octave, slow filter sweep
    id: 'barrow-drone',
    name: 'BARROW DRONE',
    reverb: 0.6,
    tone: 4000,
    chorus: 0.4,
    wow: 1,
    gain: 0.5,
    createVoice(ctx, out, freq, velocity) {
      const saws = [-14, -7, 0, 7, 14].map((c) => osc(ctx, 'sawtooth', freq, c));
      const sub = osc(ctx, 'sine', freq / 2);
      const subGain = ctx.createGain();
      subGain.gain.value = 0.6;
      const mix = ctx.createGain();
      mix.gain.value = 0.2;
      for (const s of saws) s.connect(mix);
      sub.connect(subGain).connect(mix);
      const filter = lowpass(ctx, 600, 1.2);
      const sweep = osc(ctx, 'sine', 0.05);
      const sweepDepth = ctx.createGain();
      sweepDepth.gain.value = 250;
      sweep.connect(sweepDepth).connect(filter.frequency);
      const env = ctx.createGain();
      mix.connect(filter).connect(env);
      return buildVoice(ctx, out, [...saws, sub, sweep], env, {
        attack: 1.5,
        release: 4,
        peak: this.gain * vel(velocity),
      });
    },
  },
  {
    // 4 — wooden flute: sine + weak 2nd harmonic + breath, delayed vibrato
    id: 'bone-flute',
    name: 'BONE FLUTE',
    reverb: 0.75,
    tone: 9000,
    chorus: 0.15,
    wow: 1,
    gain: 0.6,
    createVoice(ctx, out, freq, velocity, shared) {
      const fundamental = osc(ctx, 'sine', freq);
      const second = osc(ctx, 'sine', freq * 2);
      const secondGain = ctx.createGain();
      secondGain.gain.value = 0.14;
      const mix = ctx.createGain();
      fundamental.connect(mix);
      second.connect(secondGain).connect(mix);
      const lfo = vibrato(ctx, [fundamental, second], 4.6, 15, 0.3);
      const env = ctx.createGain();
      mix.connect(env);
      const breath = noiseBurst(ctx, shared, env, { freq: 2200, q: 1.5, gain: 0.12, decay: 0.2 });
      return buildVoice(ctx, out, [fundamental, second, lfo, breath], env, {
        attack: 0.09,
        release: 0.4,
        peak: this.gain * vel(velocity),
      });
    },
  },
  {
    // 5 — thinner and stranger: pure sine, deep slow vibrato, 9-bit crush
    id: 'ghost-ocarina',
    name: 'GHOST OCARINA',
    reverb: 0.95,
    tone: 8000,
    chorus: 0.1,
    wow: 1.4,
    gain: 0.55,
    createVoice(ctx, out, freq, velocity, shared) {
      const o = osc(ctx, 'sine', freq);
      const now = ctx.currentTime;
      o.detune.setValueAtTime(22, now); // pitch drift on attack
      o.detune.linearRampToValueAtTime(0, now + 0.25);
      const lfo = vibrato(ctx, [o], 5, 30);
      const crusher = ctx.createWaveShaper();
      crusher.curve = shared.bitcrush9 as Float32Array<ArrayBuffer>;
      const env = ctx.createGain();
      o.connect(crusher).connect(env);
      return buildVoice(ctx, out, [o, lfo], env, {
        attack: 0.15,
        release: 0.6,
        peak: this.gain * vel(velocity),
      });
    },
  },
  {
    // 6 — muted low brass: saw → envelope-swept lowpass 400→1800, overdrive
    id: 'funeral-horn',
    name: 'FUNERAL HORN',
    reverb: 0.6,
    tone: 7000,
    chorus: 0.2,
    wow: 1,
    gain: 0.45,
    createVoice(ctx, out, freq, velocity) {
      const o = osc(ctx, 'sawtooth', freq);
      const filter = lowpass(ctx, 400, 1);
      const now = ctx.currentTime;
      filter.frequency.setValueAtTime(400, now);
      filter.frequency.linearRampToValueAtTime(1800, now + 0.25);
      const drive = ctx.createWaveShaper();
      drive.curve = driveCurve as Float32Array<ArrayBuffer>;
      const env = ctx.createGain();
      o.connect(filter).connect(drive).connect(env);
      return buildVoice(ctx, out, [o], env, {
        attack: 0.15,
        release: 0.6,
        peak: this.gain * vel(velocity),
      });
    },
  },
  {
    // 7 — Karplus-Strong plucked string, light reverb keeps it articulate
    id: 'wanderers-lute',
    name: "WANDERER'S LUTE",
    reverb: 0.35,
    tone: 9000,
    chorus: 0.15,
    wow: 1,
    gain: 0.7,
    createVoice(ctx, out, freq, velocity) {
      const src = ctx.createBufferSource();
      src.buffer = ksBuffer(ctx, freq, 1.5);
      const env = ctx.createGain();
      src.connect(env);
      return buildVoice(ctx, out, [src], env, {
        attack: MIN_RELEASE,
        release: 0.15,
        peak: this.gain * vel(velocity),
      });
    },
  },
  {
    // 8 — bright plucked keyboard: saw + square octave up, sharp attack
    id: 'rusted-harpsichord',
    name: 'RUSTED HARPSICHORD',
    reverb: 0.5,
    tone: 10000,
    chorus: 0.2,
    wow: 1,
    gain: 0.45,
    createVoice(ctx, out, freq, velocity) {
      const saw = osc(ctx, 'sawtooth', freq, -4);
      const square = osc(ctx, 'square', freq * 2, 5);
      const squareGain = ctx.createGain();
      squareGain.gain.value = 0.35;
      const mix = ctx.createGain();
      mix.gain.value = 0.6;
      saw.connect(mix);
      square.connect(squareGain).connect(mix);
      const thin = highpass(ctx, 200);
      const env = ctx.createGain();
      mix.connect(thin).connect(env);
      return buildVoice(ctx, out, [saw, square], env, {
        attack: MIN_RELEASE, // spec 3 ms, floored to the 5 ms minimum (R-4.4)
        release: 0.3,
        peak: this.gain * vel(velocity),
        decay: 1.2,
        sustain: 0,
      });
    },
  },
  {
    // 9 — hammered dulcimer: FM 3.5:1 low index, slight per-note variance
    id: 'hollow-dulcimer',
    name: 'HOLLOW DULCIMER',
    reverb: 0.75,
    tone: 9000,
    chorus: 0.2,
    wow: 1,
    gain: 0.55,
    createVoice(ctx, out, freq, velocity) {
      const { carrier, modulator } = fmPair(ctx, freq, 3.5, freq * 1.8, 0.5);
      carrier.detune.value = (Math.random() * 2 - 1) * 8; // a little out of tune
      const env = ctx.createGain();
      carrier.connect(env);
      return buildVoice(ctx, out, [carrier, modulator], env, {
        attack: MIN_RELEASE,
        release: 0.4,
        peak: this.gain * vel(velocity),
        decay: 2,
        sustain: 0,
      });
    },
  },
  {
    // 10 — tolling church bell: FM 1:2.76, hum an octave below, strike noise
    id: 'iron-bell',
    name: 'IRON BELL',
    reverb: 0.95,
    tone: 9000,
    chorus: 0.1,
    wow: 1,
    gain: 0.6,
    createVoice(ctx, out, freq, velocity, shared) {
      const { carrier, modulator } = fmPair(ctx, freq, 2.76, freq * 3, 1.5);
      const hum = osc(ctx, 'sine', freq / 2);
      const humGain = ctx.createGain();
      humGain.gain.value = 0.35;
      const env = ctx.createGain();
      carrier.connect(env);
      hum.connect(humGain).connect(env);
      const strike = noiseBurst(ctx, shared, env, { freq: 2500, q: 1, gain: 0.25, decay: 0.03 });
      return buildVoice(ctx, out, [carrier, modulator, hum, strike], env, {
        attack: MIN_RELEASE,
        release: 2.5,
        peak: this.gain * vel(velocity),
        decay: 6,
        sustain: 0,
      });
    },
  },
  {
    // 11 — music box / celesta: FM 1:3 high fast-decaying index, bright, short
    id: 'frost-chimes',
    name: 'FROST CHIMES',
    reverb: 0.8,
    tone: 12000,
    chorus: 0.15,
    wow: 1,
    gain: 0.5,
    createVoice(ctx, out, freq, velocity) {
      const { carrier, modulator } = fmPair(ctx, freq, 3.0, freq * 5, 0.06);
      const thin = highpass(ctx, 500);
      const env = ctx.createGain();
      carrier.connect(thin).connect(env);
      return buildVoice(ctx, out, [carrier, modulator], env, {
        attack: MIN_RELEASE,
        release: 0.8,
        peak: this.gain * vel(velocity),
        decay: 1.8,
        sustain: 0,
      });
    },
  },
  {
    // 12 — cathedral pipe organ: additive drawbars, raised tape wow
    id: 'tomb-organ',
    name: 'TOMB ORGAN',
    reverb: 0.9,
    tone: 6000,
    chorus: 0.3,
    wow: 2.5,
    gain: 0.4,
    createVoice(ctx, out, freq, velocity) {
      const partials: Array<[number, number]> = [
        [1, 0.5], // fundamental
        [2, 0.35], // octave
        [3, 0.2], // twelfth (octave + fifth)
        [4, 0.14], // double octave
      ];
      const mix = ctx.createGain();
      const sources: OscillatorNode[] = [];
      for (const [ratio, level] of partials) {
        const o = osc(ctx, 'sine', freq * ratio);
        const g = ctx.createGain();
        g.gain.value = level;
        o.connect(g).connect(mix);
        sources.push(o);
      }
      const filter = lowpass(ctx, 3000, 0.5);
      const env = ctx.createGain();
      mix.connect(filter).connect(env);
      return buildVoice(ctx, out, sources, env, {
        attack: 0.06,
        release: 0.5,
        peak: this.gain * vel(velocity),
      });
    },
  },
];
