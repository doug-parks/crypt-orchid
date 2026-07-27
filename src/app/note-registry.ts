/** Reference-counted active-voice registry (T-6). Every voice started through
 * here is provably stoppable: releaseEverything() walks the whole registry.
 * Pure TS against the SynthLike interface — unit-testable with a fake synth. */
import type { SynthLike } from '../audio/synth-engine';

interface Entry {
  count: number;
  voiceId: number;
  velocity: number;
}

export class NoteRegistry {
  private byNote = new Map<number, Entry>();

  constructor(private synth: SynthLike) {
    // N1: when the allocator steals a voice, its note is already silent —
    // drop the stale entry so notes() never lists pitches that stopped.
    synth.onVoiceStolen = (voiceId) => {
      for (const [midi, entry] of this.byNote) {
        if (entry.voiceId === voiceId) {
          this.byNote.delete(midi);
          break;
        }
      }
    };
  }

  /** Increment refcount for a MIDI note; starts a voice on 0 → 1. */
  on(midi: number, velocity: number): void {
    const entry = this.byNote.get(midi);
    if (entry) {
      entry.count++;
      return;
    }
    const voiceId = this.synth.noteOn(midi, velocity);
    this.byNote.set(midi, { count: 1, voiceId, velocity });
  }

  /** Decrement refcount; releases the voice on 1 → 0. */
  off(midi: number): void {
    const entry = this.byNote.get(midi);
    if (!entry) return;
    entry.count--;
    if (entry.count <= 0) {
      this.byNote.delete(midi);
      this.synth.noteOff(entry.voiceId);
    }
  }

  /** Full retrigger of one note regardless of refcount. */
  retrigger(midi: number, velocity: number): void {
    const entry = this.byNote.get(midi);
    if (entry) {
      this.synth.noteOff(entry.voiceId);
      entry.voiceId = this.synth.noteOn(midi, velocity);
      entry.velocity = velocity;
      return;
    }
    this.on(midi, velocity);
  }

  has(midi: number): boolean {
    return this.byNote.has(midi);
  }

  notes(): number[] {
    return [...this.byNote.keys()].sort((a, b) => a - b);
  }

  /** Guaranteed release of everything (panic, chord change, preset change,
   * visibilitychange, beforeunload). */
  releaseEverything(): void {
    for (const entry of this.byNote.values()) this.synth.noteOff(entry.voiceId);
    this.byNote.clear();
  }

  get size(): number {
    return this.byNote.size;
  }
}
