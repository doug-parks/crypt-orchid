/** AppController — wires input → engines → synth and exposes a snapshot for
 * the UI. M1: single notes, panic, octave, guaranteed release on
 * visibilitychange/beforeunload. */
import { SynthEngine } from '../audio/synth-engine';
import { NoteRegistry } from './note-registry';
import { actionForCode } from './keyboard-map';

export class AppController {
  readonly synth: SynthEngine;
  readonly registry: NoteRegistry;
  private octave = 4;
  private heldCodes = new Set<string>();
  private listeners = new Set<() => void>();

  constructor() {
    this.synth = new SynthEngine();
    this.registry = new NoteRegistry(this.synth);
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
    this.registry.releaseEverything();
    this.synth.killAll();
  };

  private midiForIndex(index: number): number {
    return (this.octave + 1) * 12 + index;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return; // R-5.2
    const el = document.activeElement;
    if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
    const action = actionForCode(e.code);
    if (!action) return;
    e.preventDefault();
    this.synth.resume();
    if (this.heldCodes.has(e.code)) return;
    this.heldCodes.add(e.code);
    switch (action.kind) {
      case 'note':
        this.registry.on(this.midiForIndex(action.index), 100);
        break;
      case 'panic':
        this.panic();
        break;
      case 'octave':
        this.octave = Math.min(6, Math.max(2, this.octave + action.delta));
        break;
      case 'preset':
        this.synth.setPreset(this.synth.presetIndex + action.delta);
        break;
      default:
        break;
    }
    this.notify();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (!this.heldCodes.has(e.code)) return;
    this.heldCodes.delete(e.code);
    const action = actionForCode(e.code);
    if (!action) return;
    e.preventDefault();
    if (action.kind === 'note') {
      this.registry.off(this.midiForIndex(action.index));
    }
    this.notify();
  };

  panic(): void {
    this.registry.releaseEverything();
    this.synth.killAll();
    this.notify();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  snapshot(): { notes: number[]; octave: number; preset: string; awake: boolean } {
    return {
      notes: this.registry.notes(),
      octave: this.octave,
      preset: this.synth.presetName,
      awake: this.synth.running,
    };
  }
}
