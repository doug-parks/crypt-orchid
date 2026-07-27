import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppController } from '../app/controller';

export function App() {
  const controller = useMemo(() => new AppController(), []);
  useEffect(() => {
    controller.attach(window);
    return () => controller.detach(window);
  }, [controller]);

  const snap = useSyncExternalStore(controller.subscribe, () => JSON.stringify(controller.snapshot()));
  const state = JSON.parse(snap) as ReturnType<AppController['snapshot']>;

  return (
    <main className="app">
      <header className="bar">
        <h1>CRYPT ORCHID</h1>
        <span>{state.preset}</span>
      </header>
      <section className="display" aria-live="off">
        {!state.awake ? (
          <p className="hint">PRESS ANY KEY TO WAKE THE CRYPT</p>
        ) : (
          <p className="hint">A W S E D F T G Y H U J K — NOTES · ESC — PANIC · Z/X — OCTAVE</p>
        )}
        <p className="notes">{state.notes.join(' ') || '—'}</p>
        <p className="hint">OCTAVE C{state.octave}</p>
      </section>
    </main>
  );
}
