# CRYPT ORCHID

A browser-based chord-logic instrument: press one key, get a chord — voiced
through a self-contained WebAudio synth with twelve dungeon synth sounds.
Modeled on the Telepathic Instruments Orchid's harmony engine.

No hardware, no install, no samples, no backend. Open the page, press a key,
hear a cavernous choir chord.

## Play it

| Function | Keys |
|---|---|
| Notes C–C | `A W S E D F T G Y H U J K` |
| Chord types (Dim, Min, Maj, Sus) | `1 2 3 4` |
| Extensions (6, m7, M7, 9) | `5 6 7 8` |
| Voicing dial | `↑` / `↓` |
| Octave down / up | `Z` / `X` |
| Key select | `[` / `]` |
| Key Mode toggle | `\` |
| Sustain pedal | `Space` (hold) |
| Panic — all notes off | `Esc` |
| Preset previous / next | `-` / `=` |

On-screen keyboard and buttons are multi-touch; pointer presses on chord
buttons latch by default. Web MIDI input is available behind the
ENABLE MIDI INPUT button (never requested on load).

## Develop

```
npm install
npm run dev        # local dev server
npm run test       # vitest — chord/voicing/key-mode/stuck-note suites
npm run typecheck  # strict TS
npm run build      # production build (GitHub Pages base path)
```

Architecture (one direction, per the PRD):

```
Input (keyboard / pointer / MIDI-in)
        ↓
Chord Engine    src/engine — pure TS, no DOM, no AudioContext
        ↓
Voicing Engine  src/engine/voicing.ts
        ↓
Synth Engine    src/audio — WebAudio, all sound generated at runtime
```

Deployed to GitHub Pages by `.github/workflows/deploy.yml` on push to `main`.
