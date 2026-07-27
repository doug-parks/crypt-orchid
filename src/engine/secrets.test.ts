/** R-1.5: the secret chord table resolves all seven combos. */
import { describe, expect, it } from 'vitest';
import { ChordEngine } from './chord-engine';
import type { ExtId, TypeId } from './types';

interface Case {
  types: TypeId[];
  exts: ExtId[];
  semis: number[];
  symbol: string;
}

const CASES: Record<string, Case> = {
  'Maj + Sus → sus2': { types: ['maj', 'sus'], exts: [], semis: [0, 2, 7], symbol: 'Csus2' },
  'Maj + Dim → augmented': { types: ['maj', 'dim'], exts: [], semis: [0, 4, 8], symbol: 'C+' },
  'Dim + m7 → half-diminished': {
    types: ['dim'],
    exts: ['m7'],
    semis: [0, 3, 6, 10],
    symbol: 'Cø7',
  },
  'Dim + 6 → diminished 7th': { types: ['dim'], exts: ['6'], semis: [0, 3, 6, 9], symbol: 'C°7' },
  'Min + Sus → minor add9': {
    types: ['min', 'sus'],
    exts: [],
    semis: [0, 2, 3, 7],
    symbol: 'Cm(add9)',
  },
  'Maj + 6 + 9 → 6/9': { types: ['maj'], exts: ['6', '9'], semis: [0, 4, 7, 9, 14], symbol: 'C6/9' },
  'Maj + Sus + m7 → 7sus4': {
    types: ['maj', 'sus'],
    exts: ['m7'],
    semis: [0, 5, 7, 10],
    symbol: 'C7sus4',
  },
};

function play(engine: ChordEngine, c: Case) {
  for (const t of c.types) engine.typeDown(t);
  for (const e of c.exts) engine.extDown(e);
  engine.noteDown({ pc: 0, octave: 0 });
  return engine.getCurrent()!;
}

describe('secret chords (R-1.5)', () => {
  for (const [name, c] of Object.entries(CASES)) {
    it(name, () => {
      const engine = new ChordEngine(); // secrets default: all
      const chord = play(engine, c);
      expect(chord.tones.map((t) => t.semi)).toEqual(c.semis);
      expect(chord.symbol).toBe(c.symbol);
    });
  }

  it('completing a combo with an extension mid-chord upgrades the quality', () => {
    const engine = new ChordEngine();
    engine.typeDown('dim');
    engine.noteDown({ pc: 0, octave: 0 });
    expect(engine.getCurrent()!.symbol).toBe('C°');
    engine.extDown('6'); // Dim + 6 → dim7
    expect(engine.getCurrent()!.symbol).toBe('C°7');
    expect(engine.getCurrent()!.tones.map((t) => t.semi)).toEqual([0, 3, 6, 9]);
  });

  it('setting off disables combos', () => {
    const engine = new ChordEngine();
    engine.settings.secrets = 'off';
    engine.typeDown('maj');
    engine.typeDown('sus');
    engine.noteDown({ pc: 0, octave: 0 });
    // last-pressed type wins when no secret matches
    expect(engine.getCurrent()!.tones.map((t) => t.semi)).toEqual([0, 5, 7]);
  });

  it('setting simple-only disables combos in advanced style but keeps them in simple', () => {
    const engine = new ChordEngine();
    engine.settings.secrets = 'simple';
    engine.settings.playStyle = 'advanced';
    engine.typeDown('maj');
    engine.typeDown('dim');
    engine.noteDown({ pc: 0, octave: 0 });
    expect(engine.getCurrent()!.tones.map((t) => t.semi)).toEqual([0, 3, 6]); // plain dim

    const simple = new ChordEngine();
    simple.settings.secrets = 'simple';
    simple.settings.playStyle = 'simple';
    simple.typeDown('maj');
    simple.typeDown('dim');
    simple.noteDown({ pc: 0, octave: 0 });
    expect(simple.getCurrent()!.tones.map((t) => t.semi)).toEqual([0, 4, 8]); // aug
  });

  it('larger combos win: Maj+Sus+m7 is 7sus4, not sus2 with a stray 7th', () => {
    const engine = new ChordEngine();
    engine.typeDown('maj');
    engine.typeDown('sus');
    engine.extDown('m7');
    engine.noteDown({ pc: 0, octave: 0 });
    expect(engine.getCurrent()!.qualityId).toBe('sevensus4');
  });
});
