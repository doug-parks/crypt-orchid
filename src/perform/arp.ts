/** Arpeggiator sequence logic (F-5.5 / F-5.6). Pure — no WebAudio, no DOM,
 * no timers. The player asks "what note is step k?" and this module answers
 * deterministically, so every direction (including random) is unit-testable
 * without an AudioContext.
 *
 * Random direction is seeded per trigger (mulberry32) — never Math.random in
 * the scheduling path — so a given trigger's walk is reproducible. */

export type PerformMode = 'off' | 'arp' | 'arp2oct';
export type ArpRate = '1/4' | '1/8' | '1/8T' | '1/16' | '1/16T' | '1/32';
export type ArpDirection = 'up' | 'down' | 'updown' | 'random';

export const PERFORM_MODES = ['off', 'arp', 'arp2oct'] as const satisfies readonly PerformMode[];
export const ARP_RATES = [
  '1/4',
  '1/8',
  '1/8T',
  '1/16',
  '1/16T',
  '1/32',
] as const satisfies readonly ArpRate[];
export const ARP_DIRECTIONS = [
  'up',
  'down',
  'updown',
  'random',
] as const satisfies readonly ArpDirection[];

/** Steps per quarter note. Triplets fit 3 notes in the space of 2: an eighth
 * triplet is a third of a beat, a sixteenth triplet a sixth. */
const DIVISIONS: Record<ArpRate, number> = {
  '1/4': 1,
  '1/8': 2,
  '1/8T': 3,
  '1/16': 4,
  '1/16T': 6,
  '1/32': 8,
};

/** Seconds per arp step at the given tempo and rate. */
export function stepSeconds(bpm: number, rate: ArpRate): number {
  return 60 / bpm / DIVISIONS[rate];
}

/** Deterministic 32-bit PRNG. Small, fast, allocation-free per call. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The pitch pool the arp cycles over: the voiced note set sorted ascending;
 * the 2-octave variant appends the same set an octave up (F-5.6). Sorted and
 * deduped as one pool — a wide voicing can overlap its own octave copy — and
 * clamped to MIDI 0–127. */
export function expandPool(notes: readonly number[], mode: PerformMode): number[] {
  const set = new Set<number>();
  for (const n of notes) {
    if (n >= 0 && n <= 127) set.add(n);
    if (mode === 'arp2oct' && n + 12 <= 127) set.add(n + 12);
  }
  return [...set].sort((a, b) => a - b);
}

/** Sequence length before the pattern repeats — scales with note count
 * (F-5.5: more extensions = longer arp). Up-down does not repeat its
 * endpoints, so a 3-note pool cycles C E G E (period 2n−2). */
export function sequenceLength(poolSize: number, direction: ArpDirection): number {
  if (direction === 'updown' && poolSize > 2) return 2 * poolSize - 2;
  return poolSize;
}

/** The pool index-walk for step `step`. `rng` is consumed once per step for
 * the random direction only; steps are scheduled strictly in order, so the
 * sequential draw stays deterministic per trigger. */
export function noteAtStep(
  pool: readonly number[],
  direction: ArpDirection,
  step: number,
  rng: () => number,
): number {
  const n = pool.length;
  switch (direction) {
    case 'up':
      return pool[step % n];
    case 'down':
      return pool[n - 1 - (step % n)];
    case 'updown': {
      if (n <= 2) return pool[step % n];
      const period = sequenceLength(n, 'updown');
      const i = step % period;
      return pool[i < n ? i : period - i];
    }
    case 'random':
      return pool[Math.min(n - 1, Math.floor(rng() * n))];
  }
}
