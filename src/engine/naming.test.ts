/** R-1.9: chord symbols, enharmonic spelling (incl. double sharps), and the
 * JAZZ → ??? → WTF? overflow. */
import { describe, expect, it } from 'vitest';
import { ChordEngine } from './chord-engine';
import type { ExtId, KeySig, TypeId } from './types';

const KEY = (letter: KeySig['tonic']['letter'], alter: number, mode: KeySig['mode']): KeySig => ({
  tonic: { letter, alter },
  mode,
});

function symbolOf(
  root: number,
  types: TypeId[],
  exts: ExtId[],
  opts: { key?: KeySig; keyMode?: boolean; secrets?: 'off' | 'simple' | 'all' } = {},
): { symbol: string; spelled: string[]; roman: string | null } {
  const engine = new ChordEngine();
  if (opts.key) engine.settings.key = opts.key;
  if (opts.keyMode !== undefined) engine.settings.keyMode = opts.keyMode;
  engine.settings.secrets = opts.secrets ?? 'off';
  for (const t of types) engine.typeDown(t);
  for (const e of exts) engine.extDown(e);
  engine.noteDown({ pc: root, octave: 0 });
  const c = engine.getCurrent()!;
  return { symbol: c.symbol, spelled: c.spelled, roman: c.roman };
}

describe('chord symbols', () => {
  const cases: Array<[number, TypeId[], ExtId[], string]> = [
    [0, ['maj'], [], 'C'],
    [0, ['min'], [], 'Cm'],
    [0, ['dim'], [], 'C°'],
    [0, ['sus'], [], 'Csus4'],
    [0, ['maj'], ['M7'], 'Cmaj7'],
    [0, ['maj'], ['m7'], 'C7'],
    [0, ['min'], ['m7'], 'Cm7'],
    [0, ['min'], ['M7'], 'Cm(maj7)'],
    [0, ['maj'], ['6'], 'C6'],
    [0, ['min'], ['6'], 'Cm6'],
    [0, ['maj'], ['9'], 'C9'],
    [0, ['min'], ['9'], 'Cm9'],
    [0, ['maj'], ['M7', '9'], 'Cmaj9'],
    [0, ['min'], ['M7', '9'], 'Cm(maj9)'],
    [0, ['sus'], ['m7'], 'C7sus4'],
    [0, ['sus'], ['m7', '9'], 'C9sus4'],
    [0, ['sus'], ['M7'], 'Cmaj7sus4'],
    // 9 implies the 7th (R-1.3) — the true 6/9 without a 7th is the secret combo
    [0, ['min'], ['6', '9'], 'Cm9(add6)'],
    [2, ['min'], ['m7'], 'Dm7'],
    [10, ['maj'], [], 'B♭'],
    [6, ['maj'], [], 'F♯'],
  ];
  for (const [root, types, exts, expected] of cases) {
    it(expected, () => {
      expect(symbolOf(root, types, exts).symbol).toBe(expected);
    });
  }
});

describe('enharmonic spelling relative to the key (R-1.9)', () => {
  it('spells C♯ in D major but D♭ in A♭ major', () => {
    expect(symbolOf(1, ['maj'], [], { key: KEY('D', 0, 'major') }).symbol).toBe('C♯');
    expect(symbolOf(1, ['maj'], [], { key: KEY('A', -1, 'major') }).symbol).toBe('D♭');
  });

  it('D♯ major triad spells F𝄪 (double sharp)', () => {
    const { spelled } = symbolOf(3, ['maj'], [], { key: KEY('B', 0, 'major') });
    expect(spelled).toEqual(['D♯', 'F𝄪', 'A♯']);
  });

  it('chord tones keep one letter per degree: E♭m = E♭ G♭ B♭', () => {
    const { spelled } = symbolOf(3, ['min'], [], { key: KEY('E', -1, 'major') });
    expect(spelled).toEqual(['E♭', 'G♭', 'B♭']);
  });
});

describe('overflow placeholders JAZZ → ??? → WTF? (R-1.9)', () => {
  it('three extensions → JAZZ', () => {
    expect(symbolOf(0, ['maj'], ['6', 'm7', '9']).symbol).toBe('JAZZ');
  });
  it('four extensions → ???', () => {
    expect(symbolOf(0, ['maj'], ['6', 'm7', 'M7', '9']).symbol).toBe('???');
  });
  it('four extensions on a secret chord → WTF?', () => {
    // Min+Sus (minor add9) consumes no extensions, so all four count.
    expect(
      symbolOf(0, ['min', 'sus'], ['6', 'm7', 'M7', '9'], { secrets: 'all' }).symbol,
    ).toBe('WTF?');
  });
  it('two extensions still render a symbol', () => {
    expect(symbolOf(0, ['maj'], ['6', 'm7']).symbol).toBe('C7(add6)');
  });
});
