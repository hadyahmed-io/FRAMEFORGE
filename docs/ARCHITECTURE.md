# FRAMEFORGE — System Architecture & Technical Specification

> **Core Principle:** Build a real editing engine, not an impressive-looking interface that pretends to edit videos.

---

## 1. Executive Overview

FRAMEFORGE is a local-first, browser-based non-linear video editor (NLE) engineered in strict TypeScript and React 19. Its architecture cleanly separates deterministic, framework-agnostic media & editing engines (`src/core/*`, `src/media/*`, `src/shared/*`) from the React presentation layer (`src/features/*`, `src/components/*`, `src/stores/*`).

```mermaid
flowchart TB
    subgraph UI["Presentation Layer (React 19 + Tailwind CSS + Canvas 2D)"]
        Hub["Project Hub"]
        MediaUI["Media Library Panel"]
        PreviewUI["Preview Monitor"]
        TimelineUI["Canvas 2D Timeline Workspace"]
        InspectorUI["Context Inspector & Graph Editor"]
        ExportUI["Export Dialog & Capability Report"]
    end

    subgraph Bridge["State & Command Bridge (Zustand + History)"]
        ProjectStore["useProjectStore"]
        EditorStore["useEditorStore"]
        MediaStore["useMediaStore"]
        History["HistoryEngine (Command Pattern + Transactions)"]
    end

    subgraph Core["Framework-Agnostic Core Engines (src/core — ZERO React imports)"]
        Time["TimeEngine (Integer Microseconds + Rational FPS)"]
        Timeline["TimelineEngine (Tracks, Clips, Snap, Ripple, Spatial Index)"]
        Animation["AnimationEngine (Keyframes, Binary Search, Cubic Bezier)"]
        Effects["EffectEngine (20+ Color/Blur/Image Shaders & 2D Ops)"]
        Transitions["TransitionEngine (Crossfade, Fades, Dissolve, Wipe)"]
        Composition["CompositionEngine (Deterministic Layer Compositor)"]
        Playback["PlaybackClock (RAF + AudioContext Sync)"]
        Audio["AudioEngine (Managed AudioContext + Mixer + Offline Render)"]
        Export["ExportEngine (Frame-by-Frame WebCodecs + Mediabunny Mux)"]
    end

    subgraph Media["Browser Media, Worker & Persistence Layer (src/media)"]
        Cap["CapabilityDetector (isConfigSupported, OPFS, WebGL2)"]
        Container["ContainerLayer (Mediabunny Demux / Mux + Magic-Byte Validator)"]
        Decode["VideoDecodePool (WebCodecs VideoDecoder + HTMLVideoElement Fallback)"]
        Storage["StorageEngine (IndexedDB Metadata + OPFS Blobs + URL Registry)"]
        Workers["Web Workers (Waveform, Thumbnails, Metadata)"]
        Demo["Procedural Media Generator (THE LAST TRANSMISSION)"]
    end

    UI --> Bridge
    Bridge --> Core
    Core --> Media
```

---

## 2. Strict Layering & Dependency Rules

To guarantee that every editing engine can be unit-tested in isolation and reused across both real-time preview and offline export, FRAMEFORGE enforces strict unidirectional module boundaries:

1. **`src/shared/`**: Pure data types, branded time units (`Microseconds`), constants, schema validators, keyboard shortcut registry, and pure math helpers. Imports nothing from other internal layers.
2. **`src/core/`**: Pure editing engines (`time`, `project`, `timeline`, `animation`, `effects`, `transitions`, `composition`, `playback`, `audio`, `history`, `export`). May import from `src/shared` and `src/media` interfaces. **MUST NEVER import from `react`, `react-dom`, `zustand`, or `src/features`.** Verified by an automated architecture boundary test.
3. **`src/media/`**: Browser media APIs (`WebCodecs`, `Mediabunny`, `Web Audio`, `OPFS`, `IndexedDB`, `Web Workers`, `ObjectURL` lifecycle management). **MUST NEVER import from `react` or `src/features`.**
4. **`src/stores/`**: Thin Zustand reactive adapters that hold live engine instances, dispatch commands through `HistoryEngine`, and emit fine-grained snapshots to React components without triggering full-tree rerenders on every animation frame.
5. **`src/features/` & `src/components/`**: React 19 UI panels, Canvas 2D timeline host, Preview canvas host, Inspector controls, Graph Editor, Export modal, and resizable desktop layout.

---

## 3. Core Time Model (`src/core/time`)

Floating-point seconds (`number` in seconds) accumulate drift when stepping frames, splitting clips at fractional frame rates (`23.976` = `24000/1001`, `29.97` = `30000/1001`, `59.94` = `60000/1001`), or synchronizing 48 kHz audio samples against 30 fps video frames.

FRAMEFORGE uses **integer microseconds (`µs`)** as its canonical internal timebase (`1 second = 1,000,000 µs`), paired with **rational frame rates**:

```ts
export type Microseconds = number; // Safe integer up to ~285 years (Number.MAX_SAFE_INTEGER µs)

export interface RationalFrameRate {
  readonly numerator: number;   // e.g. 24000, 30, 60000
  readonly denominator: number; // e.g. 1001, 1, 1001
}
```

### Conversion Guarantees
- **Frame index → Microseconds:** `Math.round((frame * 1_000_000 * fps.denominator) / fps.numerator)` — computed from the integer frame index rather than repeated addition, completely eliminating cumulative drift.
- **Microseconds → Frame index:** `Math.floor((us * fps.numerator + 500_000 * fps.denominator) / (1_000_000 * fps.denominator))` (nearest) or `Math.floor((us * fps.numerator) / (1_000_000 * fps.denominator))` (containing frame).
- **Source Time Mapping:** For a clip at `timelineStart`, `sourceIn`, `playbackRate`, a timeline timestamp `t` maps to:
  `sourceTime = sourceIn + Math.round((t - timelineStart) * playbackRate)`.
- **SMPTE Timecode Formatting:** Supports both Non-Drop-Frame (`HH:MM:SS:FF`) and Drop-Frame (`HH:MM:SS;FF` for 29.97/59.94) display.

---

## 4. Data Flow: Real-Time Preview vs. Deterministic Export

A foundational rule of FRAMEFORGE is **Single Composition Pipeline**: Preview and Export both execute `CompositionEngine.renderFrame(state, timeUs, targetCtx, frameProvider, renderOptions)`.

```mermaid
sequenceDiagram
    participant Clock as PlaybackClock / ExportLoop
    participant Comp as CompositionEngine
    participant Anim as AnimationEngine
    participant Decode as FrameProvider (WebCodecs / Fallback)
    participant FX as EffectEngine (WebGL2 / 2D)
    participant Target as Preview Canvas / VideoEncoder

    Clock->>Comp: evaluateAt(timeUs)
    Comp->>Comp: Find active clips sorted by track order (bottom -> top)
    Comp->>Anim: Evaluate animated Transform, Opacity, Effect params at clip-local time
    Comp->>Decode: Acquire source VideoFrame / ImageBitmap for sourceTimeUs
    Comp->>FX: Process clip effect stack deterministically in array order
    Comp->>Comp: Evaluate active Transitions (Crossfade, Fade, Dissolve, Wipe)
    Comp->>Target: Composite layers + Text/Graphics overlays onto target surface
    Decode-->>Decode: Release/close transient VideoFrames per LRU budget
```

### Why Preview and Export Match
- Preview only varies `renderScale` (`1.0` Full, `0.5` Half, `0.25` Quarter).
- Transform coordinates, text font sizes, effect radii, and transition progress are normalized against the **project reference resolution** and scaled uniformly by `renderScale`, ensuring identical visual layout at Full, Half, Quarter, and final Export resolutions.

---

## 5. Worker Boundaries & Memory Ownership

| Task | Execution Context | Data Transfer Strategy | Resource Lifecycle |
| :--- | :--- | :--- | :--- |
| Waveform peak extraction | Dedicated Web Worker (`waveform.worker.ts`) | Transferable `Float32Array` channel buffers | Input PCM detached after transfer; multi-res peaks cached in IndexedDB |
| Image/Video thumbnail downscaling | Worker (`OffscreenCanvas`) or main-thread fallback | `ImageBitmap` / JPEG `Blob` | Cached in IndexedDB + bounded LRU `ObjectURL` cache |
| Container demuxing & metadata | `Mediabunny` streaming `BlobSource` | Chunked slice reads (never reads full multi-GB file into RAM) | `Input.dispose()` immediately after inspection or track close |
| Video decoding | WebCodecs `VideoDecoder` + bounded LRU `VideoFrame` cache (max 24 frames) | Zero-copy GPU-backed `VideoFrame` | Explicit `frame.close()` on eviction, seek invalidation, and teardown |
| Video/Audio encoding & muxing | WebCodecs `VideoEncoder` / `AudioEncoder` + `Mediabunny` `Output` | Backpressure gate (`encodeQueueSize <= 8`), chunked output (`StreamTarget` / `BufferTarget`) | Explicit `VideoFrame.close()` and `AudioData.close()` immediately after `encode()` |

---

## 6. Storage & Persistence Architecture

1. **IndexedDB (`frameforge-db`)**:
   - `projects` store: Versioned `ProjectDocument` metadata, tracks, clips, effects, keyframes, transitions, and workspace settings.
   - `backups` store: Rolling last-5 automatic backup snapshots per project for crash recovery.
   - `assets_meta` store: `MediaAsset` metadata, waveform peaks, thumbnail blobs.
   - `assets_blob_fallback` store: Fallback binary storage when OPFS is unavailable (e.g., private browsing or restricted contexts).
2. **Origin Private File System (OPFS)**:
   - Preferred storage for imported video/audio/image binary payloads (`/frameforge/assets/<assetId>`).
   - Avoids copying huge Blobs through IndexedDB structured-clone transactions.
   - Monitors `navigator.storage.estimate()` and surfaces real storage usage and quota warnings in the status bar and settings.
3. **ObjectURL Registry (`ObjectUrlManager`)**:
   - Reference-counted `URL.createObjectURL()` cache; every acquired URL has an explicit release/revoke lifecycle and automatic cleanup on project switch or asset removal.

---

## 7. Security & Untrusted Media Handling

Every imported file is treated as untrusted input:
- **Magic-byte sniffing** validates container signatures (`ftyp` for MP4/MOV, `1A 45 DF A3` for WebM/MKV, `RIFF`/`WAVE`, `ID3`/`FF FB` for MP3, `OggS`, `fLaC`, `PNG`, `JPEG`, `WEBP`, `GIF`) rather than trusting filename extensions.
- **SVG & HTML rejection / sandboxing**: Raw SVG or HTML files are rejected from unsafe DOM injection; only rasterized safe image decoding (`createImageBitmap`) is permitted for graphics.
- **Size & resource guards**: Configurable per-file and total memory limits prevent OOM crashes; corrupt containers fail cleanly with user-actionable diagnostics.
- **100% Local-First**: Zero network uploads of user files or project data.

---

## 8. First Vertical Slice & Phased Delivery

- **Vertical Slice 1 (Phase 1):** Bootable Vite + React 19 dark NLE workspace, project creation with presets, persistent IndexedDB project library, and passing Vitest suite.
- **Vertical Slice 2 (Phase 2–4):** Real media import + metadata/thumbnails/waveforms → Canvas 2D multi-track timeline editing → Real-time synchronized preview playback.
- **Vertical Slice 3 (Phase 5–7):** Effects, transitions, text/graphics, keyframe Graph Editor, Web Audio mixer, Command Undo/Redo, autosave, and procedural Demo Project (**THE LAST TRANSMISSION**).
- **Vertical Slice 4 (Phase 8–9):** Real WebCodecs + Mediabunny MP4/WebM export with progress/cancellation, capability report, Playwright E2E tests, performance benchmarks, and full documentation.
