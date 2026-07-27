/** Shared engine types. Pure — no DOM, no React, no AudioContext. */

export type TypeId = 'dim' | 'min' | 'maj' | 'sus';
export type ExtId = '6' | 'm7' | 'M7' | '9';
export type PlayStyle = 'simple' | 'advanced' | 'free';
export type ExtAddition = 'add' | 'retrigger';
export type SecretSetting = 'off' | 'simple' | 'all';
export type VoicingMode = 'split' | 'octave';
export type Mode = 'major' | 'minor';

/** One chord tone: semitone offset from root plus the diatonic degree it
 * represents (1=root, 3=third, 5=fifth, 6=sixth, 7=seventh, 9=ninth …).
 * The degree drives enharmonic spelling (a dim7 tone at +9 is a double-flat
 * seventh, while a sixth at +9 is a major sixth). */
export interface Tone {
  semi: number;
  degree: number;
}

/** Identity of a pressed note key: pitch class 0–11 plus an octave offset
 * relative to the base octave (computer keyboard: 0, or 1 for the top C). */
export interface NoteId {
  pc: number;
  octave: number;
}

export const noteKey = (n: NoteId): number => n.octave * 12 + n.pc;

export type Letter = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

export interface Spelling {
  letter: Letter;
  /** -2 (double flat) … +2 (double sharp) */
  alter: number;
}

export interface KeySig {
  tonic: Spelling;
  mode: Mode;
}

export interface EngineChord {
  root: Spelling;
  rootPc: number;
  rootOctave: number;
  /** sorted ascending by semi, deduped, includes the root at 0 */
  tones: Tone[];
  qualityId: string;
  /** display symbol, e.g. "C♯m7" or "JAZZ" */
  symbol: string;
  /** roman numeral when Key Mode is on, else null */
  roman: string | null;
  /** spelled tone names for the display, low→high */
  spelled: string[];
}

export interface EngineSettingsShape {
  playStyle: PlayStyle;
  extAddition: ExtAddition;
  secrets: SecretSetting;
  keyMode: boolean;
  key: KeySig;
}

export type EngineEvent =
  | { kind: 'trigger'; chord: EngineChord; velocity: number }
  | { kind: 'add'; chord: EngineChord; velocity: number }
  | { kind: 'off' };
