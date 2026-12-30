# Sonata

Chord charts, setlists, and music tools for musicians and worship teams. Write a chart, transpose it for your singer, put it on stage, and share it with your band. Free, no account, works offline, installs like an app.

**Live:** https://sonata.jethrofrane.xyz

![Chart editor with live preview](public/screenshots/desktop-chart.png)

| Tools Hub | Scales & Fretboard | Stage view | Share & export |
| :---: | :---: | :---: | :---: |
| ![Tools Hub](public/screenshots/desktop-tools.png) | ![Scales](public/screenshots/desktop-scales.png) | ![Stage](public/screenshots/desktop-stage.png) | ![Share](public/screenshots/desktop-share.png) |

| Phone chart | Phone Scales | Phone piano | Metronome | Songs (dark) |
| :---: | :---: | :---: | :---: | :---: |
| ![Phone chart](public/screenshots/phone-chart.png) | ![Phone scales](public/screenshots/phone-scales.png) | ![Phone play](public/screenshots/phone-play.png) | ![Metronome](public/screenshots/phone-metronome.png) | ![Songs dark](public/screenshots/phone-songs-dark.png) |

## What it does

Four tabs (**Songs · Setlists · Chart · Tools**), plus a public Song Bank and built-in AI Agent / MCP tools:

- **Songs & Setlists**: Import a chart from a link, pasted chords, `.txt`/ChordPro file, or Sonata links; search titles, artists, genres, moods, and lyrics; organize favorites and setlists with per-song key overrides; 30-day Trash with undo.
- **Chart**: Write chords above lyrics or inline (`[G]Amazing`), auto-format pasted charts, transpose keys and capo, switch to Chords only, Numbers (Nashville), or Lyrics only, and present in Stage mode with auto-scroll and metronome. Mobile editing includes a keyboard accessory bar and preserves scroll/caret position.
- **Tools**:
  - **Scales & Fretboard** (`/tools/scales`): Explore Major/Minor Pentatonic, Blues, Modes, and Harmonic/Melodic Minor across Guitar, Bass, Ukulele, and Piano with playable box/3NPS positions and audio playback.
  - **Chord Finder** (`/chords`): Playable shapes for guitar, ukulele, bass, and piano with finger numbers, strum/arpeggio playback, and matching scales.
  - **Circle of Fifths & Key Finder** (`/theory`, `/tools/key-finder`): Major and Minor circle of fifths, diatonic chords, and progression key detection.
  - **Audio to Chords**: On-device NNLS Chroma DSP chord, key, and BPM detection.
  - **Practice**: Interactive Piano, Chromatic Microphone Tuner, and Audio-Clock Metronome.
- **Share with band**: Send a view-only snapshot link or QR code, publish a live setlist via Google Drive, or export PNG, 2-column Compact Cheat Sheet, PDF, TXT, or ChordPro.

## Install on phone & Native Apps

Sonata is an offline-first PWA. Add it to your home screen from Safari (iOS) or Chrome (Android). For native app store packaging via Capacitor or TWA, see [docs/native-apps.md](docs/native-apps.md).

## Privacy

Your songs, setlists, and settings stay on your device. Optional Google Drive backup uses the restricted `drive.file` scope so Sonata can only see `sonata_library.json`. Audio-to-Chords and Tuner run locally on your device.

## How it's built

Plain JavaScript modules typed with JSDoc (`tsc -p jsconfig.json`), bundled by Vite, and precached by Workbox (`vite-plugin-pwa`).

```
index.html             app shell, 4-tab nav, views, stage, dialog
css/                   tokens, base, shell, views, overlays, scales, stage, bank, music
js/main.js             start-up, 4-tab routing, service worker
js/router.js           URLs (/songs, /setlists, /song/<slug>, /tools/scales, /chords, /theory, /play)
js/core/               music theory, scales, chords, chart layout, storage, share, DSP, MCP tools
js/ui/                 lazy-loaded views (scales, chords, theory, playview, stage, bank, help, backup)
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
npm run test:audit     # full viewport x theme x target-size audit
```

## Rebranding

Sonata can be rebranded by updating `css/tokens.css`, `public/icons/icon.svg`, `scripts/make-icons.mjs`, and `js/core/brand.js`.
