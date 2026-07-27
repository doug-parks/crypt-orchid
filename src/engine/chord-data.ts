/** Chord quality and extension interval data (R-1.2, R-1.3, R-1.5).
 * The secret-chord map is data-driven JSON. Pure data — no logic. */
import type { ExtId, Tone, TypeId } from './types';
import secretTable from './secret-chords.json';

export interface QualityDef {
  id: string;
  tones: Tone[];
}

const T = (semi: number, degree: number): Tone => ({ semi, degree });

export const TYPE_QUALITIES: Record<TypeId, QualityDef> = {
  dim: { id: 'dim', tones: [T(0, 1), T(3, 3), T(6, 5)] },
  min: { id: 'min', tones: [T(0, 1), T(3, 3), T(7, 5)] },
  maj: { id: 'maj', tones: [T(0, 1), T(4, 3), T(7, 5)] },
  sus: { id: 'sus4', tones: [T(0, 1), T(5, 4), T(7, 5)] },
};

/** Secret chord qualities (R-1.5). minadd9's 9th sits low, at +2, per spec. */
export const SECRET_QUALITIES: Record<string, QualityDef> = {
  sus2: { id: 'sus2', tones: [T(0, 1), T(2, 2), T(7, 5)] },
  aug: { id: 'aug', tones: [T(0, 1), T(4, 3), T(8, 5)] },
  halfdim7: { id: 'halfdim7', tones: [T(0, 1), T(3, 3), T(6, 5), T(10, 7)] },
  dim7: { id: 'dim7', tones: [T(0, 1), T(3, 3), T(6, 5), T(9, 7)] },
  minadd9: { id: 'minadd9', tones: [T(0, 1), T(2, 9), T(3, 3), T(7, 5)] },
  sixnine: { id: 'sixnine', tones: [T(0, 1), T(4, 3), T(7, 5), T(9, 6), T(14, 9)] },
  sevensus4: { id: 'sevensus4', tones: [T(0, 1), T(5, 4), T(7, 5), T(10, 7)] },
};

export interface SecretCombo {
  buttons: string[];
  chord: string;
}

export const SECRET_COMBOS: SecretCombo[] = secretTable.combos;

export const EXT_TONES: Record<ExtId, Tone> = {
  '6': T(9, 6),
  m7: T(10, 7),
  M7: T(11, 7),
  '9': T(14, 9),
};

/** "9 implies the 7th unless the chord already has one" (R-1.3). */
export const IMPLIED_SEVENTH: Tone = T(10, 7);

export const NOTE_QUALITY: QualityDef = { id: 'note', tones: [T(0, 1)] };
