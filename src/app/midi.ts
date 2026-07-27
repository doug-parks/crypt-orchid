/** Web MIDI input (R-5.4): device picker, hot-plug detection, true velocity.
 * Permission is requested only when the user asks — never on page load.
 * Degrades gracefully where Web MIDI is unavailable (T-4). */

export interface MidiDevice {
  id: string;
  name: string;
  enabled: boolean;
}

export type MidiNoteHandler = (kind: 'on' | 'off', midi: number, velocity: number) => void;

export class MidiInput {
  private access: MIDIAccess | null = null;
  private disabledIds = new Set<string>();
  private error: string | null = null;

  onNote?: MidiNoteHandler;
  onChange?: () => void;

  get supported(): boolean {
    return typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
  }

  get enabled(): boolean {
    return this.access !== null;
  }

  get lastError(): string | null {
    return this.error;
  }

  /** Explicit user action only (R-5.4). */
  async enable(): Promise<boolean> {
    if (!this.supported) {
      this.error = 'WEB MIDI NOT SUPPORTED IN THIS BROWSER';
      this.onChange?.();
      return false;
    }
    if (this.access) return true;
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.error = null;
      this.access.onstatechange = () => {
        this.bindAll();
        this.onChange?.(); // hot-plug
      };
      this.bindAll();
      this.onChange?.();
      return true;
    } catch {
      this.error = 'MIDI ACCESS DENIED';
      this.onChange?.();
      return false;
    }
  }

  devices(): MidiDevice[] {
    if (!this.access) return [];
    const list: MidiDevice[] = [];
    this.access.inputs.forEach((input) => {
      list.push({
        id: input.id,
        name: input.name ?? 'UNNAMED DEVICE',
        enabled: !this.disabledIds.has(input.id),
      });
    });
    return list;
  }

  setDeviceEnabled(id: string, enabled: boolean): void {
    if (enabled) this.disabledIds.delete(id);
    else this.disabledIds.add(id);
    this.onChange?.();
  }

  private bindAll(): void {
    if (!this.access) return;
    this.access.inputs.forEach((input) => {
      input.onmidimessage = (ev: MIDIMessageEvent) => {
        if (this.disabledIds.has(input.id)) return;
        const data = ev.data;
        if (!data || data.length < 3) return;
        const status = data[0] & 0xf0;
        const note = data[1];
        const velocity = data[2];
        if (status === 0x90 && velocity > 0) this.onNote?.('on', note, velocity);
        else if (status === 0x80 || (status === 0x90 && velocity === 0)) {
          this.onNote?.('off', note, velocity);
        }
      };
    });
  }
}
