# Changelog

All notable changes to **Sonata** are documented here, following [Semantic Versioning](https://semver.org/).

## [8.3.0] - 2026-12-31

### Added & Improved
- **Dynamic Gemini Brand Kit & 7 Adaptive Spot Illustrations (`public/icons/`, `public/icons/spot/`, `scripts/make-icons.mjs`, `js/core/brand.js`, `index.html`, `css/shell.css`, `css/views.css`, `js/ui/library.js`, `public/manifest.webmanifest`, `vercel.json`)**: Integrated Sonata's theme-adaptive inline and favicon SVG mark (`icon-dynamic.svg`), monochrome and maskable app icons, regenerated `og-image.png` over the Gemini studio banner, synced `BRAND_CONFIG` hex tokens directly to `css/tokens.css`, and added 7 adaptive spot illustrations across Tools Hub cards (`Chord Finder`, `Fretboard & Scales`, `Tuner`, `Metronome`) and empty states (`Setlists`, `Shared`, `Chart`).
- **Unified `RhythmTransport` Module & Click Track Deepening (`js/core/rhythm.js`, `js/core/clicktrack.js`, `js/audio.js`, `js/ui/metronome.js`, `js/ui/stage.js`)**: Consolidated metronome, click-track scheduling, spoken/chime MD cues, stereo IEM L/R panning, tap tempo, and ref-counted Screen Wake Lock into a pure zero-DOM `RhythmTransport` module behind an injected `{ clock, audio, speech, wakeLock }` seam, removed redundant `js/ui/sound.js` and dead drum-pad DOM wiring, unified woodblock scheduling, and fixed live `/c/<clicktrack>` activation on open via `store.saveClickPreset(..., { activate: true })` / `store.consumePendingClickTrack()`.
- **`DriveSync` Ports & Adapters, Lazy Trash & `arrangerName` Fix (`js/core/drive-sync.js`, `js/drive.js`, `js/core/store.js`, `js/ui/trash.js`, `js/ui/backup.js`, `js/ui/ctx.js`, `js/ui/liveset.js`, `js/ui/bank.js`)**: Extracted pure `DriveSync` behind an injectable `DriveTransport` seam (3-round optimistic merge, duplicate-file dedup, normalized settings comparison, 401 silent refresh retry, `publishPublic`/`unpublishPublic`), extracted standalone lazy `js/ui/trash.js`, removed `core/bank.js` from first-load JS to reclaim startup headroom, and fixed `store.createSong()` and `profileName()` to apply `store.settings.arrangerName` automatically.
- **Canonical Tunings, `TunerTracker`, `PlaySession` & QA P2 Fixes (`js/core/tunings.js`, `js/core/pitch.js`, `js/core/play-model.js`, `js/core/scales.js`, `js/ui/tuner.js`, `js/ui/play.js`, `js/ui/chords.js`, `js/ui/chord-hear.js`, `css/music.css`)**: Centralized low-to-high tuning definitions (`"uke"` -> `"ukulele"`, `displayOrder`), extracted pure `TunerTracker` and `PlaySession` modules, synced Tuner tuning presets bidirectionally with Fretboard `#tuningSelect`, unified chord playback onto `hearChord()`, fixed `Eb Minor Pentatonic` Pattern 5 octave wrap (`octaveRepeatSet` / `[11, 14]` span), and raised `#tunerLockBtn` to `>=44px` on touch/mobile viewports.
- **Single `ShareCodec`, `/c/<clicktrack>` OG Previews & Glossary (`js/core/share.js`, `api/page.js`, `js/router.js`, `js/ui/sheets-lazy.js`, `js/ui/editor.js`, `js/ui/library.js`, `js/main.js`, `docs/GLOSSARY.md`)**: Shared `fromCompact`/`fromBase32` directly from `js/core/share.js` into `api/page.js` (fixing `/c/<clicktrack>` OG title & description cards), exported `isSonataShareUrl()` so `/c/` links are recognized on paste, deduplicated chart chord-tap handlers behind `bindChordTaps()`, and documented canonical domain & codebase-design terms in `docs/GLOSSARY.md`.

## [8.2.0] - 2026-12-31

### Added & Improved
- **17-Fret Pentatonic Pattern 1→2→3→4→5→Pattern 1 (+12fr) Flow & Simplified 2-Mode Fretboard (`js/core/scales.js`, `js/ui/play.js`, `css/music.css`)**: Extended the Studio Fretboard from 15 to 17 frets so all 5 CAGED pentatonic shapes fit uncut and Pattern 5 clearly wraps back into Pattern 1 (+12fr) with a dashed copper octave indicator (`.fc.oct`) and shaded fret-zone bracket (`.fb-zone`). Simplified `#guitarPlayer` into a focused `Scales | Chords` toggle (with `Build chord` inside Chords mode) and looping `[‹ Prev] · Pattern N of 5 · [Next ›]` navigation.
- **Musician Click Tracks w/ Spoken MD Voice Cues & IEM L/R Split (`js/core/clicktrack.js`, `js/audio.js`, `js/ui/metronome.js`, `js/ui/stage.js`)**: Added structured Click Tracks built from chart sections (`## Intro`, `## Verse`, `## Chorus`, `## Bridge`, `## Outro`, feel cues), audio-clock lookahead scheduling with subdivisions, `1, 2, 3, go` / `1, 2, 3, 4` count-ins, 1-bar-ahead spoken MD voice cues (with pitched chime fallback), StereoPanner L/R split (click left `-1`, cues right `+1`), `/c/` compact share links, presets, Stage dock bar pill, and Screen Wake Lock while Stage or Click Track is active.
- **Refined Studio Strobe / Cent Tuner (`js/ui/tuner.js`, `css/music.css`)**: Added a `±50 ct` LED cent meter bar (amber/copper shifting to teal/green inside `±3 ct`), live signed cents + Hz readout, on-card tuning preset pills (`Guitar`, `Drop D`, `Bass`, `Ukulele`), **Lock string** toggle, and smooth needle damping.
- **Dedicated `Shared` Container & Personal Duplication (`index.html`, `js/core/store.js`, `js/ui/library.js`, `js/ui/liveset.js`)**: Added `All | Favorites | Shared` filter tabs isolating read-only upstream charts (`sharedWithMe || origin`) with `Duplicate to My Songs`, upstream `Refresh`, local Key/Capo preservation, and `Shared` badge pills on shared setlists.
- **Official 6-Color Google Drive SVG, Profile Arranger Editor & Collapsible Sidebar Rail (`js/ui/dom.js`, `js/ui/backup.js`, `css/shell.css`, `css/backup.css`, `js/ui/i18n-fil.js`)**: Verified/refined `GDRIVE` to the official 2020 6-facet `viewBox="0 0 87.3 78"` SVG mark, added editable **Display / Default Arranger Name** with avatar `onerror` initials fallback in Profile, introduced a collapsible desktop sidebar rail (`220px ↔ 60px`, `#railToggleBtn`, `Cmd/Ctrl+\`), tightened vertical padding above the fold, and updated Filipino translations.
- **4-Platform Native Readiness (`public/manifest.webmanifest`, `capacitor.config.json`, `src-tauri/tauri.conf.json`, `docs/native-apps.md`)**: Added `display_override: ["window-controls-overlay", "standalone"]`, iOS/Android Capacitor defaults, Tauri v2 desktop configuration (`xyz.jethrofrane.sonata`, min `380×600`), and macOS/Windows/iOS/Android build checklists.

## [8.1.0] - 2026-12-31

### Added & Improved
- **Non-Purple Studio Color System & Carbon App Icon (`css/tokens.css`, `public/icons/`, `public/og/`)**: Replaced indigo/purple with Warm Sheet Paper (`#F7F5F0`), Studio Carbon (`#121316`), Deep Studio Teal (`#0D6B5F` light / `#4AC7B5` dark) for controls, and Studio Copper (`#B4430E` light / `#F5AD4C` dark) for chords. Regenerated app icons and OG previews.
- **Direct Clickable Chords in Chart View (`js/ui/chord-hear.js`, `js/ui/editor.js`, `js/ui/stage.js`, `js/ui/library.js`, `js/ui/bank.js`)**: Single-tapping any chord plays realistic Acoustic Guitar, Piano, or Ukulele audio immediately (with a `.ch.ringing` pulse and `#chartVoiceBtn` switcher) without opening a popup. Long-press (450 ms) or right-click opens the chord diagram sheet.
- **Unified Studio Fretboard & 5-Box Pentatonics (`/play/guitar`, `js/ui/play.js`, `js/core/scales.js`)**: Merged duplicate scale screens into one Studio Fretboard featuring Major Pentatonic, Minor Pentatonic (5 playable box shapes + Full Neck), Blues, Major/Minor & Modes, `Notes | Degrees` toggle, `▶ Play scale`, accurate minor-mode flat spelling (e.g., `B♭` in G Minor Pentatonic), and relative scale jumps. `/tools/scales` redirects to `/play/guitar` and `/play/drums` redirects to `/play/metronome`.
- **Zero-DB `/c/` Shortlinks & Single-Song Drive Live Links (`js/core/share.js`, `js/ui/liveset.js`, `api/page.js`)**: Added dictionary-packed `/c/<payload>` URLs (~35–45% shorter, backward-compatible with `?s=`, `/share/`, and `/q/`) plus 1-tap ~50-char Google Drive live links (`/set/<driveId>`) for single songs.
- **44px Mobile Ergonomics, Scroll-Jump Fix & Cleanup (`css/shell.css`, `css/views.css`, `js/ui/editor.js`, `js/ui/backup.js`)**: Simplified mobile header actions into `>=44×44px` controls + clean `More` menus, added mobile chord-tap micro-hint, fixed redundant `setPane()` scroll shift and hidden-mirror `autosize()` caret drift on iOS WebKit & Chromium, removed non-AI sparkle icons, moved Developer/MCP docs into collapsed `<details id="aiMcpCard">`, and lazy-loaded `chord-hear` on first chord tap (`50.2 kB` first-load JS gzip, `18.8 kB` CSS gzip).

## [7.11.0] - 2026-12-30

### Added & Improved
- **Automatic Duplicate, Multi-Version & Arrangement Conflict Checker (`js/core/conflicts.js`, `js/ui/conflicts.js`)**: Detects exact duplicates and conflicting arrangements/versions (normalizing titles across `(Live)`, `(Acoustic)`, `(Draft)`, `(Final)`, and identical chart bodies) on song import, Song Bank / Setlist copy, editor title blur, and a 1-tap **Duplicates & versions** checker in Songs with **Clean exact duplicates** (30-day Trash + Undo) and **Mark Final**.
- **3-Way Live Setlist Sync Conflict Guard (`js/core/store.js`, `js/ui/ctx.js`, `js/ui/liveset.js`)**: Tracks `originHash` on synced songs so if both the setlist owner and a team member edit the same chart, Sonata prompts (**Use owner's update**, **Keep my edits**, or **Save both versions**) instead of silently overwriting local edits.

## [7.10.0] - 2026-12-30

### Added & Improved
- **Song Quality Status Markers (`In progress` / `Final`)**: Added optional `status` (`"draft" | "final"`) to `Song` in `js/core/store.js`, 1-tap cycling chip in Chart Editor (`js/ui/editor.js`), selector in Song Details (`js/ui/sheets-details.js`), row badges + 1-tap status filter bar + search indexing + Desktop Song Peek pill (`js/ui/library.js`), quick menu/context-menu actions (`js/ui/contextmenu.js`), and MCP tool support (`js/core/mcp-tools.js`).
- **Real-Time View-Only Song Bank & Synced Copy**: Shortened canonical Song Bank links to `/bank/<id>` (`js/ui/bank.js`, `api/page.js`) with clean OG link preview + `/og/bank.png`, added `?fresh=1` cache bypass on `/api/bank` (`api/bank.js`) with a live **Refresh** button, tightened auto-republish debounce to 5s, added **Save & edit my copy** (opens directly in Chart Editor), and **Save copy to library**.
- **View-Only & Synced Live Setlists**: Shortened canonical Live Setlist links to `/set/<id>` (`js/ui/liveset.js`, `api/page.js`) with clean OG link preview + `/og/setlist.png`, added `?fresh=1` cache bypass on `/api/set` (`api/set.js`), and upgraded `openImportSet` (`js/ui/sheets-setlist.js`) so visitors can browse and transpose every chart read-only with live **Refresh**, **Save & edit my copy** of any song, or **Save synced copy** of the setlist.

## [7.9.1] - 2026-12-29

### Added & Improved
- **Compact Setlist Cheat Sheet & 9:16 PNG Export**: Added 1-page chords-only setlist cheat sheets (`js/core/cheatsheet.js`, `js/ui/exporter.js`) with Praise/Fast vs. Worship/Slow 2-column grouping, Unison Key transpose, multi-version grouping, paginated 9:16 Messenger-ready PNG export, high-contrast `.cs-key` pills, responsive wrapping mobile footers, and full Filipino (`fil`) localization.
- **Audio-to-Chords (NNLS Chroma DSP), YouTube Import & A-B Loop Mini-Player**: Added on-device beat-sync MIR audio chord detection (`js/core/audio-chords.js`, `audio-chords-dsp.js`), YouTube chord/lyric import (`api/import.js`), and section markers + A-B loop controls (`js/ui/player.js`).
- **Multi-Photo QR/OCR Import & Chord PNG/ZIP Packs**: Added on-device QR/Tesseract.js scanning for up to 10 images (`js/core/image-import.js`) and instrument-specific chord PNG/ZIP export (`js/ui/chords.js`).
- **Accent Theme, Contrast, Mobile Tour, ARIA, 404 & Compliance Fixes**: Enabled all 8 `ACCENT_THEMES` consistently across `boot.js`, `store.js`, and `main.js` with WCAG 2.1 AA recalibrated Light Emerald (`#0a7c4c`) and Coral (`#c83b2e`); fixed mobile Guided Tour Step 8 fallback spotlight (`#settingsBtn`), focus restoration, and `44px` touch targets; completed WAI-ARIA `tablist`/`tabpanel` linkage on Import and Play; added real HTTP `404` responses + unknown-route toast; updated `public/privacy.html`, `public/sitemap.xml` (`/play/drums`), `public/llms.txt`, and wired `js/core/brand.js` across About, Page, MCP, and CLI surfaces.

## [7.8.0] - 2026-12-02

### Added & Improved
- **Always-On Google Drive Auto-Sync + Settings & Device Sync**: `js/drive.js` now syncs `store.settings` (with timestamped `settingsUpdatedAt` resolution) and `lastDevice` (`<OS> · <Browser>`) alongside songs/setlists, with `2.5s` debounced auto-sync, `30s` visibility resume sync, `online` reconnect sync, and a `60s` background loop.
- **Official Google Drive Logo & Signed-Out Sync Nudge**: Updated `GDRIVE` in `js/ui/dom.js` to the 2020 folded-ribbon mark and added a compact, dismissible `.sync-nudge` banner on `/songs` for signed-out users (`js/ui/library.js`, `css/views.css`).
- **Simplified Gemini App (MCP)**: Streamlined `aiMcpCard()` in `js/ui/backup.js` and `openAiMcpBtn` in `js/ui/sheets-settings.js` to focus on connecting Sonata to the Gemini app.
- **8 WCAG 2.1 AA Accent Themes & Touch Polish**: Added `indigo`, `emerald`, and `coral` light/dark accent themes (`css/tokens.css`, `js/ui/sheets-settings.js`) and tactile `:active` scale feedback (`css/base.css`).

## [7.7.1] - 2026-11-26

### Added & Improved
- **Live Transposed-Key Editing & Per-Mode Chart Customization**: `#songBody` now displays and edits chords in the exact active transposed/capo key (`js/ui/editor.js`, `js/core/store.js`, `js/ui/ctx.js`) while preserving `sonata:v12:*` and `?s=` compatibility; non-Chords views (`Chords only`, `Numbers`, `Roman`, `Lyrics`) support optional independent edits (`Edit separately`) with 1-tap `Reset`.
- **Studio Audio Overhaul & Voice Choking**: Added natural per-instrument decay envelopes (`bass ~1.35s`, `uke ~1.55s`, `guitar ~2.15s`, `piano ~2.35s`), warmer balanced EQ, and clean voice choking on rapid chord taps (`js/audio.js`, `js/ui/chords.js`).
- **Chord Diagram Image Preview Fix**: Fixed `copyChordImage()` SVG selection (`svg.chord-box, svg.piano-keys, svg.neck-map`) and added a viewable preview sheet with `Copy image`, `Share`, and `Download PNG`.
- **Sitewide UI, Play, Tuner, Theory & Settings Polish**: Fixed dropdown vertical centering and native `::picker-icon` double arrows across the entire app, floated desktop song-row hover actions without shifting text, aligned Trash rows, capped expanded pagination at `50/page` with single-row mobile controls, removed mobile row BPM clutter, removed the redundant `.preview-head` bar, centered Tuner string buttons, compacted the Play instrument switcher, fixed mobile Circle of Fifths header stacking, removed the redundant `Key Finder` card from Tools Hub (preserving `/tools/key-finder`), and added clean spacing to Settings actions & footer.
- **Revamped Icons & Official Google Drive Branding**: Upgraded `ICONS` (`1.85` stroke Lucide geometry) and added the official multi-color Google Drive icon across the top bar/sidebar, Settings, and Backup & restore.

## [7.6.0] - 2026-11-25

### Added & Overhauled
- **Mobile-First High-Density UI (`<= 640px`)**: Slimmed mobile shell bars (`42px` top / `46px` bottom), turned Songs into crisp 2-line rows fitting 8 songs simultaneously on a phone screen, condensed Chart headers to 2 lines with a single Key/Transpose stepper so `Verse 1 + Chorus + Bridge` fit above the fold, and arranged `/tools` in a zero-scroll 2-column Bento grid with live song context pills.
- **Stage `Amber` Preset & Compact Controls**: Added warm `#0c0a08` Amber low-light Stage theme (`js/core/store.js`, `js/ui/stage.js`, `css/stage.css`), slimmed mobile Stage controls to `34px`, and locked the Stage title on one row beside Fullscreen and Exit.
- **CSS Architecture & WCAG 2.1 AA Polish**: Split `css/stage.css` and `css/bank.css` out of first-load CSS, calibrated light/dark contrast across all 5 accent themes (`blue`, `teal`, `violet`, `rose`, `amber`), reclaimed first-load JS headroom in `js/ui/dom.js`, and added a Help shortcut inside Settings.
- **Sharing, Assets & Release Log Consolidation**: Compacted the mobile Share/Export dialog (`repeat(3, 1fr)` export grid + compact QR), sleek mobile `.banner` for shared-link recipients, copy checkmark feedback on `Copy chart` and `Live link`, `/play/drums` link preview metadata, refreshed PWA icons/OG cards/screenshots, strictly user-focused copy, and consolidated all same-day changelog entries into one entry per date.

## [7.5.0] - 2026-11-24

### Added & Improved
- **Resilient Google Drive Sync**: Persists session tokens safely across reloads and service worker updates, attempts silent GIS background refresh (`prompt: "none"`) on expiry or `401` before showing Reconnect, and throttles reconnect toast notifications to at most once every 12 hours.
- **Setlist Tags, Favorites & Sorting**: Keeps `#librarySort` active on the Setlists tab (`Latest` first by default, plus `Title`, `Artist`, `Key`, `Oldest`), adds optional preset/custom tags (`Church`, `Worship`, `Gig`, `Performance`, `Rehearsal`, `Acoustic`), supports Favoriting setlists (also displayed in the `Favorites` tab), and uses floating `.ui-select-menu` popovers on per-slot Key/Capo selectors.
- **Rich Row Badges & Pagination**: Shows live/shared/setlist/pinned pills and `Updated ...` relative timestamps across `All`, `Favorites`, `Setlists`, and `Song Bank`, plus clean 12-item pagination bars with `Prev` / page numbers / `Next` / `Show all`.
- **Native App Experience**: Sidebar `Recent` list with pinned songs, artist/status subtext, and full relative time (`7 hours ago`, `days`, `months`, `years`), desktop hover quick-actions (`Present`, `Pin`, `Share`), and lazy-loaded native right-click context menus across songs, setlists, and sidebar items.

## [7.4.0] - 2026-11-23

### Added
- **Per-Setlist Key & Capo Overrides**: Each slot inside a setlist (`SetlistItem`) supports optional `key` and `capo` overrides in `Edit setlist` and `Key & capo` without mutating the base song's default key/capo, applied consistently across Chart, Stage, setlist pills, song switcher, live setlist sync, and PDF/PNG/TXT/ChordPro exports.
- **One-Tap Auto-Format & Blocked-Site Recovery**: Added `#autoFormatBtn` (`Format`) in the editor header to normalize raw pastes into canonical `## Section` headings, strip voicing legends, fix chord typos (`D/F#m` -> `D/F#`), collapse blank gaps, and wrap long lines cleanly; blocked imports offer a 1-tap `Paste chart text → Auto-Format` button plus `Open page ↗`.
- **ChordPro (`.cho`) Export, Mood/Tone Tags & Live Setlist Alerts**: Added `docChordPro` / `exportCho`, optional searchable `mood` tags beside Genre, broader Next.js/HTML table chord extraction, and non-intrusive 30s live Drive setlist update alerts.
- **Complete Filipino i18n Parity & Tools/MCP Upgrades**: Full English/Filipino key parity verification, 2-column tablet Tools Hub + mobile Key Finder/C4-centered piano improvements, modular dialog sheets (`sheets-*.js`), slate section pills, and 18 annotated MCP tools with `/llms-full.txt`.

## [7.2.0] - 2026-11-22

### Fixed & Added
- **Chords-Only View & Import Toggle**: View, Stage, Import preview, and PDF/PNG/TXT/Print exports support pure chord progression mode with tap-to-hear popups.
- **Sharper Chord & IV-Key Detection + 1-Tap Key/Capo**: Parses glued hyphens (`Bm///-`, `G-D`), slash-bass suffixes (`D/F#m`), `Verse 1:` prefixes, and `(hold)` cues without double-shifting Capo + Concert key; adds clickable Key/Capo chips under titles and overrides inside Import.
- **Quick Song Switcher, Multi-Page Setlist PNGs & Drive Live Setlists**: `Cmd/Ctrl+K` switcher, clean margins & scannable QR codes on multi-song 9:16/16:9 PNGs, direct Drive sign-in in Share, 4s auto-sync, named source links with 1-tap copy, and `/set/<id>` link previews.

## [7.0.0] - 2026-11-20

### Added
- 3-tab shell (`Songs · Chart · Tools`) with dedicated `/tools` hub and `/tools/key-finder`.
- Rearranged Minor Circle of Fifths ring (`Am` outer ring) and interactive Key Finder.
- Floating anchored popover dropdowns, 30-day Trash synced with Google Drive, and 17-tool Remote MCP + WebMCP (`navigator.modelContext`).
