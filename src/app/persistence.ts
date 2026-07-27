/** LocalStorage persistence (§6.7). The voicing dial offset is deliberately
 * NOT persisted — it resets to root position each session (R-7.2). */
import type { ExtAddition, PlayStyle, SecretSetting, VoicingMode } from '../engine/types';

export interface PersistedSettings {
  preset: number;
  playStyle: PlayStyle;
  extAddition: ExtAddition;
  secrets: SecretSetting;
  keyIndex: number;
  keyMode: boolean;
  voicingMode: VoicingMode;
  masterVolume: number;
  reverbOffset: number;
  toneOffset: number;
  velocitySense: boolean;
}

export const DEFAULT_SETTINGS: PersistedSettings = {
  preset: 0, // Crypt Choir — the default preset (§7)
  playStyle: 'advanced', // R-1.6
  extAddition: 'add', // R-1.7
  secrets: 'all', // R-1.5
  keyIndex: 0,
  keyMode: false,
  voicingMode: 'octave',
  masterVolume: 0.8,
  reverbOffset: 0,
  toneOffset: 0,
  velocitySense: true,
};

const STORAGE_KEY = 'crypt-orchid:settings:v1';

export function loadSettings(): PersistedSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: PersistedSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable — play on without persistence */
  }
}

export function clearSettings(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
