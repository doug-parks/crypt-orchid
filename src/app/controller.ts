/** AppController — wires input sources (computer keyboard / pointer / MIDI)
 * → ChordEngine → VoicingEngine → Coordinator → SynthEngine, persists
 * settings, and exposes an immutable snapshot for the UI. */
import { SynthEngine } from '../audio/synth-engine';
import { ChordEngine } from '../engine/chord-engine';
import { VoicingEngine } from '../engine/voicing';
import { allKeys, keyName, midiName, pcOf } from '../engine/notes';
import type {
  EngineChord,
  ExtAddition,
  ExtId,
  Mode,
  NoteId,
  PlayStyle,
  SecretSetting,
  TypeId,
} from '../engine/types';
import type { ArpDirection, ArpRate, PerformMode } from '../perform/arp';
import { ArpPlayer, type ArpSink } from '../perform/arp-player';
import { Coordinator } from './coordinator';
import { NoteRegistry } from './note-registry';
import { actionForCode } from './keyboard-map';
import { MidiInput, type MidiDevice } from './midi';
import {
  DEFAULT_SETTINGS,
  clearSettings,
  loadSettings,
  saveSettings,
  type PersistedSettings,
} from './persistence';

export interface Snapshot {
  chord: EngineChord | null;
  soundingNames: string[];
  soundingPcs: number[];
  preset: string;
  presetIndex: number;
  octave: number;
  keyIndex: number;
  keyLabel: string;
  keyMode: boolean;
  playStyle: PlayStyle;
  extAddition: ExtAddition;
  secrets: SecretSetting;
  heldTypes: TypeId[];
  heldExts: ExtId[];
  heldNoteIndices: number[];
  latchedTypes: TypeId[];
  latchedExts: ExtId[];
  sustain: boolean;
  awake: boolean;
  voicingClicks: number;
  voicingMode: string;
  splitPc: number;
  quickKeySelect: boolean;
  latch: boolean;
  velocitySense: boolean;
  masterVolume: number;
  reverbOffset: number;
  toneOffset: number;
  midiSupported: boolean;
  midiEnabled: boolean;
  midiError: string | null;
  midiDevices: MidiDevice[];
  bpm: number;
  performMode: PerformMode;
  arpRate: ArpRate;
  arpDirection: ArpDirection;
  arpGate: number;
}

const KEYS = allKeys();
const FIXED_VELOCITY = 100; // R-5.6

export class AppController {
  readonly synth: SynthEngine;
  readonly registry: NoteRegistry;
  readonly engine: ChordEngine;
  readonly voicing: VoicingEngine;
  readonly arp: ArpPlayer;
  readonly coordinator: Coordinator;
  readonly midi: MidiInput;

  private keyIndex = 0;
  private quickSelect: { mode: Mode | null } | null = null;
  private heldCodes = new Set<string>();
  /** NoteId issued per MIDI note number at note-on (B2). Note-off must replay
   * exactly this identity — re-deriving it from the CURRENT octave would miss
   * after an octave shift and leave the chord stuck forever. */
  private midiHeld = new Map<number, NoteId>();
  private listeners = new Set<() => void>();
  private cachedSnapshot: Snapshot | null = null;
  /** Latch mode (R-1.8): pointer buttons toggle instead of holding. */
  private latch = true;
  private latchedTypes = new Set<TypeId>();
  private latchedExts = new Set<ExtId>();
  private velocitySense = true;

  constructor() {
    this.synth = new SynthEngine();
    this.registry = new NoteRegistry(this.synth);
    this.engine = new ChordEngine();
    this.voicing = new VoicingEngine();
    // The arp talks to the synth through the scheduling-capable sink — it
    // bypasses the refcounted registry because its notes are transient
    // (on, off) pairs committed together, tracked in the player itself.
    const sink: ArpSink = {
      now: () => this.synth.ctx.currentTime,
      noteOn: (midi, velocity, when) => this.synth.noteOn(midi, velocity, when),
      noteOff: (id, when) => this.synth.noteOff(id, when),
      kill: (id) => this.synth.kill(id),
    };
    this.arp = new ArpPlayer(sink);
    this.coordinator = new Coordinator(this.registry, this.voicing, this.arp);
    this.midi = new MidiInput();
    this.engine.onEvent = (ev) => {
      this.coordinator.handle(ev);
      this.notify();
    };
    this.synth.onStateChange = () => {
      // S4: iOS drops the context to suspended/interrupted on calls or Siri
      // mid-chord — the graph is dead but the model still believes voices are
      // live. Reconcile through the silence path. heldCodes is deliberately
      // NOT cleared: keys physically held through the interruption still get
      // their keyups afterwards, and those must be processed.
      if (!this.synth.running) {
        this.coordinator.silence();
        this.synth.killAll();
      }
      this.notify();
    };
    this.midi.onChange = () => this.notify();
    this.midi.onNote = (kind, midi, velocity) => {
      if (kind === 'on') {
        const note: NoteId = {
          pc: ((midi % 12) + 12) % 12,
          octave: Math.floor(midi / 12) - (this.voicing.octave + 1),
        };
        this.midiHeld.set(midi, note);
        this.noteDown(note, this.velocitySense ? velocity : FIXED_VELOCITY);
      } else {
        const note = this.midiHeld.get(midi);
        if (!note) return; // off without a matching on (or cleared by panic)
        this.midiHeld.delete(midi);
        this.noteUp(note);
      }
    };
    this.restore(loadSettings());
  }

  // ── persistence (§6.7) ───────────────────────────────────────────────────
  private restore(s: PersistedSettings): void {
    this.engine.settings.playStyle = s.playStyle;
    this.engine.settings.extAddition = s.extAddition;
    this.engine.settings.secrets = s.secrets;
    this.engine.settings.keyMode = s.keyMode;
    this.keyIndex = ((s.keyIndex % KEYS.length) + KEYS.length) % KEYS.length;
    this.engine.settings.key = KEYS[this.keyIndex];
    this.voicing.mode = s.voicingMode;
    this.synth.setPreset(s.preset);
    this.synth.setMasterVolume(s.masterVolume);
    this.synth.setReverbOffset(s.reverbOffset);
    this.synth.setToneOffset(s.toneOffset);
    this.velocitySense = s.velocitySense;
    this.arp.clock.setBpm(s.bpm);
    this.coordinator.setPerformMode(s.performMode); // the ONE mode-change path
    this.arp.rate = s.arpRate;
    this.arp.direction = s.arpDirection;
    this.arp.setGate(s.arpGate);
  }

  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  /** Trailing-debounced persist for continuous controls (BPM steppers, gate
   * drag) — a synchronous localStorage write per input event is churn. */
  private schedulePersist(): void {
    if (this.persistTimer !== null) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persist();
    }, 300);
  }

  private flushPersist(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
      this.persist();
    }
  }

  private persist(): void {
    saveSettings({
      preset: this.synth.presetIndex,
      playStyle: this.engine.settings.playStyle,
      extAddition: this.engine.settings.extAddition,
      secrets: this.engine.settings.secrets,
      keyIndex: this.keyIndex,
      keyMode: this.engine.settings.keyMode,
      voicingMode: this.voicing.mode,
      masterVolume: this.synth.getMasterVolume(),
      reverbOffset: this.synth.getReverbOffset(),
      toneOffset: this.synth.getToneOffset(),
      velocitySense: this.velocitySense,
      bpm: this.arp.clock.bpm,
      performMode: this.arp.mode,
      arpRate: this.arp.rate,
      arpDirection: this.arp.direction,
      arpGate: this.arp.gate,
    });
  }

  resetToDefaults(): void {
    clearSettings();
    // panic() releases every latched button through the normal typeUp/extUp
    // path (B4) — clearing the sets without releasing left the engine holding
    // the chord type, so the next key press sounded a chord.
    this.panic();
    this.latch = true;
    this.voicing.reset();
    this.voicing.setOctave(4);
    this.restore({ ...DEFAULT_SETTINGS });
    this.notify();
  }

  // ── lifecycle ────────────────────────────────────────────────────────────
  attach(target: Window): void {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    // B1: macOS delivers no keyup for character keys while ⌘ is held (hold A,
    // ⌘Tab away → the chord rings forever and the key goes dead in heldCodes).
    // visibilitychange does NOT fire on same-window focus loss — blur does.
    target.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibility);
    // S4: iOS Safari does not reliably fire beforeunload — pagehide is the
    // dependable companion (and fires before bfcache entry).
    target.addEventListener('beforeunload', this.onUnload);
    target.addEventListener('pagehide', this.onUnload);
    // B3: pointerdown grants user activation only for pointerType 'mouse' —
    // touch grants it on pointerup/touchend. Without these, iPad never wakes.
    target.addEventListener('pointerdown', this.wake, { capture: true });
    target.addEventListener('pointerup', this.wake, { capture: true });
    target.addEventListener('touchend', this.wake, { capture: true });
  }

  detach(target: Window): void {
    this.arp.dispose(); // terminate the clock ticker; recreated lazily on next start
    target.removeEventListener('keydown', this.onKeyDown);
    target.removeEventListener('keyup', this.onKeyUp);
    target.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onVisibility);
    target.removeEventListener('beforeunload', this.onUnload);
    target.removeEventListener('pagehide', this.onUnload);
    target.removeEventListener('pointerdown', this.wake, { capture: true });
    target.removeEventListener('pointerup', this.wake, { capture: true });
    target.removeEventListener('touchend', this.wake, { capture: true });
  }

  private wake = (): void => {
    this.synth.resume();
  };

  private onVisibility = (): void => {
    if (document.hidden) this.panic();
  };

  /** Focus lost mid-hold: keyups will never arrive, so run the full reset.
   * DELIBERATE (reviewed): this also stops a running arp. The alternative —
   * letting the arp survive blur while releasing held keys — leaves an
   * unattended tab making noise, which is worse than a stopped arp. */
  private onBlur = (): void => {
    this.panic();
  };

  private onUnload = (): void => {
    this.flushPersist(); // a debounced BPM/gate tweak must not be lost
    this.arp.dispose();
    this.coordinator.silence();
    this.synth.killAll();
  };

  // ── semantic actions (shared by keyboard / pointer / MIDI, R-5.5) ────────
  noteDown(note: NoteId, velocity = FIXED_VELOCITY): void {
    this.synth.resume();
    if (this.quickSelect) {
      // Quick Key Select (R-2.6): type button chose the mode, note key the tonic.
      const mode = this.quickSelect.mode ?? KEYS[this.keyIndex].mode;
      const idx = KEYS.findIndex((k) => pcOf(k.tonic) === note.pc % 12 && k.mode === mode);
      if (idx !== -1) {
        this.keyIndex = idx;
        this.engine.settings.key = KEYS[idx];
        this.engine.settings.keyMode = true;
        this.persist();
      }
      this.quickSelect = null;
      this.notify();
      return;
    }
    this.engine.noteDown(note, velocity);
    this.notify();
  }
  noteUp(note: NoteId): void {
    // B3: on touch, user activation lands on the UP half of the gesture — the
    // resume that failed at noteDown succeeds here.
    this.synth.resume();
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

  /** Pointer press on a type button: latch toggles, momentary holds (R-1.8). */
  pointerType(t: TypeId, phase: 'down' | 'up'): void {
    if (this.quickSelect) {
      // Quick Key Select (S5): this press picks the mode and is consumed by
      // typeDown's armed branch — the engine never holds it, so it must NOT
      // be recorded as latched (that left the button dead for one press).
      if (phase === 'down') this.typeDown(t);
      return;
    }
    if (!this.latch) {
      if (phase === 'down') this.typeDown(t);
      else this.typeUp(t);
      return;
    }
    if (phase !== 'down') return;
    if (this.latchedTypes.has(t)) {
      this.latchedTypes.delete(t);
      this.typeUp(t);
    } else {
      this.latchedTypes.add(t);
      this.typeDown(t);
    }
  }

  pointerExt(e: ExtId, phase: 'down' | 'up'): void {
    if (!this.latch) {
      if (phase === 'down') this.extDown(e);
      else this.extUp(e);
      return;
    }
    if (phase !== 'down') return;
    if (this.latchedExts.has(e)) {
      this.latchedExts.delete(e);
      this.extUp(e);
    } else {
      this.latchedExts.add(e);
      this.extDown(e);
    }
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
    this.persist();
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
    this.setKeyIndex(this.keyIndex + delta);
  }

  setKeyIndex(index: number): void {
    this.keyIndex = ((index % KEYS.length) + KEYS.length) % KEYS.length;
    this.engine.settings.key = KEYS[this.keyIndex];
    this.persist();
    this.notify();
  }

  toggleKeyMode(): void {
    this.engine.settings.keyMode = !this.engine.settings.keyMode;
    this.persist();
    this.notify();
  }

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
    this.persist();
    this.notify();
  }

  setPlayStyle(style: PlayStyle): void {
    this.engine.settings.playStyle = style;
    this.persist();
    this.notify();
  }
  setExtAddition(mode: ExtAddition): void {
    this.engine.settings.extAddition = mode;
    this.persist();
    this.notify();
  }
  setSecrets(setting: SecretSetting): void {
    this.engine.settings.secrets = setting;
    this.persist();
    this.notify();
  }
  setVelocitySense(on: boolean): void {
    this.velocitySense = on;
    this.persist();
    this.notify();
  }

  // ── performance modes (F-5.5 / F-5.6) ────────────────────────────────────
  setBpm(v: number): void {
    this.arp.clock.setBpm(v); // clamps 20–300; applies from the next step
    this.schedulePersist();
    this.notify();
  }
  setPerformMode(m: PerformMode): void {
    // Through the coordinator, which reconciles a held chord (convert-to-
    // block on OFF) — never the player directly.
    this.coordinator.setPerformMode(m);
    this.persist();
    this.notify();
  }
  setArpRate(r: ArpRate): void {
    this.arp.rate = r;
    this.persist();
    this.notify();
  }
  setArpDirection(d: ArpDirection): void {
    this.arp.direction = d;
    this.persist();
    this.notify();
  }
  setArpGate(percent: number): void {
    this.arp.setGate(percent);
    this.schedulePersist();
    this.notify();
  }
  setLatch(on: boolean): void {
    this.latch = on;
    if (!on) this.releaseAllLatches();
    this.notify();
  }

  /** The ONE path that unwinds latch state (B4/S5): every latched button is
   * released through the normal typeUp/extUp flow so latchedTypes/latchedExts
   * and the engine's held state can never diverge. Used by setLatch(false),
   * panic, and resetToDefaults. */
  private releaseAllLatches(): void {
    for (const t of this.latchedTypes) this.typeUp(t);
    for (const e of this.latchedExts) this.extUp(e);
    this.latchedTypes.clear();
    this.latchedExts.clear();
  }

  setMasterVolume(v: number): void {
    this.synth.setMasterVolume(v);
    this.persist();
    this.notify();
  }
  setReverbOffset(v: number): void {
    this.synth.setReverbOffset(v);
    this.persist();
    this.notify();
  }
  setToneOffset(v: number): void {
    this.synth.setToneOffset(v);
    this.persist();
    this.notify();
  }

  async enableMidi(): Promise<void> {
    await this.midi.enable();
    this.notify();
  }

  /** True reset (B1): Esc / blur / hidden. Clears heldCodes — the matching
   * keyups are deliberately swallowed afterwards — so the engine's held state
   * and the sustain pedal must be reset with it, or stale entries become
   * phantom fallback triggers and a stuck pedal. */
  panic(): void {
    this.quickSelect = null;
    this.heldCodes.clear();
    this.midiHeld.clear();
    this.releaseAllLatches();
    this.engine.reset();
    this.coordinator.setSustain(false);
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
    // S6: Space on a focused button is the button's activation key — let it
    // through (no preventDefault, no sustain). Note keys still play while a
    // button has focus; only Space collides with button semantics.
    if (e.code === 'Space' && el && el.tagName === 'BUTTON') return;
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

  private notify(): void {
    this.cachedSnapshot = null;
    for (const fn of this.listeners) fn();
  }

  getSnapshot = (): Snapshot => {
    if (this.cachedSnapshot) return this.cachedSnapshot;
    const midis = this.coordinator.soundingNotes();
    this.cachedSnapshot = {
      chord: this.engine.getCurrent(),
      soundingNames: midis.map(midiName),
      soundingPcs: [...new Set(midis.map((m) => ((m % 12) + 12) % 12))],
      preset: this.synth.presetName,
      presetIndex: this.synth.presetIndex,
      octave: this.voicing.octave,
      keyIndex: this.keyIndex,
      keyLabel: keyName(KEYS[this.keyIndex]),
      keyMode: this.engine.settings.keyMode,
      playStyle: this.engine.settings.playStyle,
      extAddition: this.engine.settings.extAddition,
      secrets: this.engine.settings.secrets,
      heldTypes: this.engine.getHeldTypes(),
      heldExts: this.engine.getHeldExts(),
      heldNoteIndices: this.engine.getHeldKeys().map((k) => k.octave * 12 + k.pc),
      latchedTypes: [...this.latchedTypes],
      latchedExts: [...this.latchedExts],
      sustain: this.coordinator.sustainActive,
      awake: this.synth.running,
      voicingClicks: this.voicing.getClicks(),
      voicingMode: this.voicing.mode,
      splitPc: this.voicing.splitPc,
      quickKeySelect: this.quickSelect !== null,
      latch: this.latch,
      velocitySense: this.velocitySense,
      masterVolume: this.synth.getMasterVolume(),
      reverbOffset: this.synth.getReverbOffset(),
      toneOffset: this.synth.getToneOffset(),
      midiSupported: this.midi.supported,
      midiEnabled: this.midi.enabled,
      midiError: this.midi.lastError,
      midiDevices: this.midi.devices(),
      bpm: this.arp.clock.bpm,
      performMode: this.arp.mode,
      arpRate: this.arp.rate,
      arpDirection: this.arp.direction,
      arpGate: this.arp.gate,
    };
    return this.cachedSnapshot;
  };
}

export { KEYS as ALL_KEYS };
