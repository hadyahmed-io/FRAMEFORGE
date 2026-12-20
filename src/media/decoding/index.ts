import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from 'mediabunny';
import type { MediaAsset, Microseconds } from '@shared/types';
import { clamp } from '@shared/utils';
import { usToSeconds } from '@core/time';
import { globalObjectUrlManager, loadAssetBlob } from '../storage';

export interface DecodedVisualSource {
  readonly width: number;
  readonly height: number;
  drawTo(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ): void;
  /** Must be called if `owned` is true; managed cache handles cached entries */
  release?: () => void;
}

interface CachedVideoFrameEntry {
  readonly key: string;
  readonly sample: VideoSample;
  lastUsed: number;
}

interface ActiveMediabunnyDecoder {
  readonly input: Input;
  readonly sink: VideoSampleSink;
  readonly width: number;
  readonly height: number;
  readonly firstTimestampSec: number;
  readonly durationSec: number;
}

interface ActiveHtmlVideoDecoder {
  readonly video: HTMLVideoElement;
  readonly urlKey: string;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  lastSeekTargetSec: number;
}

const MAX_CACHED_VIDEO_FRAMES = 24;
const FRAME_BUCKET_US = 16_000;

/**
 * Capability-aware media decoding pool shared by Preview and Export engines.
 *
 * Strategy:
 *  - Images: cached ImageBitmap (or HTMLImageElement fallback)
 *  - Preview Video (Real-time): Hardware-accelerated streaming HTMLVideoElement backed by
 *    zero-copy Blob ObjectURLs (handles multi-GB 1080p/4K long-GOP videos smoothly at 60fps),
 *    falling back to WebCodecs Mediabunny VideoSampleSink if HTMLVideoElement cannot decode.
 *  - Export Video (Frame-exact): WebCodecs Mediabunny VideoSampleSink (clamped to track
 *    firstTimestampSec so t=0 never returns null), falling back to HTMLVideoElement exact seek.
 *  - Strictly closes evicted VideoSamples/ImageBitmaps and revokes ObjectURLs on reset/dispose.
 */
export class MediaFrameProvider {
  private readonly assetsById = new Map<string, MediaAsset>();
  private readonly imageBitmaps = new Map<string, ImageBitmap>();
  private readonly htmlImages = new Map<string, HTMLImageElement>();
  private readonly webCodecsDecoders = new Map<string, ActiveMediabunnyDecoder | null>();
  private readonly htmlVideoDecoders = new Map<string, ActiveHtmlVideoDecoder | null>();
  private readonly pendingWcInits = new Map<string, Promise<void>>();
  private readonly pendingHtmlInits = new Map<string, Promise<ActiveHtmlVideoDecoder | null>>();
  private readonly frameCache = new Map<string, CachedVideoFrameEntry>();
  private accessCounter = 0;
  private disposed = false;

  syncAssets(assets: readonly MediaAsset[]): void {
    // Re-arm provider when reused across project switches
    this.disposed = false;
    const incomingIds = new Set(assets.map((a) => a.id));
    for (const oldId of Array.from(this.assetsById.keys())) {
      if (!incomingIds.has(oldId)) {
        this.evictAsset(oldId);
      }
    }
    for (const asset of assets) {
      const prev = this.assetsById.get(asset.id);
      if (prev && prev.storageKey !== asset.storageKey) {
        this.evictAsset(asset.id);
      }
      this.assetsById.set(asset.id, asset);
    }
  }

  /**
   * Pauses all active streaming HTMLVideoElements when timeline playback pauses or stops.
   */
  pauseAllVideos(): void {
    for (const entry of this.htmlVideoDecoders.values()) {
      if (entry && !entry.video.paused) {
        entry.video.pause();
      }
    }
  }

  /**
   * Synchronizes streaming HTMLVideoElement playback state for active video clips so
   * real-time preview runs hardware-decoded at 60fps without per-frame GOP seeking.
   */
  syncVideoPlayback(
    activeClips: readonly {
      readonly assetId: string;
      readonly sourceTimeUs: Microseconds;
      readonly effectiveRate: number;
    }[],
    isPlaying: boolean
  ): void {
    const activeAssetIds = new Set(activeClips.map((c) => c.assetId));

    // Pause videos that are no longer active at playhead
    for (const [assetId, entry] of this.htmlVideoDecoders.entries()) {
      if (!entry) continue;
      if (!isPlaying || !activeAssetIds.has(assetId)) {
        if (!entry.video.paused) entry.video.pause();
      }
    }

    if (!isPlaying) return;

    for (const item of activeClips) {
      const entry = this.htmlVideoDecoders.get(item.assetId);
      if (!entry) continue;
      const { video, durationSec } = entry;
      const targetSec = clamp(usToSeconds(item.sourceTimeUs), 0, Math.max(0, durationSec - 0.02));

      if (item.effectiveRate > 0) {
        const rate = clamp(item.effectiveRate, 0.1, 8);
        if (Math.abs(video.playbackRate - rate) > 0.02) {
          video.playbackRate = rate;
        }
        // Only resync if drift exceeds 220ms to avoid stalling the hardware decoder
        if (!video.seeking && Math.abs(video.currentTime - targetSec) > 0.22) {
          video.currentTime = targetSec;
        }
        if (video.paused && video.readyState >= 2) {
          void video.play().catch(() => {});
        }
      } else {
        // Reverse shuttle: step via currentTime without calling play()
        if (!video.paused) video.pause();
        if (!video.seeking && Math.abs(video.currentTime - targetSec) > 0.04) {
          video.currentTime = targetSec;
        }
      }
    }
  }

  getDecoderMode(assetId: string): 'webcodecs' | 'html-video' | 'image' | 'uninitialized' {
    if (this.htmlVideoDecoders.get(assetId)) return 'html-video';
    if (this.webCodecsDecoders.get(assetId)) return 'webcodecs';
    if (this.imageBitmaps.has(assetId) || this.htmlImages.has(assetId)) return 'image';
    return 'uninitialized';
  }

  async getVisualFrame(
    assetId: string,
    sourceTimeUs: Microseconds,
    options?: { exactExport?: boolean; isPlaying?: boolean }
  ): Promise<DecodedVisualSource | null> {
    if (this.disposed) return null;
    const asset = this.assetsById.get(assetId);
    if (!asset || asset.status !== 'ready') return null;

    if (asset.category === 'image') {
      return this.getImageSource(asset);
    }

    if (asset.category !== 'video') return null;

    // EXPORT MODE: prefer WebCodecs frame-exact Mediabunny VideoSampleSink first
    if (options?.exactExport) {
      const wcFrame = await this.getWebCodecsFrame(asset, sourceTimeUs, true);
      if (wcFrame) return wcFrame;

      const hv = await this.ensureHtmlVideoDecoder(asset);
      if (!hv) return null;
      const targetSec = clamp(usToSeconds(sourceTimeUs), 0, Math.max(0, hv.durationSec - 0.02));
      await seekHtmlVideoExact(hv.video, targetSec);
      return wrapHtmlVideo(hv);
    }

    // REAL-TIME PREVIEW MODE: prefer streaming hardware-accelerated HTMLVideoElement
    const hv = await this.ensureHtmlVideoDecoder(asset);
    if (hv) {
      const targetSec = clamp(usToSeconds(sourceTimeUs), 0, Math.max(0, hv.durationSec - 0.02));

      if (options?.isPlaying) {
        // Continuous playback: draw current hardware-decoded frame immediately with zero seek stall
        if (!hv.video.seeking && Math.abs(hv.video.currentTime - targetSec) > 0.25) {
          hv.video.currentTime = targetSec;
        }
        if (hv.video.paused && hv.video.readyState >= 2) {
          void hv.video.play().catch(() => {});
        }
        if (hv.video.readyState >= 2) {
          return wrapHtmlVideo(hv);
        }
      } else {
        // Scrubbing / paused / frame-stepping: pause and seek cleanly
        if (!hv.video.paused) hv.video.pause();
        if (Math.abs(hv.video.currentTime - targetSec) > 0.015 || hv.video.readyState < 2) {
          hv.lastSeekTargetSec = targetSec;
          await seekHtmlVideoExact(hv.video, targetSec);
        }
        if (hv.video.readyState >= 2) {
          return wrapHtmlVideo(hv);
        }
      }
    }

    // Fallback to WebCodecs VideoSampleSink if HTMLVideoElement couldn't decode the format
    return this.getWebCodecsFrame(asset, sourceTimeUs, false);
  }

  private async getWebCodecsFrame(
    asset: MediaAsset,
    sourceTimeUs: Microseconds,
    exactExport: boolean
  ): Promise<DecodedVisualSource | null> {
    await this.ensureWebCodecsDecoder(asset);
    if (this.disposed) return null;

    const wc = this.webCodecsDecoders.get(asset.id);
    if (!wc) return null;

    // Clamp to >= firstTimestampSec so t=0 never returns null on B-frame/edit-list MP4/MKV files
    const clampedSec = clamp(
      usToSeconds(sourceTimeUs),
      wc.firstTimestampSec,
      Math.max(wc.firstTimestampSec, wc.durationSec - 0.004)
    );
    const bucket = Math.round(clampedSec * 1_000_000 / FRAME_BUCKET_US);
    const cacheKey = `${asset.id}:${bucket}`;

    if (!exactExport) {
      const hit = this.frameCache.get(cacheKey);
      if (hit) {
        hit.lastUsed = ++this.accessCounter;
        return wrapVideoSample(hit.sample, wc.width, wc.height, false);
      }
    }

    try {
      const sample = await wc.sink.getSample(clampedSec);
      if (!sample) return null;
      if (exactExport) {
        return wrapVideoSample(sample, wc.width, wc.height, true);
      }
      this.putCachedFrame(cacheKey, sample);
      return wrapVideoSample(sample, wc.width, wc.height, false);
    } catch {
      return null;
    }
  }

  private async getImageSource(asset: MediaAsset): Promise<DecodedVisualSource | null> {
    const bmp = this.imageBitmaps.get(asset.id);
    if (bmp) {
      return {
        width: bmp.width,
        height: bmp.height,
        drawTo: (ctx, dx, dy, dw, dh) => ctx.drawImage(bmp, dx, dy, dw, dh),
      };
    }

    const img = this.htmlImages.get(asset.id);
    if (img && img.complete && img.naturalWidth > 0) {
      return {
        width: img.naturalWidth,
        height: img.naturalHeight,
        drawTo: (ctx, dx, dy, dw, dh) => ctx.drawImage(img, dx, dy, dw, dh),
      };
    }

    const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
    if (!blob) return null;

    if (typeof createImageBitmap === 'function') {
      try {
        const decoded = await createImageBitmap(blob);
        this.imageBitmaps.set(asset.id, decoded);
        return {
          width: decoded.width,
          height: decoded.height,
          drawTo: (ctx, dx, dy, dw, dh) => ctx.drawImage(decoded, dx, dy, dw, dh),
        };
      } catch {
        // fallback to Image
      }
    }

    if (typeof Image === 'undefined') return null;
    const urlKey = `img_${asset.id}`;
    const url = globalObjectUrlManager.acquire(urlKey, blob);
    const loaded = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = url;
    });
    if (!loaded) {
      globalObjectUrlManager.release(urlKey);
      return null;
    }
    this.htmlImages.set(asset.id, loaded);
    return {
      width: loaded.naturalWidth,
      height: loaded.naturalHeight,
      drawTo: (ctx, dx, dy, dw, dh) => ctx.drawImage(loaded, dx, dy, dw, dh),
    };
  }

  private async ensureWebCodecsDecoder(asset: MediaAsset): Promise<void> {
    if (this.webCodecsDecoders.has(asset.id)) return;
    const inflight = this.pendingWcInits.get(asset.id);
    if (inflight) return inflight;

    const task = (async () => {
      const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
      if (!blob) {
        this.webCodecsDecoders.set(asset.id, null);
        return;
      }

      if (typeof VideoDecoder !== 'undefined') {
        const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
        try {
          const track = await input.getPrimaryVideoTrack();
          if (track && (await track.canDecode())) {
            const sink = new VideoSampleSink(track, { optimizeForLatency: true });
            const [firstTs, metaDur] = await Promise.all([
              input.getFirstTimestamp([track]).catch(() => 0),
              input.getDurationFromMetadata().catch(() => null),
            ]);
            const dur =
              metaDur !== null && Number.isFinite(metaDur) && metaDur > 0
                ? metaDur
                : (asset.metadata.durationUs ?? 5_000_000) / 1_000_000;

            this.webCodecsDecoders.set(asset.id, {
              input,
              sink,
              width: track.displayWidth || track.codedWidth || 1280,
              height: track.displayHeight || track.codedHeight || 720,
              firstTimestampSec: Number.isFinite(firstTs) && firstTs >= 0 ? firstTs : 0,
              durationSec: dur,
            });
            return;
          }
          input.dispose();
        } catch {
          input.dispose();
        }
      }
      this.webCodecsDecoders.set(asset.id, null);
    })();

    this.pendingWcInits.set(asset.id, task);
    try {
      await task;
    } finally {
      this.pendingWcInits.delete(asset.id);
    }
  }

  private async ensureHtmlVideoDecoder(asset: MediaAsset): Promise<ActiveHtmlVideoDecoder | null> {
    if (this.htmlVideoDecoders.has(asset.id)) {
      return this.htmlVideoDecoders.get(asset.id) ?? null;
    }
    const inflight = this.pendingHtmlInits.get(asset.id);
    if (inflight) return inflight;

    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return null;
    }

    const task = (async () => {
      const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
      if (!blob) {
        this.htmlVideoDecoders.set(asset.id, null);
        return null;
      }

      const urlKey = `vid_${asset.id}`;
      const url = globalObjectUrlManager.acquire(urlKey, blob);
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = url;

      try {
        await new Promise<void>((resolve, reject) => {
          if (video.readyState >= 2) {
            resolve();
            return;
          }
          const timer = setTimeout(() => reject(new Error('HTMLVideoElement load timeout')), 10000);
          const onReady = () => {
            clearTimeout(timer);
            video.removeEventListener('loadeddata', onReady);
            video.removeEventListener('canplay', onReady);
            video.removeEventListener('error', onErr);
            resolve();
          };
          const onErr = () => {
            clearTimeout(timer);
            video.removeEventListener('loadeddata', onReady);
            video.removeEventListener('canplay', onReady);
            video.removeEventListener('error', onErr);
            reject(new Error('HTMLVideoElement failed to decode'));
          };
          video.addEventListener('loadeddata', onReady);
          video.addEventListener('canplay', onReady);
          video.addEventListener('error', onErr);
        });

        const entry: ActiveHtmlVideoDecoder = {
          video,
          urlKey,
          width: video.videoWidth || asset.metadata.width || 1280,
          height: video.videoHeight || asset.metadata.height || 720,
          durationSec:
            Number.isFinite(video.duration) && video.duration > 0
              ? video.duration
              : (asset.metadata.durationUs ?? 5_000_000) / 1_000_000,
          lastSeekTargetSec: -1,
        };
        this.htmlVideoDecoders.set(asset.id, entry);
        return entry;
      } catch {
        video.pause();
        video.removeAttribute('src');
        video.load();
        globalObjectUrlManager.release(urlKey);
        this.htmlVideoDecoders.set(asset.id, null);
        return null;
      }
    })();

    this.pendingHtmlInits.set(asset.id, task);
    try {
      return await task;
    } finally {
      this.pendingHtmlInits.delete(asset.id);
    }
  }

  private putCachedFrame(key: string, sample: VideoSample): void {
    const existing = this.frameCache.get(key);
    if (existing) {
      existing.sample.close();
      this.frameCache.delete(key);
    }

    while (this.frameCache.size >= MAX_CACHED_VIDEO_FRAMES) {
      let oldestKey: string | null = null;
      let oldestUse = Infinity;
      for (const [k, entry] of this.frameCache) {
        if (entry.lastUsed < oldestUse) {
          oldestUse = entry.lastUsed;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const evicted = this.frameCache.get(oldestKey);
      evicted?.sample.close();
      this.frameCache.delete(oldestKey);
    }

    this.frameCache.set(key, {
      key,
      sample,
      lastUsed: ++this.accessCounter,
    });
  }

  evictAsset(assetId: string): void {
    this.assetsById.delete(assetId);

    const bmp = this.imageBitmaps.get(assetId);
    if (bmp) {
      bmp.close();
      this.imageBitmaps.delete(assetId);
    }
    if (this.htmlImages.has(assetId)) {
      this.htmlImages.delete(assetId);
      globalObjectUrlManager.revokeKey(`img_${assetId}`);
    }

    const wc = this.webCodecsDecoders.get(assetId);
    if (wc) {
      wc.input.dispose();
    }
    this.webCodecsDecoders.delete(assetId);

    const hv = this.htmlVideoDecoders.get(assetId);
    if (hv) {
      hv.video.pause();
      hv.video.removeAttribute('src');
      hv.video.load();
      globalObjectUrlManager.revokeKey(hv.urlKey);
    }
    this.htmlVideoDecoders.delete(assetId);

    for (const [k, entry] of Array.from(this.frameCache.entries())) {
      if (k.startsWith(`${assetId}:`)) {
        entry.sample.close();
        this.frameCache.delete(k);
      }
    }
  }

  clearFrameCache(): void {
    for (const entry of this.frameCache.values()) {
      entry.sample.close();
    }
    this.frameCache.clear();
  }

  /**
   * Releases all loaded decoders and cached frames while keeping this provider
   * reusable for the next opened project.
   */
  reset(): void {
    this.clearFrameCache();
    for (const assetId of Array.from(this.assetsById.keys())) {
      this.evictAsset(assetId);
    }
    this.assetsById.clear();
    this.disposed = false;
  }

  dispose(): void {
    this.reset();
    this.disposed = true;
  }
}

function wrapHtmlVideo(hv: ActiveHtmlVideoDecoder): DecodedVisualSource {
  return {
    width: hv.video.videoWidth || hv.width,
    height: hv.video.videoHeight || hv.height,
    drawTo: (ctx, dx, dy, dw, dh) => {
      ctx.drawImage(hv.video, dx, dy, dw, dh);
    },
  };
}

function wrapVideoSample(
  sample: VideoSample,
  fallbackW: number,
  fallbackH: number,
  owned: boolean
): DecodedVisualSource {
  return {
    width: sample.displayWidth || sample.codedWidth || fallbackW,
    height: sample.displayHeight || sample.codedHeight || fallbackH,
    drawTo: (ctx, dx, dy, dw, dh) => {
      sample.draw(ctx, dx, dy, dw, dh);
    },
    release: owned ? () => sample.close() : undefined,
  };
}

function seekHtmlVideoExact(video: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise<void>((resolve) => {
    if (Math.abs(video.currentTime - targetSec) < 0.015 && video.readyState >= 2) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      video.removeEventListener('seeked', onSeeked);
      resolve();
    }, 1500);
    const onSeeked = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      resolve();
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.currentTime = targetSec;
  });
}
