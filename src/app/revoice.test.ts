/** QA gap coverage: Coordinator.revoice() (dial/mode/octave change while a
 * chord sounds), coordinator-level Extension Addition semantics (R-1.7), and
 * the revoice ↔ sustain-pedal ownership transfer. These paths had no tests:
 * the release-order matrix never turns the dial, and the R-1.7 tests only
 * asserted which engine event fires — not what happens to the voices. */
import { describe, expect, it } from 'vitest';
import { ChordEngine } from '../engine/chord-engine';
import { clickCost, VoicingEngine } from '../engine/voicing';
import type { PlayStyle } from '../engine/types';
import type { SynthLike } from '../audio/synth-engine';
import { Coordinator } from './coordinator';
import { NoteRegistry } from './note-registry';

/** Fake synth that remembers which voice id plays which midi note, so tests
 * can tell "kept ringing" (same id) apart from "retriggered" (new id). */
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
  /** voice ids currently sounding the given midi note */
  idsFor(midi: number): number[] {
    return [...this.active.entries()].filter(([, m]) => m === midi).map(([id]) => id);
  }
  midis(): number[] {
    return [...this.active.values()].sort((a, b) => a - b);
  }
}

interface Rig {
  synth: FakeSynth;
  engine: ChordEngine;
  voicing: VoicingEngine;
  coordinator: Coordinator;
  registry: NoteRegistry;
}

function rig(style: PlayStyle = 'advanced'): Rig {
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
const E = { pc: 4, octave: 0 };

function clicksForSteps(steps: number, n: number): number {
  let clicks = 0;
  for (let k = 1; k <= steps; k++) clicks += clickCost(k, n);
  return clicks;
}

describe('revoice: dial turned while a chord sounds', () => {
  it('is legato — common notes keep ringing (same voice), moved note releases, new note starts', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C); // C major, root position: 60 64 67
    expect(r.synth.midis()).toEqual([60, 64, 67]);
    const id64 = r.synth.idsFor(64)[0];
    const id67 = r.synth.idsFor(67)[0];

    r.voicing.turn(clicksForSteps(1, 3)); // first inversion: 64 67 72
    r.coordinator.revoice();

    expect(r.synth.midis()).toEqual([64, 67, 72]);
    // 64 and 67 were NOT retriggered — the same voices are still sounding.
    expect(r.synth.idsFor(64)[0]).toBe(id64);
    expect(r.synth.idsFor(67)[0]).toBe(id67);

    r.engine.noteUp(C);
    r.engine.typeUp('maj');
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });

  it('revoice with no chord sounding is a no-op', () => {
    const r = rig();
    r.voicing.turn(5);
    r.coordinator.revoice();
    expect(r.synth.active.size).toBe(0);
  });

  it('spinning the dial across the full ±60-click cascade never drops, duplicates, or sticks a note', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.extDown('m7');
    r.engine.extDown('9');
    r.engine.noteDown(C); // 5-note chord
    expect(r.synth.active.size).toBe(5);
    for (let i = 0; i < 60; i++) {
      r.voicing.turn(1);
      r.coordinator.revoice();
      expect(r.synth.active.size, `up click ${i + 1}`).toBe(5);
      expect(new Set(r.synth.midis()).size, `up click ${i + 1}`).toBe(5);
    }
    for (let i = 0; i < 120; i++) {
      r.voicing.turn(-1);
      r.coordinator.revoice();
      expect(r.synth.active.size, `down click ${i + 1}`).toBe(5);
    }
    r.engine.noteUp(C);
    r.engine.typeUp('maj');
    r.engine.extUp('m7');
    r.engine.extUp('9');
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });

  it('free style: dial spun while the chord rings on the type button alone, then re-triggered — ends silent', () => {
    const r = rig('free');
    r.engine.typeDown('maj');
    r.engine.noteDown(C);
    r.engine.noteUp(C); // rings on the held type (R-1.6 free)
    expect(r.synth.active.size).toBe(3);

    r.voicing.turn(clicksForSteps(1, 3));
    r.coordinator.revoice();
    expect(r.synth.midis()).toEqual([64, 67, 72]);

    r.engine.noteDown(E); // re-trigger on a new root while dial is offset
    expect(r.synth.active.size).toBe(3);
    r.engine.noteUp(E);
    r.engine.typeUp('maj');
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });

  it('octave/mode changes revoice cleanly mid-chord', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C);
    r.voicing.setOctave(5);
    r.coordinator.revoice();
    expect(r.synth.midis()).toEqual([72, 76, 79]);
    r.voicing.toggleMode(); // octave → split; C (pc 0) is below F♯ → octave down
    r.coordinator.revoice();
    expect(r.synth.midis()).toEqual([60, 64, 67]);
    r.engine.noteUp(C);
    r.engine.typeUp('maj');
    expect(r.synth.active.size).toBe(0);
  });
});

describe('revoice under the sustain pedal (ownership transfer)', () => {
  it('a pedal-sustained note re-entering the chord transfers ownership without a refcount leak', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C); // 60 64 67
    r.coordinator.setSustain(true);

    r.voicing.turn(clicksForSteps(1, 3)); // 60 leaves the chord → pedal holds it
    r.coordinator.revoice();
    expect(r.synth.midis()).toEqual([60, 64, 67, 72]); // 60 still ringing on the pedal

    r.voicing.reset(); // 60 re-enters the chord — must NOT double-count
    r.coordinator.revoice();
    expect(r.synth.midis()).toEqual([60, 64, 67, 72]); // 72 now rides the pedal

    r.coordinator.setSustain(false); // releases only the pedal-held 72
    expect(r.synth.midis()).toEqual([60, 64, 67]);

    // If ownership transfer had leaked a refcount, 60 would now stick:
    r.engine.noteUp(C);
    r.engine.typeUp('maj');
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });

  it('pedal down, chord released, dial spun: revoice is a no-op (no chord) and pedal-up silences', () => {
    const r = rig();
    r.coordinator.setSustain(true);
    r.engine.typeDown('maj');
    r.engine.noteDown(C);
    r.engine.noteUp(C); // engine: off → notes ride the pedal
    r.engine.typeUp('maj');
    expect(r.synth.active.size).toBe(3);
    r.voicing.turn(7);
    r.coordinator.revoice(); // lastChord is null — nothing may start or move
    expect(r.synth.midis()).toEqual([60, 64, 67]);
    r.coordinator.setSustain(false);
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });
});

describe('Extension Addition at the coordinator (R-1.7) — what happens to the voices', () => {
  it('Add Note: the sounding chord is untouched (same voices); only the new note starts', () => {
    const r = rig();
    r.engine.settings.extAddition = 'add';
    r.engine.typeDown('maj');
    r.engine.noteDown(C); // 60 64 67
    const before = new Set(r.synth.active.keys());

    r.engine.extDown('m7'); // add 70
    expect(r.synth.midis()).toEqual([60, 64, 67, 70]);
    // Every original voice id survived — nothing was retriggered.
    for (const id of before) expect(r.synth.active.has(id)).toBe(true);

    r.engine.noteUp(C);
    r.engine.typeUp('maj');
    r.engine.extUp('m7');
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });

  it('Play Chord: the entire chord retriggers (all-new voices) with the extension included', () => {
    const r = rig();
    r.engine.settings.extAddition = 'retrigger';
    r.engine.typeDown('maj');
    r.engine.noteDown(C);
    const before = new Set(r.synth.active.keys());

    r.engine.extDown('m7');
    expect(r.synth.midis()).toEqual([60, 64, 67, 70]);
    // Every original voice id was replaced.
    for (const id of before) expect(r.synth.active.has(id)).toBe(false);

    r.engine.noteUp(C);
    r.engine.typeUp('maj');
    r.engine.extUp('m7');
    expect(r.synth.active.size).toBe(0);
  });

  it('Add Note with a dial offset voices the added note through the same cascade', () => {
    const r = rig();
    r.engine.settings.extAddition = 'add';
    r.engine.typeDown('maj');
    r.engine.noteDown(C);
    r.voicing.turn(clicksForSteps(1, 3)); // 64 67 72
    r.coordinator.revoice();
    r.engine.extDown('m7'); // 4-note chord, dial offset applies to the new shape
    expect(r.synth.active.size).toBeGreaterThanOrEqual(4);
    expect(new Set(r.synth.midis()).size).toBe(r.synth.active.size);
    r.engine.noteUp(C);
    r.engine.typeUp('maj');
    r.engine.extUp('m7');
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });
});
