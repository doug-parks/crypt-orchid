import type { AppController, Snapshot } from '../app/controller';

const KEY_DEFS: Array<{ label: string; hint: string; black: boolean }> = [
  { label: 'C', hint: 'A', black: false },
  { label: 'C♯', hint: 'W', black: true },
  { label: 'D', hint: 'S', black: false },
  { label: 'D♯', hint: 'E', black: true },
  { label: 'E', hint: 'D', black: false },
  { label: 'F', hint: 'F', black: false },
  { label: 'F♯', hint: 'T', black: true },
  { label: 'G', hint: 'G', black: false },
  { label: 'G♯', hint: 'Y', black: true },
  { label: 'A', hint: 'H', black: false },
  { label: 'A♯', hint: 'U', black: true },
  { label: 'B', hint: 'J', black: false },
  { label: 'C', hint: 'K', black: false },
];

/** On-screen keyboard (R-5.3): clickable + multi-touch, keys highlight when
 * sounding regardless of input source. */
export function KeyboardView({ controller, state }: { controller: AppController; state: Snapshot }) {
  const note = (index: number) => ({ pc: index % 12, octave: Math.floor(index / 12) });
  return (
    <section className="keyboard" aria-label="ON-SCREEN KEYBOARD">
      {KEY_DEFS.map((k, index) => {
        const sounding = state.soundingPcs.includes(index % 12);
        const held = state.heldNoteIndices.includes(index);
        return (
          <button
            key={index}
            type="button"
            className={`key ${k.black ? 'black' : 'white'} ${sounding ? 'sounding' : ''} ${held ? 'held' : ''}`}
            aria-label={`NOTE ${k.label}, KEY ${k.hint}`}
            aria-pressed={held}
            onPointerDown={(e) => {
              e.preventDefault();
              controller.noteDown(note(index));
            }}
            onPointerUp={() => controller.noteUp(note(index))}
            onPointerCancel={() => controller.noteUp(note(index))}
            onPointerLeave={() => controller.noteUp(note(index))}
            onContextMenu={(e) => e.preventDefault()}
          >
            <span className="key-name">{k.label}</span>
            <span className="hint-key">{k.hint}</span>
          </button>
        );
      })}
    </section>
  );
}
