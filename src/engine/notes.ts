/** Note spelling and key infrastructure. Pure functions — no React, no DOM,
 * no AudioContext (T-5). Enharmonic spelling is relative to the active key
 * and supports double sharps/flats (R-1.9). */
import type { KeySig, Letter, Mode, Spelling, Tone } from './types';

export const LETTERS: Letter[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const LETTER_PC: Record<Letter, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const ACCIDENTALS: Record<number, string> = {
  [-2]: '𝄫',
  [-1]: '♭',
  0: '',
  1: '♯',
  2: '𝄪',
};

export const pcOf = (s: Spelling): number => (((LETTER_PC[s.letter] + s.alter) % 12) + 12) % 12;

export const nameOf = (s: Spelling): string => s.letter + (ACCIDENTALS[s.alter] ?? `(${s.alter})`);

const MAJOR_PATTERN = [0, 2, 4, 5, 7, 9, 11];
const MINOR_PATTERN = [0, 2, 3, 5, 7, 8, 10]; // natural minor

/** The seven scale degrees of a key, spelled with one letter per degree. */
export function scaleSpellings(key: KeySig): Spelling[] {
  const pattern = key.mode === 'major' ? MAJOR_PATTERN : MINOR_PATTERN;
  const tonicPc = pcOf(key.tonic);
  const start = LETTERS.indexOf(key.tonic.letter);
  return pattern.map((iv, d) => {
    const letter = LETTERS[(start + d) % 7];
    let alter = (tonicPc + iv - LETTER_PC[letter]) % 12;
    alter = ((alter + 18) % 12) - 6; // normalize to -6..5 (expected -2..2)
    return { letter, alter };
  });
}

export function scalePcs(key: KeySig): number[] {
  return scaleSpellings(key).map(pcOf);
}

/** Signed size of the key signature (positive = sharps). */
export function keySignature(key: KeySig): number {
  return scaleSpellings(key).reduce((sum, s) => sum + s.alter, 0);
}

/** Default chromatic preference for accidental-free keys (C major / A minor). */
const NEUTRAL_PREFERS_FLAT = new Set([3, 10]); // E♭, B♭; C♯ F♯ A♭? — A♭ vs G♯: use flat
const NEUTRAL_FLAT_ALSO = new Set([8]); // A♭

/** Spell an arbitrary pitch class relative to a key (R-1.9): scale tones use
 * their diatonic spelling; chromatic tones prefer naturals, then follow the
 * key signature's direction. Deterministic. */
export function spellPcInKey(pc: number, key: KeySig): Spelling {
  const norm = ((pc % 12) + 12) % 12;
  const scale = scaleSpellings(key);
  const inScale = scale.find((s) => pcOf(s) === norm);
  if (inScale) return inScale;
  const candidates: Spelling[] = [];
  for (const letter of LETTERS) {
    for (const alter of [0, 1, -1]) {
      if ((((LETTER_PC[letter] + alter) % 12) + 12) % 12 === norm) {
        candidates.push({ letter, alter });
      }
    }
  }
  const natural = candidates.find((c) => c.alter === 0);
  if (natural) return natural;
  const sig = keySignature(key);
  const preferFlat =
    sig < 0 || (sig === 0 && (NEUTRAL_PREFERS_FLAT.has(norm) || NEUTRAL_FLAT_ALSO.has(norm)));
  const wantAlter = preferFlat ? -1 : 1;
  return candidates.find((c) => c.alter === wantAlter) ?? candidates[0];
}

/** Spell a chord tone from the root spelling using its degree — this is what
 * produces F𝄪 in a D♯ major triad. */
export function spellInterval(root: Spelling, tone: Tone): Spelling {
  const li = LETTERS.indexOf(root.letter);
  const letter = LETTERS[(li + tone.degree - 1) % 7];
  const targetPc = (pcOf(root) + tone.semi) % 12;
  let alter = (targetPc - LETTER_PC[letter]) % 12;
  alter = ((alter + 18) % 12) - 6;
  return { letter, alter };
}

/** The 24 selectable keys (R-2.1), canonical tonic spellings. */
export function allKeys(): KeySig[] {
  const majors: Array<[Letter, number]> = [
    ['C', 0], ['D', -1], ['D', 0], ['E', -1], ['E', 0], ['F', 0],
    ['F', 1], ['G', 0], ['A', -1], ['A', 0], ['B', -1], ['B', 0],
  ];
  const minors: Array<[Letter, number]> = [
    ['C', 0], ['C', 1], ['D', 0], ['E', -1], ['E', 0], ['F', 0],
    ['F', 1], ['G', 0], ['G', 1], ['A', 0], ['B', -1], ['B', 0],
  ];
  const make = (list: Array<[Letter, number]>, mode: Mode): KeySig[] =>
    list.map(([letter, alter]) => ({ tonic: { letter, alter }, mode }));
  return [...make(majors, 'major'), ...make(minors, 'minor')];
}

export function keyName(key: KeySig): string {
  return `${nameOf(key.tonic)} ${key.mode === 'major' ? 'MAJOR' : 'MINOR'}`;
}

export const DEFAULT_KEY: KeySig = { tonic: { letter: 'C', alter: 0 }, mode: 'major' };

const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/** Generic readout name for a MIDI note (Geek Out view, R-3.8). C4 = 60. */
export function midiName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${SHARP_NAMES[pc]}${octave}`;
}
