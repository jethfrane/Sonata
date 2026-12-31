# Sonata Glossary

Sonata is an offline-first chord chart, setlist, and music-practice application. This glossary fixes the canonical language for Sonata's musical domain and its deep architectural **module**s so code, tests, and documentation speak the same terms.

## Codebase Design Vocabulary

Sonata structures core logic around seven design terms used consistently across the codebase:

- **Module**: Any unit of code with an **interface** and an implementation (function, class, file, or vertical slice). _Avoid_: component, service.
- **Interface**: Every contract a caller must know to use a **module**—signatures, invariants, ordering constraints, error modes, and side effects. _Avoid_: API, signature.
- **Depth**: The amount of behaviour a caller or test exercises per unit of **interface** learned; deep **module**s hide complexity behind small **interface**s.
- **Seam**: The location where a **module**'s **interface** lives, allowing behaviour to vary or be tested without editing callers. _Avoid_: boundary.
- **Adapter**: A concrete implementation that sits at a **seam** and satisfies its **interface** (e.g., browser Web Audio or an in-memory test fake).
- **Leverage**: What callers gain from **depth**—rich capability per unit of **interface** across many call sites and tests.
- **Locality**: What maintainers gain from **depth**—behaviour, invariants, and bug fixes concentrate in one **module** instead of scattering across callers.

## Domain Language

**Song**:
A single musical chart holding metadata (title, artist, key, capo, BPM, arranger, quality status), chord-and-lyric body, optional **ClickTrack**, and optional upstream origin.
_Avoid_: Chart file, track, item.

**Setlist**:
An ordered lineup of **Song** references for a rehearsal or live performance, supporting per-slot key and capo overrides without mutating any underlying **Song**.
_Avoid_: Playlist, folder, lineup.

**Shared Chart**:
A read-only upstream **Song** received via a share link, live **Setlist**, or Song Bank whose local key and capo stay personal while upstream chord edits stay isolated until duplicated into a personal **Song**.
_Avoid_: Imported song, remote copy.

**ClickTrack**:
A structured section-by-section tempo map (bars, time signature, subdivision, feel, count-in, voice/chime cue flags, and stereo IEM split) attached to a **Song** or stored as a reusable preset and driven by **RhythmTransport**.
_Avoid_: Metronome preset, backing track, tempo sheet.

## Architecture Modules & Seams

**RhythmTransport**:
A deep, zero-DOM **module** that schedules metronome clicks, **ClickTrack** sections, 1-bar-ahead MD voice/chime cues, stereo L/R panning, tap tempo, and ref-counted screen wake locks behind one injected **seam** (`clock`, `audio`, `speech`, `wakeLock`). Gives Metronome and Stage high **leverage** and **locality** while browser Web Audio and fake test clocks act as interchangeable **adapter**s.
_Avoid_: Audio service, click wrapper.

**DriveSync**:
A deep **module** encapsulating Google Drive library sync—3-round optimistic merge, duplicate-file deduplication, normalized settings reconciliation, 401 silent-refresh retry, backoff, and public **Setlist**/Song Bank publishing—behind an injected transport **seam**. Concentrates cloud sync **locality** in one place so browser GIS/Drive and fake test transports plug in as **adapter**s.
_Avoid_: Cloud service, Drive helper.

**TunerTracker**:
A pure **module** that turns raw detected pitch frequencies into median-smoothed, EMA-damped cent offsets, nearest canonical string matches, lock-string state, and 21-LED meter readings. Exposes a small **interface** with high **depth** so Tuner UI and unit tests share one pitch-tracking truth without microphone hardware.
_Avoid_: Tuner component, pitch processor.

**PlaySession**:
A pure **module** owning interactive Fretboard and Piano session state—chord-builder note pinning, transpose clamping, vocal warm-up notes, highlight resolution, and pentatonic pattern stepping—behind a compact **interface** for high **locality** and deterministic testing.
_Avoid_: Play controller, fretboard service.

**ShareCodec**:
The single canonical **module** that encodes and decodes compact `/c/` links for a **Song**, **Setlist**, or **ClickTrack** (plus legacy share formats) for both client routing and server OG preview cards. Keeps wire-format **locality** in one **module** so sharing, paste detection, and link previews never diverge.
_Avoid_: URL helper, serializer service.

**BrandKit**:
The canonical visual identity **module** anchoring Sonata's light/dark palette tokens, theme-adaptive inline/favicon SVG mark, maskable and monochrome app icons, OG banner, and adaptive spot illustrations from one source of truth.
_Avoid_: Theme assets, branding bundle.
