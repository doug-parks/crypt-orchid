/** ArpPlayer — drives the MasterClock through the arp sequence and emits
 * scheduled note events into an ArpSink (the SynthEngine in production, a
 * fake in tests). Pure TS; the only time source is the injected sink clock.
 *
 * NOTE HYGIENE: every scheduled note-on gets its note-off scheduled in the
 * same call — a step is committed as an (on, off) pair or not at all. Every
 * pair is also tracked in `scheduled` until its off time passes, so stop()
 * can release what is sounding and cancel what has not sounded yet, and
 * panic() can kill everything outright. There is no code path that leaves a
 * scheduled note without an off. */
import {
  expandPool,
  mulberry32,
  noteAtStep,
  stepSeconds,
  type ArpDirection,
  type ArpRate,
  type PerformMode,
} from './arp';
import { MasterClock, workerTicker, type Ticker } from './clock';

export interface ArpSink {
  /** Current time in the scheduling domain (AudioContext.currentTime). */
  now(): number;
  /** Start a note at absolute time `when`; returns a voice id. */
  noteOn(midi: number, velocity: number, when: number): number;
  /** Release a note at absolute time `when` (may be in the future). */
  noteOff(id: number, when: number): void;
  /** Immediate hard-kill of one voice, sounding or merely scheduled. */
  kill(id: number): void;
}

interface ScheduledNote {
  id: number;
  startAt: number;
  offAt: number;
}

const MIN_GATE_S = 0.005; // R-4.4 floor — a gate shorter than the minimum envelope is a click
export const GATE_MIN = 10;
export const GATE_MAX = 95;
export const GATE_DEFAULT = 60;

export class ArpPlayer {
  readonly clock: MasterClock;

  rate: ArpRate = '1/8';
  direction: ArpDirection = 'up';

  private mode_: PerformMode = 'off';
  private gate_ = GATE_DEFAULT;
  private baseNotes: number[] = [];
  private pool: number[] = [];
  private velocity = 100;
  private running_ = false;
  private rng: () => number = mulberry32(0);
  private seedCounter = 1;
  private scheduled: ScheduledNote[] = [];

  constructor(
    private sink: ArpSink,
    ticker: Ticker = workerTicker,
  ) {
    this.clock = new MasterClock(() => sink.now(), ticker);
    this.clock.onStep = this.scheduleStep;
  }

  get mode(): PerformMode {
    return this.mode_;
  }

  /** Mode switches between ARP and ARP 2OCT mid-run apply from the next
   * scheduled step; switching to OFF stops cleanly. */
  setMode(m: PerformMode): void {
    this.mode_ = m;
    if (m === 'off') this.stop();
    else this.rebuildPool();
  }

  get gate(): number {
    return this.gate_;
  }

  setGate(percent: number): void {
    if (!Number.isFinite(percent)) return;
    this.gate_ = Math.min(GATE_MAX, Math.max(GATE_MIN, Math.round(percent)));
  }

  get running(): boolean {
    return this.running_;
  }

  /** Chord trigger: the sequence restarts from step 0. (Restart is the
   * behavior; F-5.11's continue-phase policy is a future option.) Anything
   * still scheduled from the previous chord is cancelled — sounding notes
   * release now, unsounded ones are killed silently. */
  start(notes: readonly number[], velocity: number): void {
    this.flush(false);
    this.velocity = velocity;
    this.baseNotes = [...notes];
    this.rebuildPool();
    // Seeded per trigger from a counter — deterministic, reproducible,
    // no Math.random anywhere near the scheduling path.
    this.rng = mulberry32(this.seedCounter++);
    this.running_ = true;
    this.clock.start();
  }

  /** Voicing dial turned (or a note added) mid-arp: the NEXT scheduled step
   * uses the new set — no restart, no retrigger storm. Notes already
   * scheduled keep their pitches. */
  setNotes(notes: readonly number[]): void {
    this.baseNotes = [...notes];
    this.rebuildPool();
  }

  /** Musical stop (note release / chord end / mode off): sounding notes get
   * their natural release envelope; scheduled-but-unsounded events vanish. */
  stop(): void {
    if (!this.running_) return;
    this.running_ = false;
    this.clock.stop();
    this.flush(false);
  }

  /** Hard stop (panic / preset change / visibilitychange / suspended
   * context): stop the clock and kill every tracked event outright. */
  panic(): void {
    this.running_ = false;
    this.clock.stop();
    this.flush(true);
  }

  /** Terminate the clock's ticker (app detach / page unload). Safe to call
   * repeatedly; a later start() recreates the ticker lazily. */
  dispose(): void {
    this.panic();
    this.clock.dispose();
  }

  /** The pitch set currently cycling — for the NOTES SOUNDING readout. */
  poolNotes(): number[] {
    return [...this.pool];
  }

  private rebuildPool(): void {
    this.pool = expandPool(this.baseNotes, this.mode_);
  }

  private flush(hard: boolean): void {
    if (this.scheduled.length === 0) return;
    const now = this.sink.now();
    for (const ev of this.scheduled) {
      if (ev.offAt <= now) continue; // already released on schedule
      if (hard || ev.startAt > now) this.sink.kill(ev.id); // unsounded → silent cancel
      else this.sink.noteOff(ev.id, now);
    }
    this.scheduled.length = 0;
  }

  private scheduleStep = (time: number, step: number): number => {
    const dur = stepSeconds(this.clock.bpm, this.rate);
    if (this.pool.length > 0) {
      const midi = noteAtStep(this.pool, this.direction, step, this.rng);
      const id = this.sink.noteOn(midi, this.velocity, time);
      const offAt = time + Math.max(MIN_GATE_S, dur * (this.gate_ / 100));
      this.sink.noteOff(id, offAt); // the off is committed with the on — hygiene by construction
      // One small tracking record per note EVENT (not per tick) — the price
      // of cancellability; the tick path allocates nothing else.
      this.scheduled.push({ id, startAt: time, offAt });
      this.prune(this.sink.now());
    }
    return dur;
  };

  /** Drop entries whose off time has passed — in place, no allocation. */
  private prune(now: number): void {
    const s = this.scheduled;
    let w = 0;
    for (let r = 0; r < s.length; r++) {
      if (s[r].offAt > now) s[w++] = s[r];
    }
    s.length = w;
  }
}
