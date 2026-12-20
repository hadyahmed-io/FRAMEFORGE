import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import type { MediaCategory, MediaMetadata } from '@shared/types';
import { secondsToUs } from '@core/time';
import { validateMediaFileSignature } from './magicBytes';

export interface ExtractedMediaInfo {
  readonly category: MediaCategory;
  readonly metadata: MediaMetadata;
}

/**
 * Extracts real container/track metadata using Mediabunny streaming demuxer first,
 * falling back cleanly to browser HTMLMediaElement / Image decoding when needed.
 * Never fabricates metadata fields that cannot be reliably determined (returns null).
 */
export async function extractMediaMetadata(
  blob: Blob,
  fileName: string
): Promise<ExtractedMediaInfo> {
  const sig = await validateMediaFileSignature(blob, fileName);
  if (!sig.safe || !sig.category) {
    throw new Error(sig.reason ?? 'Unsupported or unsafe media file.');
  }

  if (sig.category === 'image') {
    const dims = await probeImageDimensions(blob);
    return {
      category: 'image',
      metadata: {
        fileName,
        fileSize: blob.size,
        mimeType: sig.detectedMime ?? blob.type ?? 'image/png',
        durationUs: null,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
        frameRate: null,
        audioSampleRate: null,
        audioChannels: null,
        videoCodec: null,
        audioCodec: null,
        containerFormat: sig.detectedContainer,
        hasVideo: false,
        hasAudio: false,
      },
    };
  }

  // Try Mediabunny streaming container inspection (reads headers/indices without buffering full file)
  try {
    const input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(blob),
    });
    try {
      const canRead = await input.canRead();
      if (canRead) {
        const [format, videoTrack, audioTrack] = await Promise.all([
          input.getFormat().catch(() => null),
          input.getPrimaryVideoTrack().catch(() => null),
          input.getPrimaryAudioTrack().catch(() => null),
        ]);

        let durationSec: number | null = await input.getDurationFromMetadata().catch(() => null);
        if (durationSec === null || !Number.isFinite(durationSec) || durationSec <= 0) {
          durationSec = await input.computeDuration().catch(() => null);
        }

        const videoCodec = videoTrack ? await videoTrack.getCodec().catch(() => null) : null;
        const audioCodec = audioTrack ? await audioTrack.getCodec().catch(() => null) : null;

        let fps: number | null = null;
        if (videoTrack) {
          try {
            const metrics = await videoTrack.computePacketStats(120);
            if (Number.isFinite(metrics.averagePacketRate) && metrics.averagePacketRate > 0 && metrics.averagePacketRate < 240) {
              fps = Math.round(metrics.averagePacketRate * 1000) / 1000;
            }
          } catch {
            fps = null;
          }
        }

        const hasVideo = videoTrack !== null;
        const hasAudio = audioTrack !== null;
        const finalCategory: MediaCategory = hasVideo ? 'video' : hasAudio ? 'audio' : sig.category;

        return {
          category: finalCategory,
          metadata: {
            fileName,
            fileSize: blob.size,
            mimeType: sig.detectedMime ?? blob.type ?? 'application/octet-stream',
            durationUs: durationSec !== null && Number.isFinite(durationSec) && durationSec > 0 ? secondsToUs(durationSec) : null,
            width: videoTrack?.displayWidth ?? videoTrack?.codedWidth ?? null,
            height: videoTrack?.displayHeight ?? videoTrack?.codedHeight ?? null,
            frameRate: fps,
            audioSampleRate: audioTrack?.sampleRate ?? null,
            audioChannels: audioTrack?.numberOfChannels ?? null,
            videoCodec: videoCodec ? String(videoCodec).toUpperCase() : null,
            audioCodec: audioCodec ? String(audioCodec).toUpperCase() : null,
            containerFormat: format?.name ?? sig.detectedContainer,
            hasVideo,
            hasAudio,
          },
        };
      }
    } finally {
      input.dispose();
    }
  } catch {
    // Fall back to HTMLMediaElement / AudioContext inspection below
  }

  // Fallback inspection using HTMLMediaElement
  const htmlProbe = await probeHtmlMediaElement(blob, sig.category === 'video');
  return {
    category: sig.category,
    metadata: {
      fileName,
      fileSize: blob.size,
      mimeType: sig.detectedMime ?? blob.type ?? 'application/octet-stream',
      durationUs: htmlProbe.durationUs,
      width: htmlProbe.width,
      height: htmlProbe.height,
      frameRate: null,
      audioSampleRate: null,
      audioChannels: null,
      videoCodec: null,
      audioCodec: null,
      containerFormat: sig.detectedContainer,
      hasVideo: sig.category === 'video',
      hasAudio: sig.category === 'audio' || sig.category === 'video',
    },
  };
}

async function probeImageDimensions(blob: Blob): Promise<{ width: number; height: number } | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      const res = { width: bmp.width, height: bmp.height };
      bmp.close();
      return res;
    } catch {
      // fallback to Image element
    }
  }
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  let url: string | null = null;
  try {
    url = URL.createObjectURL(blob);
    return await new Promise<{ width: number; height: number } | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 2000);
      const img = new Image();
      img.onload = () => {
        clearTimeout(timer);
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = url!;
    });
  } catch {
    return null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

async function probeHtmlMediaElement(
  blob: Blob,
  isVideo: boolean
): Promise<{ durationUs: number | null; width: number | null; height: number | null }> {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return { durationUs: null, width: null, height: null };
  }
  let url: string | null = null;
  try {
    url = URL.createObjectURL(blob);
    return await new Promise((resolve) => {
      const el = document.createElement(isVideo ? 'video' : 'audio');
      el.preload = 'metadata';
      el.muted = true;
      const timer = setTimeout(() => {
        cleanup();
        resolve({ durationUs: null, width: null, height: null });
      }, 6000);

      const cleanup = () => {
        clearTimeout(timer);
        el.onloadedmetadata = null;
        el.onerror = null;
        el.removeAttribute('src');
        el.load();
      };

      el.onloadedmetadata = () => {
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? secondsToUs(el.duration) : null;
        const width = isVideo ? (el as HTMLVideoElement).videoWidth || null : null;
        const height = isVideo ? (el as HTMLVideoElement).videoHeight || null : null;
        cleanup();
        resolve({ durationUs: dur, width, height });
      };
      el.onerror = () => {
        cleanup();
        resolve({ durationUs: null, width: null, height: null });
      };
      el.src = url!;
    });
  } catch {
    return { durationUs: null, width: null, height: null };
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}
