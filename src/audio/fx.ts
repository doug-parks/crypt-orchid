/** Shared FX builders. Everything is generated at runtime — no sample or IR
 * files (PRD T-3, principle 4). Plain TS, only touches WebAudio nodes. */

/**
 * Generate the convolution reverb impulse response (R-4.7): a decaying noise
 * burst, long (default 3.5 s), dark (progressive one-pole lowpass whose cutoff
 * falls over the tail) and slightly pre-delayed. Cavernous, not roomy.
 */
export function generateReverbImpulse(
  ctx: BaseAudioContext,
  seconds = 3.5,
  preDelaySeconds = 0.045,
): AudioBuffer {
  const sr = ctx.sampleRate;
  const preDelay = Math.floor(preDelaySeconds * sr);
  const length = preDelay + Math.floor(seconds * sr);
  const buffer = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    // Deterministic-ish LCG so both loads sound the same character.
    let seed = ch === 0 ? 0x1234abcd : 0x9876fedc;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff - 0.5;
    };
    let lp = 0;
    const n = length - preDelay;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      // Exponential decay across the tail (~ -60 dB at the end).
      const env = Math.exp(-6.9 * t);
      // One-pole lowpass; coefficient falls over time => tail darkens.
      const coef = 0.35 * (1 - t * 0.85) + 0.02;
      lp += coef * (rand() - lp);
      data[preDelay + i] = lp * env;
    }
    // Normalize channel.
    let peak = 0;
    for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(data[i]));
    if (peak > 0) for (let i = 0; i < length; i++) data[i] = (data[i] / peak) * 0.5;
  }
  return buffer;
}

/** 2-second white-noise buffer, shared by breath layers / strike transients. */
export function generateNoiseBuffer(ctx: BaseAudioContext, seconds = 2): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.floor(seconds * sr);
  const buffer = ctx.createBuffer(1, length, sr);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/** Soft-saturation transfer curve (tanh). */
export function saturationCurve(amount = 1.5, samples = 2048): Float32Array {
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(amount * x) / Math.tanh(amount);
  }
  return curve;
}

/** Bit-crush transfer curve (quantize to `bits`). */
export function bitcrushCurve(bits = 9, samples = 8192): Float32Array {
  const steps = 2 ** bits;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.round(x * steps) / steps;
  }
  return curve;
}

export interface ChorusUnit {
  input: GainNode;
  output: GainNode;
  setDepth(depth: number): void;
}

/**
 * Chorus/ensemble: dry + two LFO-modulated delay taps panned L/R (R-4.6).
 */
export function createChorus(ctx: BaseAudioContext): ChorusUnit {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const wet = ctx.createGain();
  wet.gain.value = 0.5;
  input.connect(output); // dry path

  const taps: Array<{ base: number; rate: number; pan: number }> = [
    { base: 0.017, rate: 0.55, pan: -0.6 },
    { base: 0.023, rate: 0.83, pan: 0.6 },
  ];
  const depthGains: GainNode[] = [];
  for (const t of taps) {
    const delay = ctx.createDelay(0.1);
    delay.delayTime.value = t.base;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = t.rate;
    const depth = ctx.createGain();
    depth.gain.value = 0.004;
    lfo.connect(depth).connect(delay.delayTime);
    lfo.start();
    const pan = ctx.createStereoPanner();
    pan.pan.value = t.pan;
    input.connect(delay).connect(pan).connect(wet);
    depthGains.push(depth);
  }
  wet.connect(output);
  return {
    input,
    output,
    setDepth(d: number) {
      wet.gain.value = 0.6 * d;
      for (const g of depthGains) g.gain.value = 0.002 + 0.004 * d;
    },
  };
}

export interface WowFlutterUnit {
  input: AudioNode;
  output: AudioNode;
  setDepth(mult: number): void;
}

/**
 * Tape wow & flutter: a short delay line whose delay time drifts slowly (wow)
 * and shivers quickly (flutter), producing subtle pitch drift (R-4.6).
 */
export function createWowFlutter(ctx: BaseAudioContext): WowFlutterUnit {
  const delay = ctx.createDelay(0.05);
  delay.delayTime.value = 0.012;
  const wow = ctx.createOscillator();
  wow.frequency.value = 0.45;
  const wowDepth = ctx.createGain();
  wowDepth.gain.value = 0.00035;
  const flutter = ctx.createOscillator();
  flutter.frequency.value = 6.8;
  const flutterDepth = ctx.createGain();
  flutterDepth.gain.value = 0.00004;
  wow.connect(wowDepth).connect(delay.delayTime);
  flutter.connect(flutterDepth).connect(delay.delayTime);
  wow.start();
  flutter.start();
  return {
    input: delay,
    output: delay,
    setDepth(mult: number) {
      wowDepth.gain.value = 0.00035 * mult;
      flutterDepth.gain.value = 0.00004 * mult;
    },
  };
}
