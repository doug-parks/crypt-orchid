import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppController } from '../app/controller';

export function App() {
  const controller = useMemo(() => new AppController(), []);
  useEffect(() => {
    controller.attach(window);
    return () => controller.detach(window);
  }, [controller]);

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  return (
    <main className="app">
      <header className="bar">
        <h1>CRYPT ORCHID</h1>
        <span>{state.preset}</span>
      </header>
      <section className="display">
        <p className="symbol">{state.chord?.symbol ?? '—'}</p>
        <p className="notes">{state.chord ? state.chord.spelled.join(' ') : ''}</p>
        <p className="notes">{state.soundingNames.join(' ')}</p>
        <p className="hint">
          {state.keyMode ? `KEY ${state.keyLabel} · ${state.chord?.roman ?? ''}` : 'KEY MODE OFF'} ·
          OCTAVE C{state.octave} · {state.playStyle.toUpperCase()}
          {state.sustain ? ' · SUSTAIN' : ''}
        </p>
        {!state.awake && <p className="hint">PRESS ANY KEY TO WAKE THE CRYPT</p>}
      </section>
      <section className="display">
        <p className="hint">
          NOTES A–K · TYPES 1–4 (DIM MIN MAJ SUS) · EXTS 5–8 (6 m7 M7 9) · DIAL ↑↓ · SPACE SUSTAIN
          · ESC PANIC
        </p>
        <p className="notes">
          {state.heldTypes.join(' ').toUpperCase()} {state.heldExts.join(' ')}
        </p>
      </section>
    </main>
  );
}
