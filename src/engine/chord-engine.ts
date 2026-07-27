/** ChordEngine — root + buttons + key + play style → note set (T-5).
 * Pure state machine: no React, no DOM, no AudioContext. Emits EngineEvents;
 * the coordinator turns them into voiced noteOn/noteOff calls.
 *
 * Play styles (R-1.6):
 *  - simple:   type must be held before the key; chord sustains while the key
 *              is held even after the type is released; type cannot change
 *              until the key is released.
 *  - advanced: key alone = single note; a type pressed while the key is held
 *              converts it to a chord. Sound requires the key to be held.
 *  - free:     as advanced, but the chord keeps sounding while EITHER the key
 *              or a type button is held, and can be re-triggered/switched
 *              after releasing either one.
 */
import {
  EXT_TONES,
  IMPLIED_SEVENTH,
  NOTE_QUALITY,
  SECRET_COMBOS,
  SECRET_QUALITIES,
  TYPE_QUALITIES,
  type QualityDef,
} from './chord-data';
import { diatonicExtTone, diatonicSeventh, diatonicTriad } from './key-mode';
import { DEFAULT_KEY, spellPcInKey } from './notes';
import { nameChord } from './naming';
import {
  noteKey,
  type EngineChord,
  type EngineEvent,
  type EngineSettingsShape,
  type ExtId,
  type NoteId,
  type Tone,
  type TypeId,
} from './types';

export interface EngineSettings extends EngineSettingsShape {}

interface CurrentChord {
  root: NoteId;
  quality: QualityDef;
  explicit: boolean;
  secret: boolean;
  applied: ExtId[];
  velocity: number;
  chord: EngineChord;
}

export class ChordEngine {
  settings: EngineSettings = {
    playStyle: 'advanced',
    extAddition: 'add',
    secrets: 'all',
    keyMode: false,
    key: DEFAULT_KEY,
  };

  onEvent?: (ev: EngineEvent) => void;

  private heldKeys: NoteId[] = [];
  private heldTypes: TypeId[] = [];
  private heldExts: ExtId[] = [];
  private current: CurrentChord | null = null;

  // ── input ────────────────────────────────────────────────────────────────
  noteDown(note: NoteId, velocity = 100): void {
    this.heldKeys = this.heldKeys.filter((k) => noteKey(k) !== noteKey(note));
    this.heldKeys.push(note);
    this.trigger(note, velocity);
  }

  noteUp(note: NoteId): void {
    this.heldKeys = this.heldKeys.filter((k) => noteKey(k) !== noteKey(note));
    if (!this.current) return;
    if (noteKey(note) !== noteKey(this.current.root)) return;
    const { playStyle } = this.settings;
    if (playStyle === 'free' && this.heldTypes.length > 0 && this.current.quality.id !== 'note') {
      return; // chord keeps ringing while a type button is held
    }
    if (this.heldKeys.length > 0) {
      const fallback = this.heldKeys[this.heldKeys.length - 1];
      this.trigger(fallback, this.current.velocity);
      return;
    }
    this.stop();
  }

  typeDown(t: TypeId): void {
    this.heldTypes = this.heldTypes.filter((x) => x !== t);
    this.heldTypes.push(t);
    if (!this.current) return;
    const { playStyle } = this.settings;
    if (playStyle === 'simple') return; // type cannot change mid-hold (R-1.6)
    if (playStyle === 'advanced' && !this.rootKeyHeld()) return;
    this.trigger(this.current.root, this.current.velocity);
  }

  typeUp(t: TypeId): void {
    this.heldTypes = this.heldTypes.filter((x) => x !== t);
    if (
      this.settings.playStyle === 'free' &&
      this.current &&
      !this.rootKeyHeld() &&
      this.heldTypes.length === 0
    ) {
      this.stop();
    }
  }

  extDown(e: ExtId): void {
    this.heldExts = this.heldExts.filter((x) => x !== e);
    this.heldExts.push(e);
    if (!this.current) return; // extension alone: no-op (R-1.4)
    if (this.current.quality.id === 'note') return; // R-1.4
    // A new extension can complete a secret combo (e.g. Dim held + 6 → dim7).
    // DESIGN DECISION (D1): completing a combo is a QUALITY change and does a
    // full retrigger even in Add Note mode. Add Note (R-1.7) is scoped to
    // extension additions that preserve the quality; a quality change is the
    // same musical event as pressing a different type button, which always
    // retriggers. Special-casing superset combos (dim → dim7) would also be
    // inconsistent: not every combo is a superset (maj + sus → sus2 REMOVES
    // the major third), so "add only the new tones" is not well-defined.
    const resolved = this.resolveQuality(this.current.root);
    if (resolved.quality.id !== this.current.quality.id) {
      this.trigger(this.current.root, this.current.velocity);
      return;
    }
    if (this.current.applied.includes(e) || resolved.consumed.includes(e)) return;
    this.current.applied = [...this.current.applied, e];
    this.current.chord = this.assemble(
      this.current.root,
      this.current.quality,
      this.current.explicit,
      this.current.secret,
      this.current.applied,
    );
    this.emit({
      kind: this.settings.extAddition === 'add' ? 'add' : 'trigger',
      chord: this.current.chord,
      velocity: this.current.velocity,
    });
  }

  extUp(e: ExtId): void {
    this.heldExts = this.heldExts.filter((x) => x !== e);
    // Applied extensions persist for the life of the chord.
  }

  /** Panic: silence, keep physical held-state so later releases stay sane. */
  allOff(): void {
    if (this.current) this.stop();
  }

  /** Full reset (B1): silence AND forget all held state. Used by the
   * controller's panic/blur path, which also clears its own heldCodes — the
   * matching keyups will be swallowed there, so any stale held entries kept
   * here would later become phantom fallback triggers on unrelated releases. */
  reset(): void {
    this.heldKeys = [];
    this.heldTypes = [];
    this.heldExts = [];
    if (this.current) this.stop();
  }

  // ── state for the UI ─────────────────────────────────────────────────────
  getCurrent(): EngineChord | null {
    return this.current?.chord ?? null;
  }
  getHeldTypes(): TypeId[] {
    return [...this.heldTypes];
  }
  getHeldExts(): ExtId[] {
    return [...this.heldExts];
  }
  getHeldKeys(): NoteId[] {
    return [...this.heldKeys];
  }

  // ── internals ────────────────────────────────────────────────────────────
  private rootKeyHeld(): boolean {
    const cur = this.current;
    return !!cur && this.heldKeys.some((k) => noteKey(k) === noteKey(cur.root));
  }

  private secretsEnabled(): boolean {
    const { secrets, playStyle } = this.settings;
    return secrets === 'all' || (secrets === 'simple' && playStyle === 'simple');
  }

  private resolveQuality(root: NoteId): {
    quality: QualityDef;
    explicit: boolean;
    secret: boolean;
    consumed: ExtId[];
  } {
    if (this.heldTypes.length > 0) {
      if (this.secretsEnabled()) {
        const held = new Set<string>([...this.heldTypes, ...this.heldExts]);
        let best: { chord: string; buttons: string[] } | null = null;
        for (const combo of SECRET_COMBOS) {
          if (combo.buttons.every((b) => held.has(b))) {
            if (!best || combo.buttons.length > best.buttons.length) best = combo;
          }
        }
        if (best) {
          const consumed = best.buttons.filter((b): b is ExtId =>
            (['6', 'm7', 'M7', '9'] as string[]).includes(b),
          );
          return {
            quality: SECRET_QUALITIES[best.chord],
            explicit: true,
            secret: true,
            consumed,
          };
        }
      }
      const last = this.heldTypes[this.heldTypes.length - 1];
      return { quality: TYPE_QUALITIES[last], explicit: true, secret: false, consumed: [] };
    }
    if (this.settings.keyMode) {
      return {
        quality: { id: 'diatonic', tones: diatonicTriad(root.pc, this.settings.key) },
        explicit: false,
        secret: false,
        consumed: [],
      };
    }
    return { quality: NOTE_QUALITY, explicit: false, secret: false, consumed: [] };
  }

  private assemble(
    root: NoteId,
    quality: QualityDef,
    explicit: boolean,
    secret: boolean,
    applied: ExtId[],
  ): EngineChord {
    const { key, keyMode } = this.settings;
    const diatonic = keyMode && !explicit;
    const tones: Tone[] = [...quality.tones];
    for (const e of applied) {
      tones.push(diatonic ? diatonicExtTone(root.pc, key, e) : EXT_TONES[e]);
    }
    if (applied.includes('9') && !tones.some((t) => t.degree === 7)) {
      tones.push(diatonic ? diatonicSeventh(root.pc, key) : IMPLIED_SEVENTH);
    }
    // Dedupe by semitone, keep first, sort ascending.
    const seen = new Set<number>();
    const deduped = tones
      .filter((t) => (seen.has(t.semi) ? false : (seen.add(t.semi), true)))
      .sort((a, b) => a.semi - b.semi);
    const rootSpelling = spellPcInKey(root.pc, key);
    const named = nameChord(rootSpelling, deduped, {
      extCount: applied.length,
      secret,
      qualityId: quality.id,
      key,
      keyMode,
    });
    return {
      root: rootSpelling,
      rootPc: ((root.pc % 12) + 12) % 12,
      rootOctave: root.octave,
      tones: deduped,
      qualityId: quality.id,
      symbol: named.symbol,
      roman: named.roman,
      spelled: named.spelled,
    };
  }

  private trigger(root: NoteId, velocity: number): void {
    const { quality, explicit, secret, consumed } = this.resolveQuality(root);
    const applied =
      quality.id === 'note' ? [] : this.heldExts.filter((e) => !consumed.includes(e));
    const chord = this.assemble(root, quality, explicit, secret, applied);
    this.current = { root, quality, explicit, secret, applied, velocity, chord };
    this.emit({ kind: 'trigger', chord, velocity });
  }

  private stop(): void {
    this.current = null;
    this.emit({ kind: 'off' });
  }

  private emit(ev: EngineEvent): void {
    this.onEvent?.(ev);
  }
}
