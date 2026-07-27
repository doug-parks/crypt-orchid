import { useEffect, useRef } from 'react';
import type { AppController, Snapshot } from '../app/controller';
import { MAX_CLICKS } from '../engine/voicing';
import { midiName } from '../engine/notes';

/** Voicing dial (R-3.1): pointer drag, scroll wheel, ↑/↓ (global), Home to
 * reset, PageUp/PageDown for coarse steps. Double-click resets (R-3.7).
 * Split/Octave is a separate labeled button — usability over aesthetic
 * (R-6.7). Plus octave shift and the key control. */
export function VoicingPanel({ controller, state }: { controller: AppController; state: Snapshot }) {
  const dragRest = useRef(0);
  // S7a: movementY is unreliable (often 0) for Safari touch pointers — track
  // clientY deltas from the last event ourselves.
  const lastY = useRef(0);
  const longPress = useRef<number | null>(null);

  const clearLongPress = () => {
    if (longPress.current !== null) {
      clearTimeout(longPress.current);
      longPress.current = null;
    }
  };
  // S7d: never leave the arm timer running past unmount.
  useEffect(() => clearLongPress, []);

  return (
    <section className="voicing-panel" aria-label="VOICING AND KEY">
      <h2 className="panel-title">VOICING</h2>
      <div
        className="dial"
        role="slider"
        tabIndex={0}
        aria-label="VOICING DIAL. ARROW KEYS, PAGE UP AND DOWN COARSE, HOME OR DOUBLE CLICK TO RESET"
        aria-valuemin={-MAX_CLICKS}
        aria-valuemax={MAX_CLICKS}
        aria-valuenow={state.voicingClicks}
        aria-valuetext={`${state.voicingClicks} CLICKS`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRest.current = 0;
          lastY.current = e.clientY;
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          dragRest.current -= e.clientY - lastY.current;
          lastY.current = e.clientY;
          while (dragRest.current >= 8) {
            dragRest.current -= 8;
            controller.turnDial(1);
          }
          while (dragRest.current <= -8) {
            dragRest.current += 8;
            controller.turnDial(-1);
          }
        }}
        onWheel={(e) => controller.turnDial(e.deltaY < 0 ? 1 : -1)}
        onDoubleClick={() => controller.resetDial()}
        onKeyDown={(e) => {
          // S7c: keyboard path for reset and coarse stepping. ↑/↓ fine steps
          // arrive via the global keydown handler.
          if (e.key === 'Home') {
            e.preventDefault();
            controller.resetDial();
          } else if (e.key === 'PageUp') {
            e.preventDefault();
            controller.turnDial(4);
          } else if (e.key === 'PageDown') {
            e.preventDefault();
            controller.turnDial(-4);
          }
        }}
      >
        <span className="dial-value">{state.voicingClicks >= 0 ? `+${state.voicingClicks}` : state.voicingClicks}</span>
        <span className="dial-label">DRAG · SCROLL · ↑↓</span>
      </div>
      <div className="row">
        <button
          type="button"
          className={`ctl ${state.voicingMode === 'split' ? 'active' : ''}`}
          aria-pressed={state.voicingMode === 'split'}
          onClick={() => controller.toggleVoicingMode()}
        >
          {state.voicingMode === 'split' ? `SPLIT AT ${midiName(60 + state.splitPc).slice(0, -1)}` : 'OCTAVE MODE'}
        </button>
      </div>
      <div className="row">
        <button type="button" className="ctl" aria-label="OCTAVE DOWN, KEY Z" onClick={() => controller.shiftOctave(-1)}>
          OCT−
        </button>
        <span className="ctl-static">C{state.octave}</span>
        <button type="button" className="ctl" aria-label="OCTAVE UP, KEY X" onClick={() => controller.shiftOctave(1)}>
          OCT+
        </button>
      </div>

      <h2 className="panel-title">KEY</h2>
      <div className="row">
        <button type="button" className="ctl" aria-label="PREVIOUS KEY, LEFT BRACKET" onClick={() => controller.cycleKey(-1)}>
          ◀
        </button>
        <button
          type="button"
          className={`ctl key-label ${state.quickKeySelect ? 'active' : ''}`}
          aria-label={`ACTIVE KEY ${state.keyLabel}. LONG PRESS, ENTER, OR SPACE FOR QUICK KEY SELECT`}
          onPointerDown={() => {
            longPress.current = window.setTimeout(() => {
              controller.armQuickKeySelect();
              longPress.current = null;
            }, 550);
          }}
          onPointerUp={clearLongPress}
          onPointerLeave={clearLongPress}
          onPointerCancel={clearLongPress}
          onClick={(e) => {
            // S7d: keyboard-reachable arm. A keyboard-triggered click has
            // detail === 0; pointer clicks (detail ≥ 1) keep long-press-only.
            if (e.detail === 0) controller.armQuickKeySelect();
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {state.keyLabel}
        </button>
        <button type="button" className="ctl" aria-label="NEXT KEY, RIGHT BRACKET" onClick={() => controller.cycleKey(1)}>
          ▶
        </button>
      </div>
      <div className="row">
        <button
          type="button"
          className={`ctl wide ${state.keyMode ? 'active' : ''}`}
          aria-pressed={state.keyMode}
          onClick={() => controller.toggleKeyMode()}
        >
          KEY MODE {state.keyMode ? 'ON' : 'OFF'}
        </button>
      </div>
      {state.quickKeySelect && <p className="note-line">PRESS TYPE + NOTE TO SET KEY</p>}
    </section>
  );
}
