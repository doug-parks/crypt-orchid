/** VoiceLedger — pure voice-lifecycle bookkeeping for the SynthEngine.
 * No AudioContext, no DOM; the clock is injected, so the whole lifecycle is
 * unit-testable (T-5/T-6).
 *
 * Why two lists: a released voice is NOT gone — it rings its release tail
 * (Voice.release() returns the seconds until it is truly silent) and a
 * future-dated release (arp gate) sounds at FULL level until its off time.
 * Evicting on release therefore defeats MAX_VOICES (dozens of audible tails
 * while the count reads low) and hides voices from killAll (⌘Tab mid-arp
 * keeps ringing). So: `active` = scheduled or sounding at full level,
 * `releasing` = ringing down until `silentAt`. Both count against the voice
 * cap; both are killable; only truly-silent entries are swept. */

export interface LedgerVoice {
  /** Begin release at `when` (default now); returns seconds until silent. */
  release(when?: number): number;
  /** Immediate hard stop. */
  kill(): void;
}

interface ActiveEntry<V> {
  id: number;
  voice: V;
  startedAt: number;
}

interface ReleasingEntry<V> {
  id: number;
  voice: V;
  silentAt: number;
}

/** Margin past the reported tail before an entry is considered silent —
 * covers the voice's own post-release disconnect grace. */
const SILENT_MARGIN_S = 0.1;

export class VoiceLedger<V extends LedgerVoice> {
  private active: ActiveEntry<V>[] = [];
  private releasing: ReleasingEntry<V>[] = [];

  /** Reported when a voice is stolen so callers can evict bookkeeping (N1). */
  onStolen?: (id: number) => void;

  constructor(
    private now: () => number,
    private max: number,
  ) {}

  /** Sweep truly-silent tails, then steal until one more voice fits.
   * Steals quietest-first: an oldest releasing tail before a sounding
   * voice — inaudible in normal playing (R-4.2). */
  makeRoom(): void {
    const now = this.now();
    let w = 0;
    for (let r = 0; r < this.releasing.length; r++) {
      if (this.releasing[r].silentAt > now) this.releasing[w++] = this.releasing[r];
    }
    this.releasing.length = w;
    while (this.active.length + this.releasing.length >= this.max) {
      const victim = this.releasing.shift() ?? this.active.shift();
      if (!victim) break;
      victim.voice.kill();
      this.onStolen?.(victim.id);
    }
  }

  add(id: number, voice: V, startedAt: number): void {
    this.active.push({ id, voice, startedAt });
  }

  /** Release a voice at `when` (possibly future). It moves to the releasing
   * list and STAYS counted and killable until silent. A repeat release can
   * only move the off earlier. Returns false for an unknown id. */
  release(id: number, when = this.now()): boolean {
    const idx = this.active.findIndex((v) => v.id === id);
    if (idx !== -1) {
      const [entry] = this.active.splice(idx, 1);
      const tail = entry.voice.release(when);
      const at = Math.max(when, this.now());
      this.releasing.push({ id, voice: entry.voice, silentAt: at + tail + SILENT_MARGIN_S });
      return true;
    }
    const rel = this.releasing.find((v) => v.id === id);
    if (rel) {
      const tail = rel.voice.release(when);
      const at = Math.max(when, this.now());
      rel.silentAt = Math.min(rel.silentAt, at + tail + SILENT_MARGIN_S);
      return true;
    }
    return false;
  }

  /** Immediate hard stop of one voice, wherever it lives. */
  kill(id: number): boolean {
    const idx = this.active.findIndex((v) => v.id === id);
    if (idx !== -1) {
      const [entry] = this.active.splice(idx, 1);
      entry.voice.kill();
      return true;
    }
    const ridx = this.releasing.findIndex((v) => v.id === id);
    if (ridx !== -1) {
      const [entry] = this.releasing.splice(ridx, 1);
      entry.voice.kill();
      return true;
    }
    return false;
  }

  /** Graceful all-release (preset change): tails keep ringing, tracked. */
  releaseAll(): void {
    const now = this.now();
    for (const entry of this.active) {
      const tail = entry.voice.release(now);
      this.releasing.push({ id: entry.id, voice: entry.voice, silentAt: now + tail + SILENT_MARGIN_S });
    }
    this.active.length = 0;
  }

  /** Hard stop of EVERYTHING — active, scheduled, and ringing tails. */
  killAll(): void {
    for (const entry of this.active) entry.voice.kill();
    for (const entry of this.releasing) entry.voice.kill();
    this.active.length = 0;
    this.releasing.length = 0;
  }

  /** Voices scheduled or sounding at full level (pre-release). */
  get activeCount(): number {
    return this.active.length;
  }

  /** Everything audible or pending — what MAX_VOICES must bound. */
  get totalCount(): number {
    return this.active.length + this.releasing.length;
  }
}
