import type {
  AudioFadeCurve,
  Clip,
  MediaAsset,
  Microseconds,
  ProjectDocument,
  Track,
} from '@shared/types';
import { clamp } from '@shared/utils';
import { ClipAnimationTrackIndex } from '@core/animation';
import { usToSeconds } from '@core/time';
import { globalObjectUrlManager, loadAssetBlob } from '@media/storage';

/** Files above 25 MiB stream directly via HTMLMediaElement + MediaElementAudioSourceNode
 *  instead of allocating gigabytes of PCM via decodeAudioData(). */
const STREAMING_AUDIO_THRESHOLD_BYTES = 25 * 1024 * 1024;

/**
 * Evaluates normalized fade envelope gain in [0, 1] for a given curve.
 * Pure & deterministic — shared by real-time scheduling and offline export mixdown.
 */
export function evaluateFadeCurve(progress: number, curve: AudioFadeCurve): number {
  const t = clamp(progress, 0, 1);
  switch (curve) {
    case 'linear':
      return t;
    case 'exponential':
      return t * t;
    case 'logarithmic':
      return Math.sqrt(t);
    case 'sCurve':
      return t * t * (3 - 2 * t);
  }
}

/**
 * Computes effective linear audio gain for a clip at `timelineTimeUs`, factoring in:
 * - Track mute & solo rules
 * - Clip mute
 * - Animated volume keyframes
 * - Fade-in & Fade-out curves
 * - Track gain multiplier
 */
export function evaluateClipEffectiveGain(
  clip: Clip,
  track: Track,
  anyAudioTrackSolo: boolean,
  timelineTimeUs: Microseconds
): number {
  if (clip.audio.muted || track.muted) return 0;
  if (anyAudioTrackSolo && !track.solo) return 0;

  const localUs = timelineTimeUs - clip.timelineStartUs;
  if (localUs < 0 || localUs > clip.durationUs) return 0;

  const anim = new ClipAnimationTrackIndex(clip.keyframes);
  let gain = clamp(anim.evaluate('volume', localUs, clip.audio.volume), 0, 2);
  gain *= clamp(track.volume, 0, 2);

  if (clip.audio.fadeInUs > 0 && localUs < clip.audio.fadeInUs) {
    const p = localUs / clip.audio.fadeInUs;
    gain *= evaluateFadeCurve(p, clip.audio.fadeInCurve);
  }

  const remaining = clip.durationUs - localUs;
  if (clip.audio.fadeOutUs > 0 && remaining < clip.audio.fadeOutUs) {
    const p = remaining / clip.audio.fadeOutUs;
    gain *= evaluateFadeCurve(p, clip.audio.fadeOutCurve);
  }

  return clamp(gain, 0, 4);
}

/**
 * Computes effective stereo pan in [-1, 1] combining clip animated pan and track pan.
 */
export function evaluateClipEffectivePan(
  clip: Clip,
  track: Track,
  timelineTimeUs: Microseconds
): number {
  const localUs = clamp(timelineTimeUs - clip.timelineStartUs, 0, clip.durationUs);
  const anim = new ClipAnimationTrackIndex(clip.keyframes);
  const clipPan = anim.evaluate('pan', localUs, clip.audio.pan);
  return clamp(clipPan + track.pan, -1, 1);
}

interface ScheduledBufferNode {
  readonly kind: 'buffer';
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  readonly panner: StereoPannerNode;
  readonly clipId: string;
}

interface ScheduledStreamNode {
  readonly kind: 'stream';
  readonly mediaEl: HTMLMediaElement;
  readonly source: MediaElementAudioSourceNode;
  readonly gain: GainNode;
  readonly panner: StereoPannerNode;
  readonly urlKey: string;
  readonly startTimer: ReturnType<typeof setTimeout> | null;
  readonly stopTimer: ReturnType<typeof setTimeout> | null;
  readonly clipId: string;
}

type ActiveAudioNode = ScheduledBufferNode | ScheduledStreamNode;

/**
 * Managed Web Audio API Engine.
 * - Uses a SINGLE AudioContext (lazily created/resumed on user interaction).
 * - Small/medium audio assets (<= 25 MiB): decoded AudioBufferSourceNode for zero-jitter multi-clip mixing.
 * - Large media assets (> 25 MiB, e.g., 500 MB 1080p episodes): zero-copy streaming HTMLAudioElement
 *   connected through MediaElementAudioSourceNode -> GainNode -> StereoPannerNode -> MasterGain -> AnalyserNode.
 * - Uses monotonic session tokens so async setups never leak ghost audio after pause/seek.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private readonly bufferCache = new Map<string, AudioBuffer>();
  private readonly pendingDecodes = new Map<string, Promise<AudioBuffer | null>>();
  private activeNodes: ActiveAudioNode[] = [];
  private playbackSessionId = 0;
  private masterVolume = 1;
  private masterMuted = false;

  get audioContext(): AudioContext | null {
    return this.ctx;
  }

  get currentTimeSeconds(): number | null {
    if (!this.ctx || this.ctx.state !== 'running') return null;
    return this.ctx.currentTime;
  }

  async ensureContext(): Promise<AudioContext | null> {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      typeof AudioContext !== 'undefined'
        ? AudioContext
        : (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterMuted ? 0 : this.masterVolume;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = clamp(volume, 0, 2);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(
        this.masterMuted ? 0 : this.masterVolume,
        this.ctx.currentTime
      );
    }
  }

  setMasterMuted(muted: boolean): void {
    this.masterMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(
        this.masterMuted ? 0 : this.masterVolume,
        this.ctx.currentTime
      );
    }
  }

  /**
   * Returns instantaneous peak meter levels [0..1] for UI VU meter readout.
   */
  getMeterLevel(): number {
    if (!this.analyser || this.activeNodes.length === 0) return 0;
    const data = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]!);
      if (a > peak) peak = a;
    }
    return clamp(peak, 0, 1);
  }

  async preloadAssetAudio(asset: MediaAsset): Promise<AudioBuffer | null> {
    if (asset.metadata.fileSize > STREAMING_AUDIO_THRESHOLD_BYTES) {
      return null;
    }
    if (this.bufferCache.has(asset.id)) {
      return this.bufferCache.get(asset.id)!;
    }
    const inflight = this.pendingDecodes.get(asset.id);
    if (inflight) return inflight;

    const promise = (async () => {
      if (!asset.metadata.hasAudio && asset.category !== 'audio') return null;
      const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
      if (!blob || blob.size > STREAMING_AUDIO_THRESHOLD_BYTES) return null;
      const ctx = await this.ensureContext();
      if (!ctx) return null;
      try {
        const ab = await blob.arrayBuffer();
        const decoded = await ctx.decodeAudioData(ab.slice(0));
        this.bufferCache.set(asset.id, decoded);
        return decoded;
      } catch {
        return null;
      }
    })();

    this.pendingDecodes.set(asset.id, promise);
    try {
      return await promise;
    } finally {
      this.pendingDecodes.delete(asset.id);
    }
  }

  evictAsset(assetId: string): void {
    this.bufferCache.delete(assetId);
  }

  stopAll(): void {
    this.playbackSessionId += 1;
    for (const node of this.activeNodes) {
      if (node.kind === 'buffer') {
        try {
          node.source.stop();
        } catch {
          // Ignore already-stopped source
        }
        node.source.disconnect();
        node.gain.disconnect();
        node.panner.disconnect();
      } else {
        if (node.startTimer) clearTimeout(node.startTimer);
        if (node.stopTimer) clearTimeout(node.stopTimer);
        node.mediaEl.pause();
        node.mediaEl.removeAttribute('src');
        node.mediaEl.load();
        node.source.disconnect();
        node.gain.disconnect();
        node.panner.disconnect();
        globalObjectUrlManager.release(node.urlKey);
      }
    }
    this.activeNodes = [];
  }

  /**
   * Schedules all audible clips from `startTimelineUs` forward at `playbackRate`.
   * Negative playback rates mute live audio (standard NLE shuttle behavior).
   */
  async startPlayback(
    project: ProjectDocument,
    startTimelineUs: Microseconds,
    playbackRate: number
  ): Promise<void> {
    this.stopAll();
    const sessionId = this.playbackSessionId;
    if (playbackRate <= 0) return;

    const ctx = await this.ensureContext();
    if (!ctx || !this.masterGain || sessionId !== this.playbackSessionId) return;

    const trackMap = new Map(project.tracks.map((t) => [t.id, t]));
    const assetMap = new Map(project.assets.map((a) => [a.id, a]));
    const anySolo = project.tracks.some((t) => t.solo);

    const audibleClips = project.clips.filter((clip) => {
      if (!clip.assetId || clip.audio.muted) return false;
      const track = trackMap.get(clip.trackId);
      if (!track || track.muted || (anySolo && !track.solo)) return false;
      if (clip.timelineStartUs + clip.durationUs <= startTimelineUs) return false;
      const asset = assetMap.get(clip.assetId);
      return Boolean(asset && (asset.category === 'audio' || asset.metadata.hasAudio));
    });

    const decodedBuffers = new Map<string, AudioBuffer>();
    const streamBlobs = new Map<string, Blob>();

    await Promise.all(
      audibleClips.map(async (clip) => {
        const asset = assetMap.get(clip.assetId!);
        if (!asset) return;
        if (asset.metadata.fileSize > STREAMING_AUDIO_THRESHOLD_BYTES) {
          const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
          if (blob) streamBlobs.set(asset.id, blob);
          return;
        }
        const buf = await this.preloadAssetAudio(asset);
        if (buf) {
          decodedBuffers.set(asset.id, buf);
        } else {
          // Fallback to streaming HTMLMediaElement if decodeAudioData rejected container
          const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
          if (blob) streamBlobs.set(asset.id, blob);
        }
      })
    );

    // Abort immediately if user paused or seeked while assets were loading!
    if (sessionId !== this.playbackSessionId) return;

    const nowCtx = ctx.currentTime + 0.015;

    for (const clip of audibleClips) {
      const track = trackMap.get(clip.trackId);
      if (!track || !clip.assetId) continue;

      const clipEndUs = clip.timelineStartUs + clip.durationUs;
      const effectiveStartTimelineUs = Math.max(startTimelineUs, clip.timelineStartUs);
      const delaySec = (effectiveStartTimelineUs - startTimelineUs) / (1_000_000 * playbackRate);
      const clipOffsetTimelineUs = effectiveStartTimelineUs - clip.timelineStartUs;
      const sourceOffsetSec = usToSeconds(clip.sourceInUs + clipOffsetTimelineUs * clip.playbackRate);
      const remainingTimelineUs = clipEndUs - effectiveStartTimelineUs;
      const sourcePlayDurationSec = usToSeconds(remainingTimelineUs * clip.playbackRate);
      const playDurationCtx = remainingTimelineUs / (1_000_000 * playbackRate);

      if (sourcePlayDurationSec <= 0.005) continue;

      const buffer = decodedBuffers.get(clip.assetId);
      if (buffer) {
        if (sourceOffsetSec >= buffer.duration) continue;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = clamp(clip.playbackRate * playbackRate, 0.1, 8);

        const gainNode = ctx.createGain();
        const pannerNode = ctx.createStereoPanner();
        const startAtCtx = nowCtx + delaySec;

        scheduleAutomationCurve(
          gainNode.gain,
          pannerNode.pan,
          clip,
          track,
          anySolo,
          effectiveStartTimelineUs,
          clipEndUs,
          startAtCtx,
          playDurationCtx
        );

        source.connect(gainNode);
        gainNode.connect(pannerNode);
        pannerNode.connect(this.masterGain);

        source.start(
          startAtCtx,
          sourceOffsetSec,
          Math.min(sourcePlayDurationSec, buffer.duration - sourceOffsetSec)
        );
        this.activeNodes.push({
          kind: 'buffer',
          source,
          gain: gainNode,
          panner: pannerNode,
          clipId: clip.id,
        });
        continue;
      }

      // Zero-copy streaming audio path for large media files (e.g. 523 MB 1080p episodes)
      const blob = streamBlobs.get(clip.assetId);
      if (blob && typeof document !== 'undefined') {
        const urlKey = `aud_${clip.assetId}_${clip.id}`;
        const url = globalObjectUrlManager.acquire(urlKey, blob);
        const mediaEl = document.createElement('video');
        mediaEl.src = url;
        mediaEl.preload = 'auto';
        mediaEl.playsInline = true;
        mediaEl.playbackRate = clamp(clip.playbackRate * playbackRate, 0.25, 4);
        mediaEl.currentTime = Math.max(0, sourceOffsetSec);

        const source = ctx.createMediaElementSource(mediaEl);
        const gainNode = ctx.createGain();
        const pannerNode = ctx.createStereoPanner();
        const startAtCtx = nowCtx + delaySec;

        scheduleAutomationCurve(
          gainNode.gain,
          pannerNode.pan,
          clip,
          track,
          anySolo,
          effectiveStartTimelineUs,
          clipEndUs,
          startAtCtx,
          playDurationCtx
        );

        source.connect(gainNode);
        gainNode.connect(pannerNode);
        pannerNode.connect(this.masterGain);

        const startPlay = () => {
          if (sessionId !== this.playbackSessionId) return;
          const seekAndStart = () => {
            if (sessionId !== this.playbackSessionId) return;
            if (sourceOffsetSec > 0.02 && Math.abs(mediaEl.currentTime - sourceOffsetSec) > 0.1) {
              mediaEl.currentTime = sourceOffsetSec;
            }
            void mediaEl.play().catch(() => {});
          };
          if (mediaEl.readyState >= 1) {
            seekAndStart();
          } else {
            mediaEl.addEventListener('loadedmetadata', seekAndStart, { once: true });
          }
        };

        const startTimer =
          delaySec > 0.01 ? setTimeout(startPlay, Math.round(delaySec * 1000)) : null;
        if (!startTimer) startPlay();

        const stopTimer = setTimeout(() => {
          mediaEl.pause();
        }, Math.max(20, Math.round((delaySec + playDurationCtx) * 1000)));

        this.activeNodes.push({
          kind: 'stream',
          mediaEl,
          source,
          gain: gainNode,
          panner: pannerNode,
          urlKey,
          startTimer,
          stopTimer,
          clipId: clip.id,
        });
      }
    }
  }

  dispose(): void {
    this.stopAll();
    this.bufferCache.clear();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.analyser = null;
    }
  }
}

/**
 * Samples clip gain (fades + volume keyframes) and pan automation onto Web Audio AudioParams.
 */
function scheduleAutomationCurve(
  gainParam: AudioParam,
  panParam: AudioParam,
  clip: Clip,
  track: Track,
  anySolo: boolean,
  startTimelineUs: Microseconds,
  endTimelineUs: Microseconds,
  startCtxSec: number,
  durationCtxSec: number
): void {
  const spanUs = endTimelineUs - startTimelineUs;
  if (spanUs <= 0 || durationCtxSec <= 0) return;

  const hasDynamicGain =
    clip.audio.fadeInUs > 0 ||
    clip.audio.fadeOutUs > 0 ||
    clip.keyframes.some((kf) => kf.property === 'volume');
  const hasDynamicPan = clip.keyframes.some((kf) => kf.property === 'pan');

  if (!hasDynamicGain) {
    const val = evaluateClipEffectiveGain(clip, track, anySolo, startTimelineUs);
    gainParam.setValueAtTime(val, startCtxSec);
  } else {
    const steps = Math.min(256, Math.max(16, Math.ceil(durationCtxSec * 30)));
    const curve = new Float32Array(steps);
    for (let i = 0; i < steps; i++) {
      const frac = i / (steps - 1);
      const tUs = Math.round(startTimelineUs + spanUs * frac);
      curve[i] = evaluateClipEffectiveGain(clip, track, anySolo, tUs);
    }
    gainParam.setValueCurveAtTime(curve, startCtxSec, Math.max(0.01, durationCtxSec));
  }

  if (!hasDynamicPan) {
    const pan = evaluateClipEffectivePan(clip, track, startTimelineUs);
    panParam.setValueAtTime(pan, startCtxSec);
  } else {
    const steps = Math.min(128, Math.max(12, Math.ceil(durationCtxSec * 20)));
    const curve = new Float32Array(steps);
    for (let i = 0; i < steps; i++) {
      const frac = i / (steps - 1);
      const tUs = Math.round(startTimelineUs + spanUs * frac);
      curve[i] = evaluateClipEffectivePan(clip, track, tUs);
    }
    panParam.setValueCurveAtTime(curve, startCtxSec, Math.max(0.01, durationCtxSec));
  }
}

/**
 * Renders the complete mixed multi-track audio for a timeline range using OfflineAudioContext.
 * Used directly by the Export Engine to guarantee preview-to-export audio parity.
 */
export async function renderProjectAudioMixdown(
  project: ProjectDocument,
  options: {
    readonly startUs: Microseconds;
    readonly endUs: Microseconds;
    readonly sampleRate: number;
    readonly channels: 1 | 2;
  }
): Promise<AudioBuffer | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;

  const durationUs = Math.max(0, options.endUs - options.startUs);
  if (durationUs <= 0) return null;

  const totalSamples = Math.max(1, Math.ceil((durationUs / 1_000_000) * options.sampleRate));
  const offlineCtx = new OfflineAudioContext(options.channels, totalSamples, options.sampleRate);

  const trackMap = new Map(project.tracks.map((t) => [t.id, t]));
  const assetMap = new Map(project.assets.map((a) => [a.id, a]));
  const anySolo = project.tracks.some((t) => t.solo);

  const audibleClips = project.clips.filter((clip) => {
    if (!clip.assetId || clip.audio.muted) return false;
    const track = trackMap.get(clip.trackId);
    if (!track || track.muted || (anySolo && !track.solo)) return false;
    const clipEnd = clip.timelineStartUs + clip.durationUs;
    if (clipEnd <= options.startUs || clip.timelineStartUs >= options.endUs) return false;
    const asset = assetMap.get(clip.assetId);
    return Boolean(asset && (asset.category === 'audio' || asset.metadata.hasAudio));
  });

  if (audibleClips.length === 0) {
    return offlineCtx.startRendering();
  }

  const decodedCache = new Map<string, AudioBuffer>();

  for (const clip of audibleClips) {
    const asset = assetMap.get(clip.assetId!);
    const track = trackMap.get(clip.trackId);
    if (!asset || !track) continue;

    let buffer = decodedCache.get(asset.id);
    if (!buffer) {
      const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
      if (!blob) continue;
      try {
        const ab = await blob.arrayBuffer();
        buffer = await offlineCtx.decodeAudioData(ab.slice(0));
        decodedCache.set(asset.id, buffer);
      } catch {
        continue;
      }
    }

    const segStartTimelineUs = Math.max(options.startUs, clip.timelineStartUs);
    const segEndTimelineUs = Math.min(options.endUs, clip.timelineStartUs + clip.durationUs);
    const segDurTimelineUs = segEndTimelineUs - segStartTimelineUs;
    if (segDurTimelineUs <= 0) continue;

    const whenSec = usToSeconds(segStartTimelineUs - options.startUs);
    const clipLocalOffsetUs = segStartTimelineUs - clip.timelineStartUs;
    const sourceOffsetSec = usToSeconds(clip.sourceInUs + clipLocalOffsetUs * clip.playbackRate);
    const sourcePlayDurSec = usToSeconds(segDurTimelineUs * clip.playbackRate);

    if (sourceOffsetSec >= buffer.duration || sourcePlayDurSec <= 0.001) continue;

    const src = offlineCtx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = clamp(clip.playbackRate, 0.1, 8);

    const gain = offlineCtx.createGain();
    const panner = offlineCtx.createStereoPanner();

    scheduleAutomationCurve(
      gain.gain,
      panner.pan,
      clip,
      track,
      anySolo,
      segStartTimelineUs,
      segEndTimelineUs,
      whenSec,
      usToSeconds(segDurTimelineUs)
    );

    src.connect(gain);
    gain.connect(panner);
    panner.connect(offlineCtx.destination);
    src.start(whenSec, sourceOffsetSec, Math.min(sourcePlayDurSec, buffer.duration - sourceOffsetSec));
  }

  return offlineCtx.startRendering();
}
