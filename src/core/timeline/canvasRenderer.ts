import type {
  Clip,
  Microseconds,
  RationalFrameRate,
  ThumbnailStrip,
  TimelineMarker,
  Track,
  Transition,
  WaveformData,
} from '@shared/types';
import { MICROSECONDS_PER_SECOND } from '@shared/types';
import { formatTimecode } from '@core/time';
import { resolveTransitionWindow } from '@core/transitions';
import { getCachedThumbnailStripSync, getOrCreateThumbImage } from '@media/thumbnails';
import { getCachedWaveformSync, selectWaveformMipLevel } from '@media/waveform';
import { queryClipsInRange } from './operations';

export const RULER_HEIGHT = 30;
export const TRIM_HANDLE_WIDTH_PX = 8;

export interface TimelineViewport {
  readonly width: number;
  readonly height: number;
  readonly scrollLeftPx: number;
  readonly scrollTopPx: number;
  /** Horizontal zoom scale: pixels per second */
  readonly pixelsPerSecond: number;
}

export interface TimelineRenderOptions {
  readonly viewport: TimelineViewport;
  readonly tracks: readonly Track[];
  readonly clips: readonly Clip[];
  readonly transitions: readonly Transition[];
  readonly markers: readonly TimelineMarker[];
  readonly frameRate: RationalFrameRate;
  readonly playheadUs: Microseconds;
  readonly selectedClipIds: ReadonlySet<string>;
  readonly selectedTransitionId: string | null;
  readonly hoveredClipId: string | null;
  readonly snapGuideUs: Microseconds | null;
  readonly inPointUs: Microseconds | null;
  readonly outPointUs: Microseconds | null;
  readonly marqueeRect: { x: number; y: number; width: number; height: number } | null;
  readonly dragGhost?: {
    readonly clipIds: ReadonlySet<string>;
    readonly deltaUs: Microseconds;
    readonly targetTrackId: string | null;
  } | null;
}

export type TimelineHitResult =
  | { readonly kind: 'marker'; readonly marker: TimelineMarker; readonly timeUs: Microseconds }
  | { readonly kind: 'playhead'; readonly timeUs: Microseconds }
  | { readonly kind: 'ruler'; readonly timeUs: Microseconds }
  | { readonly kind: 'transition'; readonly transition: Transition }
  | { readonly kind: 'clip-trim-left'; readonly clip: Clip; readonly track: Track }
  | { readonly kind: 'clip-trim-right'; readonly clip: Clip; readonly track: Track }
  | { readonly kind: 'clip-body'; readonly clip: Clip; readonly track: Track }
  | { readonly kind: 'track-empty'; readonly track: Track; readonly timeUs: Microseconds }
  | { readonly kind: 'empty'; readonly timeUs: Microseconds };

export function timeUsToX(timeUs: Microseconds, viewport: TimelineViewport): number {
  return (timeUs / MICROSECONDS_PER_SECOND) * viewport.pixelsPerSecond - viewport.scrollLeftPx;
}

export function xToTimeUs(x: number, viewport: TimelineViewport): Microseconds {
  return Math.max(0, Math.round(((x + viewport.scrollLeftPx) / viewport.pixelsPerSecond) * MICROSECONDS_PER_SECOND));
}

export interface TrackLayoutRow {
  readonly track: Track;
  readonly topY: number;
  readonly bottomY: number;
}

export function computeTrackRows(
  tracks: readonly Track[],
  scrollTopPx: number
): TrackLayoutRow[] {
  const rows: TrackLayoutRow[] = [];
  let y = RULER_HEIGHT - scrollTopPx;
  for (const track of tracks) {
    const bottom = y + track.height;
    rows.push({ track, topY: y, bottomY: bottom });
    y = bottom;
  }
  return rows;
}

export function hitTestTimeline(
  x: number,
  y: number,
  options: Pick<TimelineRenderOptions, 'viewport' | 'tracks' | 'clips' | 'transitions'> & {
    readonly markers?: readonly TimelineMarker[];
    readonly playheadUs?: Microseconds;
  }
): TimelineHitResult {
  const timeUs = xToTimeUs(x, options.viewport);

  // Check marker hits along the ruler first
  if (y <= RULER_HEIGHT && options.markers) {
    for (const marker of options.markers) {
      const mx = timeUsToX(marker.timeUs, options.viewport);
      if (Math.abs(x - mx) <= 8 && y >= RULER_HEIGHT - 16) {
        return { kind: 'marker', marker, timeUs: marker.timeUs };
      }
    }
  }

  // Check playhead cap / hairline hit
  if (options.playheadUs !== undefined) {
    const px = timeUsToX(options.playheadUs, options.viewport);
    if ((y <= 18 && Math.abs(x - px) <= 8) || (y <= RULER_HEIGHT && Math.abs(x - px) <= 5)) {
      return { kind: 'playhead', timeUs: options.playheadUs };
    }
  }

  if (y <= RULER_HEIGHT) {
    return { kind: 'ruler', timeUs };
  }

  const rows = computeTrackRows(options.tracks, options.viewport.scrollTopPx);
  const row = rows.find((r) => y >= r.topY && y < r.bottomY);
  if (!row) {
    return { kind: 'empty', timeUs };
  }

  // Check transitions on this track first
  const clipsById = new Map(options.clips.map((c) => [c.id, c]));
  for (const tr of options.transitions) {
    if (tr.trackId !== row.track.id) continue;
    const win = resolveTransitionWindow(tr, clipsById);
    if (!win) continue;
    const x1 = timeUsToX(win.startUs, options.viewport);
    const x2 = timeUsToX(win.endUs, options.viewport);
    if (x >= x1 && x <= x2 && y >= row.topY + 4 && y <= row.bottomY - 4) {
      return { kind: 'transition', transition: tr };
    }
  }

  // Hit-test visible clips on this track (reverse order so top-painted wins)
  const visibleStartUs = xToTimeUs(0, options.viewport);
  const visibleEndUs = xToTimeUs(options.viewport.width, options.viewport);
  const trackClips = queryClipsInRange(options.clips, visibleStartUs, visibleEndUs).filter(
    (c) => c.trackId === row.track.id
  );

  for (let i = trackClips.length - 1; i >= 0; i--) {
    const clip = trackClips[i]!;
    const cx1 = timeUsToX(clip.timelineStartUs, options.viewport);
    const cx2 = timeUsToX(clip.timelineStartUs + clip.durationUs, options.viewport);
    if (x >= cx1 && x <= cx2 && y >= row.topY + 3 && y <= row.bottomY - 3) {
      const width = cx2 - cx1;
      const handle = Math.min(TRIM_HANDLE_WIDTH_PX, width * 0.25);
      if (x - cx1 <= handle) {
        return { kind: 'clip-trim-left', clip, track: row.track };
      }
      if (cx2 - x <= handle) {
        return { kind: 'clip-trim-right', clip, track: row.track };
      }
      return { kind: 'clip-body', clip, track: row.track };
    }
  }

  return { kind: 'track-empty', track: row.track, timeUs };
}

/**
 * High-performance Canvas 2D timeline renderer with horizontal & vertical viewport culling.
 * Completely independent of React render cycles.
 */
export function renderTimelineCanvas(
  ctx: CanvasRenderingContext2D,
  options: TimelineRenderOptions
): { renderedClipCount: number } {
  const { viewport, tracks, clips, transitions, markers, frameRate } = options;
  const { width, height } = viewport;

  // Base background
  ctx.fillStyle = '#0d1015';
  ctx.fillRect(0, 0, width, height);

  const visibleStartUs = xToTimeUs(0, viewport);
  const visibleEndUs = xToTimeUs(width, viewport);
  const rows = computeTrackRows(tracks, viewport.scrollTopPx);
  const rowByTrackId = new Map<string, TrackLayoutRow>();
  for (const r of rows) rowByTrackId.set(r.track.id, r);

  // 1. Track lane backgrounds + horizontal grid lines (vertically culled)
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, RULER_HEIGHT, width, Math.max(0, height - RULER_HEIGHT));
  ctx.clip();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.bottomY < RULER_HEIGHT || row.topY > height) continue;

    ctx.fillStyle = row.track.locked
      ? '#121319'
      : i % 2 === 0
        ? '#10141c'
        : '#0d1118';
    ctx.fillRect(0, row.topY, width, row.track.height);

    // Subtle locked hatch tint
    if (row.track.locked) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.04)';
      ctx.fillRect(0, row.topY, width, row.track.height);
    }

    ctx.strokeStyle = '#1f2633';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, row.bottomY - 0.5);
    ctx.lineTo(width, row.bottomY - 0.5);
    ctx.stroke();
  }

  // 2. Vertical subtle time grid lines
  const majorStepSec = pickRulerStepSeconds(viewport.pixelsPerSecond);
  const firstTickSec = Math.floor(visibleStartUs / MICROSECONDS_PER_SECOND / majorStepSec) * majorStepSec;
  const lastTickSec = visibleEndUs / MICROSECONDS_PER_SECOND + majorStepSec;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let s = Math.max(0, firstTickSec); s <= lastTickSec; s += majorStepSec) {
    const tx = Math.round(timeUsToX(s * MICROSECONDS_PER_SECOND, viewport)) + 0.5;
    ctx.moveTo(tx, RULER_HEIGHT);
    ctx.lineTo(tx, height);
  }
  ctx.stroke();

  // 3. In/Out range shading
  if (options.inPointUs !== null || options.outPointUs !== null) {
    const inX = options.inPointUs !== null ? timeUsToX(options.inPointUs, viewport) : 0;
    const outX = options.outPointUs !== null ? timeUsToX(options.outPointUs, viewport) : width;
    if (outX > inX) {
      ctx.fillStyle = 'rgba(59, 130, 246, 0.08)';
      ctx.fillRect(Math.max(0, inX), RULER_HEIGHT, Math.min(width, outX) - Math.max(0, inX), height - RULER_HEIGHT);
    }
  }

  // 4. Culled Clips
  const visibleClips = queryClipsInRange(clips, visibleStartUs, visibleEndUs);
  let renderedClipCount = 0;

  for (let i = 0; i < visibleClips.length; i++) {
    const clip = visibleClips[i]!;
    const row = rowByTrackId.get(clip.trackId);
    if (!row || row.bottomY < RULER_HEIGHT || row.topY > height) continue;

    renderedClipCount += 1;
    const isSelected = options.selectedClipIds.has(clip.id);
    const isHovered = options.hoveredClipId === clip.id;

    drawClipBlock(ctx, clip, row, viewport, isSelected, isHovered);
  }

  // 5. Drag Ghost Preview (if dragging clips)
  if (options.dragGhost && options.dragGhost.clipIds.size > 0) {
    for (const clip of clips) {
      if (!options.dragGhost.clipIds.has(clip.id)) continue;
      const ghostTrackId = options.dragGhost.targetTrackId ?? clip.trackId;
      const row = rowByTrackId.get(ghostTrackId);
      if (!row) continue;
      const gx1 = timeUsToX(Math.max(0, clip.timelineStartUs + options.dragGhost.deltaUs), viewport);
      const gx2 = timeUsToX(Math.max(0, clip.timelineStartUs + options.dragGhost.deltaUs) + clip.durationUs, viewport);
      const gw = Math.max(4, gx2 - gx1);
      ctx.fillStyle = 'rgba(59, 130, 246, 0.25)';
      ctx.strokeStyle = '#60a5fa';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.fillRect(gx1, row.topY + 4, gw, row.track.height - 8);
      ctx.strokeRect(gx1, row.topY + 4, gw, row.track.height - 8);
      ctx.setLineDash([]);
    }
  }

  // 6. Transitions overlays
  const clipsById = new Map(clips.map((c) => [c.id, c]));
  for (const tr of transitions) {
    const row = rowByTrackId.get(tr.trackId);
    if (!row || row.bottomY < RULER_HEIGHT || row.topY > height) continue;
    const win = resolveTransitionWindow(tr, clipsById);
    if (!win || win.endUs < visibleStartUs || win.startUs > visibleEndUs) continue;

    const tx1 = timeUsToX(win.startUs, viewport);
    const tx2 = timeUsToX(win.endUs, viewport);
    const tw = Math.max(8, tx2 - tx1);
    const isSel = options.selectedTransitionId === tr.id;

    ctx.fillStyle = isSel ? 'rgba(245, 158, 11, 0.45)' : 'rgba(245, 158, 11, 0.26)';
    ctx.strokeStyle = isSel ? '#fbbf24' : '#f59e0b';
    ctx.lineWidth = isSel ? 2 : 1;
    ctx.fillRect(tx1, row.topY + 5, tw, row.track.height - 10);
    ctx.strokeRect(tx1 + 0.5, row.topY + 5.5, tw - 1, row.track.height - 11);

    // Cross-diagonal visual cue for transition
    ctx.beginPath();
    ctx.moveTo(tx1, row.bottomY - 5);
    ctx.lineTo(tx1 + tw, row.topY + 5);
    ctx.stroke();

    if (tw > 34) {
      ctx.fillStyle = '#fef3c7';
      ctx.font = '600 10px Inter, sans-serif';
      ctx.fillText(tr.type.toUpperCase().slice(0, 8), tx1 + 4, row.topY + 18);
    }
  }

  // 7. Selection marquee rectangle
  if (options.marqueeRect) {
    const m = options.marqueeRect;
    ctx.fillStyle = 'rgba(59, 130, 246, 0.16)';
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 1;
    ctx.fillRect(m.x, m.y, m.width, m.height);
    ctx.strokeRect(m.x + 0.5, m.y + 0.5, m.width, m.height);
  }

  ctx.restore();

  // 8. Top Time Ruler
  drawTimeRuler(ctx, viewport, frameRate, majorStepSec, firstTickSec, lastTickSec, markers, options.inPointUs, options.outPointUs);

  // 9. Snap Guide Line
  if (options.snapGuideUs !== null) {
    const sx = Math.round(timeUsToX(options.snapGuideUs, viewport)) + 0.5;
    if (sx >= 0 && sx <= width) {
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sx, RULER_HEIGHT);
      ctx.lineTo(sx, height);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // 10. Playhead
  const px = Math.round(timeUsToX(options.playheadUs, viewport)) + 0.5;
  if (px >= -10 && px <= width + 10) {
    // Playhead cap triangle
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(px - 6, 0);
    ctx.lineTo(px + 6, 0);
    ctx.lineTo(px + 6, 9);
    ctx.lineTo(px, 16);
    ctx.lineTo(px - 6, 9);
    ctx.closePath();
    ctx.fill();

    // Playhead vertical hairline
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 15);
    ctx.lineTo(px, height);
    ctx.stroke();
  }

  return { renderedClipCount };
}

function drawClipBlock(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  row: TrackLayoutRow,
  viewport: TimelineViewport,
  isSelected: boolean,
  isHovered: boolean
): void {
  const x1 = timeUsToX(clip.timelineStartUs, viewport);
  const x2 = timeUsToX(clip.timelineStartUs + clip.durationUs, viewport);
  const drawX = Math.max(-2, x1);
  const drawEnd = Math.min(viewport.width + 2, x2);
  const drawW = drawEnd - drawX;
  if (drawW <= 0.5) return;

  const fullW = Math.max(3, x2 - x1);
  const y = row.topY + 4;
  const h = Math.max(20, row.track.height - 8);

  const palette = getClipPalette(clip.kind, clip.colorTag);
  ctx.save();
  ctx.beginPath();
  roundRectPath(ctx, drawX, y, Math.max(2, drawW), h, 4);
  ctx.clip();

  // Clip body fill
  ctx.fillStyle = clip.visible ? palette.bg : '#1c212c';
  ctx.fillRect(drawX, y, drawW, h);

  // Header accent strip
  ctx.fillStyle = palette.header;
  ctx.fillRect(drawX, y, drawW, 18);

  // Optional Video/Image Thumbnail Strip
  if ((clip.kind === 'video' || clip.kind === 'image') && clip.assetId && fullW > 42 && h >= 42) {
    const strip: ThumbnailStrip | null = getCachedThumbnailStripSync(clip.assetId);
    if (strip && strip.frames.length > 0) {
      drawClipThumbnails(ctx, strip, x1, y + 18, fullW, h - 18, viewport.width);
    }
  }

  // Optional Audio Waveform (respects clip.showWaveform and clip.waveformScale)
  if (
    (clip.kind === 'audio' || clip.kind === 'video') &&
    clip.assetId &&
    !clip.audio.muted &&
    clip.showWaveform !== false &&
    fullW > 18
  ) {
    const wf: WaveformData | null = getCachedWaveformSync(clip.assetId);
    if (wf && wf.levels.length > 0) {
      const wfTop = clip.kind === 'audio' ? y + 19 : y + h - Math.min(20, Math.floor((h - 18) * 0.45));
      const wfHeight = y + h - wfTop - 2;
      if (wfHeight >= 8) {
        drawClipWaveform(ctx, clip, wf, x1, wfTop, fullW, wfHeight, viewport.width, clip.kind === 'audio' ? '#5eead4' : 'rgba(147, 197, 253, 0.7)');
      }
    }
  }

  // Audio Fade Envelopes
  if (clip.audio.fadeInUs > 0) {
    const fadeW = Math.min(fullW, (clip.audio.fadeInUs / MICROSECONDS_PER_SECOND) * viewport.pixelsPerSecond);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.moveTo(x1, y + 18);
    ctx.lineTo(x1 + fadeW, y + 18);
    ctx.lineTo(x1, y + h);
    ctx.closePath();
    ctx.fill();
  }
  if (clip.audio.fadeOutUs > 0) {
    const fadeW = Math.min(fullW, (clip.audio.fadeOutUs / MICROSECONDS_PER_SECOND) * viewport.pixelsPerSecond);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.moveTo(x2, y + 18);
    ctx.lineTo(x2 - fadeW, y + 18);
    ctx.lineTo(x2, y + h);
    ctx.closePath();
    ctx.fill();
  }

  // Keyframe Diamonds along bottom rail
  if (clip.keyframes.length > 0) {
    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#090b0f';
    ctx.lineWidth = 1;
    const seenX = new Set<number>();
    for (const kf of clip.keyframes) {
      const kx = Math.round(timeUsToX(clip.timelineStartUs + kf.timeUs, viewport));
      if (kx < drawX || kx > drawEnd || seenX.has(kx)) continue;
      seenX.add(kx);
      const ky = y + h - 7;
      ctx.beginPath();
      ctx.moveTo(kx, ky - 4);
      ctx.lineTo(kx + 4, ky);
      ctx.lineTo(kx, ky + 4);
      ctx.lineTo(kx - 4, ky);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  // Clip Title + FX/Speed badges
  if (drawW > 24) {
    const labelX = Math.max(drawX + 6, x1 + 6);
    ctx.fillStyle = '#f1f5f9';
    ctx.font = '500 11px Inter, sans-serif';
    const badges: string[] = [];
    if (clip.locked) badges.push('LOCK');
    if (!clip.visible) badges.push('OFF');
    if (clip.linkedGroupId) badges.push('LINK');
    if (clip.effects.some((e) => e.enabled)) badges.push('FX');
    if (Math.abs(clip.playbackRate - 1) > 0.01) badges.push(`${clip.playbackRate.toFixed(1)}×`);
    const title = badges.length > 0 ? `${clip.name}  [${badges.join(' ')}]` : clip.name;
    ctx.fillText(title, labelX, y + 13, Math.max(10, drawEnd - labelX - 6));
  }

  // Subtle hover / selection trim handles
  if (isSelected || isHovered) {
    ctx.fillStyle = isSelected ? 'rgba(255, 255, 255, 0.45)' : 'rgba(255, 255, 255, 0.22)';
    if (x1 >= -2 && x1 <= viewport.width) ctx.fillRect(x1, y, 4, h);
    if (x2 >= 0 && x2 <= viewport.width + 2) ctx.fillRect(x2 - 4, y, 4, h);
  }

  ctx.restore();

  // Crisp Border
  ctx.strokeStyle = isSelected ? '#93c5fd' : isHovered ? '#64748b' : palette.border;
  ctx.lineWidth = isSelected ? 2 : 1;
  ctx.beginPath();
  roundRectPath(ctx, drawX + 0.5, y + 0.5, Math.max(2, drawW - 1), h - 1, 4);
  ctx.stroke();
}

function drawClipThumbnails(
  ctx: CanvasRenderingContext2D,
  strip: ThumbnailStrip,
  clipX: number,
  topY: number,
  clipW: number,
  stripH: number,
  viewportW: number
): void {
  const thumbW = Math.max(36, Math.round((stripH * 16) / 9));
  const count = Math.ceil(clipW / thumbW);
  for (let i = 0; i < count; i++) {
    const tx = clipX + i * thumbW;
    if (tx + thumbW < 0 || tx > viewportW) continue;
    const frameIdx = Math.min(
      strip.frames.length - 1,
      Math.floor((i / Math.max(1, count)) * strip.frames.length)
    );
    const frame = strip.frames[frameIdx];
    if (!frame) continue;
    const img = getOrCreateThumbImage(frame.dataUrl);
    if (img) {
      ctx.globalAlpha = 0.72;
      ctx.drawImage(img, tx, topY, Math.min(thumbW, clipX + clipW - tx), stripH);
      ctx.globalAlpha = 1;
    }
  }
}

function drawClipWaveform(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  wf: WaveformData,
  clipX: number,
  topY: number,
  clipW: number,
  height: number,
  viewportW: number,
  color: string
): void {
  const srcDurationSec = Math.max(0.01, wf.durationUs / MICROSECONDS_PER_SECOND);
  const clipDurationSec = clip.durationUs / MICROSECONDS_PER_SECOND;
  const sourceSpanSec = clipDurationSec * clip.playbackRate;
  const samplesInSpan = sourceSpanSec * wf.sampleRate;
  const samplesPerPx = Math.max(1, samplesInSpan / Math.max(1, clipW));
  const mip = selectWaveformMipLevel(wf, samplesPerPx);
  const totalBins = mip.peaks.length / 2;
  if (totalBins <= 0) return;

  const srcInFrac = (clip.sourceInUs / MICROSECONDS_PER_SECOND) / srcDurationSec;
  const srcSpanFrac = sourceSpanSec / srcDurationSec;
  const midY = topY + height * 0.5;
  const wfScale = clip.waveformScale ?? 1;
  const halfH = height * 0.46 * Math.min(2.2, clip.audio.volume * wfScale);

  const startPx = Math.max(0, Math.floor(-clipX));
  const endPx = Math.min(Math.ceil(clipW), Math.ceil(viewportW - clipX));

  ctx.fillStyle = color;
  for (let px = startPx; px < endPx; px += 2) {
    const frac = srcInFrac + (px / Math.max(1, clipW)) * srcSpanFrac;
    const binIdx = Math.floor(frac * totalBins);
    if (binIdx < 0 || binIdx >= totalBins) continue;
    const min = mip.peaks[binIdx * 2] ?? 0;
    const max = mip.peaks[binIdx * 2 + 1] ?? 0;
    const yTop = midY - Math.max(0.02, Math.abs(max)) * halfH;
    const yBot = midY + Math.max(0.02, Math.abs(min)) * halfH;
    ctx.fillRect(clipX + px, yTop, 1.5, Math.max(1, yBot - yTop));
  }
}

function drawTimeRuler(
  ctx: CanvasRenderingContext2D,
  viewport: TimelineViewport,
  frameRate: RationalFrameRate,
  majorStepSec: number,
  firstTickSec: number,
  lastTickSec: number,
  markers: readonly TimelineMarker[],
  inPointUs: Microseconds | null,
  outPointUs: Microseconds | null
): void {
  ctx.fillStyle = '#131822';
  ctx.fillRect(0, 0, viewport.width, RULER_HEIGHT);

  ctx.strokeStyle = '#262f3f';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_HEIGHT - 0.5);
  ctx.lineTo(viewport.width, RULER_HEIGHT - 0.5);
  ctx.stroke();

  const minorDivisions = majorStepSec >= 5 ? 5 : 4;
  const minorStepSec = majorStepSec / minorDivisions;

  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.fillStyle = '#8b97aa';
  ctx.strokeStyle = '#334055';

  for (let s = Math.max(0, firstTickSec); s <= lastTickSec; s += majorStepSec) {
    const us = Math.round(s * MICROSECONDS_PER_SECOND);
    const x = Math.round(timeUsToX(us, viewport)) + 0.5;
    if (x >= -60 && x <= viewport.width + 60) {
      ctx.beginPath();
      ctx.moveTo(x, RULER_HEIGHT - 10);
      ctx.lineTo(x, RULER_HEIGHT);
      ctx.stroke();
      ctx.fillText(formatTimecode(us, frameRate), x + 4, 13);
    }

    for (let m = 1; m < minorDivisions; m++) {
      const mx = Math.round(timeUsToX(Math.round((s + m * minorStepSec) * MICROSECONDS_PER_SECOND), viewport)) + 0.5;
      if (mx < 0 || mx > viewport.width) continue;
      ctx.beginPath();
      ctx.moveTo(mx, RULER_HEIGHT - 5);
      ctx.lineTo(mx, RULER_HEIGHT);
      ctx.stroke();
    }
  }

  // In / Out Brackets on Ruler
  if (inPointUs !== null) {
    const ix = timeUsToX(inPointUs, viewport);
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(ix, RULER_HEIGHT - 6, 6, 6);
  }
  if (outPointUs !== null) {
    const ox = timeUsToX(outPointUs, viewport);
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(ox - 6, RULER_HEIGHT - 6, 6, 6);
  }

  // Markers
  for (const marker of markers) {
    const mx = timeUsToX(marker.timeUs, viewport);
    if (mx < -10 || mx > viewport.width + 10) continue;
    ctx.fillStyle = marker.color || '#22c55e';
    ctx.beginPath();
    ctx.moveTo(mx - 4, RULER_HEIGHT - 10);
    ctx.lineTo(mx + 4, RULER_HEIGHT - 10);
    ctx.lineTo(mx, RULER_HEIGHT - 2);
    ctx.closePath();
    ctx.fill();
  }
}

function pickRulerStepSeconds(pixelsPerSecond: number): number {
  const targetPxPerLabel = 105;
  const rawSeconds = targetPxPerLabel / Math.max(0.1, pixelsPerSecond);
  const niceSteps = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600];
  for (const step of niceSteps) {
    if (step >= rawSeconds) return step;
  }
  return 3600;
}

function getClipPalette(
  kind: Clip['kind'],
  custom?: string
): { bg: string; header: string; border: string } {
  if (custom) {
    return { bg: `${custom}33`, header: custom, border: custom };
  }
  switch (kind) {
    case 'video':
      return { bg: '#172844', header: '#24467c', border: '#3362ad' };
    case 'audio':
      return { bg: '#0f2d2c', header: '#155e5a', border: '#1d847e' };
    case 'image':
      return { bg: '#212244', header: '#3a3c7c', border: '#5558b0' };
    case 'text':
      return { bg: '#2b1d47', header: '#53328d', border: '#7448c2' };
    case 'graphic':
      return { bg: '#3b2511', header: '#824d18', border: '#b36b22' };
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}
