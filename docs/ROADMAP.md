# FRAMEFORGE — Implementation Roadmap & Engineering Status Ledger

## Phase Completion Status

| Phase | Scope | Status | Verification |
| :---: | :--- | :---: | :--- |
| **Phase 0** | Technical Feasibility, Architecture, TDRs, Compatibility, Domain Models | **Completed** | `docs/ARCHITECTURE.md`, `docs/TDR.md`, `docs/COMPATIBILITY.md` |
| **Phase 1** | Vite + React 19 + TS strict + Tailwind v4 + Dark NLE Layout + Project Hub + IndexedDB | **Completed** | `tsc --noEmit`, `vite build`, IndexedDB persistence verified |
| **Phase 2** | Media Library, Magic-byte security validation, Mediabunny metadata, Thumbnails, Waveforms (Worker), OPFS/IDB Storage, Relinking | **Completed** | `tests/unit/securityAndPersistence.test.ts`, `tests/integration/workflow.test.ts` |
| **Phase 3** | Timeline Engine (microsecond timebase, rational FPS, tracks, clips, trim/split/move/snap/ripple/insert/overwrite) + Canvas 2D Renderer | **Completed** | `tests/unit/time.test.ts`, `tests/unit/timeline.test.ts`, 600-clip benchmark |
| **Phase 4** | Playback Clock, Frame Stepping, J-K-L Shuttle, WebCodecs + HTMLVideoElement Decoder Pool, Preview Quality (Full/Half/Quarter) | **Completed** | Drift-free `PlaybackClock`, `MediaFrameProvider`, `PreviewMonitor` |
| **Phase 5** | Unified Composition Engine, WebGL2 + 2D Effect Stack (21 effects), Transitions (8 types), Text & Graphics Overlays + Templates | **Completed** | `tests/unit/composition.test.ts`, shared preview/export compositor |
| **Phase 6** | Keyframe Animation Engine (6 interpolations incl. Cubic Bezier) + Graph Editor + Web Audio Engine (Mixer, Fades, Automation, Offline Render) | **Completed** | `tests/unit/animation.test.ts`, `tests/unit/audio.test.ts` |
| **Phase 7** | Command History Engine (Undo/Redo + Transactions + Coalescing), Autosave & Backups, Schema Validation/Migration, Project Packaging, Demo Project (**THE LAST TRANSMISSION**) | **Completed** | `tests/unit/history.test.ts`, `tests/integration/workflow.test.ts` |
| **Phase 8** | WebCodecs + Mediabunny MP4/WebM Export Pipeline, Capability Probing, Backpressure, Cancellation, Progress Reporting, Settings Diagnostics | **Completed** | `tests/unit/export.test.ts`, `tests/e2e/editor.spec.ts` |
| **Phase 9** | Keyboard Shortcut Manager, Resizable Workspace Persistence, Performance Benchmarks, Playwright E2E Suite, Accessibility, Full Documentation | **Completed** | `README.md`, `docs/ENGINES.md`, Vitest + Playwright verification |

---

## Known Limitations & Post-v1 Roadmap

### Known Browser & Platform Limitations
- **Codec Support Matrix**: Hardware/software H.264 (`avc`) and `aac` encoders depend on browser vendor and OS licensing; open-source Chromium builds automatically select WebM (`vp9`/`vp8` + `opus`).
- **Large File Memory Guards**: Waveform extraction skips full-file decoding above 80 MiB; portable JSON bundling caps embedded media at 40 MiB (manifest-only export + relinking handles arbitrarily large projects).
- **Reverse Shuttle Audio**: Reverse playback (`J` key / negative rate) mutes live Web Audio playback while smoothly scrubbing preview frames.

### Post-v1 Priorities
1. Linked A/V compound clips & nested sequences.
2. Streaming export output directly to disk via File System Access API (`StreamTarget` -> `FileSystemWritableFileStream`) for multi-hour 4K timelines.
3. Multi-pass separable WebGL2 Gaussian blur & LUT (`.cube`) color grading import.
4. Custom AudioWorklet real-time compressor/EQ track inserts.
