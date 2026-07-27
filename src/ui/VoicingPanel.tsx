import { useRef } from 'react';
import type { AppController, Snapshot } from '../app/controller';
import { midiName } from '../engine/notes';

/** Voicing dial (R-3.1): mouse drag, scroll wheel, ↑/↓ (global). Double-click
 * resets (R-3.7). Split/Octave is a separate labeled button — usability over
 * aesthetic (R-6.7). Plus octave shift and the key control. */
export function VoicingPanel({ controller, state }: { controller: AppController; state: Snapshot }) {
  const dragRest = useRef(0);
  const longPress = useRef<number | null>(null);

  return (
    <section className="voicing-panel" aria-label="VOICING AND KEY">
      <h2 className="panel-title">VOICING</h2>
      <div
        className="dial"
        role="slider"
        tabIndex={0}
        aria-label="VOICING DIAL, ARROW KEYS UP AND DOWN, DOUBLE CLICK TO RESET"
        aria-valuenow={state.voicingClicks}
        aria-valuetext={`${state.voicingClicks} CLICKS`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRest.current = 0;
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          dragRest.current -= e.movementY;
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
          aria-label={`ACTIVE KEY ${state.keyLabel}. LONG PRESS FOR QUICK KEY SELECT`}
          onPointerDown={() => {
            longPress.current = window.setTimeout(() => {
              controller.armQuickKeySelect();
              longPress.current = null;
            }, 550);
          }}
          onPointerUp={() => {
            if (longPress.current !== null) {
              clearTimeout(longPress.current);
              longPress.current = null;
            }
          }}
          onPointerLeave={() => {
            if (longPress.current !== null) {
              clearTimeout(longPress.current);
              longPress.current = null;
            }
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
