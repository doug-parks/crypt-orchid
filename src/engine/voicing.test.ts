/** §6.3 / §10 voicing acceptance: inversion cascade, clamping, split/octave,
 * offset persistence, deterministic click feel. */
import { describe, expect, it } from 'vitest';
import { clickCost, stepsForClicks, VoicingEngine, RANGE_HIGH, RANGE_LOW } from './voicing';
import type { Tone } from './types';

const T = (semi: number, degree: number): Tone => ({ semi, degree });
const CMAJ = { rootPc: 0, rootOctave: 0, tones: [T(0, 1), T(4, 3), T(7, 5)] };
const CMAJ9 = {
  rootPc: 0,
  rootOctave: 0,
  tones: [T(0, 1), T(4, 3), T(7, 5), T(10, 7), T(14, 9)],
};

function clicksForSteps(steps: number, n: number): number {
  let clicks = 0;
  for (let k = 1; k <= steps; k++) clicks += clickCost(k, n);
  return clicks;
}

describe('inversion cascade (R-3.2)', () => {
  it('root position at zero offset', () => {
    const v = new VoicingEngine();
    expect(v.voice(CMAJ)).toEqual([60, 64, 67]);
  });

  it('turning up moves the lowest note up an octave, cumulatively', () => {
    const v = new VoicingEngine();
    v.turn(clicksForSteps(1, 3));
    expect(v.voice(CMAJ)).toEqual([64, 67, 72]); // first inversion
    v.reset();
    v.turn(clicksForSteps(2, 3));
    expect(v.voice(CMAJ)).toEqual([67, 72, 76]); // second inversion
  });

  it('turning down moves the highest note down an octave', () => {
    const v = new VoicingEngine();
    v.turn(-clicksForSteps(1, 3));
    expect(v.voice(CMAJ)).toEqual([55, 60, 64]);
  });

  it('no dropped or duplicated notes anywhere in the cascade', () => {
    const v = new VoicingEngine();
    for (let clicks = -60; clicks <= 60; clicks++) {
      v.reset();
      v.turn(clicks);
      const notes = v.voice(CMAJ9);
      expect(notes.length, `clicks=${clicks}`).toBe(5);
      expect(new Set(notes).size, `clicks=${clicks}`).toBe(5);
      const pcs = notes.map((n) => n % 12).sort((a, b) => a - b);
      expect(pcs, `clicks=${clicks}`).toEqual([0, 2, 4, 7, 10]);
      for (let i = 1; i < notes.length; i++) expect(notes[i]).toBeGreaterThan(notes[i - 1]);
    }
  });
});

describe('range clamp (R-3.4)', () => {
  it('clamps cleanly at the top with no wraparound', () => {
    const v = new VoicingEngine();
    v.turn(10_000);
    const notes = v.voice(CMAJ);
    expect(Math.max(...notes)).toBeLessThanOrEqual(RANGE_HIGH);
    expect(notes.length).toBe(3);
    expect(new Set(notes).size).toBe(3);
  });

  it('clamps cleanly at the bottom', () => {
    const v = new VoicingEngine();
    v.turn(-10_000);
    const notes = v.voice(CMAJ);
    expect(Math.min(...notes)).toBeGreaterThanOrEqual(RANGE_LOW);
    expect(notes.length).toBe(3);
    expect(new Set(notes).size).toBe(3);
  });
});

describe('split vs octave mode (R-3.5)', () => {
  it('octave mode keeps the whole keyboard in the chosen octave', () => {
    const v = new VoicingEngine();
    expect(v.voice({ ...CMAJ, rootPc: 11 })[0]).toBe(71); // B stays in C4..B4
  });

  it('split mode: roots at/above the split point play an octave up, below play down', () => {
    const v = new VoicingEngine();
    v.toggleMode();
    expect(v.mode).toBe('split');
    expect(v.voice(CMAJ)[0]).toBe(48); // C < F♯ → octave down
    expect(v.voice({ ...CMAJ, rootPc: 7 })[0]).toBe(79); // G ≥ F♯ → octave up
    v.toggleMode();
    expect(v.mode).toBe('octave');
  });
});

describe('offset persistence (R-3.6, R-3.7)', () => {
  it('voicing offset survives a chord change', () => {
    const v = new VoicingEngine();
    v.turn(clicksForSteps(1, 3));
    expect(v.voice(CMAJ)).toEqual([64, 67, 72]);
    const dmin = { rootPc: 2, rootOctave: 0, tones: [T(0, 1), T(3, 3), T(7, 5)] };
    expect(v.voice(dmin)).toEqual([65, 69, 74]); // still first inversion
  });

  it('reset returns to root position', () => {
    const v = new VoicingEngine();
    v.turn(17);
    v.reset();
    expect(v.getClicks()).toBe(0);
    expect(v.voice(CMAJ)).toEqual([60, 64, 67]);
  });
});

describe('deterministic click feel (R-3.3)', () => {
  it('click cost is 2–4 clicks and varies with chord note count', () => {
    const seen = new Set<string>();
    for (const n of [3, 4, 5]) {
      const costs = [1, 2, 3, 4].map((k) => clickCost(k, n));
      for (const c of costs) {
        expect(c).toBeGreaterThanOrEqual(2);
        expect(c).toBeLessThanOrEqual(4);
      }
      seen.add(costs.join(','));
    }
    expect(seen.size).toBeGreaterThan(1); // different sizes feel different
  });

  it('is deterministic — same input, same steps, always', () => {
    for (let clicks = -30; clicks <= 30; clicks++) {
      expect(stepsForClicks(clicks, 4)).toBe(stepsForClicks(clicks, 4));
    }
    expect(stepsForClicks(0, 3)).toBe(0);
    expect(stepsForClicks(clicksForSteps(3, 3), 3)).toBe(3);
    expect(stepsForClicks(-clicksForSteps(2, 5), 5)).toBe(-2);
  });
});

describe('dial click bound (S7 — finite, announceable range)', () => {
  it('clicks clamp at ±MAX_CLICKS without changing any reachable voicing', () => {
    const v = new VoicingEngine();
    v.turn(10_000);
    expect(v.getClicks()).toBe(99);
    // The fully saturated cascade is identical to the unbounded behavior:
    const notes = v.voice(CMAJ);
    expect(Math.max(...notes)).toBeLessThanOrEqual(RANGE_HIGH);
    expect(notes.length).toBe(3);
    v.turn(-10_000);
    expect(v.getClicks()).toBe(-99);
    const low = v.voice(CMAJ);
    expect(Math.min(...low)).toBeGreaterThanOrEqual(RANGE_LOW);
  });

  it('the bound covers the whole cascade — 24 steps cost at most 96 clicks', () => {
    for (const n of [3, 4, 5, 6]) {
      expect(clicksForSteps(24, n)).toBeLessThanOrEqual(96);
      expect(stepsForClicks(99, n)).toBe(24); // saturates, never truncates
    }
  });
});
