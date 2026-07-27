/** §6.2 / §10 Key Mode acceptance: diatonic triads for all 24 keys on all 12
 * keyboard keys, scale-respecting extensions, Roman numerals. */
import { describe, expect, it } from 'vitest';
import { ChordEngine } from './chord-engine';
import { allKeys, keyName, pcOf, scalePcs } from './notes';
import type { ExtId, KeySig } from './types';

function chordIn(key: KeySig, rootPc: number, exts: ExtId[] = []) {
  const engine = new ChordEngine();
  engine.settings.keyMode = true;
  engine.settings.key = key;
  for (const e of exts) engine.extDown(e);
  engine.noteDown({ pc: rootPc, octave: 0 });
  return engine.getCurrent()!;
}

const C_MAJOR: KeySig = { tonic: { letter: 'C', alter: 0 }, mode: 'major' };
const D_MINOR: KeySig = { tonic: { letter: 'D', alter: 0 }, mode: 'minor' };

describe('R-2.3: diatonic triads in C major', () => {
  const expected: Array<[number, string, number[]]> = [
    [0, 'C', [0, 4, 7]],
    [2, 'Dm', [0, 3, 7]],
    [4, 'Em', [0, 3, 7]],
    [5, 'F', [0, 4, 7]],
    [7, 'G', [0, 4, 7]],
    [9, 'Am', [0, 3, 7]],
    [11, 'B°', [0, 3, 6]],
  ];
  for (const [pc, symbol, semis] of expected) {
    it(`${symbol}`, () => {
      const c = chordIn(C_MAJOR, pc);
      expect(c.symbol).toBe(symbol);
      expect(c.tones.map((t) => t.semi)).toEqual(semis);
    });
  }

  it('non-diatonic roots produce a leading-tone diminished triad', () => {
    for (const pc of [1, 3, 6, 8, 10]) {
      const c = chordIn(C_MAJOR, pc);
      expect(c.tones.map((t) => t.semi)).toEqual([0, 3, 6]);
    }
  });
});

describe('all 24 keys × 12 keyboard keys produce correct diatonic triads', () => {
  for (const key of allKeys()) {
    it(keyName(key), () => {
      const pcs = scalePcs(key);
      const tonicPc = pcOf(key.tonic);
      for (let pc = 0; pc < 12; pc++) {
        const c = chordIn(key, pc);
        const idx = pcs.indexOf(pc);
        expect(c.rootPc).toBe(pc);
        if (idx === -1) {
          expect(c.tones.map((t) => t.semi)).toEqual([0, 3, 6]);
          continue;
        }
        const third = (pcs[(idx + 2) % 7] - pc + 12) % 12;
        const fifth = (pcs[(idx + 4) % 7] - pc + 12) % 12;
        expect(c.tones.map((t) => t.semi)).toEqual([0, third, fifth]);
        // every triad tone stays in the scale
        for (const t of c.tones) expect(pcs).toContain((pc + t.semi) % 12);
      }
      // the tonic triad quality matches the mode
      const tonic = chordIn(key, tonicPc);
      expect(tonic.tones[1].semi).toBe(key.mode === 'major' ? 4 : 3);
    });
  }
});

describe('R-2.5: extensions respect the scale', () => {
  it('D+m7 → Dm7 and G+m7 → G7 in C major', () => {
    expect(chordIn(C_MAJOR, 2, ['m7']).symbol).toBe('Dm7');
    expect(chordIn(C_MAJOR, 2, ['m7']).tones.map((t) => t.semi)).toEqual([0, 3, 7, 10]);
    expect(chordIn(C_MAJOR, 7, ['m7']).symbol).toBe('G7');
    expect(chordIn(C_MAJOR, 7, ['m7']).tones.map((t) => t.semi)).toEqual([0, 4, 7, 10]);
  });

  it('C+m7 → Cmaj7 in C major (the diatonic seventh of C is B)', () => {
    expect(chordIn(C_MAJOR, 0, ['m7']).symbol).toBe('Cmaj7');
  });

  it('9 uses the diatonic ninth and implies the diatonic seventh', () => {
    const c = chordIn(C_MAJOR, 2, ['9']); // Dm9
    expect(c.tones.map((t) => t.semi)).toEqual([0, 3, 7, 10, 14]);
    expect(c.symbol).toBe('Dm9');
  });

  it('6 uses the diatonic sixth', () => {
    expect(chordIn(C_MAJOR, 0, ['6']).tones.map((t) => t.semi)).toEqual([0, 4, 7, 9]); // C6
    expect(chordIn(C_MAJOR, 4, ['6']).tones.map((t) => t.semi)).toEqual([0, 3, 7, 8]); // Em ♭6
  });
});

describe('R-2.4: chord type buttons override Key Mode (borrowed chords)', () => {
  it('holding Maj on D in C major yields D major, not Dm', () => {
    const engine = new ChordEngine();
    engine.settings.keyMode = true;
    engine.settings.key = C_MAJOR;
    engine.typeDown('maj');
    engine.noteDown({ pc: 2, octave: 0 });
    const c = engine.getCurrent()!;
    expect(c.tones.map((t) => t.semi)).toEqual([0, 4, 7]);
    expect(c.symbol).toBe('D');
    expect(c.roman).toBe('II');
  });
});

describe('R-2.7: Roman numerals', () => {
  it('C major degrees', () => {
    const expected: Array<[number, string]> = [
      [0, 'I'],
      [2, 'ii'],
      [4, 'iii'],
      [5, 'IV'],
      [7, 'V'],
      [9, 'vi'],
      [11, 'vii°'],
    ];
    for (const [pc, roman] of expected) {
      expect(chordIn(C_MAJOR, pc).roman).toBe(roman);
    }
  });

  it('D minor degrees', () => {
    const expected: Array<[number, string]> = [
      [2, 'i'],
      [4, 'ii°'],
      [5, 'III'],
      [7, 'iv'],
      [9, 'v'],
      [10, 'VI'],
      [0, 'VII'],
    ];
    for (const [pc, roman] of expected) {
      expect(chordIn(D_MINOR, pc).roman).toBe(roman);
    }
  });

  it('sevenths carry into the numeral: V7 in C major', () => {
    expect(chordIn(C_MAJOR, 7, ['m7']).roman).toBe('V7');
    expect(chordIn(C_MAJOR, 2, ['m7']).roman).toBe('ii7');
  });

  it('chromatic roots get accidental prefixes', () => {
    expect(chordIn(C_MAJOR, 1).roman).toBe('♯i°');
  });

  it('no numerals when Key Mode is off', () => {
    const engine = new ChordEngine();
    engine.typeDown('maj');
    engine.noteDown({ pc: 0, octave: 0 });
    expect(engine.getCurrent()!.roman).toBeNull();
  });
});

describe('key mode + play styles', () => {
  it('a key press alone yields the triad in Advanced style', () => {
    const engine = new ChordEngine();
    engine.settings.playStyle = 'advanced';
    engine.settings.keyMode = true;
    engine.settings.key = D_MINOR;
    engine.noteDown({ pc: 2, octave: 0 });
    expect(engine.getCurrent()!.symbol).toBe('Dm');
  });

  it('walking up the scale produces a coherent progression (G3)', () => {
    const engine = new ChordEngine();
    engine.settings.keyMode = true;
    engine.settings.key = D_MINOR;
    const symbols: string[] = [];
    for (const pc of [2, 5, 7, 9, 10]) {
      engine.noteDown({ pc, octave: 0 });
      symbols.push(engine.getCurrent()!.symbol);
      engine.noteUp({ pc, octave: 0 });
    }
    expect(symbols).toEqual(['Dm', 'F', 'Gm', 'Am', 'B♭']);
  });
});
