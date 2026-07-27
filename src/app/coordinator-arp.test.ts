/** Arp ↔ Coordinator integration (F-5.5/F-5.6 behavior rules), full stack:
 * ChordEngine → Coordinator → { NoteRegistry + fake synth | ArpPlayer + fake
 * sink }. Covers: mode OFF = exactly block-chord behavior with ZERO scheduler
 * activity, arp engagement on chords but never single notes, restart on
 * chord change, stop on release, sustain-pedal cycling, mid-arp voicing
 * changes, and panic/silence hygiene. */
import { describe, expect, it } from 'vitest';
import type { SynthLike } from '../audio/synth-engine';
import { ChordEngine } from '../engine/chord-engine';
import { VoicingEngine } from '../engine/voicing';
import { ArpPlayer, type ArpSink } from '../perform/arp-player';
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
}

class FakeSink implements ArpSink {
  t = 0;
  ons: Array<{ id: number; midi: number; when: number }> = [];
  offs: Array<{ id: number; when: number }> = [];
  kills: number[] = [];
  private nextId = 1000;
  now(): number {
    return this.t;
  }
  noteOn(midi: number, _velocity: number, when: number): number {
    const id = this.nextId++;
    this.ons.push({ id, midi, when });
    return id;
  }
  noteOff(id: number, when: number): void {
    this.offs.push({ id, when });
  }
  kill(id: number): void {
    this.kills.push(id);
  }
}

interface Rig {
  synth: FakeSynth;
  sink: FakeSink;
  engine: ChordEngine;
  coordinator: Coordinator;
  registry: NoteRegistry;
  arp: ArpPlayer;
  voicing: VoicingEngine;
  run(seconds: number): void;
  tickerActive(): boolean;
}

function rig(mode: 'off' | 'arp' | 'arp2oct' = 'arp'): Rig {
  const synth = new FakeSynth();
  const sink = new FakeSink();
  const registry = new NoteRegistry(synth);
  const voicing = new VoicingEngine();
  const cbs: Array<() => void> = [];
  const arp = new ArpPlayer(sink, (cb) => {
    cbs.push(cb);
    return () => cbs.splice(cbs.indexOf(cb), 1);
  });
  arp.setMode(mode);
  const coordinator = new Coordinator(registry, voicing, arp);
  const engine = new ChordEngine();
  engine.settings.playStyle = 'advanced';
  engine.onEvent = (ev) => coordinator.handle(ev);
  return {
    synth,
    sink,
    engine,
    coordinator,
    registry,
    arp,
    voicing,
    run(seconds: number) {
      const steps = Math.round(seconds / 0.025);
      for (let i = 0; i < steps; i++) {
        sink.t += 0.025;
        for (const cb of [...cbs]) cb();
      }
    },
    tickerActive: () => cbs.length > 0,
  };
}

const C: { pc: number; octave: number } = { pc: 0, octave: 0 };
const D: { pc: number; octave: number } = { pc: 2, octave: 0 };

describe('mode OFF — zero regression', () => {
  it('block chords play through the registry; the scheduler never wakes', () => {
    const r = rig('off');
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    expect(r.registry.notes()).toEqual([60, 64, 67]); // block chord, as ever
    expect(r.sink.ons.length).toBe(0); // no scheduler activity
    expect(r.tickerActive()).toBe(false);
    expect(r.arp.running).toBe(false);
    r.engine.noteUp(C);
    r.engine.typeUp('maj');
    expect(r.registry.size).toBe(0);
    expect(r.sink.ons.length).toBe(0);
  });
});

describe('arp engagement', () => {
  it('a chord starts the arp instead of a block chord', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    expect(r.arp.running).toBe(true);
    expect(r.registry.size).toBe(0); // no block notes
    expect(r.sink.ons[0]).toMatchObject({ midi: 60, when: 0 });
    r.run(0.5);
    expect(r.sink.ons.map((e) => e.midi).slice(0, 3)).toEqual([60, 64, 67]);
  });

  it('a lone root does NOT engage the arp — single notes play normally', () => {
    const r = rig();
    r.engine.noteDown(C, 100); // advanced style, no type held → single note
    expect(r.arp.running).toBe(false);
    expect(r.registry.notes()).toEqual([60]);
    expect(r.sink.ons.length).toBe(0);
  });

  it('chord → single note: the arp yields and the note plays as a block', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.2);
    r.engine.typeUp('maj');
    r.engine.noteDown(D, 100); // advanced: new root alone = single note
    expect(r.arp.running).toBe(false);
    expect(r.registry.notes()).toEqual([62]);
  });

  it('2-octave mode cycles the appended octave copies', () => {
    const r = rig('arp2oct');
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(1.6);
    const midis = new Set(r.sink.ons.map((e) => e.midi));
    for (const m of [60, 64, 67, 72, 76, 79]) expect(midis.has(m)).toBe(true);
  });
});

describe('behavior rules', () => {
  it('chord change restarts the sequence from step 0 and cancels pending events', () => {
    const r = rig();
    r.arp.setGate(90);
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.2); // step 1 (0.25) scheduled ahead
    const pending = r.sink.ons.filter((e) => e.when > 0.2).map((e) => e.id);
    expect(pending.length).toBeGreaterThan(0);
    const before = r.sink.ons.length;
    r.engine.noteDown(D, 100); // monophonic root: chord change
    for (const id of pending) expect(r.sink.kills).toContain(id);
    const restart = r.sink.ons[before]; // step 0 of D major
    expect(restart.midi).toBe(62);
    expect(restart.when).toBeCloseTo(0.2, 9);
    expect(r.arp.running).toBe(true);
  });

  it('note release stops the arp cleanly — nothing schedules afterwards', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.3);
    r.engine.noteUp(C);
    expect(r.arp.running).toBe(false);
    const count = r.sink.ons.length;
    r.run(2);
    expect(r.sink.ons.length).toBe(count);
  });

  it('sustain pedal: arp keeps cycling after key release until pedal up', () => {
    const r = rig();
    r.coordinator.setSustain(true);
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.3);
    r.engine.noteUp(C); // chord end — but the pedal is down
    expect(r.arp.running).toBe(true);
    const atRelease = r.sink.ons.length;
    r.run(0.5);
    expect(r.sink.ons.length).toBeGreaterThan(atRelease); // still cycling
    r.coordinator.setSustain(false); // pedal up
    expect(r.arp.running).toBe(false);
    const after = r.sink.ons.length;
    r.run(1);
    expect(r.sink.ons.length).toBe(after);
  });

  it('pedal up while the key is still held does NOT stop the arp', () => {
    const r = rig();
    r.coordinator.setSustain(true);
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.3);
    r.coordinator.setSustain(false); // chord still held — arp unaffected
    expect(r.arp.running).toBe(true);
  });

  it('voicing dial mid-arp: next step uses the new voicing, no retrigger storm', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.3);
    const ons = r.sink.ons.length;
    const kills = r.sink.kills.length;
    // enough clicks for two inversion steps: 60 and 64 move up an octave
    r.voicing.turn(4);
    r.coordinator.revoice();
    expect(r.sink.ons.length).toBe(ons); // no immediate retrigger
    expect(r.sink.kills.length).toBe(kills); // no cancel storm either
    r.run(1);
    const later = r.sink.ons.slice(ons).map((e) => e.midi);
    expect(later).toContain(72); // C moved up an octave in the pool
    expect(later).not.toContain(60);
  });

  it('extension added mid-arp (Add Note) grows the pool without restarting', () => {
    const r = rig();
    r.engine.settings.extAddition = 'add';
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.3);
    const ons = r.sink.ons.length;
    r.engine.extDown('M7');
    expect(r.sink.ons.length).toBe(ons); // Add Note: no retrigger
    r.run(1.2);
    expect(r.sink.ons.slice(ons).map((e) => e.midi)).toContain(71); // B joined the cycle
  });

  it('silence() (panic / preset change / hidden tab) kills pending arp events and stops the clock', () => {
    const r = rig();
    r.arp.setGate(90);
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.2);
    const pending = r.sink.ons.filter((e) => e.when > 0.2).map((e) => e.id);
    expect(pending.length).toBeGreaterThan(0);
    r.coordinator.silence();
    for (const id of pending) expect(r.sink.kills).toContain(id);
    expect(r.arp.running).toBe(false);
    expect(r.arp.clock.running).toBe(false);
    const count = r.sink.ons.length;
    r.run(1);
    expect(r.sink.ons.length).toBe(count);
  });

  it('MODE→OFF while the chord is held converts to a block chord (deliberate)', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.3);
    r.coordinator.setPerformMode('off');
    expect(r.arp.running).toBe(false);
    // hardware-faithful: performance off = block chords — the held chord
    // keeps sounding as a block instead of going silent
    expect(r.registry.notes()).toEqual([60, 64, 67]);
    const count = r.sink.ons.length;
    r.run(1);
    expect(r.sink.ons.length).toBe(count); // no scheduler activity in OFF
    r.engine.noteUp(C);
    expect(r.registry.size).toBe(0); // and it releases like any block chord
  });

  it('REGRESSION: dial turn after MODE→OFF re-voices the block — no blast from silence', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.3);
    r.coordinator.setPerformMode('off');
    // Before the fix, chordNotes was empty while lastChord was set — the
    // next revoice() started the full chord out of nowhere AND leaked it:
    // no release path owned those notes. Now revoice is a legato re-voice
    // of notes that are genuinely sounding.
    r.voicing.turn(4);
    r.coordinator.revoice();
    expect(r.registry.notes()).toEqual([67, 72, 76]); // two inversion steps up
    r.engine.noteUp(C);
    expect(r.registry.size).toBe(0); // nothing stuck
  });

  it('MODE→OFF during pedal-held cycling (key released) just stops — nothing to convert', () => {
    const r = rig();
    r.coordinator.setSustain(true);
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    r.run(0.3);
    r.engine.noteUp(C); // chord ended; pedal keeps the arp cycling
    r.coordinator.setPerformMode('off');
    expect(r.arp.running).toBe(false);
    expect(r.registry.size).toBe(0); // silence, not a phantom block chord
    r.voicing.turn(4);
    r.coordinator.revoice(); // and a dial turn stays silent
    expect(r.registry.size).toBe(0);
    r.coordinator.setSustain(false); // pedal up afterwards: still clean
    expect(r.registry.size).toBe(0);
  });

  it('soundingNotes() reports the cycling pool while the arp runs', () => {
    const r = rig();
    r.engine.typeDown('maj');
    r.engine.noteDown(C, 100);
    expect(r.coordinator.soundingNotes()).toEqual([60, 64, 67]);
    r.engine.noteUp(C);
    expect(r.coordinator.soundingNotes()).toEqual([]);
  });
});
