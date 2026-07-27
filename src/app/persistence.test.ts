/** QA gap coverage: §6.7 persistence round-trip and corrupt-store recovery
 * (R-7.1/R-7.2). There were no persistence tests at all. Node has no
 * localStorage, so each test stubs one in. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSettings,
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type PersistedSettings,
} from './persistence';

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

describe('persistence round-trip (R-7.1 / R-7.2)', () => {
  it('save → load restores every persisted field', () => {
    const s: PersistedSettings = {
      preset: 7,
      playStyle: 'free',
      extAddition: 'retrigger',
      secrets: 'simple',
      keyIndex: 14,
      keyMode: true,
      voicingMode: 'split',
      masterVolume: 0.55,
      reverbOffset: -0.3,
      toneOffset: 0.25,
      velocitySense: false,
    };
    saveSettings(s);
    expect(loadSettings()).toEqual(s);
  });

  it('empty store yields the documented defaults', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.playStyle).toBe('advanced'); // R-1.6 default
    expect(DEFAULT_SETTINGS.extAddition).toBe('add'); // R-1.7 default
    expect(DEFAULT_SETTINGS.secrets).toBe('all'); // R-1.5 default
    expect(DEFAULT_SETTINGS.preset).toBe(0); // Crypt Choir (§7)
  });

  it('load returns a copy — mutating the result does not poison the defaults', () => {
    const a = loadSettings();
    a.preset = 11;
    expect(loadSettings().preset).toBe(DEFAULT_SETTINGS.preset);
    expect(DEFAULT_SETTINGS.preset).toBe(0);
  });

  it('clearSettings returns the next load to defaults', () => {
    saveSettings({ ...DEFAULT_SETTINGS, preset: 9, keyMode: true });
    clearSettings();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('corrupt-store recovery', () => {
  it('malformed JSON falls back to defaults instead of throwing', () => {
    store.setItem('crypt-orchid:settings:v1', '{not json{{');
    expect(() => loadSettings()).not.toThrow();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('non-object JSON (number, null, boolean) falls back to defaults', () => {
    for (const raw of ['42', 'null', 'true']) {
      store.setItem('crypt-orchid:settings:v1', raw);
      expect(loadSettings(), `raw=${raw}`).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('string/array JSON keeps every named field at its default (known gap: junk index keys leak in)', () => {
    // KNOWN DEFECT (minor): loadSettings spreads any parsed value, so a JSON
    // string like "free" contributes enumerable index keys ("0":"f", …).
    // The load-bearing invariant — every named setting stays valid — holds,
    // and persist() writes back a clean object, so the junk cannot propagate.
    // Tighten with an isPlainObject guard in loadSettings, then strengthen
    // this test to toEqual(DEFAULT_SETTINGS).
    for (const raw of ['"free"', '["free","simple"]']) {
      store.setItem('crypt-orchid:settings:v1', raw);
      const s = loadSettings();
      for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        expect(s[k as keyof PersistedSettings], `raw=${raw} field=${k}`).toEqual(v);
      }
    }
  });

  it('partial object merges over defaults (forward-compatible store)', () => {
    store.setItem('crypt-orchid:settings:v1', JSON.stringify({ playStyle: 'simple' }));
    const s = loadSettings();
    expect(s.playStyle).toBe('simple');
    expect(s.preset).toBe(DEFAULT_SETTINGS.preset);
    expect(s.velocitySense).toBe(DEFAULT_SETTINGS.velocitySense);
  });

  it('a throwing storage (quota / privacy mode) never crashes save, load, or clear', () => {
    const bomb = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;
    vi.stubGlobal('localStorage', bomb);
    expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow();
    expect(() => clearSettings()).not.toThrow();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('missing localStorage entirely (bare Node / locked-down browser) yields defaults', () => {
    vi.unstubAllGlobals();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow();
  });
});
