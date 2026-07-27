import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { AppController } from '../app/controller';
import { ButtonGrid } from './ButtonGrid';
import { Display } from './Display';
import { KeyboardView } from './KeyboardView';
import { SidePanel } from './SidePanel';
import { VoicingPanel } from './VoicingPanel';

export function App() {
  const controller = useMemo(() => new AppController(), []);
  useEffect(() => {
    controller.attach(window);
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__crypt = controller;
    }
    return () => controller.detach(window);
  }, [controller]);

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  return (
    <main className="app">
      <header className="bar">
        <h1>CRYPT ORCHID</h1>
        <span className="bar-right">
          {state.playStyle.toUpperCase()} · {state.preset}
        </span>
      </header>
      <Display state={state} />
      <div className="middle">
        <ButtonGrid controller={controller} state={state} />
        <VoicingPanel controller={controller} state={state} />
        <SidePanel controller={controller} state={state} />
      </div>
      <KeyboardView controller={controller} state={state} />
      {/* Chord changes announced politely to screen readers (R-6.5) */}
      <div className="visually-hidden" aria-live="polite">
        {state.chord
          ? `${state.chord.symbol}${state.chord.roman ? ', ' + state.chord.roman : ''}`
          : 'SILENT'}
      </div>
    </main>
  );
}
