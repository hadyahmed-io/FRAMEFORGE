import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import type { Microseconds, ThumbnailFrame, ThumbnailStrip } from '@shared/types';
import { usToSeconds } from '@core/time';
import { loadThumbnailCache, saveThumbnailCache } from '../storage';

const memoryThumbnailStrips = new Map<string, ThumbnailStrip>();
const memoryImageCache = new Map<string, HTMLImageElement>();

const THUMB_WIDTH = 160;
const THUMB_HEIGHT = 90;

export function getCachedThumbnailStripSync(assetId: string): ThumbnailStrip | null {
  return memoryThumbnailStrips.get(assetId) ?? null;
}

export function getOrCreateThumbImage(dataUrl: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const existing = memoryImageCache.get(dataUrl);
  if (existing) return existing.complete ? existing : null;
  const img = new Image();
  img.src = dataUrl;
  memoryImageCache.set(dataUrl, img);
  return img.complete ? img : null;
}

export async function loadOrGenerateThumbnails(params: {
  assetId: string;
  blob: Blob;
  category: 'video' | 'image';
  durationUs: Microseconds | null;
  stripCount?: number;
}): Promise<{ posterDataUrl: string | null; strip: ThumbnailStrip | null }> {
  const cached =
    memoryThumbnailStrips.get(params.assetId) ??
    (await loadThumbnailCache(params.assetId).catch(() => null));
  if (cached && cached.frames.length > 0) {
    memoryThumbnailStrips.set(params.assetId, cached);
    return { posterDataUrl: cached.frames[0]?.dataUrl ?? null, strip: cached };
  }

  if (typeof document === 'undefined') {
    return { posterDataUrl: null, strip: null };
  }

  if (params.category === 'image') {
    const dataUrl = await renderImageThumbnail(params.blob, THUMB_WIDTH, THUMB_HEIGHT);
    if (!dataUrl) return { posterDataUrl: null, strip: null };
    const strip: ThumbnailStrip = {
      assetId: params.assetId,
      width: THUMB_WIDTH,
      height: THUMB_HEIGHT,
      frames: [{ timeUs: 0, dataUrl }],
    };
    memoryThumbnailStrips.set(params.assetId, strip);
    await saveThumbnailCache(strip).catch(() => {});
    return { posterDataUrl: dataUrl, strip };
  }

  // Video thumbnail strip
  const durationUs = params.durationUs ?? 3_000_000;
  const count = Math.max(1, Math.min(8, params.stripCount ?? 6));
  const timestampsUs: Microseconds[] = [];
  for (let i = 0; i < count; i++) {
    const ratio = count === 1 ? 0.15 : (i + 0.15) / count;
    timestampsUs.push(Math.round(durationUs * Math.min(0.95, ratio)));
  }

  // Try Mediabunny WebCodecs VideoSampleSink first (fast, frame-accurate, no DOM media element)
  let frames = await extractVideoThumbnailsViaMediabunny(params.blob, timestampsUs);
  if (frames.length === 0) {
    frames = await extractVideoThumbnailsViaHtmlVideo(params.blob, timestampsUs);
  }

  if (frames.length === 0) {
    return { posterDataUrl: null, strip: null };
  }

  const strip: ThumbnailStrip = {
    assetId: params.assetId,
    width: THUMB_WIDTH,
    height: THUMB_HEIGHT,
    frames,
  };
  memoryThumbnailStrips.set(params.assetId, strip);
  await saveThumbnailCache(strip).catch(() => {});
  return { posterDataUrl: frames[0]?.dataUrl ?? null, strip };
}

async function renderImageThumbnail(
  blob: Blob,
  targetW: number,
  targetH: number
): Promise<string | null> {
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      drawCover(ctx, bmp, bmp.width, bmp.height, targetW, targetH);
      bmp.close();
      return canvas.toDataURL('image/jpeg', 0.78);
    } catch {
      // fall through
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<string | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        drawCover(ctx, img, img.naturalWidth, img.naturalHeight, targetW, targetH);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function extractVideoThumbnailsViaMediabunny(
  blob: Blob,
  timestampsUs: readonly Microseconds[]
): Promise<ThumbnailFrame[]> {
  if (typeof VideoDecoder === 'undefined') return [];
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return [];
    const sink = new VideoSampleSink(track);
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_WIDTH;
    canvas.height = THUMB_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const frames: ThumbnailFrame[] = [];
    for (const timeUs of timestampsUs) {
      const sample = await sink.getSample(usToSeconds(timeUs));
      if (!sample) continue;
      try {
        ctx.fillStyle = '#090b0f';
        ctx.fillRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
        sample.draw(ctx, 0, 0, THUMB_WIDTH, THUMB_HEIGHT);
        frames.push({ timeUs, dataUrl: canvas.toDataURL('image/jpeg', 0.72) });
      } finally {
        sample.close();
      }
    }
    return frames;
  } catch {
    return [];
  } finally {
    input.dispose();
  }
}

async function extractVideoThumbnailsViaHtmlVideo(
  blob: Blob,
  timestampsUs: readonly Microseconds[]
): Promise<ThumbnailFrame[]> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  const canvas = document.createElement('canvas');
  canvas.width = THUMB_WIDTH;
  canvas.height = THUMB_HEIGHT;
  const ctx = canvas.getContext('2d');

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Metadata timeout')), 5000);
      video.onloadeddata = () => {
        clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Video load error'));
      };
    });

    if (!ctx || video.videoWidth === 0 || video.videoHeight === 0) return [];

    const frames: ThumbnailFrame[] = [];
    for (const timeUs of timestampsUs) {
      const targetSec = Math.min(Math.max(0, usToSeconds(timeUs)), Math.max(0, (video.duration || 0) - 0.05));
      await seekVideo(video, targetSec);
      ctx.fillStyle = '#090b0f';
      ctx.fillRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
      drawCover(ctx, video, video.videoWidth, video.videoHeight, THUMB_WIDTH, THUMB_HEIGHT);
      frames.push({ timeUs, dataUrl: canvas.toDataURL('image/jpeg', 0.72) });
    }
    return frames;
  } catch {
    return [];
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

function seekVideo(video: HTMLVideoElement, seconds: number): Promise<void> {
  return new Promise<void>((resolve) => {
    if (Math.abs(video.currentTime - seconds) < 0.01 && video.readyState >= 2) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, 1500);
    const onSeeked = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      resolve();
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.currentTime = seconds;
  });
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): void {
  const scale = Math.max(dstW / Math.max(1, srcW), dstH / Math.max(1, srcH));
  const w = srcW * scale;
  const h = srcH * scale;
  const x = (dstW - w) * 0.5;
  const y = (dstH - h) * 0.5;
  ctx.drawImage(source, x, y, w, h);
}
