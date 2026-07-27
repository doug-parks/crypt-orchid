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
 * with no AudioContext and no real timers. Nothing in the tick loop
 * allocates. */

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
 * are unavailable (or blocked by CSP). */
export const workerTicker: Ticker = (cb, intervalMs) => {
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    try {
      const src = 'onmessage=function(e){setInterval(function(){postMessage(0)},e.data)}';
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = () => cb();
      worker.postMessage(intervalMs);
      return () => worker.terminate();
    } catch {
      /* worker creation blocked — fall through to setInterval */
    }
  }
  const id = setInterval(cb, intervalMs);
  return () => clearInterval(id);
};

export class MasterClock {
  private bpm_ = BPM_DEFAULT;
  private stopTicker: TickerStop | null = null;
  private nextTime = 0;
  private step = 0;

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
    return this.stopTicker !== null;
  }

  /** (Re)start from step 0 at the current time. Restarting while already
   * running keeps the existing ticker — no worker churn per chord change. */
  start(): void {
    this.step = 0;
    this.nextTime = this.now();
    if (!this.stopTicker) this.stopTicker = this.ticker(this.tick, TICK_MS);
    this.tick(); // schedule immediately — the first note must not wait a tick
  }

  stop(): void {
    if (this.stopTicker) {
      this.stopTicker();
      this.stopTicker = null;
    }
  }

  private tick = (): void => {
    // A worker message can land after stop() — the guard makes it inert.
    if (!this.stopTicker || !this.onStep) return;
    const horizon = this.now() + LOOKAHEAD_S;
    while (this.nextTime < horizon) {
      const dur = this.onStep(this.nextTime, this.step++);
      this.nextTime += Math.max(0.001, dur); // guard: a zero duration must not spin
    }
  };
}
