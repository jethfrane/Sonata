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

- **Songs & Setlists**: Import a chart from a web link, pasted chords, `.txt`/ChordPro file, photo/QR, or Sonata links; search titles, artists, genres, moods, and lyrics; organize favorites and setlists with per-song key overrides; duplicate/conflict checker; 30-day Trash with undo.
- **Chart**: Write chords above lyrics or inline (`[G]Amazing`), auto-format pasted charts, transpose keys and capo, and switch between Chords, Chords only, Numbers (Nashville), or Lyrics. **Tap any chord** in Chart View, Song Peek, Stage, or Song Bank to hear **Guitar, Piano, or Ukulele** audio immediately with no popup; **long-press or right-click** to open the chord diagram sheet. Mobile editing includes a keyboard quick bar and preserves scroll/caret position.
- **Tools**:
  - **Fretboard & Scales** (`/play/guitar`): Unified Studio Fretboard with **Major Pentatonic**, **Minor Pentatonic** (5 playable box shapes + Full Neck), Blues, Major/Minor & Modes across guitar, bass, and ukulele, `Notes | Degrees` toggle, `▶ Play scale`, accurate minor-mode flat spelling, and relative scale jumps.
  - **Chord Finder** (`/chords`): Playable shapes for guitar, ukulele, bass, and piano with finger numbers, strum/arpeggio playback, and PNG/ZIP export.
  - **Circle of Fifths & Key Finder** (`/theory`, `/tools/key-finder`): Major and Minor circle of fifths, diatonic chords, and progression key detection.
  - **Audio to Chords**: On-device NNLS Chroma DSP chord, key, and BPM detection.
  - **Practice**: Interactive Piano, Chromatic Microphone Tuner, and Audio-Clock Metronome.
- **Share with band**: Generate dictionary-packed `/c/` compact share links and QR codes (zero central database, backward-compatible with `?s=`, `/share/`, and `/q/`), publish live `/set/<id>` links via Google Drive for setlists or single songs, or export PNG, 2-column Compact Cheat Sheet, PDF, TXT, or ChordPro.

## Color System & Native Readiness

Sonata v8.1 uses a standalone sheet-music palette designed for glare-free stage and rehearsal readability: **Warm Sheet Paper** (`#F7F5F0`), **Studio Carbon** (`#121316`), **Deep Studio Teal** (`#0D6B5F` light / `#4AC7B5` dark) for controls, and **Studio Copper** (`#B4430E` light / `#F5AD4C` dark) for chords, with `>=44×44px` minimum mobile touch targets.

Add it to your home screen from Safari (iOS) or Chrome (Android). For native app store packaging via Capacitor or TWA, see [docs/native-apps.md](docs/native-apps.md).

## Privacy

Your songs, setlists, and settings stay on your device. Optional Google Drive backup uses the restricted `drive.file` scope so Sonata can only access its own files. Audio-to-Chords and the Tuner run locally on your device.

## How it's built

Plain JavaScript modules typed with JSDoc (`tsc -p jsconfig.json`), bundled by Vite, and precached by Workbox (`vite-plugin-pwa`). First-load footprint stays around **50 kB JS / 19 kB CSS gzip**.

```
index.html             app shell, 4-tab nav, views, stage, dialog
css/                   tokens, base, shell, views, overlays, stage, bank, music
js/main.js             start-up, 4-tab routing, service worker
js/router.js           URLs (/songs, /setlists, /song/<slug>, /c/<payload>, /chords, /theory, /play/guitar)
js/core/               music theory, scales, chords, chart layout, storage, share, DSP, MCP tools
js/ui/                 lazy-loaded views (chord-hear, chords, theory, play, stage, bank, help, backup)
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

Sonata can be rebranded by updating `css/tokens.css`, `public/icons/icon.svg`, `scripts/make-icons.mjs`, and `js/core/brand.js`.
