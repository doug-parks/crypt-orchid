/** Coordinator — turns ChordEngine events into voiced noteOn/noteOff calls
 * through the reference-counted registry. Owns the sustain pedal (Space =
 * piano-style: while held, released notes ring; releasing the pedal releases
 * them). Pure TS; unit-testable with a fake synth (T-5/T-6). */
import type { EngineChord, EngineEvent } from '../engine/types';
import type { VoicingEngine } from '../engine/voicing';
import type { NoteRegistry } from './note-registry';

export class Coordinator {
  private chordNotes = new Set<number>();
  private sustained = new Set<number>();
  private sustainOn = false;
  private lastChord: EngineChord | null = null;
  private lastVelocity = 100;

  constructor(
    private registry: NoteRegistry,
    private voicing: VoicingEngine,
  ) {}

  handle(ev: EngineEvent): void {
    switch (ev.kind) {
      case 'trigger': {
        this.lastChord = ev.chord;
        this.lastVelocity = ev.velocity;
        const target = this.voicing.voice(ev.chord);
        const targetSet = new Set(target);
        for (const midi of this.chordNotes) {
          if (!targetSet.has(midi)) this.releaseOrSustain(midi);
        }
        for (const midi of target) {
          this.claim(midi);
          this.registry.retrigger(midi, ev.velocity); // full retrigger
        }
        this.chordNotes = targetSet;
        break;
      }
      case 'add': {
        // Add Note (R-1.7): the sounding chord sustains untouched; only notes
        // not already sounding are started. claim() transfers ownership of a
        // pedal-sustained note into the chord (S3) — without it the note sits
        // in BOTH sets with refcount 1 and dies on pedal release while the
        // chord still holds it.
        this.lastChord = ev.chord;
        const target = this.voicing.voice(ev.chord);
        for (const midi of target) {
          if (!this.chordNotes.has(midi)) {
            this.claim(midi);
            this.registry.retrigger(midi, ev.velocity);
            this.chordNotes.add(midi);
          }
        }
        break;
      }
      case 'off': {
        this.lastChord = null;
        for (const midi of this.chordNotes) this.releaseOrSustain(midi);
        this.chordNotes.clear();
        break;
      }
    }
  }

  /** Re-voice the current chord after a dial/mode/octave change — legato:
   * common notes keep ringing, removed notes release, new notes start. */
  revoice(): void {
    if (!this.lastChord) return;
    const target = this.voicing.voice(this.lastChord);
    const targetSet = new Set(target);
    for (const midi of this.chordNotes) {
      if (!targetSet.has(midi)) this.releaseOrSustain(midi);
    }
    for (const midi of target) {
      if (!this.chordNotes.has(midi)) {
        if (this.sustained.has(midi)) {
          // Transfer ownership from the pedal to the chord — keep it ringing,
          // no extra refcount (that would leak a count and stick the note).
          this.sustained.delete(midi);
        } else {
          this.registry.on(midi, this.lastVelocity);
        }
      }
    }
    this.chordNotes = targetSet;
  }

  setSustain(on: boolean): void {
    if (this.sustainOn === on) return;
    this.sustainOn = on;
    if (!on) {
      for (const midi of this.sustained) this.registry.off(midi);
      this.sustained.clear();
    }
  }

  get sustainActive(): boolean {
    return this.sustainOn;
  }

  /** Guaranteed all-off (panic, preset change, visibilitychange, unload). */
  silence(): void {
    this.registry.releaseEverything();
    this.chordNotes.clear();
    this.sustained.clear();
  }

  soundingNotes(): number[] {
    return this.registry.notes();
  }

  getChord(): EngineChord | null {
    return this.lastChord;
  }

  private releaseOrSustain(midi: number): void {
    if (this.sustainOn) this.sustained.add(midi);
    else this.registry.off(midi);
  }

  /** Take ownership of a midi note that may currently be pedal-sustained. */
  private claim(midi: number): void {
    if (this.sustained.has(midi)) this.sustained.delete(midi);
  }
}
