/** VoicingEngine — note set → pitched, octave-placed voices (§6.3).
 * Pure and stateful only in the dial position; unit-testable with no audio.
 *
 * Inversion cascade (R-3.2): turning up moves the lowest sounding note up an
 * octave; turning down moves the highest down an octave. Cumulative.
 *
 * Click feel (R-3.3): the number of dial clicks per inversion step is a
 * deterministic function of chord note count — "consistent but unpredictable",
 * never random.
 */
import type { EngineChord, VoicingMode } from './types';

export const RANGE_LOW = 24; // C1 (R-3.4)
export const RANGE_HIGH = 96; // C7

/** Clicks required for inversion step k (1-based) of an n-note chord. */
export const clickCost = (k: number, n: number): number => 2 + ((n * k) % 3);

export function stepsForClicks(clicks: number, n: number): number {
  const dir = Math.sign(clicks);
  let remaining = Math.abs(clicks);
  let steps = 0;
  let k = 1;
  while (remaining >= clickCost(k, n) && steps < 24) {
    remaining -= clickCost(k, n);
    steps++;
    k++;
  }
  return dir * steps;
}

/** Dial click bound. The cascade caps at 24 inversion steps costing 2–4
 * clicks each (≤ 96 total), so ±99 covers every reachable voicing while
 * giving the dial a finite, announceable range (aria-valuemin/max, R-6.5). */
export const MAX_CLICKS = 99;

export class VoicingEngine {
  private clicks = 0;
  mode: VoicingMode = 'octave';
  /** base octave for the keyboard; C4 default */
  octave = 4;
  /** split point (pitch class) shown in Split mode — F♯ */
  readonly splitPc = 6;

  turn(delta: number): void {
    this.clicks = Math.min(MAX_CLICKS, Math.max(-MAX_CLICKS, this.clicks + delta));
  }

  /** Double-click reset (R-3.7). */
  reset(): void {
    this.clicks = 0;
  }

  getClicks(): number {
    return this.clicks;
  }

  setOctave(o: number): void {
    this.octave = Math.min(6, Math.max(2, o));
  }

  toggleMode(): void {
    this.mode = this.mode === 'octave' ? 'split' : 'octave';
  }

  /** Voice a chord into MIDI notes. The dial offset persists across chord
   * changes (R-3.6); the cascade clamps at C1/C7 with no wraparound (R-3.4). */
  voice(chord: Pick<EngineChord, 'rootPc' | 'rootOctave' | 'tones'>): number[] {
    const base = 12 * (this.octave + 1);
    let rootMidi = base + chord.rootPc + 12 * chord.rootOctave;
    if (this.mode === 'split') {
      rootMidi += chord.rootPc >= this.splitPc ? 12 : -12;
    }
    const set = new Set<number>();
    for (const t of chord.tones) set.add(rootMidi + t.semi);
    const notes = [...set].sort((a, b) => a - b);
    const steps = stepsForClicks(this.clicks, notes.length);
    const count = Math.abs(steps);
    for (let i = 0; i < count; i++) {
      if (steps > 0) {
        const lowest = notes[0];
        let candidate = lowest + 12;
        while (notes.includes(candidate) && candidate <= RANGE_HIGH) candidate += 12;
        if (candidate > RANGE_HIGH) break; // clamp: no wraparound (R-3.4)
        notes.shift();
        insertSorted(notes, candidate);
      } else {
        const highest = notes[notes.length - 1];
        let candidate = highest - 12;
        while (notes.includes(candidate) && candidate >= RANGE_LOW) candidate -= 12;
        if (candidate < RANGE_LOW) break;
        notes.pop();
        insertSorted(notes, candidate);
      }
    }
    return notes;
  }
}

function insertSorted(arr: number[], value: number): void {
  let i = 0;
  while (i < arr.length && arr[i] < value) i++;
  arr.splice(i, 0, value);
}
