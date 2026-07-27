/** Fix-pass regression coverage (frontend review + QA review):
 * B1 window blur / panic-as-true-reset, B2 MIDI note-off identity,
 * B4/S5 latch ↔ engine single source of truth, S2 corrupt-store recovery
 * through the full controller, S6 Space on a focused button.
 *
 * Same rig as controller.test.ts: the SynthEngine module is mocked with a
 * voice-tracking fake; everything below it is real production code. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../audio/synth-engine', () => {
  class FakeSynthEngine {
    active = new Map<number, number>(); // voiceId → midi
    private nextId = 1;
    private preset = 0;
    private masterVolume = 0.8;
    private reverbOffset = 0;
    private toneOffset = 0;
    onStateChange?: () => void;
    onVoiceStolen?: (voiceId: number) => void;
    /** Controllable so tests can simulate an iOS interruption (S4). */
    runningState = true;
    get running(): boolean {
      return this.runningState;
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
  runningState: boolean;
  onStateChange?: () => void;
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

/** Minimal Window double that records listeners and can dispatch to them, so
 * the tests exercise the real attach() registrations, not private handlers. */
function fakeWindow() {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  return {
    addEventListener(type: string, fn: (e: unknown) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (e: unknown) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string, e: unknown = {}) {
      for (const fn of listeners.get(type) ?? []) fn(e);
    },
  };
}

const keyEvent = (code: string, repeat = false): KeyboardEvent =>
  ({
    code,
    repeat,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    preventDefault: () => {},
  }) as unknown as KeyboardEvent;

function makeRig() {
  const ctl = new AppController();
  const win = fakeWindow();
  ctl.attach(win as unknown as Window);
  return { ctl, win, synth: ctl.synth as unknown as FakeSynthView };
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

describe('B1: window blur mid-hold', () => {
  it('blur silences everything and the held key is playable again', () => {
    const { win, synth } = makeRig();
    win.dispatch('keydown', keyEvent('KeyA'));
    expect(synth.active.size).toBe(1);

    win.dispatch('blur'); // hold A, ⌘Tab away — keyup never arrives
    expect(synth.active.size).toBe(0);

    // The keyup that never came must not be needed: the key plays again.
    win.dispatch('keydown', keyEvent('KeyA'));
    expect(synth.active.size).toBe(1);
    win.dispatch('keyup', keyEvent('KeyA'));
    expect(synth.active.size).toBe(0);
  });

  it('blur with a chord + pedal held leaves no stuck sustain or phantom fallback', () => {
    const { ctl, win, synth } = makeRig();
    win.dispatch('keydown', keyEvent('Digit3'));
    win.dispatch('keydown', keyEvent('KeyA'));
    win.dispatch('keydown', keyEvent('Space'));
    expect(synth.active.size).toBe(3);

    win.dispatch('blur');
    expect(synth.active.size).toBe(0);
    expect(ctl.registry.size).toBe(0);
    expect(ctl.getSnapshot().sustain).toBe(false);
    expect(ctl.engine.getHeldKeys()).toEqual([]); // no phantom fallback root

    // A fresh note plays and releases cleanly — no stale engine state.
    win.dispatch('keydown', keyEvent('KeyS'));
    expect(synth.active.size).toBe(1);
    win.dispatch('keyup', keyEvent('KeyS'));
    expect(synth.active.size).toBe(0);
  });

  it('panic (Esc) clears heldCodes — the key is not dead for the session', () => {
    const { win, synth } = makeRig();
    win.dispatch('keydown', keyEvent('KeyA'));
    win.dispatch('keydown', keyEvent('Escape'));
    expect(synth.active.size).toBe(0);
    // Without heldCodes clearing this second press would be swallowed.
    win.dispatch('keydown', keyEvent('KeyA'));
    expect(synth.active.size).toBe(1);
    win.dispatch('keyup', keyEvent('KeyA'));
    expect(synth.active.size).toBe(0);
  });
});

describe('B2: MIDI note-off carries note-on identity', () => {
  it('octave shifted between note-on and note-off — the note still releases', () => {
    const { ctl, synth } = makeRig();
    ctl.midi.onNote?.('on', 60, 100); // middle C at octave 4
    expect(synth.active.size).toBe(1);

    ctl.shiftOctave(1); // the identity of the held note must not move
    ctl.midi.onNote?.('off', 60, 0);

    expect(synth.active.size).toBe(0);
    expect(ctl.registry.size).toBe(0);
    expect(ctl.engine.getHeldKeys()).toEqual([]); // no phantom heldKeys entry
  });

  it('MIDI chord with an octave shift mid-hold releases every note', () => {
    const { ctl, synth } = makeRig();
    ctl.midi.onNote?.('on', 60, 100);
    ctl.midi.onNote?.('on', 64, 100);
    ctl.shiftOctave(-1);
    ctl.midi.onNote?.('on', 67, 100);
    ctl.midi.onNote?.('off', 60, 0);
    ctl.midi.onNote?.('off', 64, 0);
    ctl.midi.onNote?.('off', 67, 0);
    expect(synth.active.size).toBe(0);
    expect(ctl.engine.getHeldKeys()).toEqual([]);
  });

  it('note-off without a matching note-on is ignored', () => {
    const { ctl, synth } = makeRig();
    ctl.midi.onNote?.('off', 60, 0);
    expect(synth.active.size).toBe(0);
    // Panic clears the identity map: the off after Esc is swallowed cleanly.
    ctl.midi.onNote?.('on', 62, 100);
    ctl.panic();
    ctl.midi.onNote?.('off', 62, 0);
    expect(synth.active.size).toBe(0);
  });
});

describe('B4: resetToDefaults releases latched buttons through the engine', () => {
  it('latch Maj → reset → engine holds nothing; the next press is a single note', () => {
    const { ctl, synth } = makeRig();
    ctl.pointerType('maj', 'down'); // latched
    ctl.pointerType('maj', 'up');
    expect(ctl.getSnapshot().heldTypes).toEqual(['maj']);

    ctl.resetToDefaults();
    expect(ctl.getSnapshot().heldTypes).toEqual([]); // engine really released
    expect(ctl.getSnapshot().latchedTypes).toEqual([]);
    expect(ctl.getSnapshot().latchedExts).toEqual([]);

    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(1); // single note, not a phantom chord
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
  });

  it('latched extension is released too, and the pads unlight', () => {
    const { ctl } = makeRig();
    ctl.pointerType('maj', 'down');
    ctl.pointerExt('m7', 'down');
    ctl.resetToDefaults();
    const snap = ctl.getSnapshot();
    expect(snap.heldTypes).toEqual([]);
    expect(snap.heldExts).toEqual([]);
    expect(snap.latchedTypes).toEqual([]);
    expect(snap.latchedExts).toEqual([]);
  });
});

describe('S6: Space yields to a focused button', () => {
  it('sustain does not engage while a button has focus', () => {
    const { ctl, win } = makeRig();
    (document as unknown as { activeElement: unknown }).activeElement = {
      tagName: 'BUTTON',
    };
    const e = keyEvent('Space');
    let prevented = false;
    (e as unknown as { preventDefault: () => void }).preventDefault = () => {
      prevented = true;
    };
    win.dispatch('keydown', e);
    expect(ctl.getSnapshot().sustain).toBe(false);
    expect(prevented).toBe(false); // the button gets its activation

    // With focus back on the body, Space is the pedal again.
    (document as unknown as { activeElement: unknown }).activeElement = null;
    win.dispatch('keydown', keyEvent('Space'));
    expect(ctl.getSnapshot().sustain).toBe(true);
    win.dispatch('keyup', keyEvent('Space'));
    expect(ctl.getSnapshot().sustain).toBe(false);
  });

  it('note keys still play while a button has focus', () => {
    const { win, synth } = makeRig();
    (document as unknown as { activeElement: unknown }).activeElement = {
      tagName: 'BUTTON',
    };
    win.dispatch('keydown', keyEvent('KeyA'));
    expect(synth.active.size).toBe(1);
    win.dispatch('keyup', keyEvent('KeyA'));
    expect(synth.active.size).toBe(0);
  });
});

describe('S4: AudioContext statechange reconciles the model', () => {
  it('context dropping out of running (Siri/call) silences model and registry', () => {
    const { ctl, win, synth } = makeRig();
    win.dispatch('keydown', keyEvent('Digit3'));
    win.dispatch('keydown', keyEvent('KeyA'));
    expect(synth.active.size).toBe(3);

    synth.runningState = false; // iOS interruption mid-chord
    synth.onStateChange?.(); // the ctx statechange the engine forwards

    expect(synth.active.size).toBe(0);
    expect(ctl.registry.size).toBe(0);

    // Keys are still physically held: their keyups must still be processed
    // (heldCodes is intentionally NOT cleared by the reconcile).
    synth.runningState = true;
    win.dispatch('keyup', keyEvent('KeyA'));
    win.dispatch('keyup', keyEvent('Digit3'));
    expect(synth.active.size).toBe(0);
    expect(ctl.registry.size).toBe(0);
  });

  it('statechange to running (normal wake) does not silence anything', () => {
    const { win, synth } = makeRig();
    win.dispatch('keydown', keyEvent('KeyA'));
    expect(synth.active.size).toBe(1);
    synth.onStateChange?.(); // running → still running
    expect(synth.active.size).toBe(1);
    win.dispatch('keyup', keyEvent('KeyA'));
  });
});

describe('S2: corrupt store cannot brick the app', () => {
  it('keyIndex:"x" — the blank-page repro — still builds a working snapshot', () => {
    localStorage.setItem('crypt-orchid:settings:v1', JSON.stringify({ keyIndex: 'x' }));
    const { ctl, synth } = makeRig();
    const snap = ctl.getSnapshot(); // used to throw via KEYS[NaN] → keyName(undefined)
    expect(snap.keyIndex).toBe(0);
    expect(typeof snap.keyLabel).toBe('string');
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(1);
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
  });

  it('string JSON store yields a controller on exact defaults', () => {
    localStorage.setItem('crypt-orchid:settings:v1', '"free"');
    const { ctl } = makeRig();
    const snap = ctl.getSnapshot();
    expect(snap.playStyle).toBe('advanced');
    expect(snap.presetIndex).toBe(0);
    expect(snap.keyIndex).toBe(0);
  });
});

describe('S5: latch state stays in step with the engine', () => {
  it('the type press that completes Quick Key Select is not recorded as latched', () => {
    const { ctl, synth } = makeRig();
    ctl.armQuickKeySelect();
    ctl.pointerType('min', 'down'); // picks the mode — consumed, never latched
    ctl.pointerType('min', 'up');
    ctl.noteDown({ pc: 0, octave: 0 }); // completes selection: C minor
    expect(ctl.getSnapshot().quickKeySelect).toBe(false);
    expect(ctl.getSnapshot().latchedTypes).toEqual([]);

    // The very next tap must ENGAGE the type — not un-latch a phantom.
    ctl.pointerType('min', 'down');
    expect(ctl.getSnapshot().heldTypes).toEqual(['min']);
    expect(ctl.getSnapshot().latchedTypes).toEqual(['min']);
    ctl.noteDown({ pc: 2, octave: 0 });
    expect(synth.active.size).toBe(3); // chord sounds on that press
    ctl.noteUp({ pc: 2, octave: 0 });
    ctl.pointerType('min', 'down'); // and un-latching still works
    expect(ctl.getSnapshot().heldTypes).toEqual([]);
    expect(ctl.getSnapshot().latchedTypes).toEqual([]);
  });

  it('panic clears latches AND the engine held state together — no desync', () => {
    const { ctl, synth } = makeRig();
    ctl.pointerType('maj', 'down');
    ctl.pointerExt('9', 'down');
    ctl.panic();
    const snap = ctl.getSnapshot();
    expect(snap.latchedTypes).toEqual([]);
    expect(snap.heldTypes).toEqual([]);
    expect(snap.latchedExts).toEqual([]);
    expect(snap.heldExts).toEqual([]);
    // Next tap engages cleanly (would have been dead one press on desync).
    ctl.pointerType('maj', 'down');
    ctl.noteDown({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(3);
    ctl.noteUp({ pc: 0, octave: 0 });
    expect(synth.active.size).toBe(0);
  });
});
