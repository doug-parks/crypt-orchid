/** F-5.5/F-5.6 sequence engine: pure functions, no AudioContext, no timers.
 * Covers rate→seconds conversion (incl. triplets), pool expansion for both
 * octave modes, sequence length scaling, all four directions across 3/4/5
 * note chords, and seeded-deterministic randomness. */
import { describe, expect, it } from 'vitest';
import {
  expandPool,
  mulberry32,
  noteAtStep,
  sequenceLength,
  stepSeconds,
  type ArpDirection,
} from './arp';

const C = 60;
const TRIAD = [C, 64, 67]; // C E G
const SEVENTH = [C, 64, 67, 70]; // C7
const NINTH = [C, 64, 67, 70, 74]; // C9

/** Walk `count` steps of a direction over a pool. */
function walk(pool: number[], direction: ArpDirection, count: number, seed = 1): number[] {
  const rng = mulberry32(seed);
  const out: number[] = [];
  for (let step = 0; step < count; step++) out.push(noteAtStep(pool, direction, step, rng));
  return out;
}

describe('stepSeconds — rate to seconds, including triplets', () => {
  it('at 120 BPM a quarter is 0.5 s and straight rates divide it', () => {
    expect(stepSeconds(120, '1/4')).toBeCloseTo(0.5, 10);
    expect(stepSeconds(120, '1/8')).toBeCloseTo(0.25, 10);
    expect(stepSeconds(120, '1/16')).toBeCloseTo(0.125, 10);
    expect(stepSeconds(120, '1/32')).toBeCloseTo(0.0625, 10);
  });

  it('triplets fit three in the space of two: 1/8T = beat/3, 1/16T = beat/6', () => {
    expect(stepSeconds(120, '1/8T')).toBeCloseTo(0.5 / 3, 10);
    expect(stepSeconds(120, '1/16T')).toBeCloseTo(0.5 / 6, 10);
    // three eighth triplets exactly fill one beat
    expect(stepSeconds(120, '1/8T') * 3).toBeCloseTo(stepSeconds(120, '1/4'), 10);
  });

  it('scales with tempo across the clock range', () => {
    expect(stepSeconds(60, '1/4')).toBeCloseTo(1, 10);
    expect(stepSeconds(20, '1/4')).toBeCloseTo(3, 10);
    expect(stepSeconds(300, '1/32')).toBeCloseTo(60 / 300 / 8, 10);
  });
});

describe('expandPool — note set to pitch pool', () => {
  it('single-octave mode sorts the voiced set', () => {
    expect(expandPool([67, 60, 64], 'arp')).toEqual([60, 64, 67]);
  });

  it('2-octave mode appends the same set an octave up (F-5.6)', () => {
    expect(expandPool(TRIAD, 'arp2oct')).toEqual([60, 64, 67, 72, 76, 79]);
  });

  it('a wide voicing that overlaps its octave copy dedupes', () => {
    // C3+C4 voicing: 48's octave copy IS 60 — one pool entry, not two
    expect(expandPool([48, 60], 'arp2oct')).toEqual([48, 60, 72]);
  });

  it('clamps to MIDI range: octave copies above 127 are dropped', () => {
    expect(expandPool([120, 125], 'arp2oct')).toEqual([120, 125]);
    expect(expandPool([110, 120], 'arp2oct')).toEqual([110, 120, 122]);
  });
});

describe('sequenceLength — scales with note count (F-5.5)', () => {
  it('up/down/random cycle the pool size', () => {
    for (const d of ['up', 'down', 'random'] as const) {
      expect(sequenceLength(3, d)).toBe(3);
      expect(sequenceLength(5, d)).toBe(5);
    }
  });

  it('up-down skips repeated endpoints: 2n−2 for n ≥ 3', () => {
    expect(sequenceLength(3, 'updown')).toBe(4); // C E G E
    expect(sequenceLength(4, 'updown')).toBe(6);
    expect(sequenceLength(5, 'updown')).toBe(8);
    expect(sequenceLength(2, 'updown')).toBe(2); // nothing to skip
    expect(sequenceLength(1, 'updown')).toBe(1);
  });

  it('2-octave mode doubles the pool, doubling the sequence', () => {
    const pool = expandPool(SEVENTH, 'arp2oct');
    expect(sequenceLength(pool.length, 'up')).toBe(8);
    expect(sequenceLength(pool.length, 'updown')).toBe(14);
  });
});

describe('noteAtStep — directions across 3/4/5-note chords × octave modes', () => {
  const cases: Array<[string, number[]]> = [
    ['3-note', TRIAD],
    ['4-note', SEVENTH],
    ['5-note', NINTH],
  ];

  for (const [label, notes] of cases) {
    for (const mode of ['arp', 'arp2oct'] as const) {
      const pool = expandPool(notes, mode);
      const n = pool.length;

      it(`${label} ${mode}: up cycles ascending`, () => {
        expect(walk(pool, 'up', 2 * n)).toEqual([...pool, ...pool]);
      });

      it(`${label} ${mode}: down cycles descending`, () => {
        const desc = [...pool].reverse();
        expect(walk(pool, 'down', 2 * n)).toEqual([...desc, ...desc]);
      });

      it(`${label} ${mode}: up-down has period 2n−2 with no doubled endpoints`, () => {
        const period = 2 * n - 2;
        const seq = walk(pool, 'updown', 2 * period);
        // one full cycle: up the pool, back down the interior
        expect(seq.slice(0, n)).toEqual(pool);
        expect(seq.slice(n, period)).toEqual(pool.slice(1, n - 1).reverse());
        // exact repetition, and no adjacent repeats anywhere across cycles
        expect(seq.slice(period, 2 * period)).toEqual(seq.slice(0, period));
        for (let i = 1; i < seq.length; i++) {
          expect(seq[i], `adjacent repeat at ${i}`).not.toBe(seq[i - 1]);
        }
      });

      it(`${label} ${mode}: random stays inside the pool and reaches every note`, () => {
        const seq = walk(pool, 'random', 200);
        for (const midi of seq) expect(pool).toContain(midi);
        expect(new Set(seq).size).toBe(n);
      });
    }
  }

  it('random is deterministic per seed — same seed, same walk; new seed, new walk', () => {
    const a = walk(NINTH, 'random', 64, 7);
    const b = walk(NINTH, 'random', 64, 7);
    const c = walk(NINTH, 'random', 64, 8);
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });

  it('a 1-note pool always yields that note in every direction', () => {
    for (const d of ['up', 'down', 'updown', 'random'] as const) {
      expect(walk([60], d, 5)).toEqual([60, 60, 60, 60, 60]);
    }
  });
});
