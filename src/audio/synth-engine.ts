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
import { VoiceLedger } from './voice-ledger';

export interface SynthLike {
  noteOn(midi: number, velocity: number, when?: number): number;
  noteOff(id: number, when?: number): void;
  releaseAll(): void;
  /** Invoked when a voice is stolen (killed to make room) during noteOn, so
   * the caller can evict its bookkeeping for the silenced voice (N1). */
  onVoiceStolen?: (voiceId: number) => void;
}

const MAX_VOICES = 16; // R-4.2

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

  /** All lifecycle bookkeeping lives in the pure ledger: released voices
   * (tails, scheduled gate-offs) stay counted against MAX_VOICES and stay
   * killable until truly silent — evicting on release defeated both. */
  private ledger = new VoiceLedger<Voice>(() => this.ctx.currentTime, MAX_VOICES);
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

    this.ledger.onStolen = (id) => this.onVoiceStolen?.(id);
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

  /** Start a note, optionally at a future time (lookahead scheduling).
   * Voice stealing (R-4.2) counts active AND releasing voices, stealing the
   * quietest (oldest release tail) first — the stolen id is reported so the
   * registry can drop its entry (N1). */
  noteOn(midi: number, velocity: number, when = this.ctx.currentTime): number {
    this.ledger.makeRoom();
    const id = this.nextId++;
    const voice = this.preset.createVoice(
      this.ctx,
      this.voiceBus,
      midiToFreq(midi),
      velocity,
      this.shared,
      when,
    );
    this.ledger.add(id, voice, when);
    return id;
  }

  /** Release a note, optionally at a future time. Released voices stay in
   * the ledger — counted and killable — until their tail is truly silent. */
  noteOff(id: number, when = this.ctx.currentTime): void {
    this.ledger.release(id, when);
  }

  /** Immediate hard stop of ONE voice — cancels a scheduled-but-unsounded
   * arp note silently, or cuts a sounding one with the anti-click fade. */
  kill(id: number): void {
    this.ledger.kill(id);
  }

  releaseAll(): void {
    this.ledger.releaseAll();
  }

  /** Hard stop — panic. Walks BOTH lists: sounding voices, scheduled arp
   * notes, and ringing release tails all die here. */
  killAll(): void {
    this.ledger.killAll();
  }

  get activeVoiceCount(): number {
    return this.ledger.activeCount;
  }

  /** Everything audible or pending, incl. release tails (bounded by R-4.2). */
  get totalVoiceCount(): number {
    return this.ledger.totalCount;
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
