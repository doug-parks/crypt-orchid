import type { Snapshot } from '../app/controller';

/** Display panel (R-6.2): chord symbol (largest element on screen), notes
 * sounding, active key, Roman numeral, preset name. */
export function Display({ state }: { state: Snapshot }) {
  return (
    <section className="display" aria-label="DISPLAY">
      <div className="display-main">
        <p className="symbol" data-testid="chord-symbol">
          {state.chord?.symbol ?? '—'}
        </p>
        <div className="display-side">
          {state.keyMode && <p className="roman">{state.chord?.roman ?? '·'}</p>}
          <p className="spelled">{state.chord ? state.chord.spelled.join('  ') : ''}</p>
        </div>
      </div>
      <div className="display-row">
        <span className="readout" aria-label="NOTES SOUNDING">
          {state.soundingNames.length ? state.soundingNames.join(' ') : 'SILENT'}
        </span>
        <span className="readout">{state.keyMode ? `KEY ${state.keyLabel}` : 'KEY MODE OFF'}</span>
        <span className="readout">{state.preset}</span>
        {state.performMode !== 'off' && (
          <span className="readout state">
            {state.performMode === 'arp' ? 'ARP' : 'ARP 2OCT'} · {state.bpm} BPM
          </span>
        )}
        <span className="readout">
          {state.sustain ? 'SUSTAIN' : ''}
          {state.quickKeySelect ? ' SELECT: TYPE + NOTE' : ''}
        </span>
        {!state.awake && <span className="readout wake">PRESS ANY KEY TO WAKE</span>}
      </div>
    </section>
  );
}
