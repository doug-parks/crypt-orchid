/** LocalStorage persistence (§6.7). The voicing dial offset is deliberately
 * NOT persisted — it resets to root position each session (R-7.2). */
import type { ExtAddition, PlayStyle, SecretSetting, VoicingMode } from '../engine/types';
import {
  ARP_DIRECTIONS,
  ARP_RATES,
  PERFORM_MODES,
  type ArpDirection,
  type ArpRate,
  type PerformMode,
} from '../perform/arp';
import { BPM_DEFAULT, BPM_MAX, BPM_MIN } from '../perform/clock';
import { GATE_DEFAULT, GATE_MAX, GATE_MIN } from '../perform/arp-player';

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
  bpm: number;
  performMode: PerformMode;
  arpRate: ArpRate;
  arpDirection: ArpDirection;
  arpGate: number;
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
  bpm: BPM_DEFAULT,
  performMode: 'off',
  arpRate: '1/8', // F-5.5 defaults
  arpDirection: 'up',
  arpGate: GATE_DEFAULT,
};

const STORAGE_KEY = 'crypt-orchid:settings:v1';

/* ── per-field validation (S2 / QA BUG-001) ─────────────────────────────────
   A corrupt store must never brick the app: keyIndex:"x" used to flow
   NaN → KEYS[NaN] → keyName(undefined) → throw in getSnapshot → blank page
   with the reset button unreachable. Every field is validated on read and
   falls back to its default individually. */

const PLAY_STYLES = ['simple', 'advanced', 'free'] as const satisfies readonly PlayStyle[];
const EXT_ADDITIONS = ['add', 'retrigger'] as const satisfies readonly ExtAddition[];
const SECRET_SETTINGS = ['off', 'simple', 'all'] as const satisfies readonly SecretSetting[];
const VOICING_MODES = ['octave', 'split'] as const satisfies readonly VoicingMode[];

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** Finite integer or the default. NOT range-clamped: preset and keyIndex are
 * wrapped modulo downstream, and clamping here would change which entry an
 * out-of-range-but-valid index lands on. */
function finiteInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function clamped(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Clamped whole number (bpm, gate) — corrupt values fall back, valid ones
 * clamp into range like the setters they mirror. */
function clampedInt(value: unknown, fallback: number, min: number, max: number): number {
  return Math.round(clamped(value, fallback, min, max));
}

export function loadSettings(): PersistedSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ...DEFAULT_SETTINGS }; // QA BUG-001: no junk index keys leak in
    }
    const o = parsed as Record<string, unknown>;
    const d = DEFAULT_SETTINGS;
    return {
      preset: finiteInt(o.preset, d.preset),
      playStyle: oneOf(o.playStyle, PLAY_STYLES, d.playStyle),
      extAddition: oneOf(o.extAddition, EXT_ADDITIONS, d.extAddition),
      secrets: oneOf(o.secrets, SECRET_SETTINGS, d.secrets),
      keyIndex: finiteInt(o.keyIndex, d.keyIndex),
      keyMode: bool(o.keyMode, d.keyMode),
      voicingMode: oneOf(o.voicingMode, VOICING_MODES, d.voicingMode),
      masterVolume: clamped(o.masterVolume, d.masterVolume, 0, 1),
      reverbOffset: clamped(o.reverbOffset, d.reverbOffset, -1, 1),
      toneOffset: clamped(o.toneOffset, d.toneOffset, -1, 1),
      velocitySense: bool(o.velocitySense, d.velocitySense),
      bpm: clampedInt(o.bpm, d.bpm, BPM_MIN, BPM_MAX),
      performMode: oneOf(o.performMode, PERFORM_MODES, d.performMode),
      arpRate: oneOf(o.arpRate, ARP_RATES, d.arpRate),
      arpDirection: oneOf(o.arpDirection, ARP_DIRECTIONS, d.arpDirection),
      arpGate: clampedInt(o.arpGate, d.arpGate, GATE_MIN, GATE_MAX),
    };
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
