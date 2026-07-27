/** T-6 / §10: no ordering of button/key releases may leave a stuck note.
 * Full-stack test: ChordEngine → Coordinator → NoteRegistry → fake synth. */
import { describe, expect, it } from 'vitest';
import { ChordEngine } from '../engine/chord-engine';
import { VoicingEngine } from '../engine/voicing';
import type { PlayStyle } from '../engine/types';
import type { SynthLike } from '../audio/synth-engine';
import { Coordinator } from './coordinator';
import { NoteRegistry } from './note-registry';

class FakeSynth implements SynthLike {
  active = new Map<number, number>();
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
}

interface Rig {
  synth: FakeSynth;
  engine: ChordEngine;
  coordinator: Coordinator;
  registry: NoteRegistry;
}

function rig(style: PlayStyle = 'free'): Rig {
  const synth = new FakeSynth();
  const registry = new NoteRegistry(synth);
  const voicing = new VoicingEngine();
  const coordinator = new Coordinator(registry, voicing);
  const engine = new ChordEngine();
  engine.settings.playStyle = style;
  engine.onEvent = (ev) => coordinator.handle(ev);
  return { synth, engine, coordinator, registry };
}

type Op = (r: Rig) => void;

/** All interleavings of the given down/up pairs where each up follows its down. */
function interleavings(pairs: Array<[string, Op, Op]>): Array<Array<[string, Op]>> {
  const events: Array<[string, Op]> = [];
  for (const [name, down, up] of pairs) {
    events.push([`${name}↓`, down], [`${name}↑`, up]);
  }
  const results: Array<Array<[string, Op]>> = [];
  const seq: Array<[string, Op]> = [];
  const used = new Array(events.length).fill(false);
  const downDone = new Set<string>();
  const recurse = () => {
    if (seq.length === events.length) {
      results.push([...seq]);
      return;
    }
    for (let i = 0; i < events.length; i++) {
      if (used[i]) continue;
      const [label] = events[i];
      const isUp = label.endsWith('↑');
      const name = label.slice(0, -1);
      if (isUp && !downDone.has(name)) continue;
      used[i] = true;
      if (!isUp) downDone.add(name);
      seq.push(events[i]);
      recurse();
      seq.pop();
      if (!isUp) downDone.delete(name);
      used[i] = false;
    }
  };
  recurse();
  return results;
}

const C = { pc: 0, octave: 0 };
const E = { pc: 4, octave: 0 };

describe('release-order matrix: key + type + extension (90 orderings × 3 styles)', () => {
  const pairs: Array<[string, Op, Op]> = [
    ['K', (r) => r.engine.noteDown(C), (r) => r.engine.noteUp(C)],
    ['T', (r) => r.engine.typeDown('maj'), (r) => r.engine.typeUp('maj')],
    ['E', (r) => r.engine.extDown('m7'), (r) => r.engine.extUp('m7')],
  ];
  const sequences = interleavings(pairs);
  for (const style of ['simple', 'advanced', 'free'] as const) {
    it(`${style}: every ordering ends silent (${sequences.length} sequences)`, () => {
      for (const seq of sequences) {
        const r = rig(style);
        for (const [, op] of seq) op(r);
        const trace = seq.map(([label]) => label).join(' ');
        expect(r.synth.active.size, `stuck notes after: ${trace}`).toBe(0);
        expect(r.registry.size, `registry leak after: ${trace}`).toBe(0);
      }
    });
  }
});

describe('release-order matrix: two keys + two types (free style)', () => {
  it('every ordering ends silent', () => {
    const pairs: Array<[string, Op, Op]> = [
      ['K1', (r) => r.engine.noteDown(C), (r) => r.engine.noteUp(C)],
      ['K2', (r) => r.engine.noteDown(E), (r) => r.engine.noteUp(E)],
      ['T1', (r) => r.engine.typeDown('maj'), (r) => r.engine.typeUp('maj')],
      ['T2', (r) => r.engine.typeDown('min'), (r) => r.engine.typeUp('min')],
    ];
    // 8 events with 4 ordering constraints → 2520 interleavings
    for (const seq of interleavings(pairs)) {
      const r = rig('free');
      for (const [, op] of seq) op(r);
      const trace = seq.map(([label]) => label).join(' ');
      expect(r.synth.active.size, `stuck notes after: ${trace}`).toBe(0);
    }
  });
});

describe('sustain pedal (Space, piano-style)', () => {
  it('released notes ring while the pedal is held and release with it', () => {
    const r = rig('advanced');
    r.coordinator.setSustain(true);
    r.engine.typeDown('maj');
    r.engine.noteDown(C);
    expect(r.synth.active.size).toBe(3);
    r.engine.noteUp(C);
    expect(r.synth.active.size).toBe(3); // still ringing
    r.coordinator.setSustain(false);
    expect(r.synth.active.size).toBe(0);
  });

  it('chord change under the pedal keeps old notes ringing, then pedal-up releases only those', () => {
    const r = rig('advanced');
    r.coordinator.setSustain(true);
    r.engine.typeDown('maj');
    r.engine.noteDown(C);
    r.engine.noteUp(C); // C major rings on the pedal
    r.engine.noteDown(E); // new chord; old non-shared notes keep sustaining
    const during = r.synth.active.size;
    expect(during).toBeGreaterThan(3);
    r.coordinator.setSustain(false);
    // only the current chord remains
    expect(r.synth.active.size).toBe(3);
    r.engine.noteUp(E);
    expect(r.synth.active.size).toBe(0);
  });

  it('panic silences even with the pedal down', () => {
    const r = rig('advanced');
    r.coordinator.setSustain(true);
    r.engine.typeDown('maj');
    r.engine.noteDown(C);
    r.engine.noteUp(C);
    r.engine.allOff();
    r.coordinator.silence();
    expect(r.synth.active.size).toBe(0);
    expect(r.registry.size).toBe(0);
  });
});

describe('registry refcounting', () => {
  it('double-claimed note releases only when both claims end', () => {
    const synth = new FakeSynth();
    const registry = new NoteRegistry(synth);
    registry.on(60, 100);
    registry.on(60, 100);
    expect(synth.active.size).toBe(1);
    registry.off(60);
    expect(synth.active.size).toBe(1);
    registry.off(60);
    expect(synth.active.size).toBe(0);
  });

  it('releaseEverything clears all voices regardless of counts', () => {
    const synth = new FakeSynth();
    const registry = new NoteRegistry(synth);
    registry.on(60, 100);
    registry.on(60, 100);
    registry.on(64, 100);
    registry.releaseEverything();
    expect(synth.active.size).toBe(0);
    expect(registry.size).toBe(0);
  });
});
