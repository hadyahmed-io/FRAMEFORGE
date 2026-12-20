import type { Microseconds } from './time';

export type InterpolationMode =
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'step'
  | 'cubicBezier';

export interface CubicBezierHandles {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export type BaseAnimatableProperty =
  | 'positionX'
  | 'positionY'
  | 'scaleX'
  | 'scaleY'
  | 'rotation'
  | 'opacity'
  | 'volume'
  | 'pan';

export type EffectAnimatableProperty = `effect:${string}:${string}`;

export type AnimatableProperty = BaseAnimatableProperty | EffectAnimatableProperty;

export interface Keyframe {
  readonly id: string;
  readonly clipId: string;
  readonly property: AnimatableProperty;
  /** Clip-local offset in microseconds relative to clip.timelineStartUs */
  readonly timeUs: Microseconds;
  readonly value: number;
  readonly interpolation: InterpolationMode;
  readonly bezier?: CubicBezierHandles;
}
