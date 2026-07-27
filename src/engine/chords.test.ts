/** G1 / R-1.2 / R-1.3 / §10: every chord type × extension × root produces the
 * theory-correct note set. */
import { describe, expect, it } from 'vitest';
import { ChordEngine } from './chord-engine';
import type { EngineChord, ExtId, TypeId } from './types';

const TYPES: TypeId[] = ['dim', 'min', 'maj', 'sus'];
const EXTS: ExtId[] = ['6', 'm7', 'M7', '9'];

const TYPE_SEMIS: Record<TypeId, number[]> = {
  dim: [0, 3, 6],
  min: [0, 3, 7],
  maj: [0, 4, 7],
  sus: [0, 5, 7],
};

const EXT_SEMI: Record<ExtId, number> = { '6': 9, m7: 10, M7: 11, '9': 14 };

function subsets<T>(items: T[]): T[][] {
  return items.reduce<T[][]>((acc, item) => acc.concat(acc.map((s) => [...s, item])), [[]]);
}

function makeEngine(): ChordEngine {
  const engine = new ChordEngine();
  engine.settings.secrets = 'off'; // isolate the base chord math
  return engine;
}

function playChord(engine: ChordEngine, root: number, type: TypeId, exts: ExtId[]): EngineChord {
  engine.typeDown(type);
  for (const e of exts) engine.extDown(e);
  engine.noteDown({ pc: root, octave: 0 });
  const chord = engine.getCurrent();
  engine.noteUp({ pc: root, octave: 0 });
  for (const e of exts) engine.extUp(e);
  engine.typeUp(type);
  if (!chord) throw new Error('no chord');
  return chord;
}

function expectedSemis(type: TypeId, exts: ExtId[]): number[] {
  const semis = new Set(TYPE_SEMIS[type]);
  for (const e of exts) semis.add(EXT_SEMI[e]);
  // R-1.3: 9 implies the 7th unless the chord already has one
  if (exts.includes('9') && !exts.includes('m7') && !exts.includes('M7')) semis.add(10);
  return [...semis].sort((a, b) => a - b);
}

describe('chord engine: type × extension × root (768 combinations)', () => {
  for (const type of TYPES) {
    for (const exts of subsets(EXTS)) {
      const label = `${type}${exts.length ? '+' + exts.join('+') : ''}`;
      it(label, () => {
        for (let root = 0; root < 12; root++) {
          const engine = makeEngine();
          const chord = playChord(engine, root, type, exts);
          expect(chord.tones.map((t) => t.semi)).toEqual(expectedSemis(type, exts));
          expect(chord.rootPc).toBe(root);
          const pcs = chord.tones.map((t) => (root + t.semi) % 12);
          expect(new Set(pcs).size).toBe(chord.tones.length);
        }
      });
    }
  }
});

describe('extension rules', () => {
  it('extension alone is a no-op (R-1.4)', () => {
    const engine = makeEngine();
    const events: string[] = [];
    engine.onEvent = (ev) => events.push(ev.kind);
    engine.extDown('m7');
    expect(events).toEqual([]);
    expect(engine.getCurrent()).toBeNull();
  });

  it('extension on a bare single note is a no-op (R-1.4)', () => {
    const engine = makeEngine();
    engine.noteDown({ pc: 0, octave: 0 });
    const before = engine.getCurrent()!.tones.length;
    engine.extDown('m7');
    expect(engine.getCurrent()!.tones.length).toBe(before);
    expect(engine.getCurrent()!.qualityId).toBe('note');
  });

  it('9 does not add a second 7th when M7 is held', () => {
    const engine = makeEngine();
    const chord = playChord(engine, 0, 'maj', ['M7', '9']);
    expect(chord.tones.map((t) => t.semi)).toEqual([0, 4, 7, 11, 14]);
  });

  it('extensions pressed while a chord sounds are added and persist after ext release', () => {
    const engine = makeEngine();
    engine.typeDown('maj');
    engine.noteDown({ pc: 0, octave: 0 });
    engine.extDown('m7');
    engine.extUp('m7'); // applied extensions persist for the chord's life
    expect(engine.getCurrent()!.tones.map((t) => t.semi)).toEqual([0, 4, 7, 10]);
  });

  it('extAddition add emits an add event; retrigger emits trigger (R-1.7)', () => {
    for (const [mode, expected] of [
      ['add', 'add'],
      ['retrigger', 'trigger'],
    ] as const) {
      const engine = makeEngine();
      engine.settings.extAddition = mode;
      engine.typeDown('maj');
      engine.noteDown({ pc: 0, octave: 0 });
      const events: string[] = [];
      engine.onEvent = (ev) => events.push(ev.kind);
      engine.extDown('6');
      expect(events).toEqual([expected]);
    }
  });
});
