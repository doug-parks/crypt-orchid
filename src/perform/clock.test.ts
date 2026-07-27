/** MasterClock: lookahead scheduling against an injected time source with an
 * injected ticker — no AudioContext, no real timers, fully deterministic. */
import { describe, expect, it } from 'vitest';
import { BPM_DEFAULT, LOOKAHEAD_S, MasterClock, type Ticker } from './clock';

interface Rig {
  clock: MasterClock;
  events: Array<{ time: number; step: number }>;
  advance(seconds: number): void;
  tickerStarts: number;
  tickerStops: number;
  fire(): void;
}

function rig(stepDur = 0.05): Rig {
  let t = 0;
  const events: Array<{ time: number; step: number }> = [];
  const cbs: Array<() => void> = [];
  const state = { starts: 0, stops: 0 };
  const ticker: Ticker = (cb) => {
    state.starts++;
    cbs.push(cb);
    return () => {
      state.stops++;
      cbs.splice(cbs.indexOf(cb), 1);
    };
  };
  const clock = new MasterClock(() => t, ticker);
  clock.onStep = (time, step) => {
    events.push({ time, step });
    return stepDur;
  };
  return {
    clock,
    events,
    advance(seconds: number) {
      t += seconds;
      for (const cb of [...cbs]) cb();
    },
    get tickerStarts() {
      return state.starts;
    },
    get tickerStops() {
      return state.stops;
    },
    fire() {
      for (const cb of [...cbs]) cb();
    },
  };
}

describe('MasterClock — lookahead scheduling', () => {
  it('start() schedules immediately: everything inside the lookahead window', () => {
    const r = rig(0.05);
    r.clock.start();
    // horizon = 0.1: steps at 0 and 0.05 fit; 0.1 does not (strict <)
    expect(r.events).toEqual([
      { time: 0, step: 0 },
      { time: 0.05, step: 1 },
    ]);
  });

  it('event times accumulate exactly — no drift from tick jitter', () => {
    const r = rig(0.05);
    r.clock.start();
    // irregular tick arrivals: the scheduled grid must stay perfect
    r.advance(0.031);
    r.advance(0.052);
    r.advance(0.017);
    for (let i = 0; i < r.events.length; i++) {
      expect(r.events[i].time).toBeCloseTo(i * 0.05, 10);
      expect(r.events[i].step).toBe(i);
    }
    // never scheduled beyond the horizon
    const last = r.events[r.events.length - 1];
    expect(last.time).toBeLessThan(0.1 + 0.031 + 0.052 + 0.017);
  });

  it('per-step duration is consulted each step — a rate change lands on the next step', () => {
    let dur = 0.04;
    let t = 0;
    const times: number[] = [];
    const cbs: Array<() => void> = [];
    const clock = new MasterClock(
      () => t,
      (cb) => {
        cbs.push(cb);
        return () => undefined;
      },
    );
    clock.onStep = (time) => {
      times.push(time);
      return dur;
    };
    clock.start(); // schedules 0, 0.04, 0.08
    expect(times).toEqual([0, 0.04, 0.08]);
    dur = 0.09; // rate change mid-flight — already-scheduled grid keeps its spacing…
    t = 0.05;
    for (const cb of cbs) cb();
    // …and the NEXT scheduled step uses the new duration
    expect(times[3]).toBeCloseTo(0.12, 10);
    t = 0.15;
    for (const cb of cbs) cb();
    expect(times[4]).toBeCloseTo(0.21, 10);
  });

  it('stop() halts scheduling but keeps the ticker alive; ticks are inert', () => {
    const r = rig(0.05);
    r.clock.start();
    const count = r.events.length;
    r.clock.stop();
    r.advance(1); // idle ticks — the running gate makes them no-ops
    r.fire();
    expect(r.events.length).toBe(count);
    expect(r.clock.running).toBe(false);
    // staccato playing must not churn one worker per chord: stop() does NOT
    // terminate — only dispose() does
    expect(r.tickerStops).toBe(0);
    r.clock.dispose();
    expect(r.tickerStops).toBe(1);
  });

  it('start after dispose() lazily recreates the ticker', () => {
    const r = rig(0.05);
    r.clock.start();
    r.clock.dispose();
    r.clock.start();
    expect(r.tickerStarts).toBe(2);
    expect(r.clock.running).toBe(true);
    r.clock.dispose();
    expect(r.tickerStops).toBe(2);
  });

  it('restart while running resets to step 0 at the current time WITHOUT respawning the ticker', () => {
    const r = rig(0.05);
    r.clock.start();
    r.advance(0.2);
    const before = r.events.length;
    r.clock.start(); // chord change → restart
    expect(r.tickerStarts).toBe(1); // no worker churn per chord
    expect(r.events[before]).toEqual({ time: 0.2, step: 0 });
  });

  it('CATCH-UP: a main-thread stall jumps the clock instead of firing the backlog', () => {
    const r = rig(0.05);
    r.clock.start(); // schedules steps 0 (t=0) and 1 (t=0.05); nextTime = 0.1
    r.advance(1); // 1 s stall — naive loop would burst ~18 backlogged steps
    const backlog = r.events.filter((e) => e.time > 0.05 && e.time < 1 - 0.25);
    expect(backlog.length).toBe(0); // the stall window scheduled NOTHING
    // phase preserved: the skipped steps advanced the counter, so the next
    // event lands on the original grid with the original parity
    const next = r.events[2];
    expect(next.time).toBeCloseTo(1.0, 9);
    expect(next.step).toBe(20); // 1.0 / 0.05 — exactly the grid position
    expect(r.events[3]).toEqual({ time: expect.closeTo(1.05, 9) as number, step: 21 });
  });

  it('bpm clamps to 20–300, rounds, and ignores non-finite values', () => {
    const r = rig();
    expect(r.clock.bpm).toBe(BPM_DEFAULT);
    r.clock.setBpm(1000);
    expect(r.clock.bpm).toBe(300);
    r.clock.setBpm(0);
    expect(r.clock.bpm).toBe(20);
    r.clock.setBpm(132.4);
    expect(r.clock.bpm).toBe(132);
    r.clock.setBpm(Number.NaN);
    expect(r.clock.bpm).toBe(132);
    r.clock.setBpm(Number.POSITIVE_INFINITY);
    expect(r.clock.bpm).toBe(132);
  });

  it('a zero/negative step duration cannot spin the scheduler', () => {
    let t = 0;
    let count = 0;
    const clock = new MasterClock(
      () => t,
      () => () => undefined,
    );
    clock.onStep = () => {
      count++;
      return 0;
    };
    clock.start();
    expect(count).toBeLessThanOrEqual(Math.ceil(LOOKAHEAD_S / 0.001) + 1);
  });

  it('does nothing without an onStep callback', () => {
    let t = 0;
    const clock = new MasterClock(
      () => t,
      () => () => undefined,
    );
    expect(() => {
      clock.start();
      t += 1;
      clock.stop();
    }).not.toThrow();
  });
});
