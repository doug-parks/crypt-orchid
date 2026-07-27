/** Coordinator — turns ChordEngine events into voiced noteOn/noteOff calls
 * through the reference-counted registry. Owns the sustain pedal (Space =
 * piano-style: while held, released notes ring; releasing the pedal releases
 * them). Pure TS; unit-testable with a fake synth (T-5/T-6).
 *
 * When a performance mode is active (F-5.5/F-5.6), multi-note chords are
 * handed to the ArpPlayer instead of sounding as a block; single notes always
 * play normally (performance modes shape chords, matching the hardware). The
 * pedal holds the arp CYCLING after key release, not individual notes. */
import type { EngineChord, EngineEvent } from '../engine/types';
import type { VoicingEngine } from '../engine/voicing';
import type { PerformMode } from '../perform/arp';
import type { ArpPlayer } from '../perform/arp-player';
import type { NoteRegistry } from './note-registry';

export class Coordinator {
  private chordNotes = new Set<number>();
  private sustained = new Set<number>();
  private sustainOn = false;
  /** The arp keeps cycling after chord end while the pedal is down. */
  private arpPedalHeld = false;
  private lastChord: EngineChord | null = null;
  private lastVelocity = 100;

  constructor(
    private registry: NoteRegistry,
    private voicing: VoicingEngine,
    private arp?: ArpPlayer,
  ) {}

  handle(ev: EngineEvent): void {
    switch (ev.kind) {
      case 'trigger': {
        this.lastChord = ev.chord;
        this.lastVelocity = ev.velocity;
        const target = this.voicing.voice(ev.chord);
        if (this.arp && this.arp.mode !== 'off' && target.length > 1) {
          // Arp path: any block notes step aside (pedal-aware), and the
          // sequence restarts from step 0 — chord change = restart (F-5.11's
          // continue-phase policy is a future option). start() cancels the
          // previous chord's scheduled-but-unsounded events itself.
          for (const midi of this.chordNotes) this.releaseOrSustain(midi);
          this.chordNotes.clear();
          this.arpPedalHeld = false;
          this.arp.start(target, ev.velocity);
          break;
        }
        // A lone root (or mode OFF) plays as before; a running arp yields.
        if (this.arp?.running) {
          this.arp.stop();
          this.arpPedalHeld = false;
        }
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
        if (this.arp?.running) {
          // Add Note mid-arp: the pool grows from the next scheduled step —
          // no restart, consistent with Add Note's no-retrigger semantics.
          this.arp.setNotes(target);
          break;
        }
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
        if (this.arp?.running) {
          // Pedal held: the arp keeps cycling until pedal up; otherwise the
          // chord end stops it cleanly (sounding notes get their release).
          if (this.sustainOn) this.arpPedalHeld = true;
          else this.arp.stop();
        }
        for (const midi of this.chordNotes) this.releaseOrSustain(midi);
        this.chordNotes.clear();
        break;
      }
    }
  }

  /** Re-voice the current chord after a dial/mode/octave change — legato:
   * common notes keep ringing, removed notes release, new notes start.
   * Mid-arp, the NEXT scheduled step picks up the new voicing — no restart,
   * no retrigger storm. */
  revoice(): void {
    if (this.arp?.running) {
      if (this.lastChord) this.arp.setNotes(this.voicing.voice(this.lastChord));
      return;
    }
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

  /** Perform-mode changes MUST come through here, not the player directly:
   * the coordinator owns the reconciliation. Switching to OFF while a chord
   * is held is a DELIBERATE convert-to-block (hardware-faithful: performance
   * off = block chords) — the held chord starts sounding as a block, which
   * also keeps chordNotes consistent with lastChord so a later dial turn
   * re-voices sounding notes instead of blasting a chord out of silence.
   * A pedal-held arp (key already released) simply stops — there is no held
   * chord to convert. */
  setPerformMode(mode: PerformMode): void {
    if (!this.arp) return;
    const wasRunning = this.arp.running;
    this.arp.setMode(mode); // 'off' stops the arp cleanly (releases sounding)
    if (mode === 'off' && wasRunning) {
      this.arpPedalHeld = false;
      if (this.lastChord) {
        const target = this.voicing.voice(this.lastChord);
        for (const midi of target) {
          this.claim(midi);
          this.registry.on(midi, this.lastVelocity);
        }
        this.chordNotes = new Set(target);
      }
    }
  }

  setSustain(on: boolean): void {
    if (this.sustainOn === on) return;
    this.sustainOn = on;
    if (!on) {
      for (const midi of this.sustained) this.registry.off(midi);
      this.sustained.clear();
      if (this.arpPedalHeld) {
        this.arpPedalHeld = false;
        this.arp?.stop();
      }
    }
  }

  get sustainActive(): boolean {
    return this.sustainOn;
  }

  /** Guaranteed all-off (panic, preset change, visibilitychange, unload).
   * Stops the arp clock AND kills its scheduled-but-unsounded events — a
   * lookahead scheduler's pending notes would otherwise sound after panic. */
  silence(): void {
    this.arpPedalHeld = false;
    this.arp?.panic();
    this.registry.releaseEverything();
    this.chordNotes.clear();
    this.sustained.clear();
  }

  soundingNotes(): number[] {
    if (this.arp?.running) {
      // The cycling pool, merged with anything the registry still holds
      // (pedal-sustained block notes) — the readout shows what is playing.
      const merged = new Set(this.registry.notes());
      for (const midi of this.arp.poolNotes()) merged.add(midi);
      return [...merged].sort((a, b) => a - b);
    }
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
