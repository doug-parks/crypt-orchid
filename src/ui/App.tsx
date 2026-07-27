import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppController } from '../app/controller';
import { ButtonGrid } from './ButtonGrid';
import { Display } from './Display';
import { KeyboardView } from './KeyboardView';
import { SidePanel } from './SidePanel';
import { VoicingPanel } from './VoicingPanel';

/** Lazy module-level singleton (S9). Constructing in render via useMemo meant
 * StrictMode's double render built TWO AudioContexts (and two FX chains) per
 * dev mount, one leaked forever. The app root never truly unmounts, so the
 * context is deliberately not closed in effect cleanup — StrictMode's
 * simulated unmount/remount reuses this same instance, and closing there
 * would brick the remount; real teardown is handled by pagehide/beforeunload
 * in the controller. */
let sharedController: AppController | null = null;
function getController(): AppController {
  sharedController ??= new AppController();
  return sharedController;
}

// HMR: swapping this module orphans the old controller — its worker-backed
// arp clock would keep scheduling into the shared AudioContext (ghost arps).
// Panic and terminate the ticker before the new module takes over.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    sharedController?.panic();
    sharedController?.arp.dispose();
  });
}

/** How long the chord symbol must hold still before it is announced (S8). */
const ANNOUNCE_DEBOUNCE_MS = 300;

export function App() {
  const controller = getController();
  useEffect(() => {
    controller.attach(window);
    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__crypt = controller;
    }
    return () => controller.detach(window);
  }, [controller]);

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  // S8: the live region announces only when the chord SYMBOL actually changes
  // — retriggers repeat nothing, note-off announces nothing ('SILENT' was
  // pure chatter) — and debounced so fast playing reads as the destination
  // chord, not a torrent.
  const [announced, setAnnounced] = useState('');
  const lastSymbol = useRef<string | null>(null);
  const announceTimer = useRef<number | null>(null);
  useEffect(() => {
    const chord = state.chord;
    if (!chord) {
      // Silence resets the gate so replaying the same chord re-announces,
      // but is never announced itself.
      lastSymbol.current = null;
      return;
    }
    if (chord.symbol === lastSymbol.current) return; // retrigger — skip
    lastSymbol.current = chord.symbol;
    const text = `${chord.symbol}${chord.roman ? ', ' + chord.roman : ''}`;
    if (announceTimer.current !== null) clearTimeout(announceTimer.current);
    announceTimer.current = window.setTimeout(() => {
      announceTimer.current = null;
      setAnnounced(text);
    }, ANNOUNCE_DEBOUNCE_MS);
  }, [state.chord]);
  useEffect(
    () => () => {
      if (announceTimer.current !== null) clearTimeout(announceTimer.current);
    },
    [],
  );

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
        {announced}
      </div>
    </main>
  );
}
