/** R-1.6: Simple / Advanced / Free play-style semantics. */
import { describe, expect, it } from 'vitest';
import { ChordEngine } from './chord-engine';
import type { PlayStyle } from './types';

const C = { pc: 0, octave: 0 };
const D = { pc: 2, octave: 0 };

function engineFor(style: PlayStyle): ChordEngine {
  const engine = new ChordEngine();
  engine.settings.playStyle = style;
  engine.settings.secrets = 'off';
  return engine;
}

describe('simple', () => {
  it('type held before key sounds the chord', () => {
    const e = engineFor('simple');
    e.typeDown('maj');
    e.noteDown(C);
    expect(e.getCurrent()!.symbol).toBe('C');
  });

  it('chord sustains while key held even after the type is released', () => {
    const e = engineFor('simple');
    e.typeDown('maj');
    e.noteDown(C);
    e.typeUp('maj');
    expect(e.getCurrent()!.symbol).toBe('C');
  });

  it('type cannot change without releasing the key first', () => {
    const e = engineFor('simple');
    e.typeDown('maj');
    e.noteDown(C);
    e.typeDown('min');
    expect(e.getCurrent()!.symbol).toBe('C'); // unchanged
    e.noteUp(C);
    e.noteDown(C);
    expect(e.getCurrent()!.symbol).toBe('Cm'); // after re-press
  });

  it('root can change while the type is held (walking the keyboard)', () => {
    const e = engineFor('simple');
    e.typeDown('maj');
    e.noteDown(C);
    e.noteDown(D);
    expect(e.getCurrent()!.symbol).toBe('D');
  });

  it('key release ends the chord', () => {
    const e = engineFor('simple');
    e.typeDown('maj');
    e.noteDown(C);
    e.noteUp(C);
    expect(e.getCurrent()).toBeNull();
  });
});

describe('advanced (default)', () => {
  it('is the default play style', () => {
    expect(new ChordEngine().settings.playStyle).toBe('advanced');
  });

  it('key alone sounds a single note', () => {
    const e = engineFor('advanced');
    e.noteDown(C);
    expect(e.getCurrent()!.qualityId).toBe('note');
    expect(e.getCurrent()!.tones.length).toBe(1);
  });

  it('pressing a type while the key is held converts it into a chord', () => {
    const e = engineFor('advanced');
    e.noteDown(C);
    e.typeDown('min');
    expect(e.getCurrent()!.symbol).toBe('Cm');
  });

  it('pressing a type with no key held does nothing until a key arrives', () => {
    const e = engineFor('advanced');
    const events: string[] = [];
    e.onEvent = (ev) => events.push(ev.kind);
    e.typeDown('maj');
    expect(events).toEqual([]);
    e.noteDown(C);
    expect(e.getCurrent()!.symbol).toBe('C');
  });

  it('chord ends when the key is released, even if the type is still held', () => {
    const e = engineFor('advanced');
    e.typeDown('maj');
    e.noteDown(C);
    e.noteUp(C);
    expect(e.getCurrent()).toBeNull();
  });

  it('type press after key release does not re-trigger', () => {
    const e = engineFor('advanced');
    e.noteDown(C);
    e.noteUp(C);
    e.typeDown('maj');
    expect(e.getCurrent()).toBeNull();
  });
});

describe('free', () => {
  it('chord keeps ringing after key release while a type is held', () => {
    const e = engineFor('free');
    e.typeDown('maj');
    e.noteDown(C);
    e.noteUp(C);
    expect(e.getCurrent()!.symbol).toBe('C');
  });

  it('type can be switched after releasing the key', () => {
    const e = engineFor('free');
    e.typeDown('maj');
    e.noteDown(C);
    e.noteUp(C);
    e.typeDown('min');
    expect(e.getCurrent()!.symbol).toBe('Cm');
  });

  it('chord can be re-triggered after releasing the type button', () => {
    const e = engineFor('free');
    e.typeDown('maj');
    e.noteDown(C);
    e.typeUp('maj');
    expect(e.getCurrent()!.symbol).toBe('C'); // still ringing (key held)
    e.typeDown('min');
    expect(e.getCurrent()!.symbol).toBe('Cm'); // switched
  });

  it('releasing everything silences, in either order', () => {
    for (const order of [
      ['keyUp', 'typeUp'],
      ['typeUp', 'keyUp'],
    ] as const) {
      const e = engineFor('free');
      e.typeDown('maj');
      e.noteDown(C);
      for (const step of order) {
        if (step === 'keyUp') e.noteUp(C);
        else e.typeUp('maj');
      }
      expect(e.getCurrent()).toBeNull();
    }
  });

  it('single note (no type) ends on key release', () => {
    const e = engineFor('free');
    e.noteDown(C);
    e.noteUp(C);
    expect(e.getCurrent()).toBeNull();
  });
});

describe('mono root behavior (R-1.1)', () => {
  it('a new root replaces the current chord', () => {
    const e = engineFor('advanced');
    e.typeDown('maj');
    e.noteDown(C);
    e.noteDown(D);
    expect(e.getCurrent()!.symbol).toBe('D');
  });

  it('releasing the current root falls back to the most recent held key', () => {
    const e = engineFor('advanced');
    e.typeDown('maj');
    e.noteDown(C);
    e.noteDown(D);
    e.noteUp(D);
    expect(e.getCurrent()!.symbol).toBe('C');
    e.noteUp(C);
    expect(e.getCurrent()).toBeNull();
  });
});
