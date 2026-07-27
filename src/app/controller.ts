/** AppController — wires input sources → ChordEngine → VoicingEngine →
 * Coordinator → SynthEngine, and exposes an immutable snapshot for the UI. */
import { SynthEngine } from '../audio/synth-engine';
import { ChordEngine } from '../engine/chord-engine';
import { VoicingEngine } from '../engine/voicing';
import { allKeys, keyName, midiName, pcOf } from '../engine/notes';
import type { EngineChord, ExtId, Mode, NoteId, TypeId } from '../engine/types';
import { Coordinator } from './coordinator';
import { NoteRegistry } from './note-registry';
import { actionForCode } from './keyboard-map';

export interface Snapshot {
  chord: EngineChord | null;
  soundingNames: string[];
  soundingMidis: number[];
  preset: string;
  presetIndex: number;
  octave: number;
  keyIndex: number;
  keyLabel: string;
  keyMode: boolean;
  playStyle: string;
  heldTypes: TypeId[];
  heldExts: ExtId[];
  heldNoteIndices: number[];
  sustain: boolean;
  awake: boolean;
  voicingClicks: number;
  voicingMode: string;
  quickKeySelect: boolean;
}

const KEYS = allKeys();

export class AppController {
  readonly synth: SynthEngine;
  readonly registry: NoteRegistry;
  readonly engine: ChordEngine;
  readonly voicing: VoicingEngine;
  readonly coordinator: Coordinator;

  private keyIndex = 0; // index into KEYS
  private quickSelect: { mode: Mode | null } | null = null;
  private heldCodes = new Set<string>();
  private listeners = new Set<() => void>();
  private cachedSnapshot: Snapshot | null = null;

  constructor() {
    this.synth = new SynthEngine();
    this.registry = new NoteRegistry(this.synth);
    this.engine = new ChordEngine();
    this.voicing = new VoicingEngine();
    this.coordinator = new Coordinator(this.registry, this.voicing);
    this.engine.onEvent = (ev) => {
      this.coordinator.handle(ev);
      this.notify();
    };
    this.synth.onStateChange = () => this.notify();
  }

  attach(target: Window): void {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('visibilitychange', this.onVisibility);
    target.addEventListener('beforeunload', this.onUnload);
    target.addEventListener('pointerdown', this.wake, { capture: true });
  }

  detach(target: Window): void {
    target.removeEventListener('keydown', this.onKeyDown);
    target.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('visibilitychange', this.onVisibility);
    target.removeEventListener('beforeunload', this.onUnload);
    target.removeEventListener('pointerdown', this.wake, { capture: true });
  }

  private wake = (): void => {
    this.synth.resume();
  };

  private onVisibility = (): void => {
    if (document.hidden) this.panic();
  };

  private onUnload = (): void => {
    this.coordinator.silence();
    this.synth.killAll();
  };

  // ── semantic actions (shared by keyboard / pointer / MIDI) ───────────────
  noteDown(note: NoteId, velocity = 100): void {
    this.synth.resume();
    if (this.quickSelect) {
      // Quick Key Select (R-2.6): type button chose the mode, note key the tonic.
      const mode = this.quickSelect.mode ?? KEYS[this.keyIndex].mode;
      const idx = KEYS.findIndex((k) => pcOf(k.tonic) === note.pc % 12 && k.mode === mode);
      if (idx !== -1) {
        this.keyIndex = idx;
        this.engine.settings.key = KEYS[idx];
        this.engine.settings.keyMode = true;
      }
      this.quickSelect = null;
      this.notify();
      return;
    }
    this.engine.noteDown(note, velocity);
    this.notify();
  }
  noteUp(note: NoteId): void {
    this.engine.noteUp(note);
    this.notify();
  }
  typeDown(t: TypeId): void {
    this.synth.resume();
    if (this.quickSelect) {
      this.quickSelect.mode = t === 'min' ? 'minor' : 'major';
      this.notify();
      return;
    }
    this.engine.typeDown(t);
    this.notify();
  }
  typeUp(t: TypeId): void {
    this.engine.typeUp(t);
    this.notify();
  }
  extDown(e: ExtId): void {
    this.synth.resume();
    this.engine.extDown(e);
    this.notify();
  }
  extUp(e: ExtId): void {
    this.engine.extUp(e);
    this.notify();
  }

  turnDial(delta: number): void {
    this.voicing.turn(delta);
    this.coordinator.revoice();
    this.notify();
  }
  resetDial(): void {
    this.voicing.reset();
    this.coordinator.revoice();
    this.notify();
  }
  toggleVoicingMode(): void {
    this.voicing.toggleMode();
    this.coordinator.revoice();
    this.notify();
  }
  shiftOctave(delta: number): void {
    this.voicing.setOctave(this.voicing.octave + delta);
    this.coordinator.revoice();
    this.notify();
  }

  setSustain(on: boolean): void {
    this.coordinator.setSustain(on);
    this.notify();
  }

  cycleKey(delta: number): void {
    this.keyIndex = (this.keyIndex + delta + KEYS.length) % KEYS.length;
    this.engine.settings.key = KEYS[this.keyIndex];
    this.notify();
  }

  setKeyIndex(index: number): void {
    this.keyIndex = ((index % KEYS.length) + KEYS.length) % KEYS.length;
    this.engine.settings.key = KEYS[this.keyIndex];
    this.notify();
  }

  toggleKeyMode(): void {
    this.engine.settings.keyMode = !this.engine.settings.keyMode;
    this.notify();
  }

  /** Long-press on the key control arms Quick Key Select (R-2.6). */
  armQuickKeySelect(): void {
    this.quickSelect = { mode: null };
    this.notify();
  }

  cancelQuickKeySelect(): void {
    if (!this.quickSelect) return;
    this.quickSelect = null;
    this.notify();
  }

  setPreset(index: number): void {
    this.coordinator.silence(); // guaranteed release on preset change (T-6)
    this.synth.setPreset(index);
    this.notify();
  }

  panic(): void {
    this.quickSelect = null;
    this.engine.allOff();
    this.coordinator.silence();
    this.synth.killAll();
    this.notify();
  }

  // ── computer keyboard (R-5.1) ────────────────────────────────────────────
  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return; // R-5.2
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const el = document.activeElement;
    if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
    const action = actionForCode(e.code);
    if (!action) return;
    e.preventDefault();
    if (this.heldCodes.has(e.code)) return;
    this.heldCodes.add(e.code);
    switch (action.kind) {
      case 'note':
        this.noteDown({ pc: action.index % 12, octave: Math.floor(action.index / 12) });
        break;
      case 'type':
        this.typeDown(action.type);
        break;
      case 'ext':
        this.extDown(action.ext);
        break;
      case 'dial':
        this.turnDial(action.delta);
        break;
      case 'octave':
        this.shiftOctave(action.delta);
        break;
      case 'keySelect':
        this.cycleKey(action.delta);
        break;
      case 'keyModeToggle':
        this.toggleKeyMode();
        break;
      case 'sustain':
        this.setSustain(true);
        break;
      case 'panic':
        this.panic();
        break;
      case 'preset':
        this.setPreset(this.synth.presetIndex + action.delta);
        break;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (!this.heldCodes.has(e.code)) return;
    this.heldCodes.delete(e.code);
    const action = actionForCode(e.code);
    if (!action) return;
    e.preventDefault();
    switch (action.kind) {
      case 'note':
        this.noteUp({ pc: action.index % 12, octave: Math.floor(action.index / 12) });
        break;
      case 'type':
        this.typeUp(action.type);
        break;
      case 'ext':
        this.extUp(action.ext);
        break;
      case 'sustain':
        this.setSustain(false);
        break;
      default:
        break;
    }
  };

  // ── UI subscription ──────────────────────────────────────────────────────
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  protected notify(): void {
    this.cachedSnapshot = null;
    for (const fn of this.listeners) fn();
  }

  getSnapshot = (): Snapshot => {
    if (this.cachedSnapshot) return this.cachedSnapshot;
    const midis = this.coordinator.soundingNotes();
    this.cachedSnapshot = {
      chord: this.engine.getCurrent(),
      soundingNames: midis.map(midiName),
      soundingMidis: midis,
      preset: this.synth.presetName,
      presetIndex: this.synth.presetIndex,
      octave: this.voicing.octave,
      keyIndex: this.keyIndex,
      keyLabel: keyName(KEYS[this.keyIndex]),
      keyMode: this.engine.settings.keyMode,
      playStyle: this.engine.settings.playStyle,
      heldTypes: this.engine.getHeldTypes(),
      heldExts: this.engine.getHeldExts(),
      heldNoteIndices: this.engine.getHeldKeys().map((k) => k.octave * 12 + k.pc),
      sustain: this.coordinator.sustainActive,
      awake: this.synth.running,
      voicingClicks: this.voicing.getClicks(),
      voicingMode: this.voicing.mode,
      quickKeySelect: this.quickSelect !== null,
    };
    return this.cachedSnapshot;
  };
}

export { KEYS as ALL_KEYS };
