import type { Clip, Microseconds, Transition, TransitionType } from '@shared/types';
import { clamp, createId } from '@shared/utils';

export interface TransitionDefinition {
  readonly type: TransitionType;
  readonly name: string;
  readonly description: string;
  readonly supportsBetween: boolean;
  readonly supportsEdge: boolean;
}

export const TRANSITION_DEFINITIONS: readonly TransitionDefinition[] = [
  {
    type: 'crossfade',
    name: 'Crossfade',
    description: 'Smooth linear alpha blend between outgoing and incoming clips.',
    supportsBetween: true,
    supportsEdge: true,
  },
  {
    type: 'fadeToBlack',
    name: 'Fade to Black',
    description: 'Dip outgoing clip to solid black before revealing incoming clip.',
    supportsBetween: true,
    supportsEdge: true,
  },
  {
    type: 'fadeFromBlack',
    name: 'Fade from Black',
    description: 'Reveal clip smoothly emerging from solid black.',
    supportsBetween: false,
    supportsEdge: true,
  },
  {
    type: 'dissolve',
    name: 'Film Dissolve',
    description: 'S-curve smoothstep dissolve with natural perceptual crossfade.',
    supportsBetween: true,
    supportsEdge: true,
  },
  {
    type: 'wipeLeft',
    name: 'Wipe Left',
    description: 'Directional reveal sweeping from right to left.',
    supportsBetween: true,
    supportsEdge: true,
  },
  {
    type: 'wipeRight',
    name: 'Wipe Right',
    description: 'Directional reveal sweeping from left to right.',
    supportsBetween: true,
    supportsEdge: true,
  },
  {
    type: 'wipeUp',
    name: 'Wipe Up',
    description: 'Directional reveal sweeping from bottom to top.',
    supportsBetween: true,
    supportsEdge: true,
  },
  {
    type: 'wipeDown',
    name: 'Wipe Down',
    description: 'Directional reveal sweeping from top to bottom.',
    supportsBetween: true,
    supportsEdge: true,
  },
];

export interface ActiveTransitionEvaluation {
  readonly transition: Transition;
  /** Normalized progress in [0, 1] */
  readonly progress: number;
  readonly startUs: Microseconds;
  readonly endUs: Microseconds;
}

export interface ClipTransitionResult {
  readonly alphaMultiplier: number;
  readonly blackOverlayAlpha: number;
  readonly wipeClipRect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
}

/**
 * Computes the exact timeline interval for a transition anchored to clip boundaries.
 * - For 'between' transitions: centered on the cut point between fromClip end and toClip start
 *   (or spanning the overlap if clips overlap).
 * - For 'in' transitions: [toClip.start, toClip.start + duration].
 * - For 'out' transitions: [fromClip.end - duration, fromClip.end].
 */
export function resolveTransitionWindow(
  transition: Transition,
  clipsById: ReadonlyMap<string, Clip>
): { startUs: Microseconds; endUs: Microseconds } | null {
  const fromClip = transition.fromClipId ? clipsById.get(transition.fromClipId) ?? null : null;
  const toClip = transition.toClipId ? clipsById.get(transition.toClipId) ?? null : null;

  if (transition.position === 'in') {
    if (!toClip) return null;
    const dur = Math.min(transition.durationUs, toClip.durationUs);
    return { startUs: toClip.timelineStartUs, endUs: toClip.timelineStartUs + dur };
  }

  if (transition.position === 'out') {
    if (!fromClip) return null;
    const dur = Math.min(transition.durationUs, fromClip.durationUs);
    const end = fromClip.timelineStartUs + fromClip.durationUs;
    return { startUs: end - dur, endUs: end };
  }

  // 'between' two adjacent or overlapping clips
  if (!fromClip || !toClip) return null;
  const fromEnd = fromClip.timelineStartUs + fromClip.durationUs;
  const toStart = toClip.timelineStartUs;

  if (fromEnd > toStart) {
    // Explicit overlapping clips: transition occurs across the overlap bounded by durationUs
    const overlap = fromEnd - toStart;
    const dur = Math.min(transition.durationUs, overlap);
    return { startUs: toStart, endUs: toStart + dur };
  }

  // Adjacent clips (cut point): transition centered at the cut, bounded by both clip durations
  const cutUs = Math.round((fromEnd + toStart) * 0.5);
  const maxHalf = Math.min(
    Math.floor(transition.durationUs * 0.5),
    fromClip.durationUs,
    toClip.durationUs
  );
  return { startUs: cutUs - maxHalf, endUs: cutUs + maxHalf };
}

export function evaluateActiveTransition(
  transition: Transition,
  timeUs: Microseconds,
  clipsById: ReadonlyMap<string, Clip>
): ActiveTransitionEvaluation | null {
  const win = resolveTransitionWindow(transition, clipsById);
  if (!win || win.endUs <= win.startUs) return null;
  if (timeUs < win.startUs || timeUs > win.endUs) return null;
  const progress = clamp((timeUs - win.startUs) / (win.endUs - win.startUs), 0, 1);
  return { transition, progress, startUs: win.startUs, endUs: win.endUs };
}

/**
 * Evaluates visual blending parameters for a single clip role ('outgoing' or 'incoming')
 * inside an active transition. Used identically by Preview and Export compositors.
 */
export function evaluateClipTransitionEffect(
  evalResult: ActiveTransitionEvaluation,
  role: 'outgoing' | 'incoming',
  canvasWidth: number,
  canvasHeight: number
): ClipTransitionResult {
  const p = evalResult.progress;
  const smooth = p * p * (3 - 2 * p);
  const type = evalResult.transition.type;

  switch (type) {
    case 'crossfade':
      return {
        alphaMultiplier: role === 'outgoing' ? 1 - p : p,
        blackOverlayAlpha: 0,
        wipeClipRect: null,
      };
    case 'dissolve':
      return {
        alphaMultiplier: role === 'outgoing' ? 1 - smooth : smooth,
        blackOverlayAlpha: 0,
        wipeClipRect: null,
      };
    case 'fadeToBlack': {
      if (evalResult.transition.position === 'out') {
        return { alphaMultiplier: 1 - p, blackOverlayAlpha: p, wipeClipRect: null };
      }
      if (role === 'outgoing') {
        const outAlpha = p < 0.5 ? 1 - p * 2 : 0;
        return { alphaMultiplier: outAlpha, blackOverlayAlpha: 0, wipeClipRect: null };
      }
      const inAlpha = p > 0.5 ? (p - 0.5) * 2 : 0;
      return { alphaMultiplier: inAlpha, blackOverlayAlpha: 0, wipeClipRect: null };
    }
    case 'fadeFromBlack':
      return {
        alphaMultiplier: role === 'incoming' ? smooth : 1,
        blackOverlayAlpha: 0,
        wipeClipRect: null,
      };
    case 'wipeLeft': {
      if (role === 'outgoing') {
        return { alphaMultiplier: 1, blackOverlayAlpha: 0, wipeClipRect: null };
      }
      const w = Math.round(canvasWidth * smooth);
      return {
        alphaMultiplier: 1,
        blackOverlayAlpha: 0,
        wipeClipRect: { x: canvasWidth - w, y: 0, width: w, height: canvasHeight },
      };
    }
    case 'wipeRight': {
      if (role === 'outgoing') {
        return { alphaMultiplier: 1, blackOverlayAlpha: 0, wipeClipRect: null };
      }
      const w = Math.round(canvasWidth * smooth);
      return {
        alphaMultiplier: 1,
        blackOverlayAlpha: 0,
        wipeClipRect: { x: 0, y: 0, width: w, height: canvasHeight },
      };
    }
    case 'wipeUp': {
      if (role === 'outgoing') {
        return { alphaMultiplier: 1, blackOverlayAlpha: 0, wipeClipRect: null };
      }
      const h = Math.round(canvasHeight * smooth);
      return {
        alphaMultiplier: 1,
        blackOverlayAlpha: 0,
        wipeClipRect: { x: 0, y: canvasHeight - h, width: canvasWidth, height: h },
      };
    }
    case 'wipeDown': {
      if (role === 'outgoing') {
        return { alphaMultiplier: 1, blackOverlayAlpha: 0, wipeClipRect: null };
      }
      const h = Math.round(canvasHeight * smooth);
      return {
        alphaMultiplier: 1,
        blackOverlayAlpha: 0,
        wipeClipRect: { x: 0, y: 0, width: canvasWidth, height: h },
      };
    }
  }
}

export function createTransition(params: {
  trackId: string;
  type: TransitionType;
  position: Transition['position'];
  fromClipId: string | null;
  toClipId: string | null;
  durationUs?: Microseconds;
  softness?: number;
}): Transition {
  return {
    id: createId('trn'),
    trackId: params.trackId,
    type: params.type,
    position: params.position,
    fromClipId: params.fromClipId,
    toClipId: params.toClipId,
    durationUs: Math.max(50_000, Math.round(params.durationUs ?? 500_000)),
    softness: clamp(params.softness ?? 0.05, 0, 1),
  };
}

/**
 * Prunes transitions referencing deleted or missing clips so project integrity never breaks.
 */
export function pruneOrphanedTransitions(
  transitions: readonly Transition[],
  clips: readonly Clip[]
): Transition[] {
  const clipIds = new Set(clips.map((c) => c.id));
  return transitions.filter((tr) => {
    const fromOk = tr.fromClipId === null || clipIds.has(tr.fromClipId);
    const toOk = tr.toClipId === null || clipIds.has(tr.toClipId);
    const hasAtLeastOne = tr.fromClipId !== null || tr.toClipId !== null;
    return hasAtLeastOne && fromOk && toOk;
  });
}
