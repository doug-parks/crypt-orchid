/** Fix-pass regression coverage at the coordinator/engine boundary:
 * S3 pedal-ownership transfer in the Add Note path, and D1 (the pinned
 * design decision: secret-combo completion retriggers even in Add Note). */
import { describe, expect, it } from 'vitest';
import { ChordEngine } from '../engine/chord-engine';
import { clickCost, VoicingEngine } from '../engine/voicing';
import type { PlayStyle } from '../engine/types';
import type { SynthLike } from '../audio/synth-engine';
import { Coordinator } from './coordinator';
import { NoteRegistry } from './note-registry';

class FakeSynth implements SynthLike {
  active = new Map<number, number>(); // voiceId → midi
  private nextId = 1;
  noteOn(midi: number): number {
    const id = this.nextId++;
    this.active.set(id, midi);
    return id;
  }
  noteOff(id: number): void {
    this.active.delete(id);
  }
  releaseAll(): void {
    this.active.clear();
  }
  midis(): number[] {
    return [...this.active.values()].sort((a, b) => a - b);
  }
}

function rig(style: PlayStyle = 'advanced') {
  const synth = new FakeSynth();
  const registry = new NoteRegistry(synth);
  const voicing = new VoicingEngine();
  const coordinator = new Coordinator(registry, voicing);
  const engine = new ChordEngine();
  engine.settings.playStyle = style;
  engine.onEvent = (ev) => coordinator.handle(ev);
  return { synth, engine, voicing, coordinator, registry };
}

const C = { pc: 0, octave: 0 };

/** N1: fake allocator with a tiny voice cap that steals oldest-first and
 * reports the stolen id, mirroring SynthEngine.noteOn. */
class StealingSynth implements SynthLike {
  active = new Map<number, number>(); // voiceId → midi
  onVoiceStolen?: (voiceId: number) => void;
  private nextId = 1;
  constructor(private maxVoices: number) {}
  noteOn(midi: number): number {
    while (this.active.size >= this.maxVoices) {
      const [oldest] = this.active.keys();
      this.active.delete(oldest);
      this.onVoiceStolen?.(oldest);
    }
    const id = this.nextId++;
    this.active.set(id, midi);
    return id;
  }
  noteOff(id: number): void {
    this.active.delete(id);
  }
  releaseAll(): void {
    this.active.clear();
  }
}

describe('D1 (pinned decision): secret-combo completion retriggers even in Add Note', () => {
  it('Dim sounding + 6 → dim7 replaces every voice; a plain extension adds', () => {
    const r = rig();
    r.engine.settings.extAddition = 'add';
    r.engine.typeDown('dim');
    r.engine.noteDown(C); // dim triad: 60 63 66
    expect(r.synth.midis()).toEqual([60, 63, 66]);
    const before = new Set(r.synth.active.keys());

    // Completing the secret combo is a QUALITY change (dim → dim7): full
    // retrigger by design, even though Add Note mode is active. See the
    // design-decision comment in chord-engine.ts extDown.
    r.engine.extDown('6');
    expect(r.synth.midis()).toEqual([60, 63, 66, 69]); // dim7
    for (const id of before) expect(r.synth.active.has(id)).toBe(false);

    // Contrast: a quality-preserving extension in Add Note mode keeps the
    // sounding voices and only starts the new tone.
    const afterCombo = new Set(r.synth.active.keys());
    r.engine.extDown('9');
    for (const id of afterCombo) expect(r.synth.active.has(id)).toBe(true);

    r.engine.noteUp(C);
    r.engine.typeUp('dim');
    r.engine.extUp('6');
    r.engine.extUp('9');
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });
});

describe('N1: voice stealing evicts the stolen registry entry', () => {
  it('NOTES SOUNDING never lists a pitch whose voice was stolen', () => {
    const synth = new StealingSynth(2);
    const registry = new NoteRegistry(synth);
    registry.on(60, 100);
    registry.on(64, 100);
    registry.on(67, 100); // steals the voice sounding 60

    expect(registry.notes()).toEqual([64, 67]); // 60 is silent — not listed
    expect(registry.size).toBe(2);

    // The stale-free registry still releases cleanly.
    registry.off(64);
    registry.off(67);
    expect(registry.size).toBe(0);
    expect(synth.active.size).toBe(0);
  });

  it('a refcounted note whose voice is stolen is evicted regardless of count', () => {
    const synth = new StealingSynth(1);
    const registry = new NoteRegistry(synth);
    registry.on(60, 100);
    registry.on(60, 100); // refcount 2, same voice
    registry.on(72, 100); // steals 60's voice
    expect(registry.notes()).toEqual([72]);
    // Releasing the stale claims is a no-op, not a crash or a wrong noteOff.
    registry.off(60);
    registry.off(60);
    expect(registry.notes()).toEqual([72]);
    expect(synth.active.size).toBe(1);
  });
});

describe('S3: Add Note claims a pedal-sustained note (ownership transfer)', () => {
  it('extension landing on a pedal-held pitch: pedal up keeps it, key up silences', () => {
    const r = rig();
    r.engine.settings.extAddition = 'add';
    r.engine.typeDown('maj');
    r.engine.noteDown(C); // 60 64 67
    r.coordinator.setSustain(true);

    // Revoice displaces 60 out of the chord → the pedal now owns it.
    r.voicing.turn(clickCost(1, 3)); // first inversion: 64 67 72
    r.coordinator.revoice();
    expect(r.synth.midis()).toEqual([60, 64, 67, 72]);

    // Add Note: Cmaj7 voiced at 4 notes re-includes 60 (n=4 needs more
    // clicks per step, so the dial offset yields root position again).
    r.engine.extDown('M7'); // 60 64 67 71
    expect(r.synth.midis()).toContain(60);

    // Pedal release must NOT kill 60 — the chord owns it now.
    r.coordinator.setSustain(false);
    expect(r.synth.midis()).toContain(60);

    // And the chord release ends silent with an empty registry — refcount 1,
    // owned once, released once.
    r.engine.noteUp(C);
    r.engine.typeUp('maj');
    r.engine.extUp('M7');
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });
});
