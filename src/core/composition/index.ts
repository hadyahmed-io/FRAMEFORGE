import type {
  BlendMode,
  Clip,
  EffectInstance,
  GraphicOverlayConfig,
  Microseconds,
  PreviewQuality,
  ProjectDocument,
  TextOverlayConfig,
  TransformProperties,
} from '@shared/types';
import { clamp } from '@shared/utils';
import { ClipAnimationTrackIndex } from '@core/animation';
import { createScratchCanvas, EffectProcessor } from '@core/effects';
import { timelineToSourceTimeUs } from '@core/time';
import { queryActiveClipsAtTime } from '@core/timeline';
import {
  evaluateActiveTransition,
  evaluateClipTransitionEffect,
  type ActiveTransitionEvaluation,
} from '@core/transitions';
import type { DecodedVisualSource, MediaFrameProvider } from '@media/decoding';

export interface EvaluatedLayerState {
  readonly clip: Clip;
  readonly clipLocalTimeUs: Microseconds;
  readonly sourceTimeUs: Microseconds;
  readonly transform: TransformProperties;
  readonly effects: readonly EffectInstance[];
  readonly transitionRole: 'none' | 'outgoing' | 'incoming';
  readonly activeTransition: ActiveTransitionEvaluation | null;
}

export interface CompositionRenderOptions {
  readonly width: number;
  readonly height: number;
  readonly projectWidth: number;
  readonly projectHeight: number;
  readonly backgroundColor: string;
  readonly exactExport?: boolean;
  readonly isPlaying?: boolean;
}

export function previewQualityToScale(quality: PreviewQuality): number {
  switch (quality) {
    case 'full':
      return 1;
    case 'half':
      return 0.5;
    case 'quarter':
      return 0.25;
  }
}

export function blendModeToCompositeOp(mode: BlendMode): GlobalCompositeOperation {
  switch (mode) {
    case 'multiply':
      return 'multiply';
    case 'screen':
      return 'screen';
    case 'overlay':
      return 'overlay';
    case 'darken':
      return 'darken';
    case 'lighten':
      return 'lighten';
    case 'add':
      return 'lighter';
    case 'normal':
    default:
      return 'source-over';
  }
}

/**
 * Pure deterministic evaluator resolving all visible composition layers at `timeUs`
 * including animated transforms, animated effect parameters, and active transitions.
 * Independently unit-testable without a canvas or media files!
 */
export function evaluateCompositionAtTime(
  project: ProjectDocument,
  timeUs: Microseconds
): EvaluatedLayerState[] {
  const clipsById = new Map<string, Clip>(project.clips.map((c) => [c.id, c]));
  const trackMap = new Map(project.tracks.map((t) => [t.id, t]));

  // Gather active transitions at timeUs
  const activeTransitions: ActiveTransitionEvaluation[] = [];
  for (const tr of project.transitions) {
    const ev = evaluateActiveTransition(tr, timeUs, clipsById);
    if (ev) activeTransitions.push(ev);
  }

  // Standard active clips at timeUs (visual tracks only)
  const activeItems = queryActiveClipsAtTime(project.tracks, project.clips, timeUs).filter(
    ({ clip, track }) => track.type !== 'audio' && track.visible && clip.visible
  );

  // Also include clips extended by an active 'between' cut-centered transition
  const includedIds = new Set(activeItems.map((item) => item.clip.id));
  for (const trEval of activeTransitions) {
    const tr = trEval.transition;
    for (const refId of [tr.fromClipId, tr.toClipId]) {
      if (!refId || includedIds.has(refId)) continue;
      const clip = clipsById.get(refId);
      const track = clip ? trackMap.get(clip.trackId) : undefined;
      if (clip && track && track.type !== 'audio' && track.visible && clip.visible) {
        activeItems.push({ clip, track });
        includedIds.add(clip.id);
      }
    }
  }

  // Sort bottom-to-top by track order; within same track, outgoing before incoming
  activeItems.sort((a, b) => {
    if (a.track.order !== b.track.order) return a.track.order - b.track.order;
    return a.clip.timelineStartUs - b.clip.timelineStartUs;
  });

  const layers: EvaluatedLayerState[] = [];

  for (const { clip } of activeItems) {
    const clipLocalTimeUs = clamp(timeUs - clip.timelineStartUs, 0, clip.durationUs);
    const sourceTimeUs = Math.max(
      0,
      timelineToSourceTimeUs(timeUs, clip.timelineStartUs, clip.sourceInUs, clip.playbackRate)
    );

    const anim = new ClipAnimationTrackIndex(clip.keyframes);
    const transform: TransformProperties = {
      ...clip.transform,
      positionX: anim.evaluate('positionX', clipLocalTimeUs, clip.transform.positionX),
      positionY: anim.evaluate('positionY', clipLocalTimeUs, clip.transform.positionY),
      scaleX: anim.evaluate('scaleX', clipLocalTimeUs, clip.transform.scaleX),
      scaleY: anim.evaluate('scaleY', clipLocalTimeUs, clip.transform.scaleY),
      rotation: anim.evaluate('rotation', clipLocalTimeUs, clip.transform.rotation),
      opacity: clamp(anim.evaluate('opacity', clipLocalTimeUs, clip.transform.opacity), 0, 1),
    };

    const evaluatedEffects: EffectInstance[] = clip.effects.map((fx) => {
      if (!fx.enabled) return fx;
      let changed = false;
      const params: Record<string, number | boolean> = { ...fx.params };
      for (const [k, v] of Object.entries(fx.params)) {
        if (typeof v === 'number') {
          const propKey = `effect:${fx.id}:${k}` as const;
          if (anim.hasProperty(propKey)) {
            params[k] = anim.evaluate(propKey, clipLocalTimeUs, v);
            changed = true;
          }
        }
      }
      return changed ? { ...fx, params } : fx;
    });

    // Check if clip participates in an active transition
    let activeTransition: ActiveTransitionEvaluation | null = null;
    let transitionRole: EvaluatedLayerState['transitionRole'] = 'none';

    for (const trEval of activeTransitions) {
      if (trEval.transition.fromClipId === clip.id) {
        activeTransition = trEval;
        transitionRole = 'outgoing';
        break;
      }
      if (trEval.transition.toClipId === clip.id) {
        activeTransition = trEval;
        transitionRole = 'incoming';
        break;
      }
    }

    layers.push({
      clip,
      clipLocalTimeUs,
      sourceTimeUs,
      transform,
      effects: evaluatedEffects,
      transitionRole,
      activeTransition,
    });
  }

  return layers;
}

/**
 * Unified Composition Renderer shared identically by Real-Time Preview and Offline Export.
 * Supports video, images, multi-line styled text overlays, vector graphics, geometric
 * transforms, blend modes, GPU/2D effect stacks, and transitions.
 */
export class CompositionRenderer {
  private readonly effectProcessor = new EffectProcessor();
  private layerCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  private backBufferCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;

  get effectBackend(): 'webgl2' | 'canvas2d' {
    return this.effectProcessor.backend;
  }

  async renderFrame(
    project: ProjectDocument,
    timeUs: Microseconds,
    targetCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    frameProvider: MediaFrameProvider | null,
    options: CompositionRenderOptions
  ): Promise<{ renderedLayers: number }> {
    const { width, height, projectWidth, projectHeight, backgroundColor, exactExport, isPlaying } = options;
    const renderScale = width / Math.max(1, projectWidth);

    // Double-buffer: render offscreen first so async frame decodes NEVER flash the visible canvas black
    const backBuffer = this.ensureBackBufferCanvas(width, height);
    const composeCtx =
      (backBuffer.getContext('2d') as
        | CanvasRenderingContext2D
        | OffscreenCanvasRenderingContext2D
        | null) ?? targetCtx;

    // Reset transform matrix defensively before every frame so no residual transform can ever leak
    composeCtx.setTransform(1, 0, 0, 1, 0, 0);
    composeCtx.save();
    composeCtx.globalCompositeOperation = 'source-over';
    composeCtx.globalAlpha = 1;
    composeCtx.fillStyle = backgroundColor || '#000000';
    composeCtx.fillRect(0, 0, width, height);
    composeCtx.restore();

    const layers = evaluateCompositionAtTime(project, timeUs);
    let renderedLayers = 0;

    for (const layer of layers) {
      const trEffect =
        layer.activeTransition && layer.transitionRole !== 'none'
          ? evaluateClipTransitionEffect(layer.activeTransition, layer.transitionRole, width, height)
          : null;

      const finalAlpha = clamp(
        layer.transform.opacity * (trEffect ? trEffect.alphaMultiplier : 1),
        0,
        1
      );
      if (finalAlpha <= 0.001) continue;

      const hasEnabledEffects = layer.effects.some((e) => e.enabled);
      const needsOffscreen = hasEnabledEffects || trEffect !== null;

      let drawCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D = composeCtx;
      if (needsOffscreen) {
        const scratch = this.ensureLayerCanvas(width, height);
        const sctx = scratch.getContext('2d') as
          | CanvasRenderingContext2D
          | OffscreenCanvasRenderingContext2D
          | null;
        if (sctx) {
          sctx.clearRect(0, 0, width, height);
          drawCtx = sctx;
        }
      }

      const drew = await this.drawSingleLayer(
        drawCtx,
        layer,
        frameProvider,
        width,
        height,
        projectWidth,
        projectHeight,
        renderScale,
        needsOffscreen ? 1 : finalAlpha,
        exactExport,
        isPlaying
      );

      if (!drew) continue;
      renderedLayers += 1;

      if (needsOffscreen && this.layerCanvas) {
        if (hasEnabledEffects) {
          this.effectProcessor.applyStack(this.layerCanvas, layer.effects, renderScale);
        }

        composeCtx.save();
        composeCtx.globalAlpha = finalAlpha;
        composeCtx.globalCompositeOperation = blendModeToCompositeOp(layer.transform.blendMode);

        if (trEffect?.wipeClipRect) {
          const r = trEffect.wipeClipRect;
          composeCtx.beginPath();
          composeCtx.rect(r.x, r.y, r.width, r.height);
          composeCtx.clip();
        }

        composeCtx.drawImage(this.layerCanvas, 0, 0, width, height);

        if (trEffect && trEffect.blackOverlayAlpha > 0.001) {
          composeCtx.globalCompositeOperation = 'source-over';
          composeCtx.globalAlpha = clamp(trEffect.blackOverlayAlpha, 0, 1);
          composeCtx.fillStyle = '#000000';
          composeCtx.fillRect(0, 0, width, height);
        }

        composeCtx.restore();
      }
    }

    // Atomic single blit onto visible preview/export canvas with identity transform
    if (composeCtx !== targetCtx) {
      targetCtx.setTransform(1, 0, 0, 1, 0, 0);
      targetCtx.save();
      targetCtx.globalCompositeOperation = 'source-over';
      targetCtx.globalAlpha = 1;
      targetCtx.drawImage(backBuffer, 0, 0, width, height);
      targetCtx.restore();
    }

    return { renderedLayers };
  }

  private async drawSingleLayer(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    layer: EvaluatedLayerState,
    frameProvider: MediaFrameProvider | null,
    canvasW: number,
    canvasH: number,
    projectW: number,
    projectH: number,
    renderScale: number,
    alpha: number,
    exactExport?: boolean,
    isPlaying?: boolean
  ): Promise<boolean> {
    const { clip, transform } = layer;

    const applyTransform = (contentW: number, contentH: number) => {
      const centerX = canvasW * 0.5 + transform.positionX * renderScale;
      const centerY = canvasH * 0.5 + transform.positionY * renderScale;
      const anchorOffsetX = (transform.anchorX - 0.5) * contentW;
      const anchorOffsetY = (transform.anchorY - 0.5) * contentH;

      ctx.translate(centerX + anchorOffsetX, centerY + anchorOffsetY);
      if (Math.abs(transform.rotation) > 0.001) {
        ctx.rotate((transform.rotation * Math.PI) / 180);
      }
      ctx.scale(transform.scaleX, transform.scaleY);
      ctx.translate(-anchorOffsetX, -anchorOffsetY);
    };

    if (clip.kind === 'text' && clip.text) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = blendModeToCompositeOp(transform.blendMode);
      applyTransform(canvasW, canvasH);
      drawTextOverlay(ctx, clip.text, renderScale, projectW);
      ctx.restore();
      return true;
    }

    if (clip.kind === 'graphic' && clip.graphic) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = blendModeToCompositeOp(transform.blendMode);
      const gw = clip.graphic.width * renderScale;
      const gh = clip.graphic.height * renderScale;
      applyTransform(gw, gh);
      drawGraphicOverlay(ctx, clip.graphic, renderScale);
      ctx.restore();
      return true;
    }

    if ((clip.kind === 'video' || clip.kind === 'image') && clip.assetId && frameProvider) {
      let visual: DecodedVisualSource | null = null;
      try {
        visual = await frameProvider.getVisualFrame(clip.assetId, layer.sourceTimeUs, {
          exactExport,
          isPlaying,
        });
        if (!visual) return false;

        const fitted = computeAspectFitSize(
          visual.width,
          visual.height,
          projectW,
          projectH,
          transform.aspectMode
        );
        const drawW = fitted.width * renderScale;
        const drawH = fitted.height * renderScale;

        ctx.save();
        try {
          ctx.globalAlpha = alpha;
          ctx.globalCompositeOperation = blendModeToCompositeOp(transform.blendMode);
          applyTransform(drawW, drawH);
          visual.drawTo(ctx, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
        } finally {
          ctx.restore();
        }
        return true;
      } finally {
        visual?.release?.();
      }
    }

    return false;
  }

  private ensureLayerCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
    if (!this.layerCanvas || this.layerCanvas.width !== width || this.layerCanvas.height !== height) {
      this.layerCanvas = createScratchCanvas(width, height);
    }
    return this.layerCanvas;
  }

  private ensureBackBufferCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
    if (
      !this.backBufferCanvas ||
      this.backBufferCanvas.width !== width ||
      this.backBufferCanvas.height !== height
    ) {
      this.backBufferCanvas = createScratchCanvas(width, height);
    }
    return this.backBufferCanvas;
  }

  dispose(): void {
    this.effectProcessor.dispose();
    this.layerCanvas = null;
    this.backBufferCanvas = null;
  }
}

export function computeAspectFitSize(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  mode: TransformProperties['aspectMode']
): { width: number; height: number } {
  const sw = Math.max(1, srcW);
  const sh = Math.max(1, srcH);
  switch (mode) {
    case 'stretch':
      return { width: dstW, height: dstH };
    case 'none':
      return { width: sw, height: sh };
    case 'cover': {
      const scale = Math.max(dstW / sw, dstH / sh);
      return { width: sw * scale, height: sh * scale };
    }
    case 'contain':
    default: {
      const scale = Math.min(dstW / sw, dstH / sh);
      return { width: sw * scale, height: sh * scale };
    }
  }
}

function drawTextOverlay(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cfg: TextOverlayConfig,
  scale: number,
  projectWidth: number
): void {
  const fontSize = Math.max(8, cfg.fontSize * scale);
  const lineH = fontSize * cfg.lineHeight;
  const letterSpacingPx = cfg.letterSpacing * scale;
  const pad = cfg.backgroundPadding * scale;

  ctx.font = `${cfg.fontWeight} ${fontSize}px ${cfg.fontFamily}`;
  ctx.textBaseline = 'middle';

  const maxLineWidth = cfg.boxWidth ? cfg.boxWidth * scale : projectWidth * 0.88 * scale;
  const rawParagraphs = cfg.text.split('\n');
  const lines: string[] = [];

  for (const para of rawParagraphs) {
    if (para.trim().length === 0) {
      lines.push('');
      continue;
    }
    const words = para.split(' ');
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (measureSpacedText(ctx, test, letterSpacingPx) > maxLineWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }

  let widest = 0;
  for (const line of lines) {
    const w = measureSpacedText(ctx, line, letterSpacingPx);
    if (w > widest) widest = w;
  }

  const boxW = Math.max(widest, cfg.boxWidth ? cfg.boxWidth * scale : widest) + pad * 2;
  const boxH = lines.length * lineH + pad * 2;
  const boxLeft = -boxW * 0.5;
  const boxTop = -boxH * 0.5;

  // Optional panel background & border
  if (cfg.backgroundOpacity > 0.001 || cfg.borderWidth > 0) {
    const radius = cfg.borderRadius * scale;
    ctx.save();
    ctx.beginPath();
    drawRoundedRect(ctx, boxLeft, boxTop, boxW, boxH, radius);
    if (cfg.backgroundOpacity > 0.001) {
      ctx.globalAlpha *= clamp(cfg.backgroundOpacity, 0, 1);
      ctx.fillStyle = cfg.backgroundColor;
      ctx.fill();
    }
    ctx.restore();

    if (cfg.borderWidth > 0) {
      ctx.save();
      ctx.beginPath();
      drawRoundedRect(ctx, boxLeft, boxTop, boxW, boxH, radius);
      ctx.strokeStyle = cfg.borderColor;
      ctx.lineWidth = Math.max(1, cfg.borderWidth * scale);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Render text lines with drop shadow & letter spacing
  ctx.save();
  ctx.fillStyle = cfg.color;
  if (cfg.shadowBlur > 0 || cfg.shadowOffsetX !== 0 || cfg.shadowOffsetY !== 0) {
    ctx.shadowColor = cfg.shadowColor;
    ctx.shadowBlur = cfg.shadowBlur * scale;
    ctx.shadowOffsetX = cfg.shadowOffsetX * scale;
    ctx.shadowOffsetY = cfg.shadowOffsetY * scale;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const y = boxTop + pad + lineH * (i + 0.5);
    const lineW = measureSpacedText(ctx, line, letterSpacingPx);
    let startX = -lineW * 0.5;
    if (cfg.align === 'left') startX = boxLeft + pad;
    else if (cfg.align === 'right') startX = boxLeft + boxW - pad - lineW;

    drawSpacedText(ctx, line, startX, y, letterSpacingPx);
  }
  ctx.restore();
}

function measureSpacedText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  spacing: number
): number {
  if (text.length === 0) return 0;
  const base = ctx.measureText(text).width;
  return base + Math.max(0, text.length - 1) * spacing;
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  spacing: number
): void {
  if (Math.abs(spacing) < 0.1) {
    ctx.textAlign = 'left';
    ctx.fillText(text, x, y);
    return;
  }
  ctx.textAlign = 'left';
  let cursor = x;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + spacing;
  }
}

function drawGraphicOverlay(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cfg: GraphicOverlayConfig,
  scale: number
): void {
  const w = cfg.width * scale;
  const h = cfg.height * scale;
  const left = -w * 0.5;
  const top = -h * 0.5;
  const strokeW = cfg.strokeWidth * scale;

  ctx.save();
  switch (cfg.shape) {
    case 'ellipse': {
      ctx.beginPath();
      ctx.ellipse(0, 0, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
      if (cfg.fillOpacity > 0) {
        ctx.save();
        ctx.globalAlpha *= cfg.fillOpacity;
        ctx.fillStyle = cfg.fillColor;
        ctx.fill();
        ctx.restore();
      }
      if (strokeW > 0) {
        ctx.strokeStyle = cfg.strokeColor;
        ctx.lineWidth = strokeW;
        ctx.stroke();
      }
      break;
    }
    case 'line': {
      ctx.beginPath();
      ctx.moveTo(left, 0);
      ctx.lineTo(left + w, 0);
      ctx.strokeStyle = cfg.strokeColor;
      ctx.lineWidth = Math.max(2 * scale, strokeW);
      ctx.stroke();
      break;
    }
    case 'lowerThirdBar': {
      ctx.beginPath();
      drawRoundedRect(ctx, left, top, w, h, cfg.cornerRadius * scale);
      ctx.save();
      ctx.globalAlpha *= cfg.fillOpacity;
      ctx.fillStyle = cfg.fillColor;
      ctx.fill();
      ctx.restore();
      // Left accent stripe
      ctx.fillStyle = cfg.strokeColor;
      ctx.fillRect(left, top, Math.max(4 * scale, strokeW * 3), h);
      break;
    }
    case 'frameBorder': {
      ctx.beginPath();
      drawRoundedRect(ctx, left, top, w, h, cfg.cornerRadius * scale);
      ctx.strokeStyle = cfg.strokeColor;
      ctx.lineWidth = Math.max(2 * scale, strokeW);
      ctx.stroke();
      break;
    }
    case 'rectangle':
    default: {
      ctx.beginPath();
      drawRoundedRect(ctx, left, top, w, h, cfg.cornerRadius * scale);
      if (cfg.fillOpacity > 0) {
        ctx.save();
        ctx.globalAlpha *= cfg.fillOpacity;
        ctx.fillStyle = cfg.fillColor;
        ctx.fill();
        ctx.restore();
      }
      if (strokeW > 0) {
        ctx.strokeStyle = cfg.strokeColor;
        ctx.lineWidth = strokeW;
        ctx.stroke();
      }
      break;
    }
  }
  ctx.restore();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}
