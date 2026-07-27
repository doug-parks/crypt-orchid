/** Key Mode: diatonic chord generation (§6.2). Pure functions.
 *
 * Non-diatonic roots produce a diminished triad — every chromatic note in a
 * diatonic scale sits a half step below some scale tone, so it is treated as
 * a secondary leading tone. Deterministic and musically defensible.
 */
import { EXT_TONES, IMPLIED_SEVENTH } from './chord-data';
import { scalePcs } from './notes';
import type { ExtId, KeySig, Tone } from './types';

const T = (semi: number, degree: number): Tone => ({ semi, degree });

const iv = (pcs: number[], idx: number, steps: number, rootPc: number): number =>
  (((pcs[(idx + steps) % 7] - rootPc) % 12) + 12) % 12;

/** Diatonic triad tones for a root pitch class in a key (R-2.3). */
export function diatonicTriad(rootPc: number, key: KeySig): Tone[] {
  const pcs = scalePcs(key);
  const idx = pcs.indexOf(((rootPc % 12) + 12) % 12);
  if (idx === -1) return [T(0, 1), T(3, 3), T(6, 5)]; // leading-tone diminished
  return [T(0, 1), T(iv(pcs, idx, 2, rootPc), 3), T(iv(pcs, idx, 4, rootPc), 5)];
}

/** Extension tone respecting the scale (R-2.5): the m7 button yields the
 * diatonic seventh (Dm7, G7, Cmaj7 in C major); 6 and 9 likewise. M7 stays an
 * explicit major seventh. Non-diatonic roots fall back to chromatic tones. */
export function diatonicExtTone(rootPc: number, key: KeySig, ext: ExtId): Tone {
  const pcs = scalePcs(key);
  const idx = pcs.indexOf(((rootPc % 12) + 12) % 12);
  if (idx === -1 || ext === 'M7') return EXT_TONES[ext];
  switch (ext) {
    case '6':
      return T(iv(pcs, idx, 5, rootPc), 6);
    case 'm7':
      return T(iv(pcs, idx, 6, rootPc), 7);
    case '9':
      return T(iv(pcs, idx, 1, rootPc) + 12, 9);
  }
}

/** Implied seventh for the 9 button in Key Mode. */
export function diatonicSeventh(rootPc: number, key: KeySig): Tone {
  const pcs = scalePcs(key);
  const idx = pcs.indexOf(((rootPc % 12) + 12) % 12);
  if (idx === -1) return IMPLIED_SEVENTH;
  return T(iv(pcs, idx, 6, rootPc), 7);
}
