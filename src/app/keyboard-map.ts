/** Computer-keyboard mapping (R-5.1). Emits semantic actions; knows nothing
 * about the engines. Key repeat is suppressed by the caller via e.repeat
 * (R-5.2) and by the held-set below as a second line of defense. */
import type { ExtId, TypeId } from '../engine/types';

export type KeyAction =
  | { kind: 'note'; index: number } // 0..12  (C .. C an octave up)
  | { kind: 'type'; type: TypeId }
  | { kind: 'ext'; ext: ExtId }
  | { kind: 'dial'; delta: 1 | -1 }
  | { kind: 'octave'; delta: 1 | -1 }
  | { kind: 'keySelect'; delta: 1 | -1 }
  | { kind: 'keyModeToggle' }
  | { kind: 'sustain' }
  | { kind: 'panic' }
  | { kind: 'preset'; delta: 1 | -1 };

const NOTE_CODES = [
  'KeyA', // C
  'KeyW', // C#
  'KeyS', // D
  'KeyE', // D#
  'KeyD', // E
  'KeyF', // F
  'KeyT', // F#
  'KeyG', // G
  'KeyY', // G#
  'KeyH', // A
  'KeyU', // A#
  'KeyJ', // B
  'KeyK', // C (octave up)
];

const TYPE_CODES: Record<string, TypeId> = {
  Digit1: 'dim',
  Digit2: 'min',
  Digit3: 'maj',
  Digit4: 'sus',
};

const EXT_CODES: Record<string, ExtId> = {
  Digit5: '6',
  Digit6: 'm7',
  Digit7: 'M7',
  Digit8: '9',
};

export function actionForCode(code: string): KeyAction | null {
  const noteIndex = NOTE_CODES.indexOf(code);
  if (noteIndex !== -1) return { kind: 'note', index: noteIndex };
  if (code in TYPE_CODES) return { kind: 'type', type: TYPE_CODES[code] };
  if (code in EXT_CODES) return { kind: 'ext', ext: EXT_CODES[code] };
  switch (code) {
    case 'ArrowUp':
      return { kind: 'dial', delta: 1 };
    case 'ArrowDown':
      return { kind: 'dial', delta: -1 };
    case 'KeyZ':
      return { kind: 'octave', delta: -1 };
    case 'KeyX':
      return { kind: 'octave', delta: 1 };
    case 'BracketLeft':
      return { kind: 'keySelect', delta: -1 };
    case 'BracketRight':
      return { kind: 'keySelect', delta: 1 };
    case 'Backslash':
      return { kind: 'keyModeToggle' };
    case 'Space':
      return { kind: 'sustain' };
    case 'Escape':
      return { kind: 'panic' };
    case 'Minus':
      return { kind: 'preset', delta: -1 };
    case 'Equal':
      return { kind: 'preset', delta: 1 };
    default:
      return null;
  }
}
