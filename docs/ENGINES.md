# FRAMEFORGE — Core Engine Reference Manual

This document specifies the design, public interfaces, internal algorithms, computational complexity, known limitations, and testing coverage for each independent engine in FRAMEFORGE.

---

## 1. Time & Project Model (`src/core/time`, `src/core/project`)

- **Purpose:** Guarantee frame-accurate, drift-free timing across integer (`24`, `25`, `30`, `50`, `60`) and fractional NTSC (`23.976`, `29.97`, `59.94`) frame rates, plus strict versioned schema validation and migrations.
- **Data Model:**
  - `Microseconds = number` (integer `1s = 1_000_000 µs`).
  - `RationalFrameRate = { numerator: number; denominator: number }` normalized by Euclidean GCD.
  - `ProjectDocument` (`format: "FRAMEFORGE"`, `version: 1`).
- **Key Algorithms & Complexity:**
  - `frameToMicroseconds(frameIndex, fps)` — `O(1)` direct multiplication from integer frame index (zero cumulative rounding drift).
  - `formatTimecode(us, fps)` — `O(1)` SMPTE Non-Drop-Frame (`:`) and Drop-Frame (`;`) formatter.
  - `validateAndMigrateProject(raw)` — `O(T + C + R)` single-pass validation pruning orphaned transitions referencing missing clips.
- **Tests:** `tests/unit/time.test.ts`, `tests/unit/securityAndPersistence.test.ts`.

---

## 2. Timeline Engine (`src/core/timeline`)

- **Purpose:** Maintain multi-track non-linear editing state (video, overlay, text, graphics, audio tracks) and high-FPS Canvas 2D timeline rendering decoupled from React.
- **Public Interface:** `addTrack`, `deleteTrack`, `reorderTracks`, `updateTrack`, `addClipToTimeline` (`overwrite` | `insert`), `removeClips` (standard & `ripple`), `moveClips`, `trimClipStart`, `trimClipEnd` (standard & `ripple`), `splitClipAtTime`, `duplicateClips`, `changeClipSpeed`, `replaceClipMedia`, `snapTimestamp`, `queryClipsInRange`, `queryActiveClipsAtTime`, `renderTimelineCanvas`, `hitTestTimeline`.
- **Complexity:**
  - Viewport culling (`queryClipsInRange`): `O(N)` zero-DOM linear pass; renders only visible clips (`O(V)` draw calls where `V ≪ N`).
  - Magnetic snapping (`snapTimestamp`): `O(N)` pass over unlocked clip edges, playhead, origin `0`, and timeline markers.
  - Space complexity: `O(T + C + K)` proportional to tracks, clips, and keyframes.
- **Known Limitations:** Clip-to-clip collision resolution operates on a single target track during placement (`overwrite`/`insert`). Multi-track linked A/V clip grouping is tracked on the post-v1 roadmap.
- **Tests:** `tests/unit/timeline.test.ts`, `tests/benchmarks/engine.bench.test.ts`.

---

## 3. Media Engine (`src/media/*`)

- **Purpose:** Untrusted file security validation, streaming container demuxing, capability-aware video decoding, multi-resolution audio waveform extraction, thumbnail strips, OPFS + IndexedDB persistence, and reference-counted `ObjectURL` lifecycle management.
- **Subsystems:**
  - **Security (`src/media/container/magicBytes.ts`):** Inspects raw binary header magic bytes; blocks raw `.svg`, `.html`, and script payloads even when renamed with video/image extensions; enforces 2 GiB safety limit.
  - **Demuxing (`src/media/container/metadata.ts`):** Uses `Mediabunny` streaming `Input` + `BlobSource` to inspect tracks, codecs, dimensions, sample rates, and packet-derived frame rates without buffering multi-GB files into RAM; marks unavailable metadata explicitly as `null`.
  - **Decoding (`src/media/decoding/index.ts`):** `MediaFrameProvider` prefers WebCodecs (`VideoSampleSink` / `VideoDecoder`) with a bounded 24-frame LRU `VideoSample` cache (explicit `.close()` on eviction and teardown) and falls back automatically to `HTMLVideoElement` with an explicit `seeked` completion promise.
  - **Waveforms (`src/media/waveform`, `src/media/workers/waveform.worker.ts`):** Transfers downmixed mono `Float32Array` zero-copy to a dedicated module Web Worker to build a 4-level peak mip pyramid (`64, 256, 1024, 4096` samples/bin) in `O(S)` time and `O(S / 64)` space, cached in IndexedDB.
  - **Storage (`src/media/storage`):** Writes binary media to OPFS when supported, falling back cleanly to IndexedDB Blob Store with `navigator.storage.estimate()` quota telemetry.
- **Tests:** `tests/unit/securityAndPersistence.test.ts`, `tests/unit/audio.test.ts`.

---

## 4. Playback Engine (`src/core/playback`)

- **Purpose:** Authoritative single playback clock coordinating preview rendering, timeline playhead, J-K-L shuttle speeds (`-4×`..`+4×`), frame stepping, and In/Out loop bounds.
- **Internal Algorithm:** Anchors `(anchorTimelineUs, anchorClockSec)` whenever playback starts, seeks, or changes speed; each `requestAnimationFrame` computes `anchorTimelineUs + (now - anchorClockSec) * rate`, preventing cumulative frame-delta drift.
- **Complexity:** `O(1)` per frame tick; `O(L)` listener fan-out.

---

## 5. Composition, Effects, Transitions & Text Engine (`src/core/composition`, `src/core/effects`, `src/core/transitions`)

- **Purpose:** Deterministic multi-layer compositing shared identically between real-time Preview and offline Export.
- **Supported Features:**
  - **21 Working Effects:** Brightness, Contrast, Saturation, Exposure, Temperature, Tint, Gamma, Highlights, Shadows, Gaussian Blur, Box Blur, Sharpen, Vignette, Grayscale, Sepia, Invert, Layer Opacity FX, Pixelate, Crop, Mirror, Flip.
  - **Dual Processing Backend:** WebGL2 GPU fragment shader pipeline (`EffectProcessor`) with deterministic Canvas 2D pixel/filter fallback (`applyEffectStackCanvas2D`).
  - **8 Transitions:** Crossfade, Fade to Black, Fade from Black, Film Dissolve, Wipe Left/Right/Up/Down supporting adjacent cut points, explicit overlaps, and In/Out edges.
  - **Text & Graphics:** Multi-line wrapped typography with font family, size, weight, letter spacing, line height, alignment, background panels, borders, drop shadows, plus procedural shapes (`rectangle`, `ellipse`, `line`, `lowerThirdBar`, `frameBorder`).
- **Complexity:** Layer evaluation is `O(C + K_active log K_active)`; GPU shader passes run in `O(W × H)` parallel fragment operations.
- **Tests:** `tests/unit/composition.test.ts`.

---

## 6. Animation & Keyframe Engine (`src/core/animation`)

- **Purpose:** Framework-independent keyframe interpolation engine supporting `linear`, `easeIn`, `easeOut`, `easeInOut`, `step`, and `cubicBezier`.
- **Internal Algorithm:**
  - `ClipAnimationTrackIndex` partitions and sorts keyframes per property once (`O(K log K)`).
  - Each frame evaluation runs binary search (`evaluateSortedKeyframes`) in **`O(log k)`** time and **`O(1)`** space.
  - Cubic Bezier curves invert `X(t) = progress` via bounded Newton-Raphson (6 iterations) with a 16-step bisection fallback for flat tangents (`O(1)` bounded iterations).
- **Tests:** `tests/unit/animation.test.ts`, `tests/benchmarks/engine.bench.test.ts`.

---

## 7. Audio Engine (`src/core/audio`)

- **Purpose:** Real-time multi-track Web Audio mixing and sample-accurate offline mixdown for export.
- **Architecture:**
  - Single managed `AudioContext` connected through `AudioBufferSourceNode → GainNode → StereoPannerNode → MasterGain → AnalyserNode (VU meter) → destination`.
  - Pure gain evaluator (`evaluateClipEffectiveGain`) models track mute/solo, clip mute, fade-in/fade-out curves (`linear`, `exponential`, `logarithmic`, `sCurve`), and keyframed volume/pan automation.
  - `renderProjectAudioMixdown` uses `OfflineAudioContext` with the identical automation math so exported audio matches preview playback.
- **Known Limitations:** Reverse shuttle playback (`rate < 0`) mutes live audio monitoring. Very large uncompressed audio files (> 80 MB) skip full-file waveform pre-decoding to guard browser RAM.
- **Tests:** `tests/unit/audio.test.ts`.

---

## 8. History Engine (`src/core/history`)

- **Purpose:** Reliable Undo/Redo with grouped transactions and continuous-edit coalescing.
- **Internal Algorithm:** Command stack capped at 200 entries; continuous slider/drag edits sharing a `coalesceKey` within 550 ms merge into a single undoable command; nested transactions commit atomically via `CompoundTransactionCommand` and roll back cleanly on abort.
- **Complexity:** `O(1)` push/undo/redo amortized; space bounded by `maxDepth`.
- **Tests:** `tests/unit/history.test.ts`.

---

## 9. Export Engine (`src/core/export`)

- **Purpose:** Render the edited project frame-by-frame into genuine `.mp4` or `.webm` video files entirely client-side.
- **Pipeline:**
  1. Validate configuration & container/codec compatibility (`validateExportConfiguration`).
  2. Probe actual browser encoder support via `VideoEncoder.isConfigSupported()` and `AudioEncoder.isConfigSupported()`.
  3. Mix multi-track audio with `OfflineAudioContext`, slice into `AudioData` chunks, encode with WebCodecs `AudioEncoder`, and close every `AudioData` in `finally`.
  4. Render every timeline frame at exact `frameToMicroseconds(i, fps)` using `CompositionRenderer`, construct `VideoFrame`, respect encoder backpressure (`encodeQueueSize <= 6`), encode via `VideoEncoder`, and call `videoFrame.close()` in `finally`.
  5. Convert `EncodedVideoChunk` / `EncodedAudioChunk` to `Mediabunny` `EncodedPacket`, interleave into `Mp4OutputFormat` (`fastStart: 'in-memory'`) or `WebMOutputFormat`, and finalize.
  6. Honor `AbortSignal` cancellation and close all encoders/renderers/decoders deterministically.
- **Tests:** `tests/unit/export.test.ts`, `tests/e2e/editor.spec.ts`.
