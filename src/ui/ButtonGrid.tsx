import type { AppController, Snapshot } from '../app/controller';
import type { ExtId, TypeId } from '../engine/types';

const TYPES: Array<[TypeId, string, string]> = [
  ['dim', 'DIM', '1'],
  ['min', 'MIN', '2'],
  ['maj', 'MAJ', '3'],
  ['sus', 'SUS', '4'],
];

const EXTS: Array<[ExtId, string, string]> = [
  ['6', '6', '5'],
  ['m7', 'm7', '6'],
  ['M7', 'M7', '7'],
  ['9', '9', '8'],
];

/** Chord type + extension buttons (R-1.2/R-1.3). Pointer presses latch when
 * Latch mode is on (R-1.8); computer keys 1–8 stay momentary. */
export function ButtonGrid({ controller, state }: { controller: AppController; state: Snapshot }) {
  return (
    <section className="button-grid" aria-label="CHORD BUTTONS">
      <h2 className="panel-title">TYPE</h2>
      <div className="grid-2">
        {TYPES.map(([id, label, hint]) => (
          <button
            key={id}
            type="button"
            className={`pad ${state.heldTypes.includes(id) ? 'active' : ''}`}
            aria-pressed={state.heldTypes.includes(id)}
            aria-label={`CHORD TYPE ${label}, KEY ${hint}`}
            onPointerDown={(e) => {
              e.preventDefault();
              controller.pointerType(id, 'down');
            }}
            onPointerUp={() => controller.pointerType(id, 'up')}
            onPointerLeave={() => controller.pointerType(id, 'up')}
            onContextMenu={(e) => e.preventDefault()}
          >
            <span>{label}</span>
            <span className="hint-key">{hint}</span>
          </button>
        ))}
      </div>
      <h2 className="panel-title">EXTENSION</h2>
      <div className="grid-2">
        {EXTS.map(([id, label, hint]) => (
          <button
            key={id}
            type="button"
            className={`pad ${state.heldExts.includes(id) ? 'active' : ''}`}
            aria-pressed={state.heldExts.includes(id)}
            aria-label={`EXTENSION ${label}, KEY ${hint}`}
            onPointerDown={(e) => {
              e.preventDefault();
              controller.pointerExt(id, 'down');
            }}
            onPointerUp={() => controller.pointerExt(id, 'up')}
            onPointerLeave={() => controller.pointerExt(id, 'up')}
            onContextMenu={(e) => e.preventDefault()}
          >
            <span>{label}</span>
            <span className="hint-key">{hint}</span>
          </button>
        ))}
      </div>
      <label className="toggle-row">
        <input
          type="checkbox"
          checked={state.latch}
          onChange={(e) => controller.setLatch(e.target.checked)}
        />
        <span>LATCH (POINTER TOGGLES)</span>
      </label>
    </section>
  );
}
