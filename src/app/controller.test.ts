/** QA gap coverage: AppController behaviors that had no tests —
 * latch mode (R-1.8), Quick Key Select (R-2.6), key-repeat suppression
 * (R-5.2), preset change while notes sound (T-6), Key Mode toggled
 * mid-chord, and settings restore through the controller.
 *
 * The real SynthEngine needs an AudioContext, so the module is mocked with a
 * fake that tracks active voices; everything below it (engine, voicing,
 * coordinator, registry, persistence) is the real production code. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pcOf } from '../engine/notes';

vi.mock('../audio/synth-engine', () => {
  class FakeSynthEngine {
    active = new Map<number, number>(); // voiceId → midi
    private nextId = 1;
    private preset = 0;
    private masterVolume = 0.8;
    private reverbOffset = 0;
    private toneOffset = 0;
    onStateChange?: () => void;
    get running(): boolean {
      return true;
    }
    get presetIndex(): number {
      return this.preset;
    }
    get presetName(): string {
      return `PRESET ${this.preset}`;
    }
    resume(): void {}
    noteOn(midi: number): number {
      const id = this.nextId++;
      this.active.set(id, midi);
      return id;
    }
    noteOff(id: number): void {
      this.active.delete(id);
    }
    releaseAll(): void {
      this.active.clear();
    }
    killAll(): void {
      this.active.clear();
    }
    /** Deliberately does NOT release voices — the test must prove the
     * controller/coordinator path does the releasing (T-6). */
    setPreset(i: number): void {
      this.preset = ((i % 12) + 12) % 12;
    }
    setMasterVolume(v: number): void {
      this.masterVolume = v;
    }
    getMasterVolume(): number {
      return this.masterVolume;
    }
    setReverbOffset(v: number): void {
      this.reverbOffset = v;
    }
    getReverbOffset(): number {
      return this.reverbOffset;
    }
    setToneOffset(v: number): void {
      this.toneOffset = v;
    }
    getToneOffset(): number {
      return this.toneOffset;
    }
  }
  return { SynthEngine: FakeSynthEngine, midiToFreq: (m: number) => 440 * 2 ** ((m - 69) / 12) };
});

import { AppController } from './controller';

interface FakeSynthView {
  active: Map<number, number>;
}

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

type KeyHandlers = {
  onKeyDown: (e: KeyboardEvent) => void;
  onKeyUp: (e: KeyboardEvent) => void;
};

const keyEvent = (code: string, repeat = false): KeyboardEvent =>
  ({
    code,
    repeat,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    preventDefault: () => {},
  }) as unknown as KeyboardEvent;

function makeController(): { ctl: AppController; synth: FakeSynthView; keys: KeyHandlers } {
  const ctl = new AppController();
  return {
    ctl,
    synth: ctl.synth as unknown as FakeSynthView,
    keys: ctl as unknown as KeyHandlers,
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', fakeStorage());
  vi.stubGlobal('document', {
    activeElement: null,
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('key-repeat suppression (R-5.2)', () => {
  it('a held key produces one note-on, not a machine-gun retrigger', () => {
    const { synth, keys } = makeController();
    keys.onKeyDown(keyEvent('KeyA'));
    expect(synth.active.size).toBe(1);
    const [id] = synth.active.keys();
    for (let i = 0; i < 10; i++) keys.onKeyDown(keyEvent('KeyA', true)); // OS auto-repeat
    expect(synth.active.size).toBe(1);
    expect(synth.active.has(id)).toBe(true); // same voice — never retriggered
    keys.onKeyUp(keyEvent('KeyA'));
    expect(synth.active.size).toBe(0);
  });

  it('second line of defense: duplicate keydown without repeat flag is also ignored', () => {
    const { synth, keys } = makeController();
    keys.onKeyDown(keyEvent('Digit3'));
    keys.onKeyDown(keyEvent('KeyA'));
    expect(synth.active.size).toBe(3);
    const before = new Set(synth.active.keys());
    keys.onKeyDown(keyEvent('KeyA')); // e.g. a browser dropping the repeat flag
    expect(new Set(synth.active.keys())).toEqual(before);
    keys.onKeyUp(keyEvent('KeyA'));
    keys.onKeyUp(keyEvent('Digit3'));
    expect(synth.active.size).toBe(0);
  });

  it('keyup for a code that was never (accepted as) down is ignored', () => {
    const { synth, keys } = makeController();
    keys.onKeyUp(keyEvent('KeyA'));
    expect(synth.active.size).toBe(0);
  });

  it('modifier combos (⌘/Ctrl shortcuts) never reach the instrument', () => {
    const { synth, keys } = makeController();
    keys.onKeyDown({ ...keyEvent('KeyA'), metaKey: true } as unknown as KeyboardEvent);
    expect(synth.active.size).toBe(0);
  });
});

describe('latch mode (R-1.8)', () => {
  it('is on by default for pointer input and toggles type buttons', () => {
    const { ctl, synth } = makeController();
    expect(ctl.getSnapshot().latch).toBe(true);
    ctl.pointerType('maj', 'down'); // latch on
    ctl.pointerType('maj', 'up'); // pointer released — button stays latched
    expect(ctl.getSnapshot().latchedTypes).toEqual(['maj']);
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(3); // chord, though no button is held
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
    ctl.pointerType('maj', 'down'); // second click unlatches
    expect(ctl.getSnapshot().latchedTypes).toEqual([]);
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(1); // back to a single note
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
  });

  it('extensions latch the same way', () => {
    const { ctl, synth } = makeController();
    ctl.pointerType('maj', 'down');
    ctl.pointerExt('m7', 'down');
    expect(ctl.getSnapshot().latchedExts).toEqual(['m7']);
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(4); // C7
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
  });

  it('turning latch off releases everything it was holding', () => {
    const { ctl, synth } = makeController();
    ctl.pointerType('maj', 'down');
    ctl.pointerExt('m7', 'down');
    ctl.setLatch(false);
    expect(ctl.getSnapshot().latchedTypes).toEqual([]);
    expect(ctl.getSnapshot().latchedExts).toEqual([]);
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(1); // buttons really were released
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
  });

  it('momentary mode (latch off) holds only while the pointer is down', () => {
    const { ctl, synth } = makeController();
    ctl.setLatch(false);
    ctl.pointerType('maj', 'down');
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(3);
    ctl.pointerType('maj', 'up');
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
    expect(ctl.getSnapshot().heldTypes).toEqual([]);
  });

  it('latched pointer button + physical keyboard type mixed — no stuck notes, latch survives', () => {
    const { ctl, synth, keys } = makeController();
    ctl.pointerType('maj', 'down'); // latched via pointer
    keys.onKeyDown(keyEvent('Digit2')); // Min held on the keyboard
    keys.onKeyDown(keyEvent('KeyA'));
    expect(synth.active.size).toBe(3); // last-held type wins: C minor
    expect(ctl.getSnapshot().chord?.symbol).toBe('Cm');
    keys.onKeyUp(keyEvent('Digit2'));
    keys.onKeyUp(keyEvent('KeyA'));
    expect(synth.active.size).toBe(0);
    // The pointer latch is still active for the next press.
    expect(ctl.getSnapshot().latchedTypes).toEqual(['maj']);
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(ctl.getSnapshot().chord?.symbol).toBe('C');
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
  });
});

describe('Quick Key Select (R-2.6)', () => {
  it('arm → Min + C sets C minor, enables Key Mode, and makes no sound', () => {
    const { ctl, synth } = makeController();
    ctl.armQuickKeySelect();
    expect(ctl.getSnapshot().quickKeySelect).toBe(true);
    ctl.typeDown('min');
    ctl.noteDown({ pc: 0, octave: 0 }); // C
    const snap = ctl.getSnapshot();
    expect(snap.quickKeySelect).toBe(false);
    expect(snap.keyMode).toBe(true);
    expect(ctl.engine.settings.key.mode).toBe('minor');
    expect(pcOf(ctl.engine.settings.key.tonic)).toBe(0);
    expect(synth.active.size).toBe(0); // the selecting key press is not played
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
  });

  it('arm → Maj + F♯ sets F♯ major', () => {
    const { ctl } = makeController();
    ctl.armQuickKeySelect();
    ctl.typeDown('maj');
    ctl.noteDown({ pc: 6, octave: 0 });
    expect(ctl.engine.settings.key.mode).toBe('major');
    expect(pcOf(ctl.engine.settings.key.tonic)).toBe(6);
  });

  it('panic cancels an armed quick select', () => {
    const { ctl, synth } = makeController();
    ctl.armQuickKeySelect();
    ctl.panic();
    expect(ctl.getSnapshot().quickKeySelect).toBe(false);
    ctl.noteDown({ pc: 4, octave: 0 }); // plays normally, does not select a key
    expect(synth.active.size).toBe(1);
    expect(ctl.getSnapshot().keyMode).toBe(false);
    ctl.noteUp({ pc: 4, octave: 0 });
  });

  it('the selected key persists across a reload', () => {
    const { ctl } = makeController();
    ctl.armQuickKeySelect();
    ctl.typeDown('min');
    ctl.noteDown({ pc: 2, octave: 0 }); // D minor
    const reloaded = new AppController();
    expect(reloaded.getSnapshot().keyMode).toBe(true);
    expect(reloaded.engine.settings.key.mode).toBe('minor');
    expect(pcOf(reloaded.engine.settings.key.tonic)).toBe(2);
  });
});

describe('preset change while notes sound (T-6)', () => {
  it('releases every sounding voice through the registry — nothing rides through', () => {
    const { ctl, synth, keys } = makeController();
    keys.onKeyDown(keyEvent('Digit3'));
    keys.onKeyDown(keyEvent('KeyA'));
    expect(synth.active.size).toBe(3);
    ctl.setPreset(5); // fake synth does NOT self-clear — the registry must
    expect(synth.active.size).toBe(0);
    expect(ctl.registry.size).toBe(0);
    keys.onKeyUp(keyEvent('KeyA'));
    keys.onKeyUp(keyEvent('Digit3'));
    expect(synth.active.size).toBe(0);
  });

  it('preset change with the sustain pedal down also clears pedal-held notes', () => {
    const { ctl, synth, keys } = makeController();
    keys.onKeyDown(keyEvent('Digit3'));
    keys.onKeyDown(keyEvent('KeyA'));
    keys.onKeyDown(keyEvent('Space'));
    keys.onKeyUp(keyEvent('KeyA')); // rings on the pedal
    expect(synth.active.size).toBe(3);
    keys.onKeyDown(keyEvent('Equal')); // preset next
    expect(synth.active.size).toBe(0);
    keys.onKeyUp(keyEvent('Space'));
    keys.onKeyUp(keyEvent('Digit3'));
    expect(synth.active.size).toBe(0);
    expect(ctl.registry.size).toBe(0);
  });
});

describe('Key Mode toggled mid-chord', () => {
  it('does not interrupt the sounding chord, and the next press is diatonic', () => {
    const { ctl, synth, keys } = makeController();
    keys.onKeyDown(keyEvent('KeyA')); // single note, advanced style
    const before = new Set(synth.active.keys());
    keys.onKeyDown(keyEvent('Backslash')); // Key Mode on, mid-note
    expect(new Set(synth.active.keys())).toEqual(before); // untouched
    keys.onKeyUp(keyEvent('KeyA'));
    expect(synth.active.size).toBe(0);
    keys.onKeyUp(keyEvent('Backslash'));
    keys.onKeyDown(keyEvent('KeyS')); // D in C major → D minor triad
    expect(synth.active.size).toBe(3);
    expect(ctl.getSnapshot().chord?.symbol).toBe('Dm');
    keys.onKeyUp(keyEvent('KeyS'));
    expect(synth.active.size).toBe(0);
  });
});

describe('sustain via Space (R-5.1) and panic from any state', () => {
  it('Space is pedal-shaped: down sustains, up releases', () => {
    const { ctl, synth, keys } = makeController();
    keys.onKeyDown(keyEvent('Digit3'));
    keys.onKeyDown(keyEvent('KeyA'));
    keys.onKeyDown(keyEvent('Space'));
    expect(ctl.getSnapshot().sustain).toBe(true);
    keys.onKeyUp(keyEvent('KeyA'));
    keys.onKeyUp(keyEvent('Digit3'));
    expect(synth.active.size).toBe(3); // ringing on the pedal
    keys.onKeyUp(keyEvent('Space'));
    expect(synth.active.size).toBe(0);
    expect(ctl.getSnapshot().sustain).toBe(false);
  });

  it('Esc silences everything from a pedal + latch + held-key pile-up', () => {
    const { ctl, synth, keys } = makeController();
    ctl.pointerType('maj', 'down'); // latched
    ctl.pointerExt('9', 'down'); // latched
    keys.onKeyDown(keyEvent('KeyA'));
    keys.onKeyDown(keyEvent('Space'));
    expect(synth.active.size).toBeGreaterThan(0);
    keys.onKeyDown(keyEvent('Escape'));
    expect(synth.active.size).toBe(0);
    expect(ctl.registry.size).toBe(0);
    // Releasing the leftovers afterwards must not throw or resurrect notes.
    keys.onKeyUp(keyEvent('KeyA'));
    keys.onKeyUp(keyEvent('Space'));
    expect(synth.active.size).toBe(0);
  });
});

describe('settings restore through the controller (§6.7)', () => {
  it('changed settings round-trip into a fresh controller', () => {
    const { ctl } = makeController();
    ctl.setPlayStyle('free');
    ctl.setSecrets('off');
    ctl.setExtAddition('retrigger');
    ctl.setVelocitySense(false);
    ctl.setPreset(3);
    ctl.setKeyIndex(17);
    ctl.toggleKeyMode();
    ctl.setMasterVolume(0.4);

    const snap = new AppController().getSnapshot();
    expect(snap.playStyle).toBe('free');
    expect(snap.secrets).toBe('off');
    expect(snap.extAddition).toBe('retrigger');
    expect(snap.velocitySense).toBe(false);
    expect(snap.presetIndex).toBe(3);
    expect(snap.keyIndex).toBe(17);
    expect(snap.keyMode).toBe(true);
    expect(snap.masterVolume).toBe(0.4);
  });

  it('an out-of-range persisted keyIndex is normalized, not crashed on', () => {
    localStorage.setItem('crypt-orchid:settings:v1', JSON.stringify({ keyIndex: 999 }));
    const { ctl } = makeController();
    const idx = ctl.getSnapshot().keyIndex;
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBeLessThan(24);
    expect(idx).toBe(999 % 24);
  });

  it('a corrupt store yields a fully functional controller with defaults', () => {
    localStorage.setItem('crypt-orchid:settings:v1', '###corrupt###');
    const { ctl, synth } = makeController();
    expect(ctl.getSnapshot().playStyle).toBe('advanced');
    ctl.typeDown('maj');
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(3);
    ctl.panic();
    expect(synth.active.size).toBe(0);
  });

  it('resetToDefaults restores documented defaults and silences', () => {
    const { ctl, synth } = makeController();
    ctl.setPlayStyle('free');
    ctl.pointerType('maj', 'down');
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBeGreaterThan(0);
    ctl.resetToDefaults();
    expect(synth.active.size).toBe(0);
    const snap = ctl.getSnapshot();
    expect(snap.playStyle).toBe('advanced');
    expect(snap.latchedTypes).toEqual([]);
    expect(snap.presetIndex).toBe(0);
  });
});
