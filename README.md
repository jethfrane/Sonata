# Sonata

Chord charts, setlists, and music tools for musicians and worship teams. Write a chart, transpose it for your singer, tap any chord to hear it, present it on stage, and share it with your band. Free, no account required, works offline, installs like a native app.

**Live:** https://sonata.jethrofrane.xyz

![Chart editor with live preview](public/screenshots/desktop-chart.png)

| Tools Hub | Fretboard & Scales | Stage view | Share & export |
| :---: | :---: | :---: | :---: |
| ![Tools Hub](public/screenshots/desktop-tools.png) | ![Fretboard and Scales](public/screenshots/desktop-fretboard.png) | ![Stage](public/screenshots/desktop-stage.png) | ![Share](public/screenshots/desktop-share.png) |

| Phone chart | Phone piano | Metronome | Songs (dark) |
| :---: | :---: | :---: | :---: |
| ![Phone chart](public/screenshots/phone-chart.png) | ![Phone play](public/screenshots/phone-play.png) | ![Metronome](public/screenshots/phone-metronome.png) | ![Songs dark](public/screenshots/phone-songs-dark.png) |

## What it does

Four primary tabs (**Songs · Setlists · Chart · Tools**), plus a public Song Bank and optional AI Agent / MCP integration tucked under Backup & restore:

- **Songs & Setlists**: Import a chart from a web link, pasted chords, `.txt`/ChordPro file, photo/QR, or Sonata links; search titles, artists, genres, moods, and lyrics; organize **All | Favorites | Shared** (read-only upstream charts with local key/capo, `Refresh`, and `Duplicate to My Songs`) and setlists with per-song key overrides; duplicate/conflict checker; 30-day Trash with undo.
- **Chart**: Write chords above lyrics or inline (`[G]Amazing`), auto-format pasted charts, transpose keys and capo, and switch between Chords, Chords only, Numbers (Nashville), or Lyrics. **Tap any chord** in Chart View, Song Peek, Stage, or Song Bank to hear **Guitar, Piano, or Ukulele** audio immediately with no popup; **long-press or right-click** to open the chord diagram sheet. Mobile editing includes a keyboard quick bar and preserves scroll/caret position.
- **Tools**:
  - **Fretboard & Scales** (`/play/guitar`): Simplified 2-mode (`Scales | Chords`) **17-fret Studio Fretboard** with **Major & Minor Pentatonic** 5-box shapes looping **Pattern 1→2→3→4→5→Pattern 1 (+12fr)** (shaded fret-zone bracket + octave repeat indicator), Blues, Major/Minor & Modes across guitar, bass, and ukulele, `Notes | Degrees` toggle, `▶ Play scale`, accurate minor-mode flat spelling, and relative scale jumps.
  - **Click Tracks & Metronome** (`/play/metronome`): Audio-clock metronome plus **Click Track Builder** generated from chart sections (`## Intro`, `## Verse`, `## Chorus`, `## Bridge`, `## Outro`, feel cues) with count-ins, subdivisions, 1-bar-ahead spoken **MD voice cues** (with pitched chime fallback), **IEM L/R stereo split** (click left, cues right), Stage dock bar pill, Screen Wake Lock, presets, and `/c/` share links.
  - **Studio Strobe / Cent Tuner** (`/play/tuner`): Chromatic mic tuner powered by `TunerTracker` with `±50 ct` LED cent meter bar, live Hz + signed cents readout, on-card `Guitar | Drop D | Bass | Ukulele` presets synced bidirectionally with the Fretboard, `>=44px` mobile **Lock string** toggle, and smooth needle damping.
  - **Chord Finder** (`/chords`): Playable shapes for guitar, ukulele, bass, and piano with finger numbers, unified `hearChord` strum/arpeggio playback, and PNG/ZIP export.
  - **Circle of Fifths & Key Finder** (`/theory`, `/tools/key-finder`): Major and Minor circle of fifths, diatonic chords, and progression key detection.
  - **Audio to Chords**: On-device NNLS Chroma DSP chord, key, and BPM detection.
  - **Practice**: Interactive Piano (`PlaySession`) and full offline instrument audio.
- **Shell, Dynamic Brand Kit & Share with band**: Theme-adaptive inline & favicon Sonata SVG mark (`icon-dynamic.svg`), 7 adaptive spot illustrations across Tools Hub cards and empty states, official 6-color 2020 Google Drive SVG mark, Profile **Display / Default Arranger Name** (auto-applied to new songs) with avatar initials fallback, collapsible desktop sidebar rail (`220px ↔ 60px`, `Cmd/Ctrl+\`), unified `ShareCodec` `/c/` compact share links (including Click Tracks with rich OG previews & instant open), live `/set/<id>` links via `DriveSync` Ports & Adapters, and PNG, 2-column Compact Cheat Sheet, PDF, TXT, or ChordPro exports.

## Color System & Native Readiness

Sonata v8.3 uses a standalone sheet-music palette designed for glare-free stage and rehearsal readability: **Warm Sheet Paper** (`#F7F5F0`), **Studio Carbon** (`#121316`), **Deep Studio Teal** (`#0D6B5F` light / `#4AC7B5` dark) for controls, and **Studio Copper** (`#B4430E` light / `#F5AD4C` dark) for chords, synced between `css/tokens.css` and `js/core/brand.js`, with `>=44×44px` minimum mobile touch targets and `window-controls-overlay` desktop PWA support.

Add it to your home screen from Safari (iOS) or Chrome (Android). For native **macOS, Windows, iOS, and Android** packaging via **Tauri v2** (`src-tauri/tauri.conf.json`) or **Capacitor** (`capacitor.config.json`) / TWA, see [docs/native-apps.md](docs/native-apps.md). For canonical domain and architecture terminology, see [docs/GLOSSARY.md](docs/GLOSSARY.md).

## Privacy

Your songs, setlists, and settings stay on your device. Optional Google Drive backup uses the restricted `drive.file` scope so Sonata can only access its own files. Audio-to-Chords and the Tuner run locally on your device.

## How it's built

Plain JavaScript modules typed with JSDoc (`tsc -p jsconfig.json`), bundled by Vite, and precached by Workbox (`vite-plugin-pwa`). Core behaviour sits in deep, pure modules (`RhythmTransport`, `DriveSync`, `TunerTracker`, `PlaySession`, `ShareCodec`) behind injectable seams; first-load footprint stays within **51 kB JS / 19 kB CSS gzip**.

```
index.html             app shell, 4-tab nav, views, stage, dialog
css/                   tokens, base, shell, views, overlays, stage, bank, music
docs/                  GLOSSARY.md, native-apps.md, mcp-connect.md
js/main.js             start-up, 4-tab routing, service worker
js/router.js           URLs (/songs, /setlists, /song/<slug>, /c/<payload>, /chords, /theory, /play/guitar)
js/core/               rhythm, drive-sync, tunings, scales, pitch, play-model, chords, chart, store, share, brand, DSP, MCP tools
js/ui/                 lazy-loaded views (chord-hear, chords, theory, play, tuner, metronome, stage, trash, bank, help, backup)
api/                   link previews, chord import, Song Bank, live setlists, Remote MCP & OAuth 2.1
```

## Development

Needs Node 20+.

```sh
npm install
npm run dev            # http://localhost:5391
npm test               # unit + API/MCP/OAuth tests
npm run typecheck      # TypeScript checks
npm run build          # production build in dist/
npm run check          # tests + typecheck + build + bundle size budget
npm run test:editor    # mobile editor scroll/caret test (WebKit iPhone 13 + Chromium Pixel 7)
npm run test:a11y      # axe accessibility checks
npm run test:audit     # full viewport x state x target-size audit
```

## Rebranding

Sonata can be rebranded by updating `css/tokens.css`, `public/icons/icon-dynamic.svg`, `scripts/make-icons.mjs`, and `js/core/brand.js`.
