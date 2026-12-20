import type {
  AnimatableProperty,
  CubicBezierHandles,
  InterpolationMode,
  Keyframe,
  Microseconds,
} from '@shared/types';
import { clamp, createId, lerp } from '@shared/utils';

const DEFAULT_BEZIER: CubicBezierHandles = { x1: 0.42, y1: 0, x2: 0.58, y2: 1 };

/**
 * Evaluates a 1D cubic Bezier curve B(t) with P0 = 0, P3 = 1.
 */
function cubicBezierSample(t: number, p1: number, p2: number): number {
  const u = 1 - t;
  return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t;
}

/**
 * Derivative dB/dt for Newton-Raphson inversion of X(t) = x.
 */
function cubicBezierSlope(t: number, p1: number, p2: number): number {
  const u = 1 - t;
  return 3 * u * u * p1 + 6 * u * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

/**
 * Solves cubic-bezier(x1, y1, x2, y2) for normalized time progress x in [0, 1].
 * Uses 5 Newton-Raphson iterations with bisection fallback for guaranteed convergence.
 * Complexity: O(1) bounded iterations.
 */
export function evaluateCubicBezier(x: number, handles: CubicBezierHandles): number {
  const cx = clamp(x, 0, 1);
  if (cx === 0) return 0;
  if (cx === 1) return 1;

  const x1 = clamp(handles.x1, 0, 1);
  const x2 = clamp(handles.x2, 0, 1);

  let t = cx;
  for (let i = 0; i < 6; i++) {
    const err = cubicBezierSample(t, x1, x2) - cx;
    if (Math.abs(err) < 1e-6) break;
    const slope = cubicBezierSlope(t, x1, x2);
    if (Math.abs(slope) < 1e-6) break;
    t = clamp(t - err / slope, 0, 1);
  }

  // Bisection safeguard if Newton overshot flat tangents
  let lo = 0;
  let hi = 1;
  let sample = cubicBezierSample(t, x1, x2);
  if (Math.abs(sample - cx) > 1e-5) {
    t = cx;
    for (let i = 0; i < 16; i++) {
      sample = cubicBezierSample(t, x1, x2);
      if (Math.abs(sample - cx) < 1e-6) break;
      if (sample < cx) lo = t;
      else hi = t;
      t = (lo + hi) * 0.5;
    }
  }

  return cubicBezierSample(t, handles.y1, handles.y2);
}

export function evaluateEasing(
  t: number,
  mode: InterpolationMode,
  bezier?: CubicBezierHandles
): number {
  const u = clamp(t, 0, 1);
  switch (mode) {
    case 'linear':
      return u;
    case 'easeIn':
      return u * u * u;
    case 'easeOut': {
      const inv = 1 - u;
      return 1 - inv * inv * inv;
    }
    case 'easeInOut':
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    case 'step':
      return u >= 1 ? 1 : 0;
    case 'cubicBezier':
      return evaluateCubicBezier(u, bezier ?? DEFAULT_BEZIER);
  }
}

/**
 * Returns keyframes for a specific property sorted ascending by timeUs.
 */
export function getSortedPropertyKeyframes(
  keyframes: readonly Keyframe[],
  property: AnimatableProperty
): Keyframe[] {
  const filtered = keyframes.filter((kf) => kf.property === property);
  if (filtered.length <= 1) return filtered;
  return filtered.sort((a, b) => a.timeUs - b.timeUs);
}

/**
 * Binary-search evaluation over a pre-sorted array of keyframes for one property.
 * Time complexity: O(log k), Space complexity: O(1).
 */
export function evaluateSortedKeyframes(
  sorted: readonly Keyframe[],
  clipLocalTimeUs: Microseconds,
  fallbackValue: number
): number {
  const len = sorted.length;
  if (len === 0) return fallbackValue;

  const first = sorted[0]!;
  if (len === 1 || clipLocalTimeUs <= first.timeUs) {
    return first.value;
  }

  const last = sorted[len - 1]!;
  if (clipLocalTimeUs >= last.timeUs) {
    return last.value;
  }

  // Binary search for largest index lo where sorted[lo].timeUs <= clipLocalTimeUs
  let lo = 0;
  let hi = len - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]!.timeUs <= clipLocalTimeUs) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const prev = sorted[lo]!;
  const next = sorted[hi]!;
  const span = next.timeUs - prev.timeUs;
  if (span <= 0) return next.value;

  const progress = (clipLocalTimeUs - prev.timeUs) / span;
  const eased = evaluateEasing(progress, prev.interpolation, prev.bezier);
  return lerp(prev.value, next.value, eased);
}

/**
 * Evaluates a single animatable property at `clipLocalTimeUs`.
 */
export function evaluateProperty(
  keyframes: readonly Keyframe[],
  property: AnimatableProperty,
  clipLocalTimeUs: Microseconds,
  baseValue: number
): number {
  const sorted = getSortedPropertyKeyframes(keyframes, property);
  return evaluateSortedKeyframes(sorted, clipLocalTimeUs, baseValue);
}

/**
 * Pre-indexed track cache for fast O(log k) evaluation across many frames
 * without re-filtering or re-sorting keyframes on every rendered frame.
 */
export class ClipAnimationTrackIndex {
  private readonly tracks = new Map<AnimatableProperty, readonly Keyframe[]>();

  constructor(keyframes: readonly Keyframe[]) {
    const grouped = new Map<AnimatableProperty, Keyframe[]>();
    for (const kf of keyframes) {
      let arr = grouped.get(kf.property);
      if (!arr) {
        arr = [];
        grouped.set(kf.property, arr);
      }
      arr.push(kf);
    }
    for (const [prop, arr] of grouped) {
      arr.sort((a, b) => a.timeUs - b.timeUs);
      this.tracks.set(prop, arr);
    }
  }

  hasProperty(property: AnimatableProperty): boolean {
    const list = this.tracks.get(property);
    return list !== undefined && list.length > 0;
  }

  evaluate(
    property: AnimatableProperty,
    clipLocalTimeUs: Microseconds,
    baseValue: number
  ): number {
    const sorted = this.tracks.get(property);
    if (!sorted || sorted.length === 0) return baseValue;
    return evaluateSortedKeyframes(sorted, clipLocalTimeUs, baseValue);
  }

  getAnimatedProperties(): AnimatableProperty[] {
    return Array.from(this.tracks.keys());
  }
}

/**
 * Upserts a keyframe at `timeUs` (updating an existing keyframe within 1ms tolerance)
 * and returns a new sorted keyframe array.
 */
export function upsertKeyframe(
  keyframes: readonly Keyframe[],
  params: {
    clipId: string;
    property: AnimatableProperty;
    timeUs: Microseconds;
    value: number;
    interpolation?: InterpolationMode;
    bezier?: CubicBezierHandles;
  }
): { keyframes: Keyframe[]; createdOrUpdated: Keyframe } {
  const snappedTime = Math.max(0, Math.round(params.timeUs));
  const existingIdx = keyframes.findIndex(
    (kf) => kf.property === params.property && Math.abs(kf.timeUs - snappedTime) < 1000
  );

  if (existingIdx >= 0) {
    const existing = keyframes[existingIdx]!;
    const updated: Keyframe = {
      ...existing,
      timeUs: snappedTime,
      value: params.value,
      interpolation: params.interpolation ?? existing.interpolation,
      bezier: params.bezier ?? existing.bezier,
    };
    const next = [...keyframes];
    next[existingIdx] = updated;
    return { keyframes: next, createdOrUpdated: updated };
  }

  const created: Keyframe = {
    id: createId('kf'),
    clipId: params.clipId,
    property: params.property,
    timeUs: snappedTime,
    value: params.value,
    interpolation: params.interpolation ?? 'easeInOut',
    bezier: params.bezier,
  };
  return {
    keyframes: [...keyframes, created].sort((a, b) => a.timeUs - b.timeUs),
    createdOrUpdated: created,
  };
}

export function removeKeyframe(keyframes: readonly Keyframe[], keyframeId: string): Keyframe[] {
  return keyframes.filter((kf) => kf.id !== keyframeId);
}

export function updateKeyframe(
  keyframes: readonly Keyframe[],
  keyframeId: string,
  patch: Partial<Pick<Keyframe, 'timeUs' | 'value' | 'interpolation' | 'bezier'>>
): Keyframe[] {
  return keyframes
    .map((kf) =>
      kf.id === keyframeId
        ? {
            ...kf,
            ...patch,
            timeUs: patch.timeUs !== undefined ? Math.max(0, Math.round(patch.timeUs)) : kf.timeUs,
          }
        : kf
    )
    .sort((a, b) => a.timeUs - b.timeUs);
}
