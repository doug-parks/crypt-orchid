/** ArpPlayer against a recording fake sink and a manual ticker — asserts the
 * hygiene invariant (every scheduled on has its off committed in the same
 * step), gate math, restart/cancel semantics, live parameter changes, and
 * the no-Math.random guarantee. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArpPlayer, type ArpSink } from './arp-player';

interface OnEvent {
  id: number;
  midi: number;
  velocity: number;
  when: number;
}

class FakeSink implements ArpSink {
  t = 0;
  ons: OnEvent[] = [];
  offs: Array<{ id: number; when: number }> = [];
  kills: number[] = [];
  private nextId = 1;
  now(): number {
    return this.t;
  }
  noteOn(midi: number, velocity: number, when: number): number {
    const id = this.nextId++;
    this.ons.push({ id, midi, velocity, when });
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
  sink: FakeSink;
  player: ArpPlayer;
  /** advance sink time and fire the ticker */
  advance(seconds: number): void;
  tickerActive(): boolean;
  tickerStarts(): number;
}

function rig(): Rig {
  const sink = new FakeSink();
  const cbs: Array<() => void> = [];
  let starts = 0;
  const player = new ArpPlayer(sink, (cb) => {
    starts++;
    cbs.push(cb);
    return () => cbs.splice(cbs.indexOf(cb), 1);
  });
  return {
    sink,
    player,
    advance(seconds: number) {
      sink.t += seconds;
      for (const cb of [...cbs]) cb();
    },
    tickerActive: () => cbs.length > 0,
    tickerStarts: () => starts,
  };
}

const TRIAD = [60, 64, 67];

/** Advance like the real ticker would: 25 ms at a time. */
function run(r: Rig, seconds: number): void {
  const steps = Math.round(seconds / 0.025);
  for (let i = 0; i < steps; i++) r.advance(0.025);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ArpPlayer — scheduling', () => {
  it('start() schedules pool notes on the exact step grid at the configured rate', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.clock.setBpm(120); // 1/8 default → 0.25 s steps
    r.player.start(TRIAD, 100);
    run(r, 1.2);
    const midis = r.sink.ons.map((e) => e.midi);
    expect(midis.slice(0, 6)).toEqual([60, 64, 67, 60, 64, 67]); // up, default
    r.sink.ons.forEach((e, i) => {
      expect(e.when).toBeCloseTo(i * 0.25, 10);
      expect(e.velocity).toBe(100);
    });
  });

  it('HYGIENE: every note-on has its note-off committed, at when + gate × step', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.start(TRIAD, 100); // gate default 60%, step 0.25
    run(r, 1);
    expect(r.sink.ons.length).toBeGreaterThan(3);
    for (const on of r.sink.ons) {
      const off = r.sink.offs.find((o) => o.id === on.id);
      expect(off, `note-on ${on.id} must have a note-off`).toBeDefined();
      expect(off!.when).toBeCloseTo(on.when + 0.25 * 0.6, 10);
    }
  });

  it('gate changes apply to the next scheduled step and clamp to 10–95', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.setGate(200);
    expect(r.player.gate).toBe(95);
    r.player.setGate(-5);
    expect(r.player.gate).toBe(10);
    r.player.setGate(40);
    r.player.start(TRIAD, 100);
    const before = r.sink.ons.length;
    r.player.setGate(80);
    r.advance(0.5);
    const late = r.sink.ons[r.sink.ons.length - 1];
    const lateOff = r.sink.offs.find((o) => o.id === late.id)!;
    expect(lateOff.when).toBeCloseTo(late.when + 0.25 * 0.8, 10);
    // earlier steps keep the gate they were scheduled with
    const early = r.sink.ons[before - 1];
    const earlyOff = r.sink.offs.find((o) => o.id === early.id)!;
    expect(earlyOff.when).toBeCloseTo(early.when + 0.25 * 0.4, 10);
  });

  it('a gate on a very fast step never collapses below the 5 ms envelope floor', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.clock.setBpm(300);
    r.player.rate = '1/32'; // 0.025 s steps
    r.player.setGate(10); // 2.5 ms — below the floor
    r.player.start(TRIAD, 100);
    const on = r.sink.ons[0];
    const off = r.sink.offs.find((o) => o.id === on.id)!;
    expect(off.when - on.when).toBeCloseTo(0.005, 10);
  });

  it('restart on chord change: sequence back to step 0, unsounded events killed', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.setGate(90); // step 0 rings 0→0.225
    r.player.start(TRIAD, 100);
    run(r, 0.2); // t=0.2: step 0 sounding, step 1 (0.25) scheduled ahead
    const scheduledAhead = r.sink.ons.filter((e) => e.when > 0.2).map((e) => e.id);
    expect(scheduledAhead.length).toBeGreaterThan(0);
    const before = r.sink.ons.length;
    r.player.start([62, 65, 69], 90); // new chord
    // every scheduled-but-unsounded event was cancelled
    for (const id of scheduledAhead) expect(r.sink.kills).toContain(id);
    // the sounding step was released now, not left ringing to its gate
    const sounding = r.sink.ons.find((e) => e.when === 0)!;
    const flushOff = r.sink.offs.find(
      (o) => o.id === sounding.id && Math.abs(o.when - 0.2) < 1e-9,
    );
    expect(flushOff).toBeDefined();
    // and the new sequence restarts at step 0, at the current time
    const restart = r.sink.ons[before];
    expect(restart.midi).toBe(62);
    expect(restart.velocity).toBe(90);
    expect(restart.when).toBeCloseTo(0.2, 9);
  });

  it('setNotes mid-run changes the pool with ZERO immediate sink traffic (no retrigger storm)', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.start(TRIAD, 100);
    r.advance(0.3);
    const ons = r.sink.ons.length;
    const offs = r.sink.offs.length;
    const kills = r.sink.kills.length;
    r.player.setNotes([62, 66, 69]); // voicing dial turned
    expect(r.sink.ons.length).toBe(ons);
    expect(r.sink.offs.length).toBe(offs);
    expect(r.sink.kills.length).toBe(kills);
    r.advance(0.5);
    const later = r.sink.ons.slice(ons).map((e) => e.midi);
    expect(later.every((m) => [62, 66, 69].includes(m))).toBe(true);
  });

  it('stop(): sounding note released now, unsounded killed, clock halted', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.setGate(90);
    r.player.start(TRIAD, 100);
    run(r, 0.2); // step 0 sounding, step 1 pending
    const pending = r.sink.ons.filter((e) => e.when > 0.2).map((e) => e.id);
    expect(pending.length).toBeGreaterThan(0);
    r.player.stop();
    expect(r.player.running).toBe(false);
    expect(r.player.clock.running).toBe(false);
    expect(r.tickerActive()).toBe(true); // ticker stays warm — no churn per chord
    for (const id of pending) expect(r.sink.kills).toContain(id);
    const sounding = r.sink.ons.find((e) => e.when === 0)!;
    expect(
      r.sink.offs.some((o) => o.id === sounding.id && Math.abs(o.when - 0.2) < 1e-9),
    ).toBe(true);
    const count = r.sink.ons.length;
    run(r, 2);
    expect(r.sink.ons.length).toBe(count); // nothing schedules after stop
  });

  it('panic(): EVERYTHING killed outright, sounding or not', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.setGate(90);
    r.player.start(TRIAD, 100);
    run(r, 0.2);
    const live = r.sink.ons.filter((e) => {
      const off = r.sink.offs.find((o) => o.id === e.id)!;
      return off.when > 0.2; // still audible (or pending) at panic time
    });
    expect(live.length).toBeGreaterThan(0);
    r.player.panic();
    for (const e of live) expect(r.sink.kills).toContain(e.id);
    expect(r.player.running).toBe(false);
    expect(r.player.clock.running).toBe(false);
  });

  it('dispose() terminates the ticker; a later start recreates it', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.start(TRIAD, 100);
    expect(r.tickerActive()).toBe(true);
    r.player.dispose();
    expect(r.tickerActive()).toBe(false);
    expect(r.player.running).toBe(false);
    r.player.start(TRIAD, 100); // app re-attach: works again
    expect(r.tickerActive()).toBe(true);
    expect(r.tickerStarts()).toBe(2);
  });

  it('mode OFF stops a running arp; OFF mode schedules nothing', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.start(TRIAD, 100);
    r.advance(0.3);
    r.player.setMode('off');
    expect(r.player.running).toBe(false);
    const count = r.sink.ons.length;
    r.advance(2);
    expect(r.sink.ons.length).toBe(count);
  });

  it('switching arp ↔ arp2oct mid-run re-expands the pool for the next step', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.start(TRIAD, 100);
    run(r, 0.3);
    r.player.setMode('arp2oct');
    run(r, 2);
    const midis = new Set(r.sink.ons.map((e) => e.midi));
    expect(midis.has(72)).toBe(true); // octave copies now in play
    expect(midis.has(79)).toBe(true);
  });

  it('restart keeps ONE ticker across chord changes — no worker churn', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.start(TRIAD, 100);
    r.player.start([62, 65, 69], 100);
    r.player.start([64, 67, 71], 100);
    expect(r.tickerStarts()).toBe(1);
  });

  it('random direction never touches Math.random and repeats per seed sequence', () => {
    const spy = vi.spyOn(Math, 'random');
    const a = rig();
    a.player.setMode('arp');
    a.player.direction = 'random';
    a.player.start(TRIAD, 100);
    a.advance(2);
    expect(spy).not.toHaveBeenCalled();
    // an identically-constructed player walks the identical sequence
    const b = rig();
    b.player.setMode('arp');
    b.player.direction = 'random';
    b.player.start(TRIAD, 100);
    b.advance(2);
    expect(b.sink.ons.map((e) => e.midi)).toEqual(a.sink.ons.map((e) => e.midi));
  });

  it('rate changes land on the next scheduled step', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.start(TRIAD, 100); // 1/8 → 0.25
    r.player.rate = '1/16'; // → 0.125 from the next step
    r.advance(0.5);
    const times = r.sink.ons.map((e) => e.when);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    expect(gaps[gaps.length - 1]).toBeCloseTo(0.125, 10);
  });

  it('an empty note set schedules nothing but keeps time', () => {
    const r = rig();
    r.player.setMode('arp');
    r.player.start([], 100);
    r.advance(1);
    expect(r.sink.ons.length).toBe(0);
  });
});
