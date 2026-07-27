/** S2 regression coverage: per-field validation on read. A corrupt store
 * used to brick the app — keyIndex:"x" flowed NaN → KEYS[NaN] →
 * keyName(undefined) → throw in getSnapshot → blank page, reset unreachable.
 * Every field now falls back to its default individually. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings } from './persistence';

const KEY = 'crypt-orchid:settings:v1';

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

let store: Storage;

beforeEach(() => {
  store = fakeStorage();
  vi.stubGlobal('localStorage', store);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('S2: per-field validation on read', () => {
  it('keyIndex:"x" (the blank-page repro) falls back to the default key', () => {
    store.setItem(KEY, JSON.stringify({ keyIndex: 'x' }));
    const s = loadSettings();
    expect(s.keyIndex).toBe(DEFAULT_SETTINGS.keyIndex);
    expect(Number.isFinite(s.keyIndex)).toBe(true);
  });

  it('non-integer numeric keyIndex is truncated to an integer', () => {
    store.setItem(KEY, JSON.stringify({ keyIndex: 3.7 }));
    expect(loadSettings().keyIndex).toBe(3); // KEYS[3.5] would be undefined
  });

  it('unknown enum values fall back per-field; valid siblings survive', () => {
    store.setItem(
      KEY,
      JSON.stringify({
        playStyle: 'warp-speed',
        extAddition: 'yes',
        secrets: 42,
        voicingMode: ['split'],
        keyMode: true, // valid — must survive the invalid neighbors
      }),
    );
    const s = loadSettings();
    expect(s.playStyle).toBe(DEFAULT_SETTINGS.playStyle);
    expect(s.extAddition).toBe(DEFAULT_SETTINGS.extAddition);
    expect(s.secrets).toBe(DEFAULT_SETTINGS.secrets);
    expect(s.voicingMode).toBe(DEFAULT_SETTINGS.voicingMode);
    expect(s.keyMode).toBe(true);
  });

  it('numeric ranges are clamped: volume to 0..1, offsets to -1..1', () => {
    store.setItem(
      KEY,
      JSON.stringify({ masterVolume: 7, reverbOffset: -5, toneOffset: 2.5 }),
    );
    const s = loadSettings();
    expect(s.masterVolume).toBe(1);
    expect(s.reverbOffset).toBe(-1);
    expect(s.toneOffset).toBe(1);
  });

  it('non-finite / wrong-typed numbers fall back to defaults', () => {
    store.setItem(
      KEY,
      JSON.stringify({ masterVolume: '0.9', preset: null, keyIndex: 1e999 }), // 1e999 → Infinity → "null" in JSON… belt and braces
    );
    const s = loadSettings();
    expect(s.masterVolume).toBe(DEFAULT_SETTINGS.masterVolume);
    expect(s.preset).toBe(DEFAULT_SETTINGS.preset);
    expect(s.keyIndex).toBe(DEFAULT_SETTINGS.keyIndex);
  });

  it('wrong-typed booleans fall back to defaults', () => {
    store.setItem(KEY, JSON.stringify({ velocitySense: 'yes', keyMode: 1 }));
    const s = loadSettings();
    expect(s.velocitySense).toBe(DEFAULT_SETTINGS.velocitySense);
    expect(s.keyMode).toBe(DEFAULT_SETTINGS.keyMode);
  });

  it('out-of-range but valid integers pass through (wrapped modulo downstream)', () => {
    store.setItem(KEY, JSON.stringify({ keyIndex: 999, preset: -3 }));
    const s = loadSettings();
    expect(s.keyIndex).toBe(999); // controller normalizes: 999 % 24
    expect(s.preset).toBe(-3); // synth wraps modulo PRESETS.length
  });
});
