/** SynthEngine — owns the AudioContext, the master FX chain and the voice
 * allocator. Plain TS class; no React, no DOM beyond WebAudio (T-1/T-2).
 *
 * Master chain (R-4.6):
 *   voices → chorus/ensemble → convolution reverb (generated IR)
 *          → tape wow & flutter → soft saturation → tone lowpass → master gain
 */
import {
  createChorus,
  createWowFlutter,
  generateNoiseBuffer,
  generateReverbImpulse,
  saturationCurve,
  bitcrushCurve,
  type ChorusUnit,
  type WowFlutterUnit,
} from './fx';
import { PRESETS, type Preset, type SharedAssets, type Voice } from './presets';

export interface SynthLike {
  noteOn(midi: number, velocity: number, when?: number): number;
  noteOff(id: number, when?: number): void;
  releaseAll(): void;
  /** Invoked when a voice is stolen (killed to make room) during noteOn, so
   * the caller can evict its bookkeeping for the silenced voice (N1). */
  onVoiceStolen?: (voiceId: number) => void;
}

const MAX_VOICES = 16; // R-4.2

interface ActiveVoice {
  id: number;
  voice: Voice;
  startedAt: number;
  /** Set when a FUTURE release is scheduled (arp gate). The entry stays in
   * `active` until this passes so killAll()/kill() can still silence it —
   * a voice waiting on a scheduled off sounds at full level until then. */
  offAt?: number;
}

export const midiToFreq = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

export class SynthEngine implements SynthLike {
  readonly ctx: AudioContext;
  private shared: SharedAssets;
  private chorus: ChorusUnit;
  private wowFlutter: WowFlutterUnit;
  private convolver: ConvolverNode;
  private wetGain: GainNode;
  private dryGain: GainNode;
  private toneFilter: BiquadFilterNode;
  private masterGain: GainNode;
  private voiceBus: GainNode;

  private active: ActiveVoice[] = [];
  private nextId = 1;

  private preset: Preset = PRESETS[0];
  private masterVolume = 0.8;
  private reverbOffset = 0; // -1..1, offsets the preset default (R-4.5)
  private toneOffset = 0; // -1..1 → cutoff multiplier 0.25x..4x

  onStateChange?: () => void;
  onVoiceStolen?: (voiceId: number) => void;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    const ctx = this.ctx;
    this.shared = {
      noise: generateNoiseBuffer(ctx),
      bitcrush9: bitcrushCurve(9),
    };

    this.voiceBus = ctx.createGain();
    this.voiceBus.gain.value = 1;

    this.chorus = createChorus(ctx);
    this.voiceBus.connect(this.chorus.input);

    // Reverb: dry + wet in parallel (wet amount = preset default + offset).
    // The IR render (3.5 s of stereo samples) is deferred off the
    // construction critical path (S9, first-interactive budget 1.5 s):
    // rendered at idle, and forced by resume() before any sound can reach
    // the wet path. A convolver with no buffer passes silence — safe.
    this.convolver = ctx.createConvolver();
    const schedule =
      typeof requestIdleCallback === 'function'
        ? requestIdleCallback
        : (fn: () => void) => setTimeout(fn, 0);
    schedule(() => this.ensureReverbIR());
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    const reverbSum = ctx.createGain();
    this.chorus.output.connect(this.dryGain).connect(reverbSum);
    this.chorus.output.connect(this.convolver);
    this.convolver.connect(this.wetGain).connect(reverbSum);

    this.wowFlutter = createWowFlutter(ctx);
    reverbSum.connect(this.wowFlutter.input as AudioNode);

    const shaper = ctx.createWaveShaper();
    shaper.curve = saturationCurve(1.4) as Float32Array<ArrayBuffer>;
    shaper.oversample = '2x';
    this.wowFlutter.output.connect(shaper);

    this.toneFilter = ctx.createBiquadFilter();
    this.toneFilter.type = 'lowpass';
    this.toneFilter.Q.value = 0.4;
    shaper.connect(this.toneFilter);

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.masterVolume;
    this.toneFilter.connect(this.masterGain).connect(ctx.destination);

    this.applyPresetDefaults();
    this.ctx.onstatechange = () => this.onStateChange?.();
  }

  get running(): boolean {
    return this.ctx.state === 'running';
  }

  private ensureReverbIR(): void {
    if (!this.convolver.buffer) this.convolver.buffer = generateReverbImpulse(this.ctx);
  }

  /** Resume on first user gesture (R-4.8). Safe to call repeatedly. */
  resume(): void {
    this.ensureReverbIR(); // guaranteed before the first audible note
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {
        /* no user activation yet — retried on the next gesture (B3) */
      });
    }
  }

  suspendedHint(): boolean {
    return this.ctx.state === 'suspended';
  }

  /** Start a note, optionally at a future time (lookahead scheduling). */
  noteOn(midi: number, velocity: number, when = this.ctx.currentTime): number {
    // Entries whose scheduled off has passed are release tails now, not
    // active voices — sweep them (in place, no allocation) before counting.
    const now = this.ctx.currentTime;
    let w = 0;
    for (let r = 0; r < this.active.length; r++) {
      const e = this.active[r];
      if (e.offAt !== undefined && e.offAt <= now) continue;
      this.active[w++] = e;
    }
    this.active.length = w;
    // Voice stealing: oldest first (R-4.2), killed with an anti-click fade.
    // The stolen id is reported so the registry can drop its entry (N1) —
    // otherwise NOTES SOUNDING keeps listing silent pitches.
    while (this.active.length >= MAX_VOICES) {
      const oldest = this.active.shift();
      if (oldest) {
        oldest.voice.kill();
        this.onVoiceStolen?.(oldest.id);
      }
    }
    const id = this.nextId++;
    const voice = this.preset.createVoice(
      this.ctx,
      this.voiceBus,
      midiToFreq(midi),
      velocity,
      this.shared,
      when,
    );
    this.active.push({ id, voice, startedAt: when });
    return id;
  }

  /** Release a note, optionally at a future time. A future off keeps the
   * entry active (and killable) until its time passes. */
  noteOff(id: number, when = this.ctx.currentTime): void {
    const idx = this.active.findIndex((v) => v.id === id);
    if (idx === -1) return;
    const entry = this.active[idx];
    entry.voice.release(when);
    if (when <= this.ctx.currentTime) this.active.splice(idx, 1);
    else entry.offAt = when;
  }

  /** Immediate hard stop of ONE voice — cancels a scheduled-but-unsounded
   * arp note silently, or cuts a sounding one with the anti-click fade. */
  kill(id: number): void {
    const idx = this.active.findIndex((v) => v.id === id);
    if (idx === -1) return;
    const [entry] = this.active.splice(idx, 1);
    entry.voice.kill();
  }

  releaseAll(): void {
    for (const v of this.active) v.voice.release();
    this.active = [];
  }

  /** Hard stop — panic. */
  killAll(): void {
    for (const v of this.active) v.voice.kill();
    this.active = [];
  }

  get activeVoiceCount(): number {
    return this.active.length;
  }

  get presetIndex(): number {
    return PRESETS.indexOf(this.preset);
  }

  get presetName(): string {
    return this.preset.name;
  }

  /** Preset change releases every sounding voice (T-6). */
  setPreset(index: number): void {
    const clamped = ((index % PRESETS.length) + PRESETS.length) % PRESETS.length;
    if (PRESETS[clamped] === this.preset) return;
    this.releaseAll();
    this.preset = PRESETS[clamped];
    this.applyPresetDefaults();
  }

  setMasterVolume(v: number): void {
    this.masterVolume = Math.min(1, Math.max(0, v));
    this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.02);
  }

  setReverbOffset(v: number): void {
    this.reverbOffset = Math.min(1, Math.max(-1, v));
    this.applyReverb();
  }

  setToneOffset(v: number): void {
    this.toneOffset = Math.min(1, Math.max(-1, v));
    this.applyTone();
  }

  getMasterVolume(): number {
    return this.masterVolume;
  }
  getReverbOffset(): number {
    return this.reverbOffset;
  }
  getToneOffset(): number {
    return this.toneOffset;
  }

  private applyPresetDefaults(): void {
    this.applyReverb();
    this.applyTone();
    this.chorus.setDepth(this.preset.chorus);
    this.wowFlutter.setDepth(this.preset.wow);
  }

  private applyReverb(): void {
    const wet = Math.min(1, Math.max(0, this.preset.reverb + this.reverbOffset));
    const t = this.ctx.currentTime;
    this.wetGain.gain.setTargetAtTime(wet * 1.1, t, 0.05);
    this.dryGain.gain.setTargetAtTime(1 - wet * 0.4, t, 0.05);
  }

  private applyTone(): void {
    const mult = 2 ** (this.toneOffset * 2); // 0.25x .. 4x
    const cutoff = Math.min(18000, Math.max(200, this.preset.tone * mult));
    this.toneFilter.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.03);
  }
}
