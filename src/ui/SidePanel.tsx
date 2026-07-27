import type { AppController, Snapshot } from '../app/controller';
import { PRESETS } from '../audio/presets';
import type { ExtAddition, PlayStyle, SecretSetting } from '../engine/types';
import type { ArpDirection, ArpRate, PerformMode } from '../perform/arp';

/** Presets, global sound controls (R-4.5), settings, MIDI (R-5.4). */
export function SidePanel({ controller, state }: { controller: AppController; state: Snapshot }) {
  return (
    <section className="side-panel" aria-label="PRESETS AND SETTINGS">
      <h2 className="panel-title">PRESET · − / = · DIGITS WHEN FOCUSED</h2>
      <div
        className="preset-list"
        role="listbox"
        aria-label="PRESET LIST, ARROW KEYS AND DIGITS WHEN FOCUSED"
        aria-activedescendant={`preset-${state.presetIndex}`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            controller.setPreset(state.presetIndex + (e.key === 'ArrowDown' ? 1 : -1));
          } else if (/^[0-9]$/.test(e.key)) {
            e.preventDefault();
            e.stopPropagation();
            controller.setPreset(e.key === '0' ? 9 : Number(e.key) - 1);
          }
        }}
      >
        {PRESETS.map((p, i) => (
          <button
            key={p.id}
            id={`preset-${i}`}
            type="button"
            role="option"
            aria-selected={i === state.presetIndex}
            tabIndex={-1}
            className={`preset ${i === state.presetIndex ? 'active' : ''}`}
            onClick={() => controller.setPreset(i)}
          >
            <span className="hint-key">{i + 1}</span> {p.name}
          </button>
        ))}
      </div>

      <h2 className="panel-title">SOUND</h2>
      <label className="slider-row">
        <span>VOLUME</span>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(state.masterVolume * 100)}
          aria-label="MASTER VOLUME"
          onChange={(e) => controller.setMasterVolume(Number(e.target.value) / 100)}
        />
      </label>
      <label className="slider-row">
        <span>REVERB</span>
        <input
          type="range"
          min={-100}
          max={100}
          value={Math.round(state.reverbOffset * 100)}
          aria-label="REVERB AMOUNT OFFSET"
          onChange={(e) => controller.setReverbOffset(Number(e.target.value) / 100)}
        />
      </label>
      <label className="slider-row">
        <span>TONE</span>
        <input
          type="range"
          min={-100}
          max={100}
          value={Math.round(state.toneOffset * 100)}
          aria-label="TONE, MASTER LOWPASS OFFSET"
          onChange={(e) => controller.setToneOffset(Number(e.target.value) / 100)}
        />
      </label>

      {/* Performance modes (F-5.5/F-5.6): word labels, color only for state
          (R-6.6). BPM lives in the voicing/key column. */}
      <h2 className="panel-title">PERFORM</h2>
      <Seg
        label="MODE"
        options={[
          ['off', 'OFF'],
          ['arp', 'ARP'],
          ['arp2oct', 'ARP 2OCT'],
        ]}
        value={state.performMode}
        onChange={(v) => controller.setPerformMode(v as PerformMode)}
      />
      <Seg
        label="RATE"
        columns={3} /* six options — two rows of three keeps them legible */
        options={[
          ['1/4', '1/4'],
          ['1/8', '1/8'],
          ['1/8T', '1/8T'],
          ['1/16', '1/16'],
          ['1/16T', '1/16T'],
          ['1/32', '1/32'],
        ]}
        value={state.arpRate}
        onChange={(v) => controller.setArpRate(v as ArpRate)}
      />
      <Seg
        label="DIRECTION"
        options={[
          ['up', 'UP'],
          ['down', 'DOWN'],
          ['updown', 'UP-DOWN'],
          ['random', 'RANDOM'],
        ]}
        value={state.arpDirection}
        onChange={(v) => controller.setArpDirection(v as ArpDirection)}
      />
      <label className="slider-row">
        <span>GATE {state.arpGate}%</span>
        <input
          type="range"
          min={10}
          max={95}
          value={state.arpGate}
          aria-label="GATE LENGTH, PERCENT OF STEP"
          onChange={(e) => controller.setArpGate(Number(e.target.value))}
        />
      </label>

      <h2 className="panel-title">SETTINGS</h2>
      <Seg
        label="PLAY STYLE"
        options={[
          ['simple', 'SIMPLE'],
          ['advanced', 'ADVANCED'],
          ['free', 'FREE'],
        ]}
        value={state.playStyle}
        onChange={(v) => controller.setPlayStyle(v as PlayStyle)}
      />
      <Seg
        label="EXTENSION"
        options={[
          ['add', 'ADD NOTE'],
          ['retrigger', 'PLAY CHORD'],
        ]}
        value={state.extAddition}
        onChange={(v) => controller.setExtAddition(v as ExtAddition)}
      />
      <Seg
        label="SECRET CHORDS"
        options={[
          ['off', 'OFF'],
          ['simple', 'SIMPLE'],
          ['all', 'ALL'],
        ]}
        value={state.secrets}
        onChange={(v) => controller.setSecrets(v as SecretSetting)}
      />
      <label className="toggle-row">
        <input
          type="checkbox"
          checked={state.velocitySense}
          onChange={(e) => controller.setVelocitySense(e.target.checked)}
        />
        <span>VELOCITY SENSE</span>
      </label>

      <h2 className="panel-title">MIDI IN</h2>
      {!state.midiEnabled ? (
        <button type="button" className="ctl wide" onClick={() => void controller.enableMidi()}>
          ENABLE MIDI INPUT
        </button>
      ) : (
        <div className="midi-list">
          {state.midiDevices.length === 0 && <p className="note-line">NO DEVICES CONNECTED</p>}
          {state.midiDevices.map((d) => (
            <label key={d.id} className="toggle-row">
              <input
                type="checkbox"
                checked={d.enabled}
                onChange={(e) => controller.midi.setDeviceEnabled(d.id, e.target.checked)}
              />
              <span>{d.name.toUpperCase()}</span>
            </label>
          ))}
        </div>
      )}
      {state.midiError && <p className="note-line">{state.midiError}</p>}

      <button type="button" className="ctl wide danger" onClick={() => controller.resetToDefaults()}>
        RESET TO DEFAULTS
      </button>
    </section>
  );
}

function Seg({
  label,
  options,
  value,
  onChange,
  columns,
}: {
  label: string;
  options: Array<[string, string]>;
  value: string;
  onChange: (v: string) => void;
  columns?: number;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      <span className="seg-label">{label}</span>
      <div className={`seg-buttons ${columns === 3 ? 'cols-3' : ''}`}>
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            className={`seg-btn ${value === v ? 'active' : ''}`}
            aria-pressed={value === v}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
