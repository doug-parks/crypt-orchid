/** MasterClock — the lookahead scheduler (the F-6.3.1 pattern, applied to
 * WebAudio): a coarse ~25 ms timer tick schedules note events ahead of the
 * injected time source (AudioContext.currentTime in production) inside a
 * ~100 ms window. Event times accumulate exactly (nextTime += duration), so
 * there is no per-note setTimeout and no timer-jitter drift; the tick only
 * decides WHEN to hand times out, never what those times are.
 *
 * The tick runs in a Web Worker so background-tab timer throttling cannot
 * starve the lookahead window; setInterval is the fallback. Both the time
 * source and the ticker are injected, so the clock is fully unit-testable
 * with no AudioContext and no real timers. The tick loop itself allocates
 * nothing; the only per-event allocation is the player's small tracking
 * record for each scheduled note. */

export const TICK_MS = 25;
export const LOOKAHEAD_S = 0.1;
export const BPM_MIN = 20;
export const BPM_MAX = 300;
export const BPM_DEFAULT = 120;

export type TickerStop = () => void;
/** Starts a repeating callback; returns the function that stops it. */
export type Ticker = (cb: () => void, intervalMs: number) => TickerStop;

/** Production ticker: setInterval inside a same-origin Blob worker (immune to
 * main-thread throttling), falling back to plain setInterval where workers
 * are unavailable. Worker load failures are ASYNC (a CSP-blocked blob: fires
 * onerror after construction succeeds), so the fallback must also engage
 * there — a silently dead worker would be a silently dead arp. The object
 * URL is revoked on the first message, not synchronously: revoking before
 * the async load completes can abort it in some engines. */
export const workerTicker: Ticker = (cb, intervalMs) => {
  const startInterval = (): TickerStop => {
    const id = setInterval(cb, intervalMs);
    return () => clearInterval(id);
  };
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    try {
      const src = 'onmessage=function(e){setInterval(function(){postMessage(0)},e.data)}';
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      const worker = new Worker(url);
      let revoked = false;
      const revoke = () => {
        if (!revoked) {
          revoked = true;
          URL.revokeObjectURL(url);
        }
      };
      let stopped = false;
      let stop: TickerStop = () => worker.terminate();
      worker.onmessage = () => {
        revoke();
        cb();
      };
      worker.onerror = () => {
        revoke();
        worker.terminate();
        if (!stopped) stop = startInterval(); // swap transports mid-flight
      };
      worker.postMessage(intervalMs);
      return () => {
        stopped = true;
        revoke();
        stop();
      };
    } catch {
      /* synchronous worker creation failure — fall through */
    }
  }
  return startInterval();
};

/** A backlog older than this is a main-thread stall (tab throttled, long GC,
 * modal) — catch up by jumping, not by firing the whole backlog at once. */
export const MAX_LAG_S = 0.25;

export class MasterClock {
  private bpm_ = BPM_DEFAULT;
  private stopTicker: TickerStop | null = null;
  private running_ = false;
  private nextTime = 0;
  private step = 0;
  /** Duration of the most recently scheduled step — used to preserve phase
   * (step parity) when the catch-up clamp jumps over a stall. */
  private lastDur = 60 / BPM_DEFAULT / 2;

  /** Schedules one event at `time` (absolute, time-source domain) for step
   * index `step`; returns seconds until the next step. Reading the duration
   * per step means BPM/rate changes apply from the next scheduled step. */
  onStep: ((time: number, step: number) => number) | null = null;

  constructor(
    private now: () => number,
    private ticker: Ticker = workerTicker,
  ) {}

  get bpm(): number {
    return this.bpm_;
  }

  setBpm(v: number): void {
    if (!Number.isFinite(v)) return;
    this.bpm_ = Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(v)));
  }

  get running(): boolean {
    return this.running_;
  }

  /** (Re)start from step 0 at the current time. The ticker is created once
   * and kept alive across stop/start — staccato playing must not churn one
   * worker per chord. dispose() is the only path that terminates it. */
  start(): void {
    this.step = 0;
    this.nextTime = this.now();
    this.running_ = true;
    this.stopTicker ??= this.ticker(this.tick, TICK_MS);
    this.tick(); // schedule immediately — the first note must not wait a tick
  }

  /** Stop scheduling. The ticker keeps ticking idly (gated in tick). */
  stop(): void {
    this.running_ = false;
  }

  /** Tear the ticker down for real — app detach / page unload. A later
   * start() lazily recreates it. */
  dispose(): void {
    this.running_ = false;
    if (this.stopTicker) {
      this.stopTicker();
      this.stopTicker = null;
    }
  }

  private tick = (): void => {
    if (!this.running_ || !this.onStep) return; // idle tick after stop()
    const now = this.now();
    // Catch-up clamp: after a stall the naive loop would fire the whole
    // backlog in one audible burst. Jump to now instead, advancing the step
    // counter by the skipped count so the sequence keeps its phase.
    if (this.nextTime < now - MAX_LAG_S) {
      const skipped = Math.ceil((now - this.nextTime) / this.lastDur);
      this.step += skipped;
      this.nextTime += skipped * this.lastDur;
    }
    const horizon = now + LOOKAHEAD_S;
    while (this.nextTime < horizon) {
      const dur = Math.max(0.001, this.onStep(this.nextTime, this.step++)); // never spin on 0
      this.lastDur = dur;
      this.nextTime += dur;
    }
  };
}
