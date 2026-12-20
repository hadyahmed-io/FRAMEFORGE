# FRAMEFORGE — Browser Compatibility & Media Risk Assessment

## 1. Progressive Capability Strategy

FRAMEFORGE detects actual runtime capabilities at startup (`src/media/capabilities/capabilityDetector.ts`) and exposes a live **Browser Capability Report** in **Settings → Diagnostics**. It never assumes codec support merely because a browser exposes WebCodecs classes.

| Capability | Preferred Path | Fallback Path | When Unavailable |
| :--- | :--- | :--- | :--- |
| **Video Decoding** | WebCodecs `VideoDecoder` + `Mediabunny` demuxing | `HTMLVideoElement` with explicit seek-completion guard | Clear inline error + asset flagged unsupported |
| **Video Encoding (Export)** | WebCodecs `VideoEncoder` (probed via `isConfigSupported`: H.264/AVC → VP9 → VP8 → AV1) | Container auto-switch (e.g. MP4 → WebM VP9/VP8) | Export modal explains missing browser encoder & disables unsupported options honestly |
| **Audio Encoding (Export)** | WebCodecs `AudioEncoder` (AAC for MP4, Opus for WebM) | Uncompressed PCM / WAV fallback or alternate container | Honest UI warning; never exports silent broken audio pretending AAC succeeded |
| **Effects Acceleration** | WebGL2 ping-pong fragment shaders | Deterministic Canvas 2D software processor | Always available via Canvas 2D |
| **Large Binary Storage** | Origin Private File System (OPFS) | IndexedDB Blob Store | In-memory session warning + quota indicator |
| **Background Compute** | Dedicated Module Web Workers + `OffscreenCanvas` | Main-thread chunked async processing (`requestIdleCallback` / yielding) | Functional with responsive yielding |
| **Audio Mixing & Export** | Web Audio API (`AudioContext` + `OfflineAudioContext`) | Direct gain-controlled playback | Clearly reported in diagnostics |

---

## 2. Browser Support Matrix

| Feature | Chromium (Chrome / Edge 115+) | Firefox (130+) | Safari (17.4+) |
| :--- | :---: | :---: | :---: |
| Core Timeline / UI / IndexedDB | Full | Full | Full |
| OPFS Binary Storage | Full | Full | Full |
| WebGL2 Effect Pipeline | Full | Full | Full |
| Web Audio Mixing & Offline Render | Full | Full | Full |
| WebCodecs `VideoDecoder` / `VideoEncoder` | Full (H.264, VP8, VP9, AV1*) | Partial/Full (OS-dependent H.264, VP8/VP9) | Partial (H.264; limited VP9/Opus) |
| MP4 Export (H.264 + AAC) | Supported (OS/hardware dependent) | Hardware/OS dependent | Supported (H.264 + AAC) |
| WebM Export (VP9/VP8 + Opus) | Supported | Supported | Limited (prefer MP4 on Safari) |

*\*Availability of H.264 (AVC) and AAC encoders depends on OS codecs and browser licensing flags (e.g., Chromium open-source builds without proprietary codecs fall back cleanly to WebM VP9/VP8 + Opus).*

---

## 3. Identified Media Risks & Mitigations

1. **Risk: `VideoFrame` GPU Memory Leaks**
   - *Cause:* Unclosed `VideoFrame` objects quickly exhaust browser GPU memory and stall WebCodecs decoders.
   - *Mitigation:* Bounded LRU `VideoFrame` cache (evicting & calling `.close()` immediately), deterministic `try / finally` closing during export encoding, and cleanup hooks on project close / tab unload.
2. **Risk: Encoder Backpressure OOM on Long Exports**
   - *Cause:* Feeding frames faster than hardware/software encoders consume them balloons RAM.
   - *Mitigation:* Explicit queue depth gate (`while (encoder.encodeQueueSize > MAX_QUEUE) await flushTick()`), yielding between frames, and cooperative `AbortSignal` cancellation.
3. **Risk: Audio/Video Desync Over Time**
   - *Cause:* `setInterval` or uncalibrated `requestAnimationFrame` deltas drift from the hardware audio clock.
   - *Mitigation:* Central `PlaybackClock` anchors playback progress directly to `AudioContext.currentTime` (when audio is running) or monotonic `performance.now()` with explicit seek/rate re-anchoring.
4. **Risk: Fractional Frame Rate Rounding Gaps**
   - *Cause:* Storing clip start/duration in floating seconds produces micro-gaps when snapping or splitting at 23.976/29.97 fps.
   - *Mitigation:* Integer microsecond timebase (`1s = 1,000,000 µs`) and exact rational frame math.
5. **Risk: Storage Quota Exhaustion**
   - *Cause:* Importing large raw video files fills browser origin storage.
   - *Mitigation:* Live `navigator.storage.estimate()` tracking, explicit `QuotaExceededError` recovery UI, and storage cleanup tools in Settings.
