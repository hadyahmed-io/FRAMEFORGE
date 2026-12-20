# FRAMEFORGE — Technology Decision Records (TDRs)

This document records the key architectural and library evaluations performed in Phase 0 prior to implementation.

---

## TDR-001: Single-Package Modular Layout vs. Multi-Package Monorepo

- **Status:** Accepted
- **Context:** Section 6 emphasizes separating core editing engines from React while advising solo developers not to introduce unnecessary package-management or deployment complexity.
- **Decision:** Use a single Vite + TypeScript strict-mode repository with strict path-aliased domains (`@core/*`, `@media/*`, `@shared/*`, `@stores/*`, `@features/*`, `@components/*`) and an automated Vitest architectural boundary test verifying that `src/core/**` and `src/media/**` contain **zero** React, ReactDOM, or UI imports.
- **Consequences:**
  - Zero workspace symlink issues across operating systems and synced folders.
  - Instant Vite HMR and native `new Worker(new URL(..., import.meta.url), { type: 'module' })` resolution.
  - Same architectural decoupling as a monorepo; trivial to extract `src/core` into an npm package later.

---

## TDR-002: Media Container Demuxing & Muxing — Mediabunny vs. MP4Box.js vs. mp4-muxer vs. FFmpeg.wasm

- **Status:** Accepted
- **Evaluation Criteria:** Browser compatibility, containers, codecs, memory profile, worker compatibility, API stability, license, bundle size, and WebCodecs integration.

| Criterion | **Mediabunny** (Selected) | `mp4-muxer` / `webm-muxer` | `mp4box.js` | `@ffmpeg/ffmpeg` (WASM) |
| :--- | :--- | :--- | :--- | :--- |
| **Maintenance** | Active, modern WebCodecs standard (same author as `mp4-muxer`) | Officially deprecated in favor of Mediabunny | Maintenance mode; pre-WebCodecs API | Active, heavy WASM runtime |
| **Containers** | Read + Write: MP4, MOV, WebM, MKV, WAV, MP3, Ogg, FLAC, ADTS | Write-only (MP4 or WebM separately) | MP4 / ISOBMFF only | Broad, software-only |
| **WebCodecs Synergy** | Native (`EncodedVideoPacketSource`, `VideoSampleSink`, `CanvasSource`, `AudioBufferSource`, `StreamTarget`) | Manual `EncodedVideoChunk` glue | High manual boilerplate | Does not leverage browser hardware WebCodecs |
| **Memory Model** | Streaming `BlobSource` / `StreamTarget` (bounded RAM) | In-memory or manual callbacks | Progressive buffer | Requires ~30MB WASM + SharedArrayBuffer (COOP/COEP) + full files in WASM MEMFS |
| **Bundle Size** | Tree-shakable, ~10–25 KB gzipped, zero deps | ~8 KB | ~70 KB | ~30+ MB WASM binary download |
| **Worker Support** | Full (browser + Web Workers) | Full | Partial | Requires COOP/COEP headers for multi-threading |
| **License** | MPL-2.0 (permissive file-level copyleft, commercial-friendly) | MIT | BSD-3-Clause | LGPL/GPL depending on build |

- **Decision:** Adopt **`mediabunny`** as the primary container demuxer/muxer and WebCodecs bridge.
  - Pair with explicit `VideoEncoder.isConfigSupported()` / `AudioEncoder.isConfigSupported()` / `VideoDecoder.isConfigSupported()` probing.
  - Retain `HTMLVideoElement` + `HTMLAudioElement` as the zero-dependency playback fallback when WebCodecs decoding is unsupported for a specific codec/browser.
  - Avoid shipping a 30 MB FFmpeg.wasm bundle by default; instead, report exact browser codec/container capabilities honestly in Settings and offer supported WebCodecs containers (MP4 H.264/AAC or WebM VP9/VP8/Opus) plus an explicit compatibility explanation when a browser lacks hardware/software WebCodecs encoders.

---

## TDR-003: Timeline Rendering — Dedicated Canvas 2D Engine vs. DOM/React Nodes

- **Status:** Accepted
- **Context:** Professional timelines contain hundreds of clips, multi-resolution audio waveforms, video filmstrip thumbnails, keyframe diamonds, snap guides, and a 60fps playhead. Rendering thousands of DOM nodes via React causes severe layout thrashing during zoom, scroll, and clip dragging.
- **Decision:** Render the timeline ruler, tracks, clips, waveforms, thumbnail strips, transition overlaps, selection marquee, snap guidelines, and playhead inside a high-DPI **Canvas 2D engine** (`TimelineCanvasRenderer`) with:
  - Viewport horizontal & vertical culling (`O(log N + visible)`).
  - Pointer Events hit-testing (`hitTest(x, y)` returning exact clip body, left trim handle, right trim handle, transition zone, or ruler).
  - Dirty-flag `requestAnimationFrame` batching independent of React state updates.
  - React renders only the structural track header rail (mute/solo/lock/hide/height controls) and toolbar controls.

---

## TDR-004: Internal Time Representation — Integer Microseconds + Rational Frame Rates

- **Status:** Accepted
- **Context:** Floating-point seconds (`0.1 + 0.2 !== 0.3`) cause frame jitter, off-by-one trim gaps, and audio/video drift at NTSC fractional rates (`23.976`, `29.97`, `59.94`).
- **Decision:** Store all timeline positions, durations, source in/out points, keyframe timestamps, and transition durations as **integer microseconds** (`1s = 1_000_000 µs`). Project frame rates are stored as reduced rational pairs `{ numerator, denominator }`. Frame boundaries are always derived directly from integer frame indices.

---

## TDR-005: Visual Effects Pipeline — WebGL2 Accelerated Processor with Canvas 2D Fallback

- **Status:** Accepted
- **Context:** Per-pixel JavaScript loops (`getImageData`/`putImageData`) at 1920×1080 process >2 million pixels per frame and drop below 10 FPS on complex color grading + blur stacks.
- **Decision:** Implement a dual-backend `EffectPipeline`:
  - **Primary (WebGL2):** Ping-pong framebuffer shaders handling color adjustments (Brightness, Contrast, Saturation, Exposure, Temperature, Tint, Gamma, Highlights, Shadows), separable Gaussian/Box blur, unsharp mask sharpen, vignette, grayscale, sepia, invert, pixelation, crop, mirror, and flip on GPU in <2 ms per 1080p frame.
  - **Fallback (Canvas 2D):** Deterministic pixel/filter implementation used seamlessly in headless environments, software-only browsers, or unit tests where WebGL2 is unavailable.
  - Both backends implement the exact same effect parameter schema and deterministic stack order.

---

## TDR-006: Waveform & Thumbnail Processing — Dedicated Web Workers

- **Status:** Accepted
- **Context:** Extracting multi-resolution audio peaks across 10-minute audio files and decoding thumbnails would block main-thread editing interactions.
- **Decision:** Run peak downsampling (multiple zoom mip levels: 64, 256, 1024, 4096 samples/bin) inside a dedicated module Web Worker using transferable `Float32Array` buffers. Cache resulting peak pyramids and JPEG thumbnail blobs in IndexedDB keyed by asset ID.

---

## TDR-007: State Management & Undo/Redo — Command Pattern + Zustand Bridge

- **Status:** Accepted
- **Context:** Deep-cloning entire project objects on every slider drag or clip nudge wastes memory and breaks referential identity.
- **Decision:** Implement an independent `HistoryEngine` in `src/core/history` using explicit `Command` objects (`execute()`, `undo()`, `redo()`) with **transaction grouping** (`beginTransaction()` / `commitTransaction()`) and **coalescing** for continuous drags (e.g., scrubbing opacity or dragging a clip records one atomic undo entry upon pointer release). Zustand stores observe the engine cleanly via version ticks and slice selectors.

---

## TDR-008: Demonstration Project — Zero-Copyright Procedural Media Generation

- **Status:** Accepted
- **Context:** Section 23 requires a compelling, editable, exportable demonstration project (**THE LAST TRANSMISSION**) with real video clips, background music, SFX, animated titles, color grading, crossfade transitions, audio fades, and keyframes — without shipping copyrighted media.
- **Decision:** Build a deterministic procedural media synthesizer (`src/media/demo/demoProjectGenerator.ts`) that renders genuine multi-second video clips (using OffscreenCanvas/Canvas + Mediabunny WebCodecs encoding into real MP4/WebM blobs, or high-resolution animated video/canvas streams when offline encoding is unavailable) and genuine stereo WAV audio tracks (cinematic sci-fi synth pad/pulse music + radio transmission static/beep SFX generated via DSP synthesis into real RIFF/WAV files). All assets are stored in the real project storage layer with `isDemoAsset: true`, clearly badged in the Media Library, and resettable at any time.
