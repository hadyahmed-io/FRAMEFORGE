# FRAMEFORGE

**Professional Browser-Based Non-Linear Video Editor**

FRAMEFORGE is a local-first non-linear video editing (NLE) platform built with **React 19**, **TypeScript (strict mode)**, **Canvas 2D**, **WebGL2**, **Web Audio API**, **Web Workers**, **WebCodecs**, **Mediabunny**, **OPFS**, and **IndexedDB**.

> **Core Principle:** Build a real editing engine, not an impressive-looking interface that pretends to edit videos.

---

## Key Capabilities

- **Project Management & Local-First Persistence**
  - Create, rename, duplicate, delete, save, and restore projects with broadcast & vertical presets (`1080p 24/30/60`, `720p 30`, `1080×1920 30/60`, plus custom resolution and fractional NTSC rational frame rates `23.976`, `29.97`, `59.94`).
  - Automatic saving, manual backup snapshots, rolling crash-recovery backups, and schema validation/migration.
  - Export lightweight project manifests (`.ffproj.json`) or self-contained portable packages (`.ffpkg.json`) with missing-asset detection and one-click relinking.
- **Media Library & Security-First Asset Pipeline**
  - Multi-file & drag-and-drop import for Video (`MP4`, `MOV`, `WebM`, `MKV`), Audio (`WAV`, `MP3`, `Ogg`, `FLAC`, `M4A`), and Images (`PNG`, `JPEG`, `WebP`, `GIF`).
  - Magic-byte signature inspection rejects disguised HTML, scripts, and raw SVG payloads.
  - Streaming container demuxing via **Mediabunny** extracts accurate metadata (dimensions, codecs, sample rates, channel counts, duration, packet frame rate) without buffering entire files into RAM.
  - Video thumbnail filmstrips, multi-resolution audio waveform mip pyramids computed in a dedicated **Web Worker** via zero-copy transferable `Float32Array`s, and **OPFS** binary storage with transparent **IndexedDB** fallback.
- **Multi-Track Canvas 2D Timeline Engine**
  - Canonical **integer microsecond timebase** (`1s = 1,000,000 µs`) paired with exact **rational frame rates** — zero cumulative floating-point drift.
  - Video, Overlay, Text, Graphics, and Audio tracks with visibility, mute, solo, lock, volume, pan, and reordering.
  - Overwrite & Insert editing, trimming (with source bounds), splitting (with keyframe partitioning), multi-clip dragging, marquee multi-selection, magnetic snapping, Ripple Delete & Ripple Trim, playback speed control, and Precision Mode (`0.25×`).
  - Viewport-culled high-DPI Canvas 2D renderer independent of React DOM updates.
- **Unified Composition, Visual Effects, Transitions & Typography**
  - Identical `CompositionRenderer` drives both real-time Preview (`Full`, `Half`, `Quarter` quality) and offline Export.
  - **21 working visual effects** (Brightness, Contrast, Saturation, Exposure, Temperature, Tint, Gamma, Highlights, Shadows, Gaussian Blur, Box Blur, Sharpen, Vignette, Grayscale, Sepia, Invert, Opacity FX, Pixelate, Crop, Mirror, Flip) with a **WebGL2 GPU shader backend** and deterministic Canvas 2D fallback.
  - **8 transitions** (Crossfade, Fade to Black, Fade from Black, Film Dissolve, Directional Wipes Left/Right/Up/Down).
  - Multi-line wrapped Text Overlays (with 4 starter templates) and procedural Graphics rendered directly into preview and final export.
- **Keyframe Animation & Web Audio Mixing**
  - Independent `O(log k)` binary-search keyframe engine supporting `Linear`, `Ease In`, `Ease Out`, `Ease In Out`, `Step`, and `Cubic Bezier` curves + visual **Keyframe Graph Editor**.
  - Managed single-`AudioContext` multi-track mixer with live VU peak metering, 4 fade curves (`linear`, `exponential`, `logarithmic`, `sCurve`), volume & pan automation, and `OfflineAudioContext` export mixdown.
- **Command-Based Undo / Redo**
  - Atomic `HistoryEngine` with nested grouped transactions and continuous slider/drag coalescing.
- **Client-Side WebCodecs + Mediabunny Video Export**
  - Probes browser codecs explicitly via `VideoEncoder.isConfigSupported()` and `AudioEncoder.isConfigSupported()` — never fabricates codec support.
  - Frame-by-frame composition rendering, encoder backpressure gating, strict `VideoFrame.close()` & `AudioData.close()` lifecycle management, MP4 & WebM container muxing, real-time progress/FPS/ETA, and cooperative cancellation.
- **Built-in Demonstration Project (`THE LAST TRANSMISSION`)**
  - Procedurally synthesizes 100% original zero-copyright sci-fi video clips, stereo ambient score, and radio telemetry SFX with multi-track edits, transitions, effects, titles, and keyframes — fully editable, exportable, and resettable.

---

## Architecture Overview

FRAMEFORGE strictly isolates framework-agnostic media & editing engines (`src/core/*`, `src/media/*`, `src/shared/*`) from React presentation components (`src/features/*`, `src/components/*`). An automated unit test (`tests/unit/architecture.test.ts`) enforces zero React or UI imports in `src/core` and `src/media`.

```text
frameforge/
├── src/
│   ├── core/            # Framework-agnostic engines (ZERO React imports)
│   │   ├── time/        # Integer microseconds & rational FPS + SMPTE timecode
│   │   ├── project/     # Schema v1, presets, validation & migrations
│   │   ├── timeline/    # Tracks, clips, snap, ripple, Canvas 2D renderer
│   │   ├── animation/   # Keyframes, binary search O(log k), Cubic Bezier
│   │   ├── effects/     # 21 effect schemas + WebGL2 / Canvas 2D processor
│   │   ├── transitions/ # 8 transitions + adjacent/overlap timing windows
│   │   ├── composition/ # Unified Preview & Export frame compositor
│   │   ├── playback/    # Drift-free PlaybackClock & J-K-L shuttle
│   │   ├── audio/       # Web Audio mixer, fades, OfflineAudioContext export
│   │   ├── history/     # Command pattern undo/redo + transactions
│   │   └── export/      # WebCodecs + Mediabunny MP4/WebM export pipeline
│   ├── media/           # Browser media APIs & workers (ZERO React imports)
│   │   ├── capabilities/# WebCodecs / OPFS / WebGL2 runtime capability probe
│   │   ├── container/   # Magic-byte security + Mediabunny streaming demuxer
│   │   ├── decoding/    # WebCodecs VideoSampleSink LRU cache + HTMLVideo fallback
│   │   ├── thumbnails/  # Video filmstrip & image preview cache
│   │   ├── waveform/    # Multi-resolution peak extractor & IndexedDB cache
│   │   ├── storage/     # OPFS + IndexedDB + ObjectURL registry + packaging
│   │   ├── demo/        # Procedural media synthesizer (THE LAST TRANSMISSION)
│   │   └── workers/     # Dedicated ES module Web Workers
│   ├── shared/          # Pure types, presets, shortcuts, utilities
│   ├── stores/          # Zustand reactive bridge to core engines
│   ├── features/        # Project Hub, Media Library, Preview, Timeline, Inspector, Graph Editor, Export, Settings
│   ├── components/      # Dark NLE UI primitives & pointer-based resize handles
│   └── app/             # Router & workspace shell
├── tests/
│   ├── unit/            # Independent engine unit tests
│   ├── integration/     # Full editing & IndexedDB persistence workflow tests
│   ├── benchmarks/      # 600-clip / 1,200-keyframe latency benchmarks
│   └── e2e/             # Playwright real-browser end-to-end tests
└── docs/                # Architecture, TDRs, Engine Manual, Compatibility, Roadmap
```

---

## Getting Started

### Prerequisites

- **Node.js** 20+ (developed and verified on Node 24)
- **npm** 10+
- Modern desktop browser with WebCodecs support (Chrome / Edge 115+, Safari 17.4+, or Firefox 130+) for full local MP4/WebM export

### Installation & Development

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

### Production Build

```bash
npm run build
npm run preview
```

---

## Testing & Performance Benchmarks

```bash
# Run all unit, integration, and benchmark suites (Vitest)
npm test

# Run strict TypeScript typecheck
npm run typecheck

# Run Playwright real-browser E2E test suite
npx playwright install chromium
npm run test:e2e
```

### Measured Engine Benchmarks

Measured via `tests/benchmarks/engine.bench.test.ts` on Node v24.16.0 / Windows (Vitest 5.1.2):

| Benchmark Workload | Measured Latency | Complexity |
| :--- | :---: | :---: |
| Timeline viewport culling (600 clips across 5 tracks) | **0.0112 ms / frame** | `O(N)` scan, `O(V)` draw |
| Magnetic snapping against 600 clips (1,200 boundaries) | **0.0498 ms / drag** | `O(N)` |
| Composition layer & keyframe evaluation (600 clips / 1,200 keyframes) | **0.3881 ms / frame** | `O(C + K_active log K_active)` |
| 10,000 Cubic Bezier keyframe lookups over 1,000 keyframes | **17.50 ms total** (~1.75 µs/lookup) | `O(log k)` per lookup |
| 10 s @ 48 kHz audio 4-level waveform mip pyramid extraction | **16.59 ms** | `O(S)` |

---

## Documentation Index

- [System Architecture](docs/ARCHITECTURE.md) — Layering, data flows, memory ownership, worker boundaries
- [Technology Decision Records (TDRs)](docs/TDR.md) — Mediabunny vs. MP4Box.js vs. FFmpeg.wasm, Canvas 2D timeline, WebGL2 shaders, timebase, command history
- [Core Engine Reference Manual](docs/ENGINES.md) — Public APIs, algorithms, time/space complexity, limitations
- [Browser Compatibility & Risk Matrix](docs/COMPATIBILITY.md) — Progressive WebCodecs fallbacks and codec constraints
- [Implementation Roadmap](docs/ROADMAP.md) — Phased delivery ledger

---

## Known Limitations & Security

- **Codec availability depends on browser & OS**: Open-source Chromium builds without proprietary H.264/AAC encoders automatically recommend WebM (VP9/VP8 + Opus). Check **Settings → Browser Capability Report** for live probe results.
- **Memory & storage bounds**: Browser origin storage quotas vary by device; FRAMEFORGE monitors `navigator.storage.estimate()` and caps single-file imports at 2 GiB and bundled portable JSON packages at 40 MiB (larger projects export as manifest `.ffproj.json` with media relinking).
- **Untrusted media safety**: All user files undergo binary magic-byte inspection; HTML, scripts, and raw SVG files are rejected; no media is ever transmitted to remote servers.
